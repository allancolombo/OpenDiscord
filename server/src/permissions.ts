import { q } from './db.js';
import { HttpError } from './http.js';
import { ALL_PERMISSIONS, Perm } from './perm-flags.js';
import type { RoleRow } from './repo.js';
import { isSuperadmin } from './superadmin.js';

export { Perm, ALL_PERMISSIONS };
import { TIMEOUT_ALLOWED } from './perm-flags.js';

/** O que um membro pode fazer num servidor e onde ele está na hierarquia. */
export interface Access {
  perms: number;
  /** posição do cargo mais alto (0 = só @everyone) */
  top: number;
  isOwner: boolean;
}

const OWNER_ACCESS: Access = { perms: ALL_PERMISSIONS, top: Number.MAX_SAFE_INTEGER, isOwner: true };
const SUPERADMIN_ACCESS: Access = { perms: ALL_PERMISSIONS, top: Number.MAX_SAFE_INTEGER - 1, isOwner: false };

/** null = não é membro (ou o servidor não existe). */
export async function getAccess(serverId: string, userId: string): Promise<Access | null> {
  const row = await q.one<{ owner_id: string; is_member: boolean; timeout_until: string | null }>(
    `SELECT s.owner_id,
            EXISTS (SELECT 1 FROM members m WHERE m.server_id = s.id AND m.user_id = $2) AS is_member,
            (SELECT m.timeout_until FROM members m WHERE m.server_id = s.id AND m.user_id = $2) AS timeout_until
       FROM servers s WHERE s.id = $1`,
    serverId,
    userId,
  );
  if (!row?.is_member) return null;
  if (row.owner_id === userId) return OWNER_ACCESS;
  // Superadmin: tudo, acima de qualquer cargo (mas não vira dono).
  if (isSuperadmin(userId)) return SUPERADMIN_ACCESS;

  const roles = await q.all<{ permissions: number; position: number }>(
    `SELECT permissions, position FROM roles
      WHERE server_id = $1
        AND (is_default OR id IN (SELECT role_id FROM member_roles WHERE server_id = $1 AND user_id = $2))`,
    serverId,
    userId,
  );
  let perms = 0;
  let top = 0;
  for (const r of roles) {
    perms |= r.permissions;
    top = Math.max(top, r.position);
  }
  if (perms & Perm.ADMINISTRATOR) perms = ALL_PERMISSIONS;
  // De castigo: só ver e ler (administradores não podem ficar de castigo).
  else if (row.timeout_until && Number(row.timeout_until) > Date.now()) perms &= TIMEOUT_ALLOWED;
  return { perms, top, isOwner: false };
}

export const has = (access: Access | null, perm: number) => !!access && (access.perms & perm) === perm;

/** Exige ser membro; 404 se não for (não revela que o servidor existe). */
export async function requireMember(serverId: string, userId: string): Promise<Access> {
  const access = await getAccess(serverId, userId);
  if (!access) throw new HttpError(404, 'Servidor não encontrado');
  return access;
}

export async function requirePerm(serverId: string, userId: string, perm: number, action: string): Promise<Access> {
  const access = await requireMember(serverId, userId);
  if (!has(access, perm)) throw new HttpError(403, `Você não tem permissão para ${action}.`);
  return access;
}

/** Ator está acima do alvo na hierarquia? O dono do servidor não pode ser alvo de ninguém. */
export function outranks(actor: Access, target: Access | null): boolean {
  if (!target) return true;
  if (target.isOwner) return false;
  if (actor.isOwner) return true;
  return actor.top > target.top;
}

/** Só dá para mexer em cargos abaixo do seu cargo mais alto (o dono mexe em todos). */
export function requireRoleBelow(actor: Access, role: Pick<RoleRow, 'position'>) {
  if (!actor.isOwner && role.position >= actor.top) {
    throw new HttpError(403, 'Você só pode gerenciar cargos abaixo do seu cargo mais alto.');
  }
}

/** Ninguém dá a um cargo uma permissão que ele próprio não tem. */
export function requireGrantable(actor: Access, next: number, previous: number) {
  if (actor.isOwner) return;
  const added = next & ~previous;
  if (added & ~actor.perms) throw new HttpError(403, 'Você não pode conceder permissões que você mesmo não tem.');
}
