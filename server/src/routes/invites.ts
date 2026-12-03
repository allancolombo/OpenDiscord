/**
 * S5: convites avançados. Cada servidor tem vários convites, cada um com validade,
 * limite de usos, contador de usos e a opção de acesso temporário (quem entra por ele
 * sai sozinho ao ficar offline, a não ser que tenha recebido um cargo).
 * O "convite padrão" do servidor (servers.invite_code) é só um desses convites, sem prazo.
 */
import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { q } from '../db.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import { has, Perm, requireMember, requirePerm } from '../permissions.js';
import { audit, memberTarget } from '../audit.js';
import { getUser, toPublicUser } from '../repo.js';
import { removeMember } from '../membership.js';
import * as rt from '../realtime.js';

export const invitesRouter = Router();

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
export function newInviteCode(): string {
  let code = '';
  for (const byte of randomBytes(8)) code += INVITE_ALPHABET[byte % INVITE_ALPHABET.length];
  return code;
}

/** Validades aceitas, em segundos (0 = nunca expira). */
export const INVITE_AGES = [0, 1800, 3600, 21600, 43200, 86400, 604800];
/** Limites de uso aceitos (0 = sem limite). */
export const INVITE_USES = [0, 1, 5, 10, 25, 50, 100];
export const MAX_INVITES = 100;

export interface InviteRow {
  code: string;
  server_id: string;
  creator_id: string | null;
  created_at: string;
  expires_at: string | null;
  max_uses: number;
  uses: number;
  temporary: boolean;
}

const usable = (r: InviteRow, now = Date.now()) =>
  (!r.expires_at || Number(r.expires_at) > now) && (!r.max_uses || r.uses < r.max_uses);

async function toInvite(r: InviteRow, defaultCode?: string | null) {
  const creator = r.creator_id ? await getUser(r.creator_id) : undefined;
  return {
    code: r.code,
    serverId: r.server_id,
    creator: creator ? toPublicUser(creator) : null,
    createdAt: Number(r.created_at),
    expiresAt: r.expires_at ? Number(r.expires_at) : null,
    maxUses: r.max_uses,
    uses: r.uses,
    temporary: r.temporary,
    isDefault: r.code === defaultCode,
  };
}

/** Apaga convites vencidos ou esgotados do servidor (o padrão nunca vence). */
async function prune(serverId: string) {
  await q.run(
    `DELETE FROM invites WHERE server_id = $1
       AND ((expires_at IS NOT NULL AND expires_at <= $2) OR (max_uses > 0 AND uses >= max_uses))`,
    serverId,
    Date.now(),
  );
}

/** Código do convite padrão; se foi revogado, cria outro. */
export async function defaultInvite(serverId: string): Promise<string> {
  const row = await q.one<{ invite_code: string; owner_id: string; ok: boolean }>(
    `SELECT s.invite_code, s.owner_id, EXISTS (SELECT 1 FROM invites i WHERE i.code = s.invite_code) AS ok
       FROM servers s WHERE s.id = $1`,
    serverId,
  );
  if (!row) throw new HttpError(404, 'Servidor não encontrado');
  if (row.ok) return row.invite_code;
  const code = newInviteCode();
  await q.run(
    'INSERT INTO invites (code, server_id, creator_id, created_at, max_uses, uses, temporary) VALUES ($1, $2, $3, $4, 0, 0, FALSE)',
    code,
    serverId,
    row.owner_id,
    Date.now(),
  );
  await q.run('UPDATE servers SET invite_code = $2 WHERE id = $1', serverId, code);
  return code;
}

/** Troca o convite padrão por um novo (o antigo deixa de funcionar). */
export async function regenerateDefault(serverId: string, me: string): Promise<string> {
  const old = await q.one<{ invite_code: string }>('SELECT invite_code FROM servers WHERE id = $1', serverId);
  const code = newInviteCode();
  await q.run(
    'INSERT INTO invites (code, server_id, creator_id, created_at, max_uses, uses, temporary) VALUES ($1, $2, $3, $4, 0, 0, FALSE)',
    code,
    serverId,
    me,
    Date.now(),
  );
  await q.run('UPDATE servers SET invite_code = $2 WHERE id = $1', serverId, code);
  if (old) await q.run('DELETE FROM invites WHERE code = $1', old.invite_code);
  return code;
}

/** Convite existente (com `usable` dizendo se ainda serve para entrar), ou erro. */
export async function resolveInvite(code: string): Promise<InviteRow & { usable: boolean }> {
  const row = await q.one<InviteRow>('SELECT * FROM invites WHERE code = $1', code);
  if (!row) throw new HttpError(404, 'Convite inválido ou expirado');
  return { ...row, usable: usable(row) };
}

