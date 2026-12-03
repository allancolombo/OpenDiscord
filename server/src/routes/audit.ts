import { Router } from 'express';
import { z } from 'zod';
import { q } from '../db.js';
import { currentUserId, param, parse } from '../http.js';
import { Perm, requirePerm } from '../permissions.js';
import { toPublicUser, type UserRow } from '../repo.js';
import { liveStats, STATS_EVERY_MS } from '../realtime.js';

export const auditRouter = Router();

interface AuditRow {
  id: string;
  actor_id: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  target_name: string | null;
  changes: unknown;
  reason: string | null;
  created_at: string;
}

/**
 * Registro de auditoria do servidor, do mais novo para o mais antigo.
 * `before` (id da última entrada vista) pagina; `actorId` e `action` filtram (action aceita prefixo, ex. "role.").
 */
auditRouter.get('/servers/:id/audit-log', async (req, res) => {
  const serverId = param(req, 'id');
  await requirePerm(serverId, currentUserId(req), Perm.VIEW_AUDIT_LOG, 'ver o registro de auditoria');
  const f = parse(
    z.object({
      before: z.string().regex(/^[0-9a-f]{1,64}$/).optional(),
      limit: z.coerce.number().int().min(1).max(100).optional(),
      actorId: z.string().max(64).optional(),
      action: z.string().max(300).regex(/^[a-z_.,]+$/).optional(),
    }),
    req.query,
  );
  const limit = f.limit ?? 50;
  const rows = await q.all<AuditRow>(
    `SELECT id, actor_id, action, target_type, target_id, target_name, changes, reason, created_at
       FROM audit_log
      WHERE server_id = $1
        AND ($2::text IS NULL OR (created_at, id) < (SELECT created_at, id FROM audit_log WHERE id = $2))
        AND ($3::text IS NULL OR actor_id = $3)
        AND ($4::text[] IS NULL OR action LIKE ANY($4))
      ORDER BY created_at DESC, id DESC
      LIMIT $5`,
    serverId,
    f.before ?? null,
    f.actorId ?? null,
    f.action ? f.action.split(',').filter(Boolean).map((a) => (a.endsWith('.') ? `${a}%` : a)) : null,
    limit + 1,
  );
  const more = rows.length > limit;
  const page = rows.slice(0, limit);
  const userIds = [...new Set(page.flatMap((r) => [r.actor_id, r.target_type === 'member' ? r.target_id : null]).filter((x): x is string => !!x))];
  const users = userIds.length ? await q.all<UserRow>('SELECT * FROM users WHERE id = ANY($1)', userIds) : [];
  res.json({
    entries: page.map((r) => ({
      id: r.id,
      action: r.action,
      actorId: r.actor_id,
      target: { type: r.target_type, id: r.target_id, name: r.target_name },
      changes: r.changes ?? [],
      reason: r.reason,
      createdAt: Number(r.created_at),
    })),
    users: users.map(toPublicUser),
    hasMore: more,
  });
});

/**
 * Painel do servidor: online ao longo do tempo, pico, mensagens por hora, entradas/saídas
 * e quem mais participou. `days` = 1, 7 ou 30 (contado para trás a partir de agora).
 */
auditRouter.get('/servers/:id/insights', async (req, res) => {
  const serverId = param(req, 'id');
  await requirePerm(serverId, currentUserId(req), Perm.VIEW_AUDIT_LOG, 'ver o painel do servidor');
  const { days } = parse(z.object({ days: z.coerce.number().int().refine((d) => [1, 7, 30].includes(d)).default(1) }), req.query);
  const now = Date.now();
  const from = now - days * 24 * 60 * 60 * 1000;
  // Agrupa em baldes: 5 min (1 dia) → 1 h (7 dias) → 6 h (30 dias).
  const bucket = days === 1 ? STATS_EVERY_MS : days === 7 ? 3_600_000 : 6 * 3_600_000;

  const [online, msgs, counts, members, chatters, voiceTop] = await Promise.all([
    q.all<{ at: string; online: number; in_voice: number }>(
      `SELECT (at / $3) * $3 AS at, MAX(online)::int AS online, MAX(in_voice)::int AS in_voice
         FROM server_stats WHERE server_id = $1 AND at >= $2 GROUP BY 1 ORDER BY 1`,
      serverId, from, bucket,
    ),
    q.all<{ at: string; n: number }>(
      `SELECT (m.created_at / $3) * $3 AS at, COUNT(*)::int AS n
         FROM messages m JOIN channels c ON c.id = m.channel_id
        WHERE c.server_id = $1 AND m.created_at >= $2 GROUP BY 1 ORDER BY 1`,
      serverId, from, bucket,
    ),
    q.all<{ action: string; n: number }>(
      `SELECT action, COUNT(*)::int AS n FROM audit_log
        WHERE server_id = $1 AND created_at >= $2 AND action IN ('member.join','member.leave','member.kick','member.ban','message.delete','message.edit','voice.join')
        GROUP BY action`,
      serverId, from,
    ),
    q.one<{ n: number }>('SELECT COUNT(*)::int AS n FROM members WHERE server_id = $1', serverId),
    q.all<{ user_id: string; n: number }>(
      `SELECT m.author_id AS user_id, COUNT(*)::int AS n
         FROM messages m JOIN channels c ON c.id = m.channel_id
        WHERE c.server_id = $1 AND m.created_at >= $2 AND m.author_id IS NOT NULL
        GROUP BY 1 ORDER BY 2 DESC LIMIT 5`,
      serverId, from,
    ),
    q.all<{ user_id: string; ms: string }>(
      `SELECT actor_id AS user_id, SUM((changes->1->>'new')::bigint) AS ms
         FROM audit_log
        WHERE server_id = $1 AND created_at >= $2 AND action = 'voice.leave' AND actor_id IS NOT NULL
        GROUP BY 1 ORDER BY 2 DESC NULLS LAST LIMIT 5`,
      serverId, from,
    ),
  ]);
  const peak = online.reduce<{ online: number; at: number } | null>((best, r) => (!best || r.online > best.online ? { online: r.online, at: Number(r.at) } : best), null);
  const count = (a: string) => counts.find((c) => c.action === a)?.n ?? 0;
  const ids = [...new Set([...chatters.map((c) => c.user_id), ...voiceTop.map((v) => v.user_id)])];
  const users = ids.length ? await q.all<UserRow>('SELECT * FROM users WHERE id = ANY($1)', ids) : [];
  res.json({
    days,
    from,
    bucket,
    now: { ...liveStats(serverId), members: members?.n ?? 0 },
    peak,
    online: online.map((r) => ({ at: Number(r.at), online: r.online, inVoice: r.in_voice })),
    messages: msgs.map((r) => ({ at: Number(r.at), count: r.n })),
    totals: {
      messages: msgs.reduce((s, r) => s + r.n, 0),
      joins: count('member.join'),
      leaves: count('member.leave'),
      kicks: count('member.kick'),
      bans: count('member.ban'),
      deleted: count('message.delete'),
      edited: count('message.edit'),
      voiceJoins: count('voice.join'),
    },
    topChatters: chatters.map((c) => ({ userId: c.user_id, count: c.n })),
    topVoice: voiceTop.map((v) => ({ userId: v.user_id, ms: Number(v.ms ?? 0) })),
    users: users.map(toPublicUser),
  });
});
