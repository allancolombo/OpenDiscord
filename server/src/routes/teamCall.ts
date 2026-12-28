/** "Chamar pro time" (teamCall.ts): quem dá para chamar, mandar o cartão, entrar, sair e encerrar. */
import { Router } from 'express';
import { z } from 'zod';
import { isBot } from '../bots.js';
import { canView, getChannelAccess, loadSnapshot } from '../channel-perms.js';
import { q, tx } from '../db.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import { cleanGameKey, collectGames, sameGameKeys, sortGames, type MyGame } from '../myGames.js';
import { has, Perm } from '../permissions.js';
import * as rt from '../realtime.js';
import { getChannel, getMessage, getUser, toPublicUser } from '../repo.js';
import { applyTeamAction, readTeamCall, TEAM_SLOTS_MAX, type TeamCall } from '../teamCall.js';
import { rateLimit, requireNotDeals, requireTextChannel, slowmode } from './messages.js';

export const teamCallRouter = Router();

/** O mesmo limite das menções numa mensagem comum. */
const MAX_CALLED = 50;
/** Uma chamada por pessoa em cada servidor, para não virar spam de menções. */
const COOLDOWN_MS = 3 * 60_000;
const MAX_GAMES = 60;

const lastCall = new Map<string, number>();
const cooldownKey = (userId: string, serverId: string) => `${userId}:${serverId}`;
const waitFor = (key: string) => Math.max(0, (lastCall.get(key) ?? 0) + COOLDOWN_MS - Date.now());

interface Person {
  userId: string;
  status: 'online' | 'idle';
  /** jogando este jogo agora */
  playingNow: boolean;
  /** jogando outro jogo agora */
  other: string | null;
  /** já está na mesma chamada de voz que eu */
  withYou: boolean;
}

async function requireTeamChannel(channelId: string, me: string) {
  const { channel, access } = await requireTextChannel(channelId, me);
  if (!channel.server_id) throw new HttpError(400, 'Só dá para chamar pro time num servidor.');
  requireNotDeals(channel);
  if (!has(access, Perm.SEND_MESSAGES)) throw new HttpError(403, 'Você não tem permissão para enviar mensagens aqui.');
  return { channel, access, serverId: channel.server_id };
}

const voiceOf = (serverId: string, userId: string) =>
  Object.entries(rt.voiceStates(serverId)).find(([, list]) => list.some((p) => p.userId === userId))?.[0] ?? null;

/** Quem tem o jogo, está com o app aberto (menos em Não perturbe) e vê o canal. */
async function available(serverId: string, channelId: string, me: string, game: Pick<MyGame, 'key' | 'name'>): Promise<Person[]> {
  const members = await q.all<{ user_id: string }>(
    `SELECT mb.user_id FROM members mb
      WHERE mb.server_id = $1 AND mb.user_id <> $2
        AND NOT EXISTS (SELECT 1 FROM relationships r WHERE r.kind = 'blocked'
              AND ((r.user_id = $2 AND r.target_id = mb.user_id) OR (r.user_id = mb.user_id AND r.target_id = $2)))`,
    serverId,
    me,
  );
  const here = members.map((m) => m.user_id).filter((id) => !isBot(id) && ['online', 'idle'].includes(rt.presenceOf(id)));
  if (!here.length) return [];
  const snap = await loadSnapshot(serverId, here);
  if (!snap) return [];
  const ids = here.filter((id) => canView(snap, id, channelId));

  // O mesmo jogo pode ter mais de uma entrada no catálogo (Steam e outra loja).
  const playing = new Map<string, boolean>();
  for (const key of await sameGameKeys(game)) {
    for (const [id, list] of await collectGames(ids, key)) {
      const g = list.get(key);
      if (g) playing.set(id, !!playing.get(id) || g.playingNow);
    }
  }
  const myVoice = voiceOf(serverId, me);
  const inMyVoice = new Set(myVoice ? rt.voiceStates(serverId)[myVoice]!.map((p) => p.userId) : []);
  return [...playing].map(([userId, now]) => {
    const activity = rt.activityOf(userId)?.name ?? null;
    const playingNow = now || activity?.toLowerCase() === game.name.toLowerCase();
    return {
      userId,
      status: rt.presenceOf(userId) as Person['status'],
      playingNow,
      other: playingNow ? null : activity,
      withYou: inMyVoice.has(userId),
    };
  });
}

const view = (g: MyGame) => ({ key: g.key, name: g.name, icon: g.icon, color: g.color, appid: g.appid, playingNow: g.playingNow });

/** Meus jogos (o que estou jogando vem primeiro) e quem dá para chamar para o escolhido. */
teamCallRouter.get('/channels/:id/team-call', async (req, res) => {
  const me = currentUserId(req);
  const { channel, serverId } = await requireTeamChannel(param(req, 'id'), me);
  const mine = sortGames([...((await collectGames([me], null, true)).get(me)?.values() ?? [])]);
  const wanted = cleanGameKey(req.query.key);
  const game = wanted ? mine.find((g) => g.key === wanted) : mine.find((g) => g.playingNow);
  res.json({
    games: mine.slice(0, MAX_GAMES).map(view),
    game: game ? view(game) : null,
    people: game ? await available(serverId, channel.id, me, game) : [],
    voiceChannelId: voiceOf(serverId, me),
    retryAfter: waitFor(cooldownKey(me, serverId)),
  });
});

