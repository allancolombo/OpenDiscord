/**
 * O que cada pessoa já leu: canais com mensagens novas e quantas menções a ela
 * ainda não foram vistas. Fica no servidor para valer em todos os dispositivos.
 */
import { Router } from 'express';
import { z } from 'zod';
import { getChannelAccess, loadSnapshot, visibleChannelIds } from '../channel-perms.js';
import { q } from '../db.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import { has, Perm } from '../permissions.js';
import * as rt from '../realtime.js';
import { getChannel, isMessageChannel, serverIdsForUser } from '../repo.js';

export const readsRouter = Router();

/** Ao entrar num servidor, o histórico antigo não conta como novo. */
export async function markServerRead(serverId: string, userId: string) {
  await q.run(
    `INSERT INTO read_states (user_id, channel_id, last_read_id)
       SELECT $2, c.id, COALESCE((SELECT max(id) FROM messages x WHERE x.channel_id = c.id), 0)
         FROM channels c WHERE c.server_id = $1 AND c.type IN ('text', 'voice')
     ON CONFLICT (user_id, channel_id) DO UPDATE SET last_read_id = GREATEST(read_states.last_read_id, EXCLUDED.last_read_id)`,
    serverId,
    userId,
  );
}

/** Mensagens que avisam a pessoa: menção direta, a um cargo dela, @everyone/@here ou resposta com menção. */
const MENTIONS_ME = `
  x.author_id <> $1 AND (
    $1 = ANY(x.mention_users) OR x.mention_everyone
    OR x.mention_roles && ARRAY(SELECT role_id FROM member_roles WHERE user_id = $1 AND server_id = c.server_id)
    OR (x.reply_mention AND EXISTS (SELECT 1 FROM messages r WHERE r.id = x.reply_to_id AND r.author_id = $1))
  )`;

readsRouter.get('/me/read-states', async (req, res) => {
  const me = currentUserId(req);
  const rows = await q.all<{
    channel_id: string;
    server_id: string | null;
    last_message_id: string | null;
    last_read_id: string;
    mentions: number;
  }>(
    `SELECT c.id AS channel_id, c.server_id,
            (SELECT max(id) FROM messages x WHERE x.channel_id = c.id) AS last_message_id,
            COALESCE(rs.last_read_id, 0) AS last_read_id,
            (SELECT count(*) FROM messages x
              WHERE x.channel_id = c.id AND x.id > COALESCE(rs.last_read_id, 0) AND ${MENTIONS_ME})::int AS mentions
       FROM channels c
       JOIN members m ON m.server_id = c.server_id AND m.user_id = $1
       LEFT JOIN read_states rs ON rs.channel_id = c.id AND rs.user_id = $1
      WHERE c.type IN ('text', 'voice') AND NOT c.game_deals
     UNION ALL
     SELECT c.id, NULL,
            (SELECT max(id) FROM messages x WHERE x.channel_id = c.id),
            COALESCE(rs.last_read_id, 0),
            (SELECT count(*) FROM messages x
              WHERE x.channel_id = c.id AND x.id > COALESCE(rs.last_read_id, 0) AND ${MENTIONS_ME})::int
       FROM channels c
       JOIN dm_participants p ON p.channel_id = c.id AND p.user_id = $1
       LEFT JOIN read_states rs ON rs.channel_id = c.id AND rs.user_id = $1
      WHERE c.type = 'dm'`,
    me,
  );
  // Só canais que a pessoa vê.
  const visible = new Set<string>();
  for (const serverId of await serverIdsForUser(me)) {
    const snap = await loadSnapshot(serverId, [me]);
    if (snap) for (const id of visibleChannelIds(snap, me)) visible.add(id);
  }
  res.json(
    rows
      .filter((r) => r.server_id === null || visible.has(r.channel_id))
      .map((r) => ({
        channelId: r.channel_id,
        serverId: r.server_id,
        lastMessageId: Number(r.last_message_id ?? 0),
        lastReadId: Number(r.last_read_id),
        mentions: r.mentions,
      })),
  );
});

