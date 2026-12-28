/**
 * Mensagens diretas (D1): conversa privada entre duas pessoas, fora de servidores.
 * É um canal do tipo 'dm' sem servidor; mensagens, anexos, reações e lidas usam as
 * rotas de sempre. Aqui ficam só abrir, listar e fechar a conversa.
 */
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { isBot, isOfficial } from '../bots.js';
import { q, tx } from '../db.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import * as rt from '../realtime.js';
import { canSendFriendRequest, privacyOf, privacyOut, relationshipOf } from '../relationships.js';
import { getMessage, getUser, insertSystemMessage, mediaUrl, toPublicUser, type UserRow, type ChannelRow } from '../repo.js';
import { deleteMedia, storeImage } from '../media.js';
import { rawImage } from './profile.js';

export const dmsRouter = Router();

interface DmRow {
  channel_id: string;
  created: string;
  dm_group: boolean;
  group_name: string;
  icon_id: string | null;
  dm_owner_id: string | null;
  last_message_id: string | null;
  last_message_at: string | null;
  request: boolean | null;
}

const DM_SELECT = `
  SELECT c.id AS channel_id, c.created_at AS created, c.dm_group, c.name AS group_name, c.icon_id, c.dm_owner_id, me.request,
         (SELECT max(id) FROM messages x WHERE x.channel_id = c.id) AS last_message_id,
         (SELECT max(created_at) FROM messages x WHERE x.channel_id = c.id) AS last_message_at
    FROM dm_participants me
    JOIN channels c ON c.id = me.channel_id
   WHERE me.user_id = $1`;

/** Participantes de cada conversa, na ordem em que entraram. */
async function participantsOf(channelIds: string[]) {
  const rows = await q.all<UserRow & { channel_id: string }>(
    `SELECT p.channel_id, u.* FROM dm_participants p JOIN users u ON u.id = p.user_id
      WHERE p.channel_id = ANY($1::text[]) ORDER BY p.joined_at, u.username`,
    channelIds,
  );
  const by = new Map<string, (UserRow & { channel_id: string })[]>();
  for (const r of rows) by.set(r.channel_id, [...(by.get(r.channel_id) ?? []), r]);
  return by;
}

const live = (u: UserRow) => ({
  ...toPublicUser(u),
  // O Concord não tem conexão própria, mas está sempre por aqui.
  ...(isOfficial(u.id) ? { online: true, status: 'online' as const } : { online: rt.isOnline(u.id), status: rt.presenceOf(u.id) }),
});

async function toDms(me: string, rows: DmRow[]) {
  const people = await participantsOf(rows.map((r) => r.channel_id));
  return rows.map((r) => {
    const all = people.get(r.channel_id) ?? [];
    const others = all.filter((u) => u.id !== me);
    // Num grupo em que só sobrou eu, o "destinatário" sou eu mesmo (só para exibir).
    const recipient = others[0] ?? all[0]!;
    return {
      id: r.channel_id,
      recipient: live(recipient),
      lastMessageId: Number(r.last_message_id ?? 0),
      /** para ordenar a lista: a mensagem mais recente, ou quando a conversa foi aberta */
      lastActivityAt: Number(r.last_message_at ?? r.created),
      /** D6: solicitação de mensagem esperando eu aceitar */
      request: r.request === true,
      group: r.dm_group
        ? {
            name: r.group_name || null,
            iconUrl: mediaUrl(r.icon_id),
            ownerId: r.dm_owner_id,
            recipients: others.map(live),
          }
        : null,
    };
  });
}

export async function dmOut(userId: string, channelId: string) {
  const row = await q.one<DmRow>(`${DM_SELECT} AND c.id = $2`, userId, channelId);
  return row ? (await toDms(userId, [row]))[0]! : null;
}

/** Conversas abertas, da mais recente para a mais antiga. */
dmsRouter.get('/me/dms', async (req, res) => {
  const me = currentUserId(req);
  const rows = await q.all<DmRow>(`${DM_SELECT} AND me.open`, me);
  res.json((await toDms(me, rows)).sort((a, b) => b.lastActivityAt - a.lastActivityAt));
});

/**
 * Pode mandar mensagem direta: amigos ou quem divide um servidor (sem bloqueio de nenhum lado).
 * `invite` (convite para um servidor): vale também para quem aceita pedido de amizade de `me`.
 */
