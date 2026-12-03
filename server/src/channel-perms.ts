/**
 * Permissões por canal. Cada canal (e cada categoria) pode ter "exceções" para um
 * cargo ou para uma pessoa: liberar ou negar permissões que o cargo dela daria
 * no servidor todo.
 *
 * Ordem de aplicação, primeiro na categoria e depois no próprio canal:
 *   1. exceção do @everyone (nega, depois libera)
 *   2. exceções dos cargos da pessoa, todas juntas (nega, depois libera)
 *   3. exceção da própria pessoa (nega, depois libera)
 * Dono e Administrador ignoram as exceções. Sem "Ver canal", o canal some.
 */
import { q } from './db.js';
import { isSuperadmin } from './superadmin.js';
import { ALL_PERMISSIONS, CHANNEL_PERMISSIONS, Perm, TIMEOUT_ALLOWED } from './perm-flags.js';
import type { Access } from './permissions.js';

export interface Overwrite {
  type: 'role' | 'member';
  id: string;
  allow: number;
  deny: number;
}

export interface PermSnapshot {
  serverId: string;
  ownerId: string;
  everyoneId: string;
  roles: Map<string, { permissions: number; position: number }>;
  /** cargos (sem o @everyone) de quem foi carregado; ausente = não é membro */
  memberRoles: Map<string, string[]>;
  /** fim do castigo de quem está de castigo */
  timeouts: Map<string, number>;
  overwrites: Map<string, Overwrite[]>;
  parents: Map<string, string | null>;
  types: Map<string, string>;
}

/** Carrega o necessário para calcular permissões de canal. Sem userIds, carrega todos os membros. */
export async function loadSnapshot(serverId: string, userIds?: string[]): Promise<PermSnapshot | null> {
  const server = await q.one<{ owner_id: string }>('SELECT owner_id FROM servers WHERE id = $1', serverId);
  if (!server) return null;
  const [roles, members, memberRoles, overwrites, channels] = await Promise.all([
    q.all<{ id: string; permissions: number; position: number; is_default: boolean }>(
      'SELECT id, permissions, position, is_default FROM roles WHERE server_id = $1',
      serverId,
    ),
    userIds
      ? q.all<{ user_id: string; timeout_until: string | null }>(
          'SELECT user_id, timeout_until FROM members WHERE server_id = $1 AND user_id = ANY($2)',
          serverId,
          userIds,
        )
      : q.all<{ user_id: string; timeout_until: string | null }>(
          'SELECT user_id, timeout_until FROM members WHERE server_id = $1',
          serverId,
        ),
    userIds
      ? q.all<{ user_id: string; role_id: string }>(
          'SELECT user_id, role_id FROM member_roles WHERE server_id = $1 AND user_id = ANY($2)',
          serverId,
          userIds,
        )
      : q.all<{ user_id: string; role_id: string }>('SELECT user_id, role_id FROM member_roles WHERE server_id = $1', serverId),
    q.all<{ channel_id: string; target_type: 'role' | 'member'; target_id: string; allow: number; deny: number }>(
      `SELECT o.* FROM channel_overwrites o JOIN channels c ON c.id = o.channel_id WHERE c.server_id = $1`,
      serverId,
    ),
    q.all<{ id: string; parent_id: string | null; type: string }>('SELECT id, parent_id, type FROM channels WHERE server_id = $1', serverId),
  ]);
  const snap: PermSnapshot = {
    serverId,
    ownerId: server.owner_id,
    everyoneId: roles.find((r) => r.is_default)?.id ?? '',
    roles: new Map(roles.map((r) => [r.id, { permissions: r.permissions, position: r.position }])),
    memberRoles: new Map(members.map((m) => [m.user_id, [] as string[]])),
    timeouts: new Map(
      members.filter((m) => m.timeout_until && Number(m.timeout_until) > Date.now()).map((m) => [m.user_id, Number(m.timeout_until)]),
    ),
    overwrites: new Map(),
    parents: new Map(channels.map((c) => [c.id, c.parent_id])),
    types: new Map(channels.map((c) => [c.id, c.type])),
  };
  for (const mr of memberRoles) snap.memberRoles.get(mr.user_id)?.push(mr.role_id);
  for (const o of overwrites) {
    const list = snap.overwrites.get(o.channel_id) ?? [];
    list.push({ type: o.target_type, id: o.target_id, allow: o.allow, deny: o.deny });
    snap.overwrites.set(o.channel_id, list);
  }
  return snap;
}

