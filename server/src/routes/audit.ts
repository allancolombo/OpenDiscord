import { Router } from 'express';
import { z } from 'zod';
import { q } from '../db.js';
import { currentUserId, param, parse } from '../http.js';
import { Perm, requirePerm } from '../permissions.js';
import { toPublicUser, type UserRow } from '../repo.js';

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
      action: z.string().max(40).regex(/^[a-z_.]+$/).optional(),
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
        AND ($4::text IS NULL OR action = $4 OR action LIKE $4 || '%' AND right($4, 1) = '.')
      ORDER BY created_at DESC, id DESC
      LIMIT $5`,
    serverId,
    f.before ?? null,
    f.actorId ?? null,
    f.action ?? null,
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
