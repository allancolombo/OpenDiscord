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