readsRouter.post('/channels/:id/ack', async (req, res) => {
  const me = currentUserId(req);
  const channel = await getChannel(param(req, 'id'));
  const access = channel ? await getChannelAccess(channel.server_id, channel.id, me) : null;
  if (!channel || !isMessageChannel(channel.type) || !has(access, Perm.VIEW_CHANNEL)) throw new HttpError(404, 'Canal não encontrado');
  // I2: sem messageId ("marcar como lido" pelo menu), vale até a mensagem mais nova do canal.
  const body = parse(z.object({ messageId: z.number().int().min(0).optional() }), req.body ?? {});
  const messageId =
    body.messageId ??
    Number((await q.one<{ id: string | null }>('SELECT max(id)::text AS id FROM messages WHERE channel_id = $1', channel.id))?.id ?? 0);
  const row = await q.one<{ last_read_id: string }>(
    `INSERT INTO read_states (user_id, channel_id, last_read_id) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, channel_id) DO UPDATE SET last_read_id = GREATEST(read_states.last_read_id, EXCLUDED.last_read_id)
     RETURNING last_read_id`,
    me,
    channel.id,
    messageId,
  );
  const lastReadId = Number(row!.last_read_id);
  // Outras abas e dispositivos da pessoa também tiram o aviso.
  rt.emitToUser(me, 'read:ack', { channelId: channel.id, lastReadId });
  res.json({ lastReadId });
});

/** M11: "marcar como não lida" a partir de uma mensagem (volta o ponto de leitura para antes dela). */
readsRouter.post('/channels/:id/unread', async (req, res) => {
  const me = currentUserId(req);
  const channel = await getChannel(param(req, 'id'));
  const access = channel ? await getChannelAccess(channel.server_id, channel.id, me) : null;
  if (!channel || !isMessageChannel(channel.type) || !has(access, Perm.VIEW_CHANNEL)) throw new HttpError(404, 'Canal não encontrado');
  const { messageId } = parse(z.object({ messageId: z.number().int().min(1) }), req.body);
  const msg = await q.one<{ id: string }>('SELECT id FROM messages WHERE id = $1 AND channel_id = $2', messageId, channel.id);
  if (!msg) throw new HttpError(404, 'Mensagem não encontrada');
  const lastReadId = messageId - 1;
  await q.run(
    `INSERT INTO read_states (user_id, channel_id, last_read_id) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, channel_id) DO UPDATE SET last_read_id = EXCLUDED.last_read_id`,
    me,
    channel.id,
    lastReadId,
  );
  const m = await q.one<{ n: number }>(
    `SELECT count(*)::int AS n FROM messages x JOIN channels c ON c.id = x.channel_id
      WHERE x.channel_id = $2 AND x.id > $3 AND ${MENTIONS_ME}`,
    me,
    channel.id,
    lastReadId,
  );
  const payload = { channelId: channel.id, serverId: channel.server_id, lastReadId, mentions: m?.n ?? 0 };
  rt.emitToUser(me, 'read:unread', payload);
  res.json(payload);
});

/** M11: marcar o servidor inteiro como lido. */
readsRouter.post('/servers/:id/ack', async (req, res) => {
  const me = currentUserId(req);
  const serverId = param(req, 'id');
  const snap = await loadSnapshot(serverId, [me]);
  if (!snap) throw new HttpError(404, 'Servidor não encontrado');
  const visible = [...visibleChannelIds(snap, me)];
  const rows = await q.all<{ channel_id: string; last_read_id: string }>(
    `INSERT INTO read_states (user_id, channel_id, last_read_id)
       SELECT $1, c.id, COALESCE((SELECT max(id) FROM messages x WHERE x.channel_id = c.id), 0)
         FROM channels c WHERE c.server_id = $2 AND c.id = ANY($3::text[]) AND c.type IN ('text', 'voice')
     ON CONFLICT (user_id, channel_id) DO UPDATE SET last_read_id = GREATEST(read_states.last_read_id, EXCLUDED.last_read_id)
     RETURNING channel_id, last_read_id`,
    me,
    serverId,
    visible,
  );
  for (const r of rows) rt.emitToUser(me, 'read:ack', { channelId: r.channel_id, lastReadId: Number(r.last_read_id) });
  res.status(204).end();
});