/** Conta um uso (de forma atômica: dois cliques no último uso não passam os dois). */
export async function consumeInvite(code: string): Promise<boolean> {
  const n = await q.run(
    'UPDATE invites SET uses = uses + 1 WHERE code = $1 AND (max_uses = 0 OR uses < max_uses) AND (expires_at IS NULL OR expires_at > $2)',
    code,
    Date.now(),
  );
  return n > 0;
}

invitesRouter.get('/servers/:id/invites', async (req, res) => {
  const serverId = param(req, 'id');
  await requirePerm(serverId, currentUserId(req), Perm.MANAGE_SERVER, 'ver os convites');
  await prune(serverId);
  const def = await defaultInvite(serverId);
  const rows = await q.all<InviteRow>('SELECT * FROM invites WHERE server_id = $1 ORDER BY created_at DESC', serverId);
  res.json(await Promise.all(rows.map((r) => toInvite(r, def))));
});

invitesRouter.post('/servers/:id/invites', async (req, res) => {
  const serverId = param(req, 'id');
  const me = currentUserId(req);
  await requirePerm(serverId, me, Perm.CREATE_INVITE, 'convidar pessoas');
  const body = parse(
    z.object({
      maxAge: z.number().int().refine((n) => INVITE_AGES.includes(n), 'Validade inválida.'),
      maxUses: z.number().int().refine((n) => INVITE_USES.includes(n), 'Limite de usos inválido.'),
      temporary: z.boolean().default(false),
    }),
    req.body,
  );
  await prune(serverId);
  const count = await q.one<{ n: string }>('SELECT count(*) AS n FROM invites WHERE server_id = $1', serverId);
  if (Number(count?.n ?? 0) >= MAX_INVITES) throw new HttpError(400, `O servidor já tem ${MAX_INVITES} convites. Revogue alguns antes.`);
  const now = Date.now();
  const code = newInviteCode();
  await q.run(
    'INSERT INTO invites (code, server_id, creator_id, created_at, expires_at, max_uses, uses, temporary) VALUES ($1, $2, $3, $4, $5, $6, 0, $7)',
    code,
    serverId,
    me,
    now,
    body.maxAge ? now + body.maxAge * 1000 : null,
    body.maxUses,
    body.temporary,
  );
  await audit(serverId, me, 'invite.create', { type: 'invite', id: code, name: code }, [
    ...(body.maxAge ? [{ key: 'maxAge', new: body.maxAge }] : []),
    ...(body.maxUses ? [{ key: 'maxUses', new: body.maxUses }] : []),
    ...(body.temporary ? [{ key: 'temporary', new: true }] : []),
  ]);
  const row = (await q.one<InviteRow>('SELECT * FROM invites WHERE code = $1', code))!;
  res.status(201).json(await toInvite(row));
});

/** Revogar: quem gerencia o servidor revoga qualquer um; quem criou revoga o seu. */
invitesRouter.delete('/invites/:code', async (req, res) => {
  const me = currentUserId(req);
  const row = await q.one<InviteRow>('SELECT * FROM invites WHERE code = $1', param(req, 'code'));
  if (!row) throw new HttpError(404, 'Convite não encontrado');
  const access = await requireMember(row.server_id, me);
  if (row.creator_id !== me && !has(access, Perm.MANAGE_SERVER)) throw new HttpError(403, 'Você só pode revogar os convites que criou.');
  await q.run('DELETE FROM invites WHERE code = $1', row.code);
  await audit(row.server_id, me, 'invite.delete', { type: 'invite', id: row.code, name: row.code }, [{ key: 'uses', new: row.uses }]);
  res.status(204).end();
});

// ---------------------------------------------------------------------------
// Acesso temporário
// ---------------------------------------------------------------------------

/** Quanto tempo offline antes de sair (recarregar a página não derruba ninguém). */
export const TEMPORARY_GRACE_MS = Number(process.env.TEMPORARY_GRACE_MS ?? 60_000);

rt.onUserOffline((userId) => {
  setTimeout(() => {
    void (async () => {
      if (rt.isOnline(userId)) return;
      const rows = await q.all<{ server_id: string; has_roles: boolean }>(
        `SELECT m.server_id,
                EXISTS (SELECT 1 FROM member_roles r WHERE r.server_id = m.server_id AND r.user_id = m.user_id) AS has_roles
           FROM members m WHERE m.user_id = $1 AND m.temporary`,
        userId,
      );
      for (const r of rows) {
        // Recebeu um cargo: vira membro normal.
        if (r.has_roles) await q.run('UPDATE members SET temporary = FALSE WHERE server_id = $1 AND user_id = $2', r.server_id, userId);
        else {
          const who = await memberTarget(r.server_id, userId);
          await removeMember(r.server_id, userId, 'temporary');
          await audit(r.server_id, userId, 'member.leave', who, [{ key: 'temporary', new: true }]);
        }
      }
    })().catch((err) => console.error('[convite temporário] falhou:', err));
  }, TEMPORARY_GRACE_MS);
});