/** Permissões no servidor todo (sem exceções de canal). null = não é membro. */
export function serverAccess(s: PermSnapshot, userId: string): Access | null {
  const roleIds = s.memberRoles.get(userId);
  if (!roleIds) return null;
  if (userId === s.ownerId) return { perms: ALL_PERMISSIONS, top: Number.MAX_SAFE_INTEGER, isOwner: true };
  if (isSuperadmin(userId)) return { perms: ALL_PERMISSIONS, top: Number.MAX_SAFE_INTEGER - 1, isOwner: false };
  let perms = s.roles.get(s.everyoneId)?.permissions ?? 0;
  let top = 0;
  for (const id of roleIds) {
    const r = s.roles.get(id);
    if (!r) continue;
    perms |= r.permissions;
    top = Math.max(top, r.position);
  }
  if (perms & Perm.ADMINISTRATOR) perms = ALL_PERMISSIONS;
  else if ((s.timeouts.get(userId) ?? 0) > Date.now()) perms &= TIMEOUT_ALLOWED;
  return { perms, top, isOwner: false };
}

export function applyOverwrites(
  perms: number,
  layers: Overwrite[][],
  everyoneId: string,
  roleIds: string[],
  userId: string,
): number {
  for (const list of layers) {
    const ev = list.find((o) => o.type === 'role' && o.id === everyoneId);
    if (ev) perms = (perms & ~ev.deny) | ev.allow;
    let deny = 0;
    let allow = 0;
    for (const o of list) {
      if (o.type === 'role' && o.id !== everyoneId && roleIds.includes(o.id)) {
        deny |= o.deny;
        allow |= o.allow;
      }
    }
    perms = (perms & ~deny) | allow;
    const me = list.find((o) => o.type === 'member' && o.id === userId);
    if (me) perms = (perms & ~me.deny) | me.allow;
  }
  return perms;
}

/** Permissões de alguém num canal. null = não é membro. */
export function channelAccess(s: PermSnapshot, userId: string, channelId: string): Access | null {
  const base = serverAccess(s, userId);
  if (!base) return null;
  if (base.isOwner || base.perms & Perm.ADMINISTRATOR) return base;
  // De castigo: exceções de canal não devolvem nada além de ver e ler.
  const timedOut = (s.timeouts.get(userId) ?? 0) > Date.now();
  const parent = s.parents.get(channelId) ?? null;
  const layers = [parent ? (s.overwrites.get(parent) ?? []) : [], s.overwrites.get(channelId) ?? []];
  let perms = applyOverwrites(base.perms, layers, s.everyoneId, s.memberRoles.get(userId) ?? [], userId);
  // Quem não vê o canal não faz nada nele.
  if (timedOut) perms &= TIMEOUT_ALLOWED;
  if (!(perms & Perm.VIEW_CHANNEL)) perms &= ~CHANNEL_PERMISSIONS;
  return { ...base, perms };
}

export const canView = (s: PermSnapshot, userId: string, channelId: string) =>
  !!((channelAccess(s, userId, channelId)?.perms ?? 0) & Perm.VIEW_CHANNEL);

/** Canais que a pessoa vê. Uma categoria aparece se ela a vê ou se vê algum canal dentro dela. */
export function visibleChannelIds(s: PermSnapshot, userId: string): Set<string> {
  const out = new Set<string>();
  for (const [id, type] of s.types) if (type !== 'category' && canView(s, userId, id)) out.add(id);
  for (const [id, type] of s.types) {
    if (type !== 'category') continue;
    if (canView(s, userId, id) || [...out].some((c) => s.parents.get(c) === id)) out.add(id);
  }
  return out;
}

/** O que cada participante pode numa conversa privada (D1). Ninguém modera: cada um só apaga o seu. */
export const DM_PERMISSIONS =
  Perm.VIEW_CHANNEL | Perm.SEND_MESSAGES | Perm.ADD_REACTIONS | Perm.ATTACH_FILES | Perm.PIN_MESSAGES | Perm.CONNECT | Perm.SPEAK | Perm.VIDEO;

/** Atalho para uma pessoa e um canal. `serverId` null = conversa privada. */
export async function getChannelAccess(serverId: string | null, channelId: string, userId: string): Promise<Access | null> {
  if (serverId === null) {
    const inside = await q.one('SELECT 1 FROM dm_participants WHERE channel_id = $1 AND user_id = $2', channelId, userId);
    return inside ? { perms: DM_PERMISSIONS, top: 0, isOwner: false } : null;
  }
  const s = await loadSnapshot(serverId, [userId]);
  return s ? channelAccess(s, userId, channelId) : null;
}