async function requireCanDm(me: string, other: string, { invite = false } = {}) {
  // A5: conta excluída ou desativada não recebe mensagens.
  const gone = await q.one<{ deleted_at: string | null; disabled_at: string | null }>(
    'SELECT deleted_at, disabled_at FROM users WHERE id = $1',
    other,
  );
  if (gone?.deleted_at || gone?.disabled_at) throw new HttpError(403, 'Esta conta não está mais ativa.');
  if (isOfficial(other)) throw new HttpError(403, 'Esta conversa é só para avisos do Concord.');
  // B2: bots conversam só nos canais dos servidores.
  if (isBot(other) || isBot(me)) throw new HttpError(403, 'Bots não recebem mensagens diretas.');
  const [mine, theirs] = await Promise.all([relationshipOf(me, other), relationshipOf(other, me)]);
  if (mine === 'blocked') throw new HttpError(403, 'Você bloqueou esta pessoa. Desbloqueie para conversar.');
  if (theirs === 'blocked') throw new HttpError(403, 'Não foi possível mandar mensagem para esta pessoa.');
  if (mine === 'friend') return;
  if ((await privacyOf(other)).dm_policy === 'friends') {
    throw new HttpError(403, 'Essa pessoa só recebe mensagens diretas de amigos.');
  }
  const shared = await q.one(
    `SELECT 1 FROM members a JOIN members b ON b.server_id = a.server_id WHERE a.user_id = $1 AND b.user_id = $2 LIMIT 1`,
    me,
    other,
  );
  if (shared) return;
  if (invite) {
    if (await canSendFriendRequest(me, other)) return;
    throw new HttpError(403, 'Essa pessoa só recebe convites de amigos. Mande o link do servidor para ela.');
  }
  throw new HttpError(403, 'Vocês precisam ser amigos ou estar num mesmo servidor para conversar.');
}

/** Chamadas em andamento nas minhas conversas (D5), no mesmo formato dos canais de voz. */
dmsRouter.get('/me/dms/voice', async (req, res) => {
  const mine = await q.all<{ channel_id: string }>('SELECT channel_id FROM dm_participants WHERE user_id = $1', currentUserId(req));
  res.json(rt.voiceStates(rt.DM_VOICE, new Set(mine.map((r) => r.channel_id))));
});

/** Abre (ou reabre) a conversa com uma pessoa. */
dmsRouter.post('/me/dms', async (req, res) => {
  const me = currentUserId(req);
  const { userId } = parse(z.object({ userId: z.string().min(1).max(64) }), req.body);
  if (userId === me) throw new HttpError(400, 'Você não pode abrir uma conversa consigo mesmo.');
  if (!(await getUser(userId))) throw new HttpError(404, 'Pessoa não encontrada');
  await requireCanDm(me, userId);
  const channelId = await ensureDmChannel(me, userId);
  const dm = (await dmOut(me, channelId))!;
  rt.emitToUser(me, 'dm:open', dm);
  res.status(201).json(dm);
});

/**
 * Acha (ou cria) a conversa a dois e deixa aberta na lista de quem pediu. Quem recebe só passa a ver
 * na primeira mensagem (reopenDm). Não confere se pode conversar: chame requireCanDm antes.
 */
export async function ensureDmChannel(me: string, userId: string): Promise<string> {
  const key = [me, userId].sort().join(':');
  let channelId = (await q.one<{ id: string }>('SELECT id FROM channels WHERE dm_key = $1', key))?.id;
  if (!channelId) {
    const id = randomUUID();
    await tx(async (t) => {
      await t.run(
        `INSERT INTO channels (id, server_id, name, type, position, created_at, dm_key)
         VALUES ($1, NULL, '', 'dm', 0, $2, $3) ON CONFLICT (dm_key) DO NOTHING`,
        id,
        Date.now(),
        key,
      );
      const existing = await t.one<{ id: string }>('SELECT id FROM channels WHERE dm_key = $1', key);
      channelId = existing!.id;
      // Só quem abriu vê a conversa na lista até a primeira mensagem.
      await t.run(
        `INSERT INTO dm_participants (channel_id, user_id, open) VALUES ($1, $2, TRUE), ($1, $3, FALSE) ON CONFLICT DO NOTHING`,
        channelId,
        me,
        userId,
      );
    });
  } else {
    await q.run('UPDATE dm_participants SET open = TRUE WHERE channel_id = $1 AND user_id = $2', channelId, me);
  }
  return channelId!;
}

