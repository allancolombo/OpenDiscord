/**
 * Convite direto para um servidor: quem pode convidar escolhe um amigo ou digita um @usuário.
 *
 * O convite é um aviso automático (type 'server_invite') na conversa a dois, como o "Chamar pra jogar":
 * o conteúdo é um JSON com o servidor e a resposta. A tabela server_invites é quem manda (um pendente
 * por pessoa, limites e a lista de pendentes para o pop-up); o JSON só acompanha para o cartão.
 * A pessoa só entra no servidor quando aceita.
 */
import { Router } from 'express';
import { z } from 'zod';
import { q, tx } from '../db.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import { getAccess, has, Perm, requirePerm } from '../permissions.js';
import * as rt from '../realtime.js';
import { getMessage, getServer, getUser, insertSystemMessage, mediaUrl, toPublicUser, toServer, type UserRow } from '../repo.js';
import { applyMessageRequests, dmOut, ensureDmChannel, reopenDm, requireCanDm } from './dms.js';
import { announceJoin, insertMember } from './servers.js';

export const serverInvitesRouter = Router();

/** 'expired': o servidor sumiu ou quem convidou não pode mais convidar. */
export type ServerInviteStatus = 'pending' | 'accepted' | 'declined' | 'canceled' | 'expired';

export interface ServerInviteData {
  server: { id: string; name: string; icon: string | null };
  status: ServerInviteStatus;
  answeredAt: number | null;
}

function readData(content: string): ServerInviteData | null {
  try {
    const d = JSON.parse(content) as ServerInviteData;
    return d?.server?.id ? d : null;
  } catch {
    return null;
  }
}

const DAY_MS = 24 * 3600_000;
/** Convites da mesma pessoa, para a mesma pessoa e servidor, em 24 h (cancelar e mandar de novo também conta). */
const MAX_PER_PAIR = 3;
/** Convites por conta a cada 10 min. */
const WINDOW_MS = 10 * 60_000;
const MAX_PER_WINDOW = 30;

const NOT_FOUND = 'Não achamos ninguém com esse nome de usuário. Confira maiúsculas e acentos.';

/** Quem já recebeu um convite meu para este servidor e ainda não respondeu. */
serverInvitesRouter.get('/servers/:id/direct-invites', async (req, res) => {
  const serverId = param(req, 'id');
  const me = currentUserId(req);
  await requirePerm(serverId, me, Perm.CREATE_INVITE, 'convidar pessoas');
  const rows = await q.all<{ to_id: string }>(
    `SELECT to_id FROM server_invites WHERE server_id = $1 AND from_id = $2 AND status = 'pending' AND message_id IS NOT NULL`,
    serverId,
    me,
  );
  res.json(rows.map((r) => r.to_id));
});

