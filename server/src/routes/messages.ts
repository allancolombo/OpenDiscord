import { Router } from 'express';
import { getEmoji } from './emojis.js';
import { z } from 'zod';
import {
  ATTACHMENT_ID,
  claimAttachments,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_UPLOAD_BYTES,
  removeFiles,
  toAttachment,
} from '../attachments.js';
import { isBot } from '../bots.js';
import { q, tx } from '../db.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import { getChannelAccess, loadSnapshot } from '../channel-perms.js';
import { resolveMentions } from '../mentions.js';
import { has, Perm, type Access } from '../permissions.js';
import * as rt from '../realtime.js';
import { reopenDm, requireCanDm, applyMessageRequests } from './dms.js';
import { audit, clip, memberTarget } from '../audit.js';
import { getChannel, getMessage, isMessageChannel, getReactions, listMessages, listPinned, listReplyIds, type ChannelRow } from '../repo.js';
import { refreshEmbeds } from '../linkPreview.js';
import { cardSchema, cardText } from '../messageCard.js';
import { teamCallText } from '../teamCall.js';
import { checkAutomod } from './automod.js';

export const messagesRouter = Router();

const content = z
  .string('Mensagem vazia')
  .trim()
  .min(1, 'Mensagem vazia')
  .max(2000, 'A mensagem pode ter no máximo 2000 caracteres');

const contentSchema = z.object({ content, card: cardSchema.nullish() });

const sendSchema = z
  .object({
    content: z.string().trim().max(2000, 'A mensagem pode ter no máximo 2000 caracteres').default(''),
    replyTo: z.number().int().positive().nullish(),
    replyMention: z.boolean().optional(),
    attachments: z
      .array(z.string().regex(ATTACHMENT_ID, 'Anexo inválido'))
      .max(MAX_ATTACHMENTS_PER_MESSAGE, `No máximo ${MAX_ATTACHMENTS_PER_MESSAGE} anexos por mensagem`)
      .default([]),
    card: cardSchema.nullish(),
  })
  .refine((b) => b.content.length > 0 || !b.card, 'O cartão precisa vir com o texto da mensagem.')
  .refine((b) => b.content.length > 0 || b.attachments.length > 0, 'Mensagem vazia')
  .refine((b) => new Set(b.attachments).size === b.attachments.length, 'Anexo repetido');

export async function requireTextChannel(channelId: string, userId: string): Promise<{ channel: ChannelRow; access: Access }> {
  const channel = await getChannel(channelId);
  const access = channel ? await getChannelAccess(channel.server_id, channel.id, userId) : null;
  if (!channel || !has(access, Perm.VIEW_CHANNEL)) throw new HttpError(404, 'Canal não encontrado');
  if (!isMessageChannel(channel.type)) throw new HttpError(400, 'Este canal não aceita mensagens');
  return { channel, access: access! };
}

/**
 * Menções da mensagem. Na conversa privada (D1) toda mensagem conta como menção
 * para quem recebe: é o que acende o contador e a notificação.
 */
async function mentionsFor(serverId: string | null, channelId: string, content: string, me: string, pending = new Set<string>()) {
  if (serverId === null) {
    const others = await q.all<{ user_id: string }>(
      'SELECT user_id FROM dm_participants WHERE channel_id = $1 AND user_id <> $2',
      channelId,
      me,
    );
    // D6: solicitação pendente não acende contador nem notificação.
    return { users: others.map((o) => o.user_id).filter((id) => !pending.has(id)), roles: [] as string[], everyone: false };
  }
  return resolveMentions(content, (await loadSnapshot(serverId, [me]))!, channelId, me);
}

// Limite simples em memória: 8 mensagens a cada 5 segundos por usuário. Bots contam canal a canal:
// um bot fica em muitos servidores (o Lorito, em todos) e responde a muita gente ao mesmo tempo.
const recentSends = new Map<string, number[]>();
export function rateLimit(userId: string, channelId: string) {
  const key = isBot(userId) ? `${userId}:${channelId}` : userId;
  const now = Date.now();
  const recent = (recentSends.get(key) ?? []).filter((t) => now - t < 5000);
  if (recent.length >= 8) throw new HttpError(429, 'Calma! Você está enviando mensagens rápido demais.');
  recent.push(now);
  recentSends.set(key, recent);
}

