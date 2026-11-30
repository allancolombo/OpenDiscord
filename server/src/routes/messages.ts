import { Router } from 'express';
import { z } from 'zod';
import { q } from '../db.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import { getAccess, has, Perm, type Access } from '../permissions.js';
import * as rt from '../realtime.js';
import { getChannel, getMessage, listMessages, listReplyIds, type ChannelRow } from '../repo.js';

export const messagesRouter = Router();

const content = z
  .string('Mensagem vazia')
  .trim()
  .min(1, 'Mensagem vazia')
  .max(2000, 'A mensagem pode ter no máximo 2000 caracteres');

const contentSchema = z.object({ content });

const sendSchema = z.object({
  content,
  replyTo: z.number().int().positive().nullish(),
  replyMention: z.boolean().optional(),
});

async function requireTextChannel(channelId: string, userId: string): Promise<{ channel: ChannelRow; access: Access }> {
  const channel = await getChannel(channelId);
  const access = channel ? await getAccess(channel.server_id, userId) : null;
  if (!channel || !access) throw new HttpError(404, 'Canal não encontrado');
  if (channel.type !== 'text') throw new HttpError(400, 'Este canal não aceita mensagens');
  return { channel, access };
}

// Limite simples em memória: 8 mensagens a cada 5 segundos por usuário.
const recentSends = new Map<string, number[]>();
function rateLimit(userId: string) {
  const now = Date.now();
  const recent = (recentSends.get(userId) ?? []).filter((t) => now - t < 5000);
  if (recent.length >= 8) throw new HttpError(429, 'Calma! Você está enviando mensagens rápido demais.');
  recent.push(now);
  recentSends.set(userId, recent);
}

messagesRouter.get('/channels/:id/messages', async (req, res) => {
  const { channel } = await requireTextChannel(param(req, 'id'), currentUserId(req));
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
  const beforeRaw = Number(req.query.before);
  const before = Number.isSafeInteger(beforeRaw) && beforeRaw > 0 ? beforeRaw : null;
  const rows = await listMessages(channel.id, before, limit + 1);
  res.json({ messages: rows.slice(0, limit).reverse(), hasMore: rows.length > limit });
});

messagesRouter.post('/channels/:id/messages', async (req, res) => {
  const me = currentUserId(req);
  const { channel, access } = await requireTextChannel(param(req, 'id'), me);
  if (!has(access, Perm.SEND_MESSAGES)) throw new HttpError(403, 'Você não tem permissão para enviar mensagens aqui.');
  const body = parse(sendSchema, req.body);
  let replyTo: number | null = null;
  if (body.replyTo) {
    const original = await getMessage(body.replyTo);
    if (!original || original.channelId !== channel.id) {
      throw new HttpError(400, 'Só dá para responder a mensagens deste canal.');
    }
    replyTo = original.id;
  }
  rateLimit(me);
  const row = await q.one<{ id: number }>(
    `INSERT INTO messages (channel_id, author_id, content, created_at, reply_to_id, reply_mention)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    channel.id,
    me,
    body.content,
    Date.now(),
    replyTo,
    body.replyMention ?? true,
  );
  const message = (await getMessage(row!.id))!;
  rt.emitToServer(channel.server_id, 'message:new', message);
  res.status(201).json(message);
});

messagesRouter.patch('/messages/:id', async (req, res) => {
  const me = currentUserId(req);
  const message = await getMessage(Number(param(req, 'id')));
  if (!message || !(await getAccess(message.serverId, me))) throw new HttpError(404, 'Mensagem não encontrada');
  if (message.author.id !== me) throw new HttpError(403, 'Você só pode editar suas próprias mensagens');
  const { content } = parse(contentSchema, req.body);
  await q.run('UPDATE messages SET content = $2, edited_at = $3 WHERE id = $1', message.id, content, Date.now());
  const updated = (await getMessage(message.id))!;
  rt.emitToServer(message.serverId, 'message:update', updated);
  await emitReplyUpdates(message.serverId, message.id);
  res.json(updated);
});

messagesRouter.delete('/messages/:id', async (req, res) => {
  const me = currentUserId(req);
  const message = await getMessage(Number(param(req, 'id')));
  const access = message ? await getAccess(message.serverId, me) : null;
  if (!message || !access) throw new HttpError(404, 'Mensagem não encontrada');
  if (message.author.id !== me && !has(access, Perm.MANAGE_MESSAGES)) {
    throw new HttpError(403, 'Você não tem permissão para apagar mensagens de outras pessoas.');
  }
  await q.run('DELETE FROM messages WHERE id = $1', message.id);
  rt.emitToServer(message.serverId, 'message:delete', { id: message.id, channelId: message.channelId });
  await emitReplyUpdates(message.serverId, message.id);
  res.status(204).end();
});

/** A original mudou ou sumiu: reenvia as respostas para o trecho citado acompanhar. */
async function emitReplyUpdates(serverId: string, originalId: number) {
  for (const id of await listReplyIds(originalId)) {
    const reply = await getMessage(id);
    if (reply) rt.emitToServer(serverId, 'message:update', reply);
  }
}
