/**
 * Amigos e pedidos de amizade (D2). Cada relação tem uma linha por ponto de vista:
 * `friend` dos dois lados; pedido = `outgoing` para quem mandou e `incoming` para quem recebe.
 */
import { q } from './db.js';
import * as rt from './realtime.js';
import { getUser, toPublicUser } from './repo.js';

export type RelationshipKind = 'friend' | 'outgoing' | 'incoming' | 'blocked';

export async function friendIds(userId: string): Promise<string[]> {
  const rows = await q.all<{ target_id: string }>(
    `SELECT target_id FROM relationships WHERE user_id = $1 AND kind = 'friend'`,
    userId,
  );
  return rows.map((r) => r.target_id);
}

export async function relationshipOf(userId: string, targetId: string): Promise<RelationshipKind | null> {
  const row = await q.one<{ kind: RelationshipKind }>(
    'SELECT kind FROM relationships WHERE user_id = $1 AND target_id = $2',
    userId,
    targetId,
  );
  return row?.kind ?? null;
}

/** Relação vista por `userId`, no formato que vai para o cliente. */
export async function relationshipOut(userId: string, targetId: string) {
  const row = await q.one<{ kind: RelationshipKind; since: string }>(
    'SELECT kind, since FROM relationships WHERE user_id = $1 AND target_id = $2',
    userId,
    targetId,
  );
  const user = await getUser(targetId);
  if (!row || !user) return null;
  return { user: { ...toPublicUser(user), online: rt.isOnline(targetId), status: rt.presenceOf(targetId) }, kind: row.kind, since: Number(row.since) };
}

/** Avisa `userId` (todas as abas) de como ficou a relação com `targetId`. */
export async function pushRelationship(userId: string, targetId: string) {
  const out = await relationshipOut(userId, targetId);
  if (out) rt.emitToUser(userId, 'relationship:update', out);
  else rt.emitToUser(userId, 'relationship:remove', { userId: targetId });
}

// ---------------------------------------------------------------------------
// Privacidade de contato (D6)
// ---------------------------------------------------------------------------

export interface PrivacyRow {
  dm_policy: 'servers' | 'friends';
  dm_requests: boolean;
  fr_everyone: boolean;
  fr_fof: boolean;
  fr_servers: boolean;
}

export async function privacyOf(userId: string): Promise<PrivacyRow> {
  return (await q.one<PrivacyRow>(
    'SELECT dm_policy, dm_requests, fr_everyone, fr_fof, fr_servers FROM users WHERE id = $1',
    userId,
  ))!;
}

export const privacyOut = (p: PrivacyRow) => ({
  dmPolicy: p.dm_policy,
  dmRequests: p.dm_requests,
  friendRequests: { everyone: p.fr_everyone, friendsOfFriends: p.fr_fof, serverMembers: p.fr_servers },
});

export async function shareServer(a: string, b: string) {
  return !!(await q.one(
    'SELECT 1 FROM members x JOIN members y ON y.server_id = x.server_id WHERE x.user_id = $1 AND y.user_id = $2 LIMIT 1',
    a,
    b,
  ));
}

export async function haveMutualFriend(a: string, b: string) {
  return !!(await q.one(
    `SELECT 1 FROM relationships x JOIN relationships y ON y.target_id = x.target_id
      WHERE x.user_id = $1 AND x.kind = 'friend' AND y.user_id = $2 AND y.kind = 'friend' LIMIT 1`,
    a,
    b,
  ));
}

/** `from` pode mandar pedido de amizade para `to`? */
export async function canSendFriendRequest(from: string, to: string) {
  const p = await privacyOf(to);
  if (p.fr_everyone) return true;
  if (p.fr_servers && (await shareServer(from, to))) return true;
  if (p.fr_fof && (await haveMutualFriend(from, to))) return true;
  return false;
}
