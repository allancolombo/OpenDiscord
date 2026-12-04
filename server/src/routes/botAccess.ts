/**
 * Quem pode criar bots. A pessoa pede autorização em "Meus bots", contando para que é o bot, e a
 * administração do Concord aprova ou recusa no painel de admin. Só depois de aprovada ela cria bots
 * (e recebe o token de cada um). Superadmins sempre podem. Quem já tinha bot antes do pedido entrou
 * aprovado (migração 58). Recusar ou revogar não apaga os bots que a pessoa já tem: só impede criar
 * outros.
 */
import { Router } from 'express';
import { z } from 'zod';
import { q } from '../db.js';
import { isAdmin } from '../games.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import * as rt from '../realtime.js';
import { toPublicUser, type UserRow } from '../repo.js';
import { isSuperadmin, superadminIds } from '../superadmin.js';

export const botAccessRouter = Router();

export type BotAccessStatus = 'none' | 'pending' | 'approved' | 'denied';

interface AccessRow {
  user_id: string;
  reason: string;
  status: Exclude<BotAccessStatus, 'none'>;
  created_at: string;
  decided_at: string | null;
}

const view = (row: AccessRow | null | undefined, superadmin = false) => ({
  status: superadmin ? ('approved' as const) : (row?.status ?? ('none' as const)),
  reason: row?.reason ?? null,
  requestedAt: row ? Number(row.created_at) : null,
  decidedAt: row?.decided_at ? Number(row.decided_at) : null,
});

const accessRow = (userId: string) => q.one<AccessRow>('SELECT * FROM bot_access WHERE user_id = $1', userId);

/** A pessoa pode criar bots? */
export async function canCreateBots(userId: string): Promise<boolean> {
  if (isSuperadmin(userId)) return true;
  return (await accessRow(userId))?.status === 'approved';
}

// --- A pessoa ------------------------------------------------------------------

botAccessRouter.get('/bots/access', async (req, res) => {
  const me = currentUserId(req);
  res.json(view(await accessRow(me), isSuperadmin(me)));
});

botAccessRouter.post('/bots/access', async (req, res) => {
  const me = currentUserId(req);
  const { reason } = parse(
    z.object({
      reason: z
        .string('Conte para que é o bot')
        .trim()
        .min(10, 'Conte em pelo menos 10 caracteres para que é o bot')
        .max(500, 'Use no máximo 500 caracteres'),
    }),
    req.body,
  );
  const current = await accessRow(me);
  if (isSuperadmin(me) || current?.status === 'approved') throw new HttpError(409, 'Você já pode criar bots.');
  if (current?.status === 'pending') throw new HttpError(409, 'Seu pedido já está esperando a administração.');
  // Primeiro pedido, ou um novo depois de recusado.
  const row = await q.one<AccessRow>(
    `INSERT INTO bot_access (user_id, reason, status, created_at) VALUES ($1, $2, 'pending', $3)
     ON CONFLICT (user_id) DO UPDATE SET reason = EXCLUDED.reason, status = 'pending',
       created_at = EXCLUDED.created_at, decided_at = NULL, decided_by = NULL
     RETURNING *`,
    me,
    reason,
    Date.now(),
  );
  // Quem está com o painel aberto vê o pedido chegar.
  for (const admin of superadminIds()) rt.emitToUser(admin, 'admin:botRequests', { userId: me, kind: 'new' });
  res.status(201).json(view(row));
});

// --- Administração ---------------------------------------------------------------

async function requireAdmin(userId: string) {
  if (!(await isAdmin(userId))) throw new HttpError(403, 'Só para administradores.');
}

/** Pedidos: os que esperam primeiro, depois os já decididos (mais recentes antes). */
botAccessRouter.get('/admin/bot-requests', async (req, res) => {
  await requireAdmin(currentUserId(req));
  const rows = await q.all<AccessRow & Pick<UserRow, 'id' | 'username' | 'display_name' | 'avatar_color' | 'avatar_id'> & { bots: number }>(
    `SELECT b.*, u.id, u.username, u.display_name, u.avatar_color, u.avatar_id,
            (SELECT count(*)::int FROM applications a JOIN users bu ON bu.id = a.id
              WHERE a.owner_id = b.user_id AND bu.deleted_at IS NULL) AS bots
       FROM bot_access b JOIN users u ON u.id = b.user_id
      WHERE u.deleted_at IS NULL
      ORDER BY (b.status = 'pending') DESC, b.created_at DESC
      LIMIT 200`,
  );
  res.json(
    rows.map((r) => ({
      user: toPublicUser(r),
      ...view(r),
      bots: r.bots,
    })),
  );
});

/** Aprovar ou recusar (também serve para revogar quem já estava aprovado). */
botAccessRouter.post('/admin/bot-requests/:userId', async (req, res) => {
  const admin = currentUserId(req);
  await requireAdmin(admin);
  const { approve } = parse(z.object({ approve: z.boolean() }), req.body);
  const row = await q.one<AccessRow>(
    `UPDATE bot_access SET status = $2, decided_at = $3, decided_by = $4 WHERE user_id = $1 RETURNING *`,
    param(req, 'userId'),
    approve ? 'approved' : 'denied',
    Date.now(),
    admin,
  );
  if (!row) throw new HttpError(404, 'Pedido não encontrado.');
  // A pessoa vê a resposta na hora (Meus bots libera a criação).
  rt.emitToUser(row.user_id, 'bots:access', view(row));
  for (const other of superadminIds()) rt.emitToUser(other, 'admin:botRequests', { userId: row.user_id, kind: 'decided' });
  res.json(view(row));
});
