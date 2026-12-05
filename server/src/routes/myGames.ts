/**
 * Início › Meus games e "Chamar pra jogar".
 *
 * O convite é um aviso automático (type 'game_invite') na conversa a dois com cada amigo, como o
 * aviso de chamada: o conteúdo é um JSON com o jogo, a hora e o lugar (servidor e canal de voz,
 * opcionais) e a resposta. Responder troca o JSON e manda 'message:update' para os dois lados;
 * quem convidou também recebe 'game-invite:answer' (o aviso na tela).
 */
import { Router } from 'express';
import { z } from 'zod';
import { getChannelAccess } from '../channel-perms.js';
import { q } from '../db.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import { catalogInfo, cleanGameKey, collectGames, gameByKey, searchCatalog, sortGames } from '../myGames.js';
import { has, Perm, requireMember } from '../permissions.js';
import * as rt from '../realtime.js';
import { friendIds, relationshipOf } from '../relationships.js';
import { getChannel, getMessage, getServer, getUser, insertSystemMessage, mediaUrl, toPublicUser } from '../repo.js';
import { ensureDmChannel, reopenDm, requireCanDm } from './dms.js';

export const myGamesRouter = Router();

const keyFrom = (value: unknown) => {
  const key = cleanGameKey(value);
  if (!key) throw new HttpError(400, 'Jogo inválido.');
  return key;
};

/** Meus jogos, cada um com os amigos que também jogam (ids). */
myGamesRouter.get('/me/games', async (req, res) => {
  const me = currentUserId(req);
  const mine = [...((await collectGames([me], null, true)).get(me)?.values() ?? [])];
  const friends = await friendIds(me);
  const theirs = await collectGames(friends);
  const games = sortGames(mine).map((g) => {
    const players: string[] = [];
    const now: string[] = [];
    for (const [id, list] of theirs) {
      const f = list.get(g.key);
      if (!f) continue;
      players.push(id);
      if (f.playingNow) now.push(id);
    }
    return { ...g, friends: players, friendsNow: now };
  });
  res.json({ games });
});

/** Amigos que também jogam um jogo (para "Chamar pra jogar"). */
myGamesRouter.get('/me/games/players', async (req, res) => {
  const me = currentUserId(req);
  const key = keyFrom(req.query.key);
  const friends = await friendIds(me);
  const found = await collectGames(friends, key);
  const players = [...found].map(([userId, list]) => {
    const g = list.get(key)!;
    return { userId, totalMs: g.totalMs, lastPlayed: g.lastPlayed, playingNow: g.playingNow };
  });
  res.json({ players });
});

/** Busca no catálogo ("Adicionar jogo"). */
myGamesRouter.get('/games/catalog', async (req, res) => {
  const text = typeof req.query.q === 'string' ? req.query.q : '';
  res.json(await searchCatalog(text));
});

/** Põe um jogo do catálogo na minha lista (ou devolve um que eu tinha tirado). */
myGamesRouter.post('/me/games', async (req, res) => {
  const me = currentUserId(req);
  const key = keyFrom(req.body?.key);
  const info = (await catalogInfo([key])).get(key);
  // Jogo da Steam que não está no catálogo: vale se estiver na minha biblioteca.
  const steam = !info && key.startsWith('steam:')
    ? await q.one<{ name: string }>('SELECT name FROM steam_games WHERE user_id = $1 AND appid = $2', me, Number(key.slice(6)))
    : undefined;
  const name = info?.name ?? steam?.name;
  if (!name) throw new HttpError(404, 'Jogo não encontrado no catálogo.');
  const count = await q.one<{ n: string }>('SELECT count(*) AS n FROM user_games WHERE user_id = $1 AND NOT hidden', me);
  if (Number(count?.n ?? 0) >= 500) throw new HttpError(400, 'Sua lista chegou ao limite de 500 jogos.');
  await q.run(
    `INSERT INTO user_games (user_id, game_key, name, hidden, added_at) VALUES ($1, $2, $3, FALSE, $4)
     ON CONFLICT (user_id, game_key) DO UPDATE SET hidden = FALSE, name = EXCLUDED.name, added_at = EXCLUDED.added_at`,
    me,
    key,
    name,
    Date.now(),
  );
  const game = (await collectGames([me], key, true)).get(me)?.get(key);
  res.status(201).json(game ?? null);
});