/** Fecha a conversa na lista (o histórico continua; volta com a próxima mensagem). */
dmsRouter.delete('/me/dms/:id', async (req, res) => {
  const me = currentUserId(req);
  const id = param(req, 'id');
  await q.run('UPDATE dm_participants SET open = FALSE WHERE channel_id = $1 AND user_id = $2', id, me);
  rt.emitToUser(me, 'dm:close', { id });
  res.status(204).end();
});

/** Mensagem nova numa conversa: reabre para quem tinha fechado e avisa a lista. */
export async function reopenDm(channelId: string) {
  const closed = await q.all<{ user_id: string }>(
    'UPDATE dm_participants SET open = TRUE WHERE channel_id = $1 AND NOT open RETURNING user_id',
    channelId,
  );
  for (const r of closed) {
    const dm = await dmOut(r.user_id, channelId);
    if (dm) rt.emitToUser(r.user_id, 'dm:open', dm);
  }
}

export { requireCanDm };

// ---------------------------------------------------------------------------
// Grupos privados (D4)
// ---------------------------------------------------------------------------

export const MAX_GROUP = 10;

async function requireGroup(channelId: string, me: string) {
  const c = await q.one<{ id: string; dm_group: boolean; dm_owner_id: string | null; name: string; icon_id: string | null }>(
    `SELECT c.id, c.dm_group, c.dm_owner_id, c.name, c.icon_id FROM channels c
       JOIN dm_participants p ON p.channel_id = c.id AND p.user_id = $2
      WHERE c.id = $1`,
    channelId,
    me,
  );
  if (!c) throw new HttpError(404, 'Conversa não encontrada');
  if (!c.dm_group) throw new HttpError(400, 'Isto só vale para grupos.');
  return c;
}

/** Só amigos entram num grupo (e ninguém que bloqueou ou foi bloqueado). */
async function requireFriend(me: string, other: string) {
  const [mine, theirs] = await Promise.all([relationshipOf(me, other), relationshipOf(other, me)]);
  if (mine !== 'friend' || theirs === 'blocked') {
    const u = await getUser(other);
    throw new HttpError(403, `Você só pode adicionar amigos ao grupo${u ? ` (${u.display_name ?? u.username} não é)` : ''}.`);
  }
}

/** Manda a versão nova do grupo para cada participante. */
async function broadcastGroup(channelId: string) {
  const people = await q.all<{ user_id: string }>('SELECT user_id FROM dm_participants WHERE channel_id = $1', channelId);
  await q.run('UPDATE dm_participants SET open = TRUE WHERE channel_id = $1', channelId);
  for (const { user_id } of people) {
    const dm = await dmOut(user_id, channelId);
    if (dm) rt.emitToUser(user_id, 'dm:open', dm);
  }
}

async function groupNotice(channelId: string, authorId: string, type: string, data: Record<string, unknown> = {}) {
  const id = await insertSystemMessage(channelId, authorId, type, JSON.stringify(data));
  const m = await getMessage(id);
  if (m) await rt.emitToChannel(null, channelId, 'message:new', m);
}

const groupName = z.string().trim().max(100, 'O nome pode ter até 100 caracteres.');

/** Cria um grupo com amigos (eu + 1 a 9 pessoas). */
dmsRouter.post('/me/groups', async (req, res) => {
  const me = currentUserId(req);
  const body = parse(
    z.object({ userIds: z.array(z.string().min(1).max(64)).min(1).max(MAX_GROUP - 1), name: groupName.optional() }),
    req.body,
  );
  const ids = [...new Set(body.userIds)].filter((id) => id !== me);
  if (!ids.length) throw new HttpError(400, 'Escolha pelo menos uma pessoa.');
  for (const id of ids) await requireFriend(me, id);
  const channelId = randomUUID();
  const now = Date.now();
  await tx(async (t) => {
    await t.run(
      `INSERT INTO channels (id, server_id, name, type, position, created_at, dm_group, dm_owner_id)
       VALUES ($1, NULL, $2, 'dm', 0, $3, TRUE, $4)`,
      channelId,
      body.name ?? '',
      now,
      me,
    );
    let i = 0;
    for (const id of [me, ...ids]) {
      await t.run('INSERT INTO dm_participants (channel_id, user_id, open, joined_at) VALUES ($1, $2, TRUE, $3)', channelId, id, now + i++);
    }
  });
  await broadcastGroup(channelId);
  res.status(201).json(await dmOut(me, channelId));
});