// ---------------------------------------------------------------------------
// Preferências de notificação (por servidor e por canal, de cada pessoa)
// ---------------------------------------------------------------------------

interface PrefRow {
  target_type: 'server' | 'channel';
  target_id: string;
  level: 'all' | 'mentions' | 'none' | null;
  muted_until: string | null;
  suppress_everyone: boolean;
}

const toPref = (r: PrefRow) => ({
  type: r.target_type,
  id: r.target_id,
  level: r.level,
  mutedUntil: r.muted_until === null ? null : Number(r.muted_until),
  suppressEveryone: r.suppress_everyone,
});

readsRouter.get('/me/notification-settings', async (req, res) => {
  const rows = await q.all<PrefRow>('SELECT * FROM notification_prefs WHERE user_id = $1', currentUserId(req));
  res.json(rows.map(toPref));
});

readsRouter.put('/me/notification-settings/:type/:id', async (req, res) => {
  const me = currentUserId(req);
  const type = parse(z.enum(['server', 'channel']), param(req, 'type'));
  const id = param(req, 'id');
  const body = parse(
    z.object({
      /** null = herdar (do servidor, ou o padrão "todas") */
      level: z.enum(['all', 'mentions', 'none']).nullable().optional(),
      /** ms desde 1970; -1 = até a pessoa desfazer; null = não silenciado */
      mutedUntil: z.number().int().min(-1).nullable().optional(),
      suppressEveryone: z.boolean().optional(),
    }),
    req.body,
  );
  if (type === 'server') {
    if (!(await q.one('SELECT 1 FROM members WHERE server_id = $1 AND user_id = $2', id, me))) {
      throw new HttpError(404, 'Servidor não encontrado');
    }
  } else {
    const channel = await getChannel(id);
    const access = channel ? await getChannelAccess(channel.server_id, channel.id, me) : null;
    if (!channel || !has(access, Perm.VIEW_CHANNEL)) throw new HttpError(404, 'Canal não encontrado');
  }
  const prev = await q.one<PrefRow>(
    'SELECT * FROM notification_prefs WHERE user_id = $1 AND target_type = $2 AND target_id = $3',
    me,
    type,
    id,
  );
  const next = {
    level: body.level === undefined ? (prev?.level ?? null) : body.level,
    mutedUntil: body.mutedUntil === undefined ? (prev?.muted_until ?? null) : body.mutedUntil,
    suppressEveryone: body.suppressEveryone ?? prev?.suppress_everyone ?? false,
  };
  let out;
  if (next.level === null && next.mutedUntil === null && !next.suppressEveryone) {
    await q.run('DELETE FROM notification_prefs WHERE user_id = $1 AND target_type = $2 AND target_id = $3', me, type, id);
    out = { type, id, level: null, mutedUntil: null, suppressEveryone: false };
  } else {
    const row = await q.one<PrefRow>(
      `INSERT INTO notification_prefs (user_id, target_type, target_id, level, muted_until, suppress_everyone)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id, target_type, target_id)
       DO UPDATE SET level = EXCLUDED.level, muted_until = EXCLUDED.muted_until, suppress_everyone = EXCLUDED.suppress_everyone
       RETURNING *`,
      me,
      type,
      id,
      next.level,
      next.mutedUntil,
      next.suppressEveryone,
    );
    out = toPref(row!);
  }
  rt.emitToUser(me, 'notif:settings', out);
  res.json(out);
});