/** Tira um jogo da minha lista (o detectado ou o da Steam não volta sozinho). */
myGamesRouter.delete('/me/games', async (req, res) => {
  const me = currentUserId(req);
  const key = keyFrom(req.query.key);
  const game = (await collectGames([me], key, true)).get(me)?.get(key);
  await q.run(
    `INSERT INTO user_games (user_id, game_key, name, hidden, added_at) VALUES ($1, $2, $3, TRUE, $4)
     ON CONFLICT (user_id, game_key) DO UPDATE SET hidden = TRUE`,
    me,
    key,
    game?.name ?? key,
    Date.now(),
  );
  res.status(204).end();
});

// ---------------------------------------------------------------------------
// Chamar pra jogar
// ---------------------------------------------------------------------------

export type InviteStatus = 'pending' | 'accepted' | 'declined' | 'canceled';

export interface InviteData {
  game: { key: string; name: string; icon: string | null; color: string | null; appid: number | null };
  /** dia e hora combinados (ms); null = agora / sem hora */
  at: number | null;
  place: { serverId: string; serverName: string; serverIcon: string | null; channelId: string | null; channelName: string | null } | null;
  status: InviteStatus;
  answeredAt: number | null;
}

export function readInvite(content: string): InviteData | null {
  try {
    const d = JSON.parse(content) as InviteData;
    return d && typeof d === 'object' && d.game?.name ? d : null;
  } catch {
    return null;
  }
}

/** Até 40 convites (pessoas) a cada 10 min por conta: chamar não pode virar spam. */
const INVITE_WINDOW_MS = 10 * 60_000;
const INVITE_MAX = 40;
const recentInvites = new Map<string, number[]>();
function inviteBudget(userId: string, wanted: number) {
  const now = Date.now();
  const recent = (recentInvites.get(userId) ?? []).filter((t) => now - t < INVITE_WINDOW_MS);
  if (recent.length + wanted > INVITE_MAX) {
    throw new HttpError(429, 'Você mandou muitos convites agora há pouco. Espere alguns minutos.');
  }
  recentInvites.set(userId, [...recent, ...Array<number>(wanted).fill(now)]);
}

const inviteSchema = z.object({
  key: z.string().min(1).max(100),
  userIds: z.array(z.string().min(1).max(64)).min(1, 'Escolha pelo menos um amigo.').max(25, 'Chame até 25 amigos de uma vez.'),
  at: z.number().int().positive().nullable().optional(),
  serverId: z.string().min(1).max(64).nullable().optional(),
  channelId: z.string().min(1).max(64).nullable().optional(),
});