/** Limites que o app precisa conhecer antes de enviar. */
messagesRouter.get('/limits', (_req, res) => {
  res.json({ maxUploadBytes: MAX_UPLOAD_BYTES, maxAttachments: MAX_ATTACHMENTS_PER_MESSAGE });
});

messagesRouter.get('/channels/:id/messages', async (req, res) => {
  const { channel } = await requireTextChannel(param(req, 'id'), currentUserId(req));
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
  const beforeRaw = Number(req.query.before);
  const before = Number.isSafeInteger(beforeRaw) && beforeRaw > 0 ? beforeRaw : null;
  // M10: `until` carrega tudo entre a mensagem pedida e `before` (para pular até ela), mais um pouco antes.
  const untilRaw = Number(req.query.until);
  if (Number.isSafeInteger(untilRaw) && untilRaw > 0) {
    const span = await q.one<{ n: number }>(
      'SELECT count(*)::int AS n FROM messages WHERE channel_id = $1 AND id >= $2 AND ($3::bigint IS NULL OR id < $3)',
      channel.id,
      untilRaw,
      before,
    );
    if ((span?.n ?? 0) > MAX_JUMP) throw new HttpError(413, 'Essa mensagem está longe demais no histórico para pular até ela.');
    const CONTEXT = 25;
    const rows = await listMessages(channel.id, before, (span?.n ?? 0) + CONTEXT + 1);
    const total = (span?.n ?? 0) + CONTEXT;
    res.json({ messages: rows.slice(0, total).reverse(), hasMore: rows.length > total });
    return;
  }
  const rows = await listMessages(channel.id, before, limit + 1);
  res.json({ messages: rows.slice(0, limit).reverse(), hasMore: rows.length > limit });
});

/** O canal de promoções só mostra as ofertas: uma mensagem ali ficaria escondida. */
export function requireNotDeals(channel: Pick<ChannelRow, 'game_deals'>) {
  if (channel.game_deals) throw new HttpError(403, 'Este canal só mostra promoções e não recebe mensagens.');
}

/**
 * MD4: modo lento. Quem pode gerenciar mensagens ou o canal não espera; os outros
 * recebem 429 com `retryAfter` (ms). A vez é reservada antes de gravar a mensagem.
 */
export async function slowmode(channel: ChannelRow, access: Access, me: string) {
  const seconds = channel.slowmode ?? 0;
  if (!seconds || has(access, Perm.MANAGE_MESSAGES) || has(access, Perm.MANAGE_CHANNELS)) return;
  const now = Date.now();
  const won = await q.one<{ sent_at: string }>(
    `INSERT INTO slowmode_last (channel_id, user_id, sent_at) VALUES ($1, $2, $3)
     ON CONFLICT (channel_id, user_id) DO UPDATE SET sent_at = EXCLUDED.sent_at
       WHERE slowmode_last.sent_at <= $3 - $4
     RETURNING sent_at`,
    channel.id,
    me,
    now,
    seconds * 1000,
  );
  if (won) return;
  const last = await q.one<{ sent_at: string }>('SELECT sent_at FROM slowmode_last WHERE channel_id = $1 AND user_id = $2', channel.id, me);
  const retryAfter = Math.max(1000, Number(last?.sent_at ?? now) + seconds * 1000 - now);
  throw new HttpError(429, `Modo lento: espere ${Math.ceil(retryAfter / 1000)} s para mandar outra mensagem.`, { retryAfter });
}