const callSchema = z.object({
  key: z.string().min(1).max(100),
  userIds: z.array(z.string().min(1).max(64)).min(1, 'Escolha pelo menos uma pessoa.').max(MAX_CALLED, `No máximo ${MAX_CALLED} pessoas por vez.`),
  slots: z.number().int().min(1).max(TEAM_SLOTS_MAX).nullable(),
  voiceChannelId: z.string().max(64).nullable(),
});

teamCallRouter.post('/channels/:id/team-call', async (req, res) => {
  const me = currentUserId(req);
  const { channel, access, serverId } = await requireTeamChannel(param(req, 'id'), me);
  const body = parse(callSchema, req.body);
  const key = cleanGameKey(body.key);
  const game = key ? (await collectGames([me], key, true)).get(me)?.get(key) : null;
  if (!game) throw new HttpError(400, 'Esse jogo não está na sua lista. Adicione em Início › Meus games.');
  if (body.voiceChannelId) {
    const voice = await getChannel(body.voiceChannelId);
    const seen = voice?.server_id === serverId && voice.type === 'voice' ? await getChannelAccess(serverId, voice.id, me) : null;
    if (!has(seen, Perm.VIEW_CHANNEL)) throw new HttpError(400, 'Canal de voz inválido.');
  }
  // A lista é conferida de novo aqui: alguém pode ter saído ou entrado em Não perturbe.
  const ok = new Set((await available(serverId, channel.id, me, game)).map((p) => p.userId));
  const called = [...new Set(body.userIds)].filter((id) => ok.has(id));
  if (!called.length) throw new HttpError(409, 'Essas pessoas não estão mais disponíveis. Veja a lista de novo.');

  const cool = cooldownKey(me, serverId);
  const wait = waitFor(cool);
  if (wait) throw new HttpError(429, `Você chamou agora há pouco. Espere ${Math.ceil(wait / 1000)} s para chamar de novo.`, { retryAfter: wait });
  const before = lastCall.get(cool) ?? 0;
  // Marca antes de gravar: dois cliques ao mesmo tempo não viram duas chamadas.
  lastCall.set(cool, Date.now());
  try {
    rateLimit(me, channel.id);
    await slowmode(channel, access, me);
    const now = Date.now();
    const data: TeamCall = {
      game: { key: game.key, name: game.name, icon: game.icon, color: game.color, appid: game.appid },
      slots: body.slots,
      voiceChannelId: body.voiceChannelId,
      called,
      joined: [],
      closed: false,
      at: now,
    };
    const id = await tx(async (t) => {
      const row = await t.one<{ id: string }>(
        `INSERT INTO messages (channel_id, author_id, content, created_at, reply_mention, type, mention_users)
         VALUES ($1, $2, $3, $4, FALSE, 'team_call', $5) RETURNING id`,
        channel.id,
        me,
        JSON.stringify(data),
        now,
        called,
      );
      // O próprio cartão já conta como lido para quem chamou.
      await t.run(
        `INSERT INTO read_states (user_id, channel_id, last_read_id) VALUES ($1, $2, $3)
         ON CONFLICT (user_id, channel_id) DO UPDATE SET last_read_id = GREATEST(read_states.last_read_id, EXCLUDED.last_read_id)`,
        me,
        channel.id,
        row!.id,
      );
      return Number(row!.id);
    });
    const message = (await getMessage(id))!;
    await rt.emitToChannel(serverId, channel.id, 'message:new', message);
    res.status(201).json(message);
  } catch (err) {
    lastCall.set(cool, before);
    throw err;
  }
});

/** Entrar no time, sair (quem vê o canal) ou encerrar (quem chamou ou quem cuida das mensagens). */
teamCallRouter.post('/messages/:id/team-call', async (req, res) => {
  const me = currentUserId(req);
  const { action } = parse(z.object({ action: z.enum(['join', 'leave', 'close']) }), req.body);
  const id = Number(param(req, 'id'));
  const message = Number.isSafeInteger(id) && id > 0 ? await getMessage(id) : null;
  const access = message?.type === 'team_call' ? await getChannelAccess(message.serverId, message.channelId, me) : null;
  if (!message || !has(access, Perm.VIEW_CHANNEL)) throw new HttpError(404, 'Chamada não encontrada.');
  if (isBot(me)) throw new HttpError(403, 'Bots não entram em times.');
  if (action === 'close' && message.author.id !== me && !has(access, Perm.MANAGE_MESSAGES)) {
    throw new HttpError(403, 'Só quem chamou pode encerrar.');
  }
  rateLimit(me, message.channelId);

  // Trava a linha: duas pessoas na última vaga não entram as duas.
  const next = await tx(async (t) => {
    const row = await t.one<{ content: string }>(`SELECT content FROM messages WHERE id = $1 AND type = 'team_call' FOR UPDATE`, id);
    const call = row ? readTeamCall(row.content) : null;
    if (!call) throw new HttpError(404, 'Chamada não encontrada.');
    const out = applyTeamAction(call, action, me, message.author.id, Date.now());
    if (out && 'error' in out) throw new HttpError(409, out.error);
    if (out) await t.run('UPDATE messages SET content = $2 WHERE id = $1', id, JSON.stringify(out));
    return out;
  });
  const updated = (await getMessage(id))!;
  if (next) await rt.emitToChannel(message.serverId, message.channelId, 'message:update', updated);
  if (next && action === 'join') {
    const who = await getUser(me);
    if (who) {
      rt.emitToUser(message.author.id, 'team-call:join', {
        serverId: message.serverId,
        channelId: message.channelId,
        game: next.game.name,
        user: toPublicUser(who),
        left: next.slots === null ? null : next.slots - next.joined.length,
      });
    }
  }
  res.json(updated);
});