/** Renomeia o grupo (qualquer participante). Nome vazio volta para a lista de nomes. */
dmsRouter.patch('/me/groups/:id', async (req, res) => {
  const me = currentUserId(req);
  const g = await requireGroup(param(req, 'id'), me);
  const { name } = parse(z.object({ name: groupName }), req.body);
  if (name !== g.name) {
    await q.run('UPDATE channels SET name = $2 WHERE id = $1', g.id, name);
    await groupNotice(g.id, me, 'group_name', { name });
    await broadcastGroup(g.id);
  }
  res.json(await dmOut(me, g.id));
});

dmsRouter.put('/me/groups/:id/icon', rawImage, async (req, res) => {
  const me = currentUserId(req);
  const g = await requireGroup(param(req, 'id'), me);
  await tx(async (t) => {
    const mediaId = await storeImage(t, req.body, me);
    await t.run('UPDATE channels SET icon_id = $2 WHERE id = $1', g.id, mediaId);
    await deleteMedia(t, g.icon_id);
  });
  await groupNotice(g.id, me, 'group_icon');
  await broadcastGroup(g.id);
  res.json(await dmOut(me, g.id));
});

dmsRouter.delete('/me/groups/:id/icon', async (req, res) => {
  const me = currentUserId(req);
  const g = await requireGroup(param(req, 'id'), me);
  await tx(async (t) => {
    await t.run('UPDATE channels SET icon_id = NULL WHERE id = $1', g.id);
    await deleteMedia(t, g.icon_id);
  });
  await broadcastGroup(g.id);
  res.json(await dmOut(me, g.id));
});

/** Adiciona um amigo meu ao grupo (qualquer participante). */
dmsRouter.put('/me/groups/:id/members/:userId', async (req, res) => {
  const me = currentUserId(req);
  const g = await requireGroup(param(req, 'id'), me);
  const userId = param(req, 'userId');
  const already = await q.one('SELECT 1 FROM dm_participants WHERE channel_id = $1 AND user_id = $2', g.id, userId);
  if (!already) {
    await requireFriend(me, userId);
    const count = await q.one<{ n: number }>('SELECT count(*)::int AS n FROM dm_participants WHERE channel_id = $1', g.id);
    if ((count?.n ?? 0) >= MAX_GROUP) throw new HttpError(400, `O grupo já tem ${MAX_GROUP} pessoas, o máximo.`);
    await q.run('INSERT INTO dm_participants (channel_id, user_id, open, joined_at) VALUES ($1, $2, TRUE, $3)', g.id, userId, Date.now());
    await groupNotice(g.id, me, 'group_add', { userId });
    await broadcastGroup(g.id);
  }
  res.json(await dmOut(me, g.id));
});

/**
 * Tira alguém do grupo: o dono tira qualquer um; cada um pode sair (o próprio id).
 * Se o dono sai, o mais antigo vira dono. Se ninguém sobra, o grupo é apagado.
 */
dmsRouter.delete('/me/groups/:id/members/:userId', async (req, res) => {
  const me = currentUserId(req);
  const g = await requireGroup(param(req, 'id'), me);
  const userId = param(req, 'userId');
  if (userId !== me && g.dm_owner_id !== me) throw new HttpError(403, 'Só o dono do grupo pode tirar pessoas.');
  if (!(await removeFromGroup(g, me, userId))) throw new HttpError(404, 'Essa pessoa não está no grupo.');
  res.status(204).end();
});

/** Tira alguém do grupo (sair, ser tirado ou excluir a conta). Devolve false se não estava. */
export async function removeFromGroup(g: Pick<ChannelRow, 'id' | 'dm_owner_id' | 'icon_id'>, actor: string, userId: string): Promise<boolean> {
  const removed = await q.run('DELETE FROM dm_participants WHERE channel_id = $1 AND user_id = $2', g.id, userId);
  if (!removed) return false;
  rt.emitToUser(userId, 'dm:close', { id: g.id });
  const next = await q.one<{ user_id: string }>(
    'SELECT user_id FROM dm_participants WHERE channel_id = $1 ORDER BY joined_at LIMIT 1',
    g.id,
  );
  if (!next) {
    await tx(async (t) => {
      await t.run('DELETE FROM channels WHERE id = $1', g.id);
      await deleteMedia(t, g.icon_id ?? null);
    });
    return true;
  }
  if (g.dm_owner_id === userId) {
    await q.run('UPDATE channels SET dm_owner_id = $2 WHERE id = $1', g.id, next.user_id);
  }
  await groupNotice(g.id, actor, userId === actor ? 'group_leave' : 'group_remove', userId === actor ? {} : { userId });
  await broadcastGroup(g.id);
  return true;
}