serverInvitesRouter.post('/servers/:id/direct-invites', async (req, res) => {
  const serverId = param(req, 'id');
  const me = currentUserId(req);
  await requirePerm(serverId, me, Perm.CREATE_INVITE, 'convidar pessoas');
  const body = parse(
    z
      .object({ userId: z.string().min(1).max(64).optional(), username: z.string().trim().min(1).max(64).optional() })
      .refine((b) => !!b.userId !== !!b.username, 'Escolha um amigo ou digite o @usuário.'),
    req.body,
  );
  const target = body.userId
    ? await getUser(body.userId)
    : await q.one<UserRow>('SELECT * FROM users WHERE lower(username) = lower($1)', body.username!.replace(/^@/, ''));
  if (!target || target.deleted_at || target.disabled_at) throw new HttpError(404, NOT_FOUND);
  if (target.id === me) throw new HttpError(400, 'Você já está neste servidor.');
  // Bloqueio, bots e privacidade; um desconhecido só recebe se aceita pedidos de amizade de quem convida.
  await requireCanDm(me, target.id, { invite: true });

  if (await q.one('SELECT 1 FROM members WHERE server_id = $1 AND user_id = $2', serverId, target.id)) {
    throw new HttpError(409, `${target.display_name} já está neste servidor.`);
  }
  if (await q.one('SELECT 1 FROM bans WHERE server_id = $1 AND user_id = $2', serverId, target.id)) {
    throw new HttpError(403, 'Não dá para convidar essa pessoa para este servidor.');
  }

  const server = (await getServer(serverId))!;
  const now = Date.now();
  // Reserva o convite antes de escrever na conversa: a trava segura dois cliques ao mesmo tempo.
  const inviteId = await tx(async (t) => {
    await t.run('SELECT pg_advisory_xact_lock(hashtext($1))', `server-invite:${me}`);
    const s = (await t.one<{ pending: boolean; declined: boolean; pair: number; recent: number }>(
      `SELECT COALESCE(bool_or(server_id = $2 AND to_id = $3 AND status = 'pending' AND message_id IS NOT NULL), FALSE) AS pending,
              COALESCE(bool_or(server_id = $2 AND to_id = $3 AND status = 'declined' AND answered_at > $4), FALSE) AS declined,
              COUNT(*) FILTER (WHERE server_id = $2 AND to_id = $3 AND created_at > $4)::int AS pair,
              COUNT(*) FILTER (WHERE created_at > $5)::int AS recent
         FROM server_invites WHERE from_id = $1`,
      me,
      serverId,
      target.id,
      now - DAY_MS,
      now - WINDOW_MS,
    ))!;
    if (s.pending) throw new HttpError(409, `${target.display_name} já tem um convite seu esperando resposta.`);
    if (s.declined) throw new HttpError(403, `${target.display_name} recusou o convite há pouco. Tente de novo amanhã.`);
    if (s.pair >= MAX_PER_PAIR) throw new HttpError(429, 'Você já convidou essa pessoa várias vezes hoje. Tente de novo amanhã.');
    if (s.recent >= MAX_PER_WINDOW) throw new HttpError(429, 'Você mandou muitos convites agora há pouco. Espere alguns minutos.');
    const row = await t.one<{ id: number }>(
      `INSERT INTO server_invites (server_id, from_id, to_id, status, created_at) VALUES ($1, $2, $3, 'pending', $4) RETURNING id`,
      serverId,
      me,
      target.id,
      now,
    );
    return row!.id;
  });

  let messageId: number;
  let channelId: string;
  try {
    channelId = await ensureDmChannel(me, target.id);
    // D6: de um desconhecido, a conversa entra em "Solicitações".
    await applyMessageRequests(channelId, me);
    const data: ServerInviteData = {
      server: { id: server.id, name: server.name, icon: mediaUrl(server.icon_id) },
      status: 'pending',
      answeredAt: null,
    };
    messageId = await insertSystemMessage(channelId, me, 'server_invite', JSON.stringify(data));
    await q.run('UPDATE server_invites SET message_id = $2 WHERE id = $1', inviteId, messageId);
  } catch (err) {
    await q.run('DELETE FROM server_invites WHERE id = $1', inviteId);
    throw err;
  }
  // O próprio convite já conta como lido para quem mandou.
  await q.run(
    `INSERT INTO read_states (user_id, channel_id, last_read_id) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, channel_id) DO UPDATE SET last_read_id = GREATEST(read_states.last_read_id, EXCLUDED.last_read_id)`,
    me,
    channelId,
    messageId,
  );
  await reopenDm(channelId);
  const message = await getMessage(messageId);
  if (message) await rt.emitToChannel(null, channelId, 'message:new', message);
  res.status(201).json({ user: toPublicUser(target), channelId, messageId });
});