messagesRouter.post('/channels/:id/messages', async (req, res) => {
  const me = currentUserId(req);
  const { channel, access } = await requireTextChannel(param(req, 'id'), me);
  if (!has(access, Perm.SEND_MESSAGES)) throw new HttpError(403, 'Você não tem permissão para enviar mensagens aqui.');
  requireNotDeals(channel);
  const body = parse(sendSchema, req.body);
  if (body.card && !isBot(me)) throw new HttpError(403, 'Só bots mandam cartões.');
  let replyTo: number | null = null;
  if (body.replyTo) {
    const original = await getMessage(body.replyTo);
    if (!original || original.channelId !== channel.id) {
      throw new HttpError(400, 'Só dá para responder a mensagens deste canal.');
    }
    if (original.type !== 'default') throw new HttpError(400, 'Não dá para responder a um aviso automático.');
    replyTo = original.id;
  }
  if (channel.type === 'dm' && !channel.dm_group) {
    // Bloqueio (D3) ou ninguém mais em comum: a conversa fica só para leitura.
    const other = await q.one<{ user_id: string }>(
      'SELECT user_id FROM dm_participants WHERE channel_id = $1 AND user_id <> $2',
      channel.id,
      me,
    );
    if (other) await requireCanDm(me, other.user_id);
  }
  if (body.attachments.length && !has(access, Perm.ATTACH_FILES)) {
    throw new HttpError(403, 'Você não tem permissão para anexar arquivos aqui.');
  }
  rateLimit(me, channel.id);
  await checkAutomod(channel, access, me, body.card ? `${body.content}\n${cardText(body.card)}` : body.content);
  await slowmode(channel, access, me);
  const pending = channel.type === 'dm' && !channel.dm_group ? await applyMessageRequests(channel.id, me) : undefined;
  const mentions = await mentionsFor(channel.server_id, channel.id, body.content, me, pending);
  const row = await tx(async (t) => {
    const inserted = await t.one<{ id: number }>(
      `INSERT INTO messages (channel_id, author_id, content, created_at, reply_to_id, reply_mention,
                             mention_users, mention_roles, mention_everyone, card)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      channel.id,
      me,
      body.content,
      Date.now(),
      replyTo,
      body.replyMention ?? true,
      mentions.users,
      mentions.roles,
      mentions.everyone,
      body.card ? JSON.stringify(body.card) : null,
    );
    await claimAttachments(t, body.attachments, me, channel.id, inserted!.id);
    // A própria mensagem já conta como lida para quem escreveu.
    await t.run(
      `INSERT INTO read_states (user_id, channel_id, last_read_id) VALUES ($1, $2, $3)
       ON CONFLICT (user_id, channel_id) DO UPDATE SET last_read_id = GREATEST(read_states.last_read_id, EXCLUDED.last_read_id)`,
      me,
      channel.id,
      inserted!.id,
    );
    return inserted;
  });
  const message = (await getMessage(row!.id))!;
  if (channel.type === 'dm') await reopenDm(channel.id);
  await rt.emitToChannel(channel.server_id, channel.id, 'message:new', message);
  res.status(201).json(message);
  // O cartão já é a prévia.
  if (body.card) return;
  void refreshEmbeds(message.id, message.content, () => emitMessageUpdate(message.id)).catch((err) =>
    console.error('[prévia] falhou:', err),
  );
});

async function emitMessageUpdate(id: number) {
  const m = await getMessage(id);
  if (m) await rt.emitToChannel(m.serverId, m.channelId, 'message:update', m);
}

/** Tirar as prévias de links de uma mensagem (autor ou quem gerencia mensagens). Não voltam mais. */
messagesRouter.delete('/messages/:id/embeds', async (req, res) => {
  const me = currentUserId(req);
  const message = await getMessage(Number(param(req, 'id')));
  const access = message ? await getChannelAccess(message.serverId, message.channelId, me) : null;
  if (!message || !has(access, Perm.VIEW_CHANNEL)) throw new HttpError(404, 'Mensagem não encontrada');
  if (message.author.id !== me && !has(access, Perm.MANAGE_MESSAGES)) {
    throw new HttpError(403, 'Só quem escreveu (ou quem gerencia mensagens) pode tirar a prévia.');
  }
  await q.run(`UPDATE messages SET embeds = '[]', embeds_suppressed = TRUE WHERE id = $1`, message.id);
  await emitMessageUpdate(message.id);
  res.status(204).end();
});

messagesRouter.patch('/messages/:id', async (req, res) => {
  const me = currentUserId(req);
  const message = await getMessage(Number(param(req, 'id')));
  const editAccess = message ? await getChannelAccess(message.serverId, message.channelId, me) : null;
  if (!message || !has(editAccess, Perm.VIEW_CHANNEL)) {
    throw new HttpError(404, 'Mensagem não encontrada');
  }
  if (message.author.id !== me) throw new HttpError(403, 'Você só pode editar suas próprias mensagens');
  if (message.type !== 'default') throw new HttpError(400, 'Avisos automáticos não podem ser editados.');
  const { content, card } = parse(contentSchema, req.body);
  if (card && !isBot(me)) throw new HttpError(403, 'Só bots mandam cartões.');
  // MD6: a edição também passa pelo filtro automático (menos o de spam repetido).
  if (message.serverId) {
    const ch = await getChannel(message.channelId);
    if (ch) await checkAutomod(ch, editAccess!, me, card ? `${content}\n${cardText(card)}` : content, true);
  }
  const mentions = await mentionsFor(message.serverId, message.channelId, content, me);
  await q.run(
    `UPDATE messages SET content = $2, edited_at = $3, mention_users = $4, mention_roles = $5, mention_everyone = $6,
            card = $7
      WHERE id = $1`,
    message.id,
    content,
    Date.now(),
    mentions.users,
    mentions.roles,
    mentions.everyone,
    card ? JSON.stringify(card) : null,
  );
  if (message.serverId && message.content !== content) {
    const ch = await getChannel(message.channelId);
    await audit(message.serverId, me, 'message.edit', await memberTarget(message.serverId, me), [
      { key: 'channel', new: { id: message.channelId, name: ch?.name ?? null } },
      { key: 'content', old: clip(message.content), new: clip(content) },
    ]);
  }
  const updated = (await getMessage(message.id))!;
  await rt.emitToChannel(message.serverId, message.channelId, 'message:update', updated);
  await emitReplyUpdates(message.serverId, message.id);
  res.json(updated);
  if (card) return;
  void refreshEmbeds(message.id, content, () => emitMessageUpdate(message.id)).catch((err) => console.error('[prévia] falhou:', err));
});

messagesRouter.delete('/messages/:id', async (req, res) => {
  const me = currentUserId(req);
  const message = await getMessage(Number(param(req, 'id')));
  const access = message ? await getChannelAccess(message.serverId, message.channelId, me) : null;
  if (!message || !has(access, Perm.VIEW_CHANNEL)) throw new HttpError(404, 'Mensagem não encontrada');
  if (message.author.id !== me && !has(access, Perm.MANAGE_MESSAGES)) {
    throw new HttpError(403, 'Você não tem permissão para apagar mensagens de outras pessoas.');
  }
  await q.run('DELETE FROM messages WHERE id = $1', message.id);
  if (message.serverId && !message.author.id.startsWith('webhook:')) {
    const channel = await getChannel(message.channelId);
    await audit(message.serverId, me, 'message.delete', await memberTarget(message.serverId, message.author.id), [
      { key: 'channel', new: { id: message.channelId, name: channel?.name ?? null } },
      { key: 'content', old: clip((message.type === 'team_call' && teamCallText(message.content)) || message.content) },
      ...(message.attachments.length ? [{ key: 'files', old: message.attachments.map((a) => a.filename) }] : []),
    ]);
  }
  await removeFiles(message.attachments.map((a) => a.id));
  await rt.emitToChannel(message.serverId, message.channelId, 'message:delete', { id: message.id, channelId: message.channelId });
  await emitReplyUpdates(message.serverId, message.id);
  res.status(204).end();
});

/**
 * Apagar uma imagem (ou outro anexo) de uma mensagem sem apagar o resto.
 * Autor ou quem gerencia mensagens. Se a mensagem ficar vazia (sem texto e sem
 * anexos), ela é apagada inteira. O arquivo sai do disco na hora.
 */
messagesRouter.delete('/messages/:id/attachments/:attachmentId', async (req, res) => {
  const me = currentUserId(req);
  const message = await getMessage(Number(param(req, 'id')));
  const access = message ? await getChannelAccess(message.serverId, message.channelId, me) : null;
  if (!message || !has(access, Perm.VIEW_CHANNEL)) throw new HttpError(404, 'Mensagem não encontrada');
  if (message.author.id !== me && !has(access, Perm.MANAGE_MESSAGES)) {
    throw new HttpError(403, 'Você não tem permissão para apagar anexos de outras pessoas.');
  }
  const attachmentId = param(req, 'attachmentId');
  const att = message.attachments.find((a) => a.id === attachmentId);
  if (!att) throw new HttpError(404, 'Anexo não encontrado');
  const remaining = message.attachments.length - 1;
  const deleteWhole = remaining === 0 && !message.content.trim();
  if (deleteWhole) await q.run('DELETE FROM messages WHERE id = $1', message.id);
  else await q.run('DELETE FROM attachments WHERE id = $1 AND message_id = $2', att.id, message.id);
  await removeFiles([att.id]);
  if (message.serverId) {
    const channel = await getChannel(message.channelId);
    await audit(message.serverId, me, 'message.attachment_delete', await memberTarget(message.serverId!, message.author.id), [
      { key: 'channel', new: { id: message.channelId, name: channel?.name ?? null } },
      { key: 'file', new: att.filename },
    ]);
  }
  if (deleteWhole) {
    await rt.emitToChannel(message.serverId, message.channelId, 'message:delete', { id: message.id, channelId: message.channelId });
    await emitReplyUpdates(message.serverId, message.id);
    res.json({ deleted: true });
    return;
  }
  const updated = (await getMessage(message.id))!;
  await rt.emitToChannel(message.serverId, message.channelId, 'message:update', updated);
  res.json(updated);
});

/**
 * MD5: apaga várias mensagens de uma vez (lote selecionado ou limpeza ao banir).
 * Avisa cada canal com um só evento e atualiza as respostas que citavam as apagadas.
 */
export async function purgeMessages(serverId: string, ids: number[]): Promise<number> {
  if (!ids.length) return 0;
  const keys = ids.map(String);
  const replies = await q.all<{ id: string; channel_id: string }>(
    'SELECT id, channel_id FROM messages WHERE reply_to_id = ANY($1) AND NOT (id = ANY($1))',
    keys,
  );
  const files = await q.all<{ id: string }>('SELECT id FROM attachments WHERE message_id = ANY($1)', keys);
  const gone = await q.all<{ id: string; channel_id: string }>(
    'DELETE FROM messages WHERE id = ANY($1) AND channel_id IN (SELECT id FROM channels WHERE server_id = $2) RETURNING id, channel_id',
    keys,
    serverId,
  );
  await removeFiles(files.map((f) => f.id));
  const byChannel = new Map<string, number[]>();
  for (const g of gone) byChannel.set(g.channel_id, [...(byChannel.get(g.channel_id) ?? []), Number(g.id)]);
  for (const [channelId, list] of byChannel) await rt.emitToChannel(serverId, channelId, 'message:bulk-delete', { channelId, ids: list });
  for (const r of replies) {
    const reply = await getMessage(Number(r.id));
    if (reply) await rt.emitToChannel(serverId, reply.channelId, 'message:update', reply);
  }
  return gone.length;
}

/** MD5: apagar em lote as mensagens selecionadas num canal (2 a 100, quem gerencia mensagens). */
messagesRouter.post('/channels/:id/messages/bulk-delete', async (req, res) => {
  const me = currentUserId(req);
  const { channel, access } = await requireTextChannel(param(req, 'id'), me);
  if (!channel.server_id || !has(access, Perm.MANAGE_MESSAGES)) {
    throw new HttpError(403, 'Você não tem permissão para apagar mensagens de outras pessoas.');
  }
  const { ids } = parse(
    z.object({ ids: z.array(z.number().int().positive()).min(1, 'Selecione mensagens.').max(100, 'Dá para apagar até 100 de uma vez.') }),
    req.body,
  );
  const unique = [...new Set(ids)];
  const own = await q.all<{ id: string }>('SELECT id FROM messages WHERE id = ANY($1) AND channel_id = $2', unique.map(String), channel.id);
  const deleted = await purgeMessages(channel.server_id, own.map((m) => Number(m.id)));
  if (deleted) {
    await audit(channel.server_id, me, 'message.bulk_delete', { type: 'channel', id: channel.id, name: channel.name }, [
      { key: 'count', new: deleted },
    ]);
  }
  res.json({ deleted });
});

/** A original mudou ou sumiu: reenvia as respostas para o trecho citado acompanhar. */
async function emitReplyUpdates(serverId: string | null, originalId: number) {
  for (const id of await listReplyIds(originalId)) {
    const reply = await getMessage(id);
    if (reply) await rt.emitToChannel(serverId, reply.channelId, 'message:update', reply);
  }
}

// ---------------------------------------------------------------------------
// Reações
// ---------------------------------------------------------------------------

const MAX_DISTINCT_REACTIONS = 20;

/**
 * Aceita um único emoji Unicode (com tom de pele, variação, ZWJ ou bandeira).
 * Emojis personalizados do servidor (M13) vêm como c:<id>. Texto comum e espaços ficam de fora.
 */
const CUSTOM_EMOJI_RE = /^c:[a-f0-9]{32}$/;
const EMOJI_RE =
  /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?:[\u{E0020}-\u{E007F}]+)?$/u;

function parseEmoji(raw: string): string {
  let emoji: string;
  try {
    emoji = decodeURIComponent(raw);
  } catch {
    throw new HttpError(400, 'Emoji inválido');
  }
  if (CUSTOM_EMOJI_RE.test(emoji)) return emoji;
  if (emoji.length > 32 || !EMOJI_RE.test(emoji)) throw new HttpError(400, 'Emoji inválido');
  return emoji;
}

const recentReactions = new Map<string, number[]>();
function reactionRateLimit(userId: string) {
  const now = Date.now();
  const recent = (recentReactions.get(userId) ?? []).filter((t) => now - t < 5000);
  if (recent.length >= 20) throw new HttpError(429, 'Calma! Você está reagindo rápido demais.');
  recent.push(now);
  recentReactions.set(userId, recent);
}

async function reactionTarget(messageId: string, userId: string) {
  const message = await getMessage(Number(messageId));
  const access = message ? await getChannelAccess(message.serverId, message.channelId, userId) : null;
  if (!message || !access || !has(access, Perm.VIEW_CHANNEL)) throw new HttpError(404, 'Mensagem não encontrada');
  return { message, access };
}

async function emitReactions(serverId: string | null, channelId: string, id: number) {
  const reactions = await getReactions(id);
  await rt.emitToChannel(serverId, channelId, 'message:reactions', { id, channelId, reactions });
  return reactions;
}

messagesRouter.put('/messages/:id/reactions/:emoji', async (req, res) => {
  const me = currentUserId(req);
  const { message, access } = await reactionTarget(param(req, 'id'), me);
  const emoji = parseEmoji(param(req, 'emoji'));
  const existing = message.reactions.find((r) => r.emoji === emoji);
  if (existing?.userIds.includes(me)) {
    res.json(message.reactions);
    return;
  }
  if (!existing) {
    if (!has(access, Perm.ADD_REACTIONS)) throw new HttpError(403, 'Você não tem permissão para adicionar reações.');
    if (emoji.startsWith('c:')) {
      // Só emojis deste servidor (e que ainda existem); nas conversas privadas, nenhum.
      const custom = await getEmoji(emoji.slice(2));
      if (!custom || custom.server_id !== message.serverId) throw new HttpError(400, 'Este emoji não pode ser usado aqui.');
    }
    if (message.reactions.length >= MAX_DISTINCT_REACTIONS) {
      throw new HttpError(400, `Esta mensagem já tem ${MAX_DISTINCT_REACTIONS} reações diferentes.`);
    }
  }
  reactionRateLimit(me);
  await q.run(
    'INSERT INTO reactions (message_id, user_id, emoji, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
    message.id,
    me,
    emoji,
    Date.now(),
  );
  res.json(await emitReactions(message.serverId, message.channelId, message.id));
});

messagesRouter.delete('/messages/:id/reactions/:emoji', async (req, res) => {
  const me = currentUserId(req);
  const { message } = await reactionTarget(param(req, 'id'), me);
  const emoji = parseEmoji(param(req, 'emoji'));
  reactionRateLimit(me);
  const removed = await q.run(
    'DELETE FROM reactions WHERE message_id = $1 AND user_id = $2 AND emoji = $3',
    message.id,
    me,
    emoji,
  );
  res.json(removed ? await emitReactions(message.serverId, message.channelId, message.id) : message.reactions);
});

/** Limpa todas as reações (moderação). */
messagesRouter.delete('/messages/:id/reactions', async (req, res) => {
  const me = currentUserId(req);
  const { message, access } = await reactionTarget(param(req, 'id'), me);
  if (!has(access, Perm.MANAGE_MESSAGES)) throw new HttpError(403, 'Você não tem permissão para limpar reações.');
  await q.run('DELETE FROM reactions WHERE message_id = $1', message.id);
  await audit(message.serverId!, me, 'message.reactions_clear', { type: 'message', id: String(message.id) }, [
    { key: 'channel', new: { id: message.channelId, name: (await getChannel(message.channelId))?.name ?? null } },
  ]);
  res.json(await emitReactions(message.serverId, message.channelId, message.id));
});

// --- Mensagens fixadas (M8) ---------------------------------------------------------

export const MAX_PINS = 50;
/** Até quantas mensagens o salto para uma mensagem antiga carrega de uma vez. */
const MAX_JUMP = 5000;
const canPin = (access: Access | null) => has(access, Perm.PIN_MESSAGES) || has(access, Perm.MANAGE_MESSAGES);

/**
 * Galeria do canal: as imagens e vídeos, os outros arquivos e os links que já mandaram, do mais
 * novo para o mais antigo. `before` = id da mensagem a partir da qual continuar.
 */
const GALLERY_PAGE = 60;
const URL_RE = /https?:\/\/[^\s<>()"']+[^\s<>()"'.,;:!?]/gi;
messagesRouter.get('/channels/:id/gallery', async (req, res) => {
  const { channel } = await requireTextChannel(param(req, 'id'), currentUserId(req));
  const kind = req.query.kind === 'links' ? 'links' : req.query.kind === 'files' ? 'files' : 'media';
  const beforeRaw = Number(req.query.before);
  const before = Number.isSafeInteger(beforeRaw) && beforeRaw > 0 ? beforeRaw : null;
  if (kind === 'links') {
    const rows = await q.all<{ id: number; author_id: string | null; created_at: number; content: string }>(
      `SELECT id, author_id, created_at, content FROM messages
        WHERE channel_id = $1 AND ($2::bigint IS NULL OR id < $2) AND content ~* 'https?://'
        ORDER BY id DESC LIMIT $3`,
      channel.id,
      before,
      GALLERY_PAGE + 1,
    );
    const page = rows.slice(0, GALLERY_PAGE);
    const items = page.flatMap((m) =>
      [...new Set(m.content.match(URL_RE) ?? [])].slice(0, 5).map((url) => ({ messageId: m.id, authorId: m.author_id, createdAt: m.created_at, url })),
    );
    res.json({ items, next: rows.length > GALLERY_PAGE ? page[page.length - 1]!.id : null });
    return;
  }
  const media = kind === 'media';
  const rows = await q.all<{ id: string; filename: string; mime: string; size: number; message_id: number; author_id: string | null; created_at: number }>(
    `SELECT a.id, a.filename, a.mime, a.size, a.message_id, m.author_id, m.created_at
       FROM attachments a JOIN messages m ON m.id = a.message_id
      WHERE m.channel_id = $1 AND ($2::bigint IS NULL OR m.id < $2)
        AND ((a.mime LIKE 'image/%' OR a.mime LIKE 'video/%') = $3)
      ORDER BY m.id DESC, a.position LIMIT $4`,
    channel.id,
    before,
    media,
    GALLERY_PAGE + 1,
  );
  const page = rows.slice(0, GALLERY_PAGE);
  // Não corta uma mensagem no meio: a próxima página continua da última mensagem inteira.
  let next: number | null = null;
  if (rows.length > GALLERY_PAGE) {
    const last = page[page.length - 1]!.message_id;
    const whole = page.filter((r) => r.message_id !== last);
    if (whole.length) {
      page.length = whole.length;
      next = whole[whole.length - 1]!.message_id;
    } else next = last;
  }
  res.json({
    items: page.map((r) => ({ messageId: r.message_id, authorId: r.author_id, createdAt: r.created_at, attachment: toAttachment(r) })),
    next,
  });
});

messagesRouter.get('/channels/:id/pins', async (req, res) => {
  const { channel } = await requireTextChannel(param(req, 'id'), currentUserId(req));
  res.json(await listPinned(channel.id));
});

async function pinTarget(req: { params: Record<string, string> }, me: string) {
  const { channel, access } = await requireTextChannel(String(req.params.id), me);
  if (!canPin(access)) throw new HttpError(403, 'Você não tem permissão para fixar mensagens neste canal.');
  const message = await getMessage(Number(req.params.messageId));
  if (!message || message.channelId !== channel.id) throw new HttpError(404, 'Mensagem não encontrada');
  if (message.type !== 'default') throw new HttpError(400, 'Avisos automáticos não podem ser fixados.');
  return { channel, message };
}

messagesRouter.put('/channels/:id/pins/:messageId', async (req, res) => {
  const me = currentUserId(req);
  const { channel, message } = await pinTarget(req, me);
  if (message.pinned) {
    res.status(204).end();
    return;
  }
  const count = await q.one<{ n: number }>('SELECT count(*)::int AS n FROM messages WHERE channel_id = $1 AND pinned_at IS NOT NULL', channel.id);
  if ((count?.n ?? 0) >= MAX_PINS) {
    throw new HttpError(400, `Este canal já tem ${MAX_PINS} mensagens fixadas. Desafixe alguma antes.`);
  }
  const now = Date.now();
  const notice = await tx(async (t) => {
    await t.run('UPDATE messages SET pinned_at = $2, pinned_by = $3 WHERE id = $1', message.id, now, me);
    // Aviso no canal: "fulano fixou uma mensagem", apontando para ela.
    return t.one<{ id: number }>(
      `INSERT INTO messages (channel_id, author_id, content, created_at, reply_to_id, reply_mention, type)
       VALUES ($1, $2, '', $3, $4, FALSE, 'pin') RETURNING id`,
      channel.id,
      me,
      now,
      message.id,
    );
  });
  if (channel.server_id) {
    await audit(channel.server_id, me, 'message.pin', await memberTarget(channel.server_id, message.author.id), [
      { key: 'channel', new: { id: channel.id, name: channel.name } },
    ]);
  }
  await emitMessageUpdate(message.id);
  const n = await getMessage(notice!.id);
  if (n) await rt.emitToChannel(channel.server_id, channel.id, 'message:new', n);
  await rt.emitToChannel(channel.server_id, channel.id, 'channel:pins', { channelId: channel.id });
  res.status(204).end();
});

messagesRouter.delete('/channels/:id/pins/:messageId', async (req, res) => {
  const me = currentUserId(req);
  const { channel, message } = await pinTarget(req, me);
  if (!message.pinned) {
    res.status(204).end();
    return;
  }
  await q.run('UPDATE messages SET pinned_at = NULL, pinned_by = NULL WHERE id = $1', message.id);
  if (channel.server_id) {
    await audit(channel.server_id, me, 'message.unpin', await memberTarget(channel.server_id, message.author.id), [
      { key: 'channel', new: { id: channel.id, name: channel.name } },
    ]);
  }
  await emitMessageUpdate(message.id);
  await rt.emitToChannel(channel.server_id, channel.id, 'channel:pins', { channelId: channel.id });
  res.status(204).end();
});