/** O dono passa o grupo para outra pessoa. */
dmsRouter.put('/me/groups/:id/owner', async (req, res) => {
  const me = currentUserId(req);
  const g = await requireGroup(param(req, 'id'), me);
  if (g.dm_owner_id !== me) throw new HttpError(403, 'Só o dono do grupo pode passar o grupo adiante.');
  const { userId } = parse(z.object({ userId: z.string().min(1).max(64) }), req.body);
  const inside = await q.one('SELECT 1 FROM dm_participants WHERE channel_id = $1 AND user_id = $2', g.id, userId);
  if (!inside) throw new HttpError(400, 'Essa pessoa não está no grupo.');
  await q.run('UPDATE channels SET dm_owner_id = $2 WHERE id = $1', g.id, userId);
  await groupNotice(g.id, me, 'group_owner', { userId });
  await broadcastGroup(g.id);
  res.json(await dmOut(me, g.id));
});

// ---------------------------------------------------------------------------
// Privacidade e solicitações de mensagem (D6)
// ---------------------------------------------------------------------------

/**
 * Antes de gravar uma mensagem numa conversa a dois:
 * - quem escreve aceita a própria solicitação, se tinha;
 * - quem recebe e filtra desconhecidos ganha uma solicitação, se não é amigo de quem escreve
 *   e ainda não escreveu nada na conversa.
 * Devolve quem está com solicitação pendente (não recebe menção nem notificação).
 */
export async function applyMessageRequests(channelId: string, authorId: string): Promise<Set<string>> {
  const accepted = await q.run(
    'UPDATE dm_participants SET request = FALSE WHERE channel_id = $1 AND user_id = $2 AND request IS TRUE',
    channelId,
    authorId,
  );
  if (accepted) {
    const dm = await dmOut(authorId, channelId);
    if (dm) rt.emitToUser(authorId, 'dm:open', dm);
  }
  await q.run(
    `UPDATE dm_participants p SET request = TRUE
       FROM users u
      WHERE p.channel_id = $1 AND p.user_id <> $2 AND p.request IS NULL AND u.id = p.user_id AND u.dm_requests
        AND NOT EXISTS (SELECT 1 FROM relationships r WHERE r.user_id = p.user_id AND r.target_id = $2 AND r.kind = 'friend')
        AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.channel_id = $1 AND m.author_id = p.user_id)`,
    channelId,
    authorId,
  );
  const pending = await q.all<{ user_id: string }>(
    'SELECT user_id FROM dm_participants WHERE channel_id = $1 AND request IS TRUE',
    channelId,
  );
  return new Set(pending.map((r) => r.user_id));
}

/** Aceitar a solicitação: a conversa vai para a lista normal. */
dmsRouter.post('/me/dms/:id/accept', async (req, res) => {
  const me = currentUserId(req);
  const id = param(req, 'id');
  await q.run('UPDATE dm_participants SET request = FALSE, open = TRUE WHERE channel_id = $1 AND user_id = $2 AND request IS TRUE', id, me);
  const dm = await dmOut(me, id);
  if (!dm) throw new HttpError(404, 'Conversa não encontrada');
  rt.emitToUser(me, 'dm:open', dm);
  res.json(dm);
});

dmsRouter.get('/me/privacy', async (req, res) => {
  res.json(privacyOut(await privacyOf(currentUserId(req))));
});

dmsRouter.patch('/me/privacy', async (req, res) => {
  const me = currentUserId(req);
  const body = parse(
    z.object({
      dmPolicy: z.enum(['servers', 'friends']).optional(),
      dmRequests: z.boolean().optional(),
      friendRequests: z
        .object({ everyone: z.boolean(), friendsOfFriends: z.boolean(), serverMembers: z.boolean() })
        .partial()
        .optional(),
    }),
    req.body,
  );
  const old = await privacyOf(me);
  const fr = body.friendRequests ?? {};
  await q.run(
    'UPDATE users SET dm_policy = $2, dm_requests = $3, fr_everyone = $4, fr_fof = $5, fr_servers = $6 WHERE id = $1',
    me,
    body.dmPolicy ?? old.dm_policy,
    body.dmRequests ?? old.dm_requests,
    fr.everyone ?? old.fr_everyone,
    fr.friendsOfFriends ?? old.fr_fof,
    fr.serverMembers ?? old.fr_servers,
  );
  const out = privacyOut(await privacyOf(me));
  rt.emitToUser(me, 'privacy:update', out);
  res.json(out);
});