/** Convites que esperam a minha resposta (o pop-up de quem estava fora quando o convite chegou). */
serverInvitesRouter.get('/me/server-invites', async (req, res) => {
  const me = currentUserId(req);
  const rows = await q.all<{ message_id: number }>(
    `SELECT i.message_id FROM server_invites i
      WHERE i.to_id = $1 AND i.status = 'pending' AND i.message_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM members m WHERE m.server_id = i.server_id AND m.user_id = $1)
        AND NOT EXISTS (SELECT 1 FROM relationships r WHERE r.user_id = $1 AND r.target_id = i.from_id AND r.kind = 'blocked')
      ORDER BY i.id DESC LIMIT 20`,
    me,
  );
  res.json((await Promise.all(rows.map((r) => getMessage(r.message_id)))).filter(Boolean));
});

/** Aceitar ou recusar (quem recebeu) ou cancelar (quem mandou), enquanto está pendente. */
serverInvitesRouter.post('/messages/:id/server-invite', async (req, res) => {
  const me = currentUserId(req);
  const { answer } = parse(z.object({ answer: z.enum(['accepted', 'declined', 'canceled']) }), req.body);
  const id = Number(param(req, 'id'));
  const message = Number.isSafeInteger(id) && id > 0 ? await getMessage(id) : null;
  const inDm = message?.type === 'server_invite'
    ? await q.one('SELECT 1 FROM dm_participants WHERE channel_id = $1 AND user_id = $2', message.channelId, me)
    : null;
  const data = message && inDm ? readData(message.content) : null;
  if (!message || !data) throw new HttpError(404, 'Convite não encontrado.');
  const fromId = message.author.id;
  const mine = fromId === me;
  if (answer === 'canceled' && !mine) throw new HttpError(403, 'Só quem convidou pode cancelar o convite.');
  if (answer !== 'canceled' && mine) throw new HttpError(403, 'Quem responde é a pessoa que você convidou.');
  if (data.status !== 'pending') throw new HttpError(409, 'Este convite já foi respondido.');

  const server = await getServer(data.server.id);
  let status: ServerInviteStatus = answer;
  if (answer === 'accepted') {
    if (server && (await q.one('SELECT 1 FROM bans WHERE server_id = $1 AND user_id = $2', server.id, me))) {
      throw new HttpError(403, 'Você foi banido deste servidor.');
    }
    // Vale enquanto quem convidou ainda pode convidar.
    if (!server || !has(await getAccess(server.id, fromId), Perm.CREATE_INVITE)) status = 'expired';
  }

  const now = Date.now();
  // A resposta e a entrada no servidor vão juntas; dois cliques ao mesmo tempo não respondem duas vezes.
  const joined = await tx(async (t) => {
    const changed = await t.run(
      `UPDATE messages SET content = $2 WHERE id = $1 AND type = 'server_invite' AND content = $3`,
      id,
      JSON.stringify({ ...data, status, answeredAt: now } satisfies ServerInviteData),
      message.content,
    );
    if (!changed) throw new HttpError(409, 'Este convite já foi respondido.');
    await t.run('UPDATE server_invites SET status = $2, answered_at = $3 WHERE message_id = $1', id, status, now);
    return status === 'accepted' ? insertMember(t, server!.id, me, now, false) : false;
  });

  const updated = (await getMessage(id))!;
  await rt.emitToChannel(null, message.channelId, 'message:update', updated);
  if (status === 'expired') throw new HttpError(410, 'Este convite não vale mais.');
  const who = await getUser(me);
  if (joined) await announceJoin(server!, me, now, `@${message.author.username}`);
  if (status === 'accepted') {
    // Aceitar o convite também aceita a conversa, se ela estava em "Solicitações".
    const accepted = await q.run(
      'UPDATE dm_participants SET request = FALSE, open = TRUE WHERE channel_id = $1 AND user_id = $2 AND request IS TRUE',
      message.channelId,
      me,
    );
    const dm = accepted ? await dmOut(me, message.channelId) : null;
    if (dm) rt.emitToUser(me, 'dm:open', dm);
  }
  if (!mine && who) {
    rt.emitToUser(fromId, 'server-invite:answer', { status, server: data.server.name, user: toPublicUser(who) });
  }
  res.json({ message: updated, server: status === 'accepted' ? toServer(server!) : null });
});