myGamesRouter.post('/me/game-invites', async (req, res) => {
  const me = currentUserId(req);
  const body = parse(inviteSchema, req.body);
  const key = keyFrom(body.key);
  const game = await gameByKey(me, key);
  if (!game) throw new HttpError(404, 'Jogo não encontrado.');

  const now = Date.now();
  const at = body.at ?? null;
  if (at !== null && at < now - 5 * 60_000) throw new HttpError(400, 'Esse horário já passou. Escolha outro.');
  if (at !== null && at > now + 60 * 86_400_000) throw new HttpError(400, 'Marque para no máximo daqui a 60 dias.');

  let place: InviteData['place'] = null;
  if (body.serverId) {
    await requireMember(body.serverId, me);
    const server = (await getServer(body.serverId))!;
    let channel: { id: string; name: string } | null = null;
    if (body.channelId) {
      const c = await getChannel(body.channelId);
      const access = c?.server_id === body.serverId ? await getChannelAccess(body.serverId, c.id, me) : null;
      if (!c || c.type !== 'voice' || !has(access, Perm.VIEW_CHANNEL)) throw new HttpError(404, 'Canal de voz não encontrado.');
      channel = { id: c.id, name: c.name };
    }
    place = { serverId: server.id, serverName: server.name, serverIcon: mediaUrl(server.icon_id), channelId: channel?.id ?? null, channelName: channel?.name ?? null };
  } else if (body.channelId) {
    throw new HttpError(400, 'Escolha o servidor do canal.');
  }

  const ids = [...new Set(body.userIds)].filter((id) => id !== me);
  if (!ids.length) throw new HttpError(400, 'Escolha pelo menos um amigo.');
  inviteBudget(me, ids.length);

  const data: InviteData = {
    game: { key, name: game.name, icon: game.icon, color: game.color, appid: key.startsWith('steam:') ? Number(key.slice(6)) : null },
    at,
    place,
    status: 'pending',
    answeredAt: null,
  };
  const sent: { userId: string; channelId: string; messageId: number }[] = [];
  const failed: { userId: string; error: string }[] = [];
  for (const userId of ids) {
    try {
      if (!(await getUser(userId)) || (await relationshipOf(me, userId)) !== 'friend') {
        throw new HttpError(403, 'Só dá para chamar amigos.');
      }
      await requireCanDm(me, userId);
      const channelId = await ensureDmChannel(me, userId);
      const messageId = await insertSystemMessage(channelId, me, 'game_invite', JSON.stringify(data));
      // O próprio convite já conta como lido para quem mandou.
      await q.run(
        `INSERT INTO read_states (user_id, channel_id, last_read_id) VALUES ($1, $2, $3)
         ON CONFLICT (user_id, channel_id) DO UPDATE SET last_read_id = GREATEST(read_states.last_read_id, EXCLUDED.last_read_id)`,
        me,
        channelId,
        messageId,
      );
      await reopenDm(channelId);
      const m = await getMessage(messageId);
      if (m) await rt.emitToChannel(null, channelId, 'message:new', m);
      sent.push({ userId, channelId, messageId });
    } catch (err) {
      failed.push({ userId, error: err instanceof HttpError ? err.message : 'Não foi possível chamar.' });
      if (!(err instanceof HttpError)) console.error('[chamar pra jogar]', err);
    }
  }
  if (!sent.length) throw new HttpError(failed.length === 1 ? 403 : 400, failed[0]?.error ?? 'Não foi possível chamar ninguém.');
  res.status(201).json({ sent, failed });
});

/** Responder (aceitar/recusar, quem foi chamado) ou cancelar (quem chamou), enquanto está pendente. */
myGamesRouter.post('/messages/:id/game-invite', async (req, res) => {
  const me = currentUserId(req);
  const { answer } = parse(z.object({ answer: z.enum(['accepted', 'declined', 'canceled']) }), req.body);
  const id = Number(param(req, 'id'));
  const message = await getMessage(id);
  const inDm = message?.type === 'game_invite'
    ? await q.one('SELECT 1 FROM dm_participants WHERE channel_id = $1 AND user_id = $2', message.channelId, me)
    : null;
  if (!message || !inDm) throw new HttpError(404, 'Convite não encontrado.');
  const data = readInvite(message.content);
  if (!data) throw new HttpError(400, 'Convite inválido.');
  const mine = message.author.id === me;
  if (answer === 'canceled' && !mine) throw new HttpError(403, 'Só quem chamou pode cancelar o convite.');
  if (answer !== 'canceled' && mine) throw new HttpError(403, 'Quem responde é o amigo que você chamou.');
  if (data.status !== 'pending') throw new HttpError(409, 'Este convite já foi respondido.');

  const next: InviteData = { ...data, status: answer, answeredAt: Date.now() };
  // Só troca se ainda estiver pendente (dois cliques ao mesmo tempo não respondem duas vezes).
  const changed = await q.run(
    `UPDATE messages SET content = $2 WHERE id = $1 AND type = 'game_invite' AND content = $3`,
    id,
    JSON.stringify(next),
    message.content,
  );
  if (!changed) throw new HttpError(409, 'Este convite já foi respondido.');
  const updated = (await getMessage(id))!;
  await rt.emitToChannel(null, message.channelId, 'message:update', updated);
  if (!mine) {
    const who = await getUser(me);
    if (who) {
      rt.emitToUser(message.author.id, 'game-invite:answer', {
        messageId: id,
        channelId: message.channelId,
        status: answer,
        game: data.game.name,
        user: toPublicUser(who),
      });
    }
  }
  res.json(updated);
});
