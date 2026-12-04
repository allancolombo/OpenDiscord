import { Router } from 'express';
import { z } from 'zod';
import { isBot } from '../bots.js';
import { q, tx } from '../db.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import * as rt from '../realtime.js';
import { pushRelationship, relationshipOf, relationshipOut, type RelationshipKind, canSendFriendRequest } from '../relationships.js';
import { toPublicUser, type UserRow } from '../repo.js';

export const friendsRouter = Router();

const MAX_FRIENDS = 1000;

friendsRouter.get('/me/relationships', async (req, res) => {
  const me = currentUserId(req);
  const rows = await q.all<UserRow & { kind: RelationshipKind; since: string }>(
    `SELECT u.*, r.kind, r.since FROM relationships r JOIN users u ON u.id = r.target_id
      WHERE r.user_id = $1 ORDER BY lower(u.display_name)`,
    me,
  );
  res.json(rows.map((r) => ({ user: { ...toPublicUser(r), online: rt.isOnline(r.id), status: rt.presenceOf(r.id) }, kind: r.kind, since: Number(r.since) })));
});

async function setPair(a: string, b: string, kindA: RelationshipKind, kindB: RelationshipKind) {
  const now = Date.now();
  await tx(async (t) => {
    for (const [u, v, k] of [
      [a, b, kindA],
      [b, a, kindB],
    ] as const) {
      await t.run(
        `INSERT INTO relationships (user_id, target_id, kind, since) VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, target_id) DO UPDATE SET kind = EXCLUDED.kind, since = EXCLUDED.since`,
        u,
        v,
        k,
        now,
      );
    }
  });
}

/** Mandar pedido pelo nome de usuário. Se a outra pessoa já tinha pedido, vira amizade. */
friendsRouter.post('/me/relationships', async (req, res) => {
  const me = currentUserId(req);
  const { username } = parse(
    z.object({ username: z.string('Informe o nome de usuário').trim().min(1, 'Informe o nome de usuário').max(64) }),
    req.body,
  );
  const target = await q.one<UserRow>('SELECT * FROM users WHERE lower(username) = lower($1)', username.replace(/^@/, ''));
  if (!target) throw new HttpError(404, 'Não achamos ninguém com esse nome de usuário. Confira maiúsculas e acentos.');
  if (target.id === me) throw new HttpError(400, 'Você não pode mandar pedido de amizade para si mesmo.');
  if (target.deleted_at || target.disabled_at) throw new HttpError(404, 'Não achamos ninguém com esse nome de usuário. Confira maiúsculas e acentos.');
  if (isBot(target.id)) throw new HttpError(400, 'Bots não recebem pedidos de amizade.');

  const mine = await relationshipOf(me, target.id);
  const theirs = await relationshipOf(target.id, me);
  if (mine === 'friend') throw new HttpError(409, 'Vocês já são amigos.');
  if (mine === 'outgoing') throw new HttpError(409, 'Você já mandou um pedido para essa pessoa.');
  // Bloqueio (D3): mesma resposta genérica para não revelar quem bloqueou quem.
  if (mine === 'blocked' || theirs === 'blocked') throw new HttpError(403, 'Não foi possível mandar o pedido de amizade.');

  if (mine === 'incoming') {
    await setPair(me, target.id, 'friend', 'friend');
  } else {
    // D6: a outra pessoa escolhe de quem aceita pedidos.
    if (!(await canSendFriendRequest(me, target.id))) {
      throw new HttpError(403, 'Essa pessoa não está aceitando pedidos de amizade de você.');
    }
    const count = await q.one<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM relationships WHERE user_id = $1 AND kind IN ('friend', 'outgoing')`,
      me,
    );
    if ((count?.n ?? 0) >= MAX_FRIENDS) throw new HttpError(400, `Limite de ${MAX_FRIENDS} amigos e pedidos.`);
    await setPair(me, target.id, 'outgoing', 'incoming');
  }
  await pushRelationship(me, target.id);
  await pushRelationship(target.id, me);
  res.status(201).json(await relationshipOut(me, target.id));
});

/** Aceitar um pedido recebido. */
friendsRouter.put('/me/relationships/:userId', async (req, res) => {
  const me = currentUserId(req);
  const targetId = param(req, 'userId');
  const mine = await relationshipOf(me, targetId);
  if (mine === 'friend') return void res.json(await relationshipOut(me, targetId));
  if (mine !== 'incoming') throw new HttpError(404, 'Nenhum pedido de amizade dessa pessoa.');
  await setPair(me, targetId, 'friend', 'friend');
  await pushRelationship(me, targetId);
  await pushRelationship(targetId, me);
  res.json(await relationshipOut(me, targetId));
});

/** Desfazer amizade, cancelar pedido enviado ou recusar pedido recebido. */
friendsRouter.delete('/me/relationships/:userId', async (req, res) => {
  const me = currentUserId(req);
  const targetId = param(req, 'userId');
  const mine = await relationshipOf(me, targetId);
  if (!mine) return void res.status(204).end();
  if (mine === 'blocked') {
    await q.run('DELETE FROM relationships WHERE user_id = $1 AND target_id = $2', me, targetId);
    await pushRelationship(me, targetId);
    return void res.status(204).end();
  }
  await q.run(
    `DELETE FROM relationships
      WHERE (user_id = $1 AND target_id = $2) OR (user_id = $2 AND target_id = $1 AND kind <> 'blocked')`,
    me,
    targetId,
  );
  await pushRelationship(me, targetId);
  await pushRelationship(targetId, me);
  res.status(204).end();
});

/**
 * Bloquear (D3): desfaz amizade e pedidos dos dois lados e impede pedidos e mensagens
 * diretas entre os dois. Só quem bloqueou sabe do bloqueio.
 */
friendsRouter.post('/me/relationships/:userId/block', async (req, res) => {
  const me = currentUserId(req);
  const targetId = param(req, 'userId');
  if (targetId === me) throw new HttpError(400, 'Você não pode bloquear a si mesmo.');
  if (!(await q.one('SELECT 1 FROM users WHERE id = $1', targetId))) throw new HttpError(404, 'Pessoa não encontrada');
  await tx(async (t) => {
    await t.run(
      `INSERT INTO relationships (user_id, target_id, kind, since) VALUES ($1, $2, 'blocked', $3)
       ON CONFLICT (user_id, target_id) DO UPDATE SET kind = 'blocked', since = EXCLUDED.since`,
      me,
      targetId,
      Date.now(),
    );
    await t.run(`DELETE FROM relationships WHERE user_id = $1 AND target_id = $2 AND kind <> 'blocked'`, targetId, me);
  });
  await pushRelationship(me, targetId);
  await pushRelationship(targetId, me);
  res.json(await relationshipOut(me, targetId));
});
