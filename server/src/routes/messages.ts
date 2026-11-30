import { Router } from 'express';
import { z } from 'zod';
import { q } from '../db.js';
import { currentUserId, HttpError, parse } from '../http.js';
import * as rt from '../realtime.js';
import { getChannel, getMessage, getServer, isMember, listMessages, type ChannelRow } from '../repo.js';

export const messagesRouter = Router();

const contentSchema = z.object({
  content: z
    .string('Mensagem vazia')
    .trim()
    .min(1, 'Mensagem vazia')
    .max(2000, 'A mensagem pode ter no máximo 2000 caracteres'),
});

function requireTextChannel(channelId: string, userId: string): ChannelRow {
  const channel = getChannel(channelId);
  if (!channel || !isMember(channel.server_id, userId)) throw new HttpError(404, 'Canal não encontrado');
  if (channel.type !== 'text') throw new HttpError(400, 'Este canal não aceita mensagens');
  return channel;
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

messagesRouter.get('/channels/:id/messages', (req, res) => {
  const channel = requireTextChannel(req.params.id, currentUserId(req));
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
  const beforeRaw = Number(req.query.before);
  const before = Number.isFinite(beforeRaw) && beforeRaw > 0 ? beforeRaw : null;
  const rows = listMessages(channel.id, before, limit + 1);
  res.json({ messages: rows.slice(0, limit).reverse(), hasMore: rows.length > limit });
});

messagesRouter.post('/channels/:id/messages', (req, res) => {
  const me = currentUserId(req);
  const channel = requireTextChannel(req.params.id, me);
  const { content } = parse(contentSchema, req.body);
  rateLimit(me);
  const result = q.run(
    'INSERT INTO messages (channel_id, author_id, content, created_at) VALUES (?, ?, ?, ?)',
    channel.id,
    me,
    content,
    Date.now(),
  );
  const message = getMessage(Number(result.lastInsertRowid))!;
  rt.emitToServer(channel.server_id, 'message:new', message);
  res.status(201).json(message);
});

messagesRouter.patch('/messages/:id', (req, res) => {
  const me = currentUserId(req);
  const message = getMessage(Number(req.params.id));
  if (!message || !isMember(message.serverId, me)) throw new HttpError(404, 'Mensagem não encontrada');
  if (message.author.id !== me) throw new HttpError(403, 'Você só pode editar suas próprias mensagens');
  const { content } = parse(contentSchema, req.body);
  q.run('UPDATE messages SET content = ?, edited_at = ? WHERE id = ?', content, Date.now(), message.id);
  const updated = getMessage(message.id)!;
  rt.emitToServer(message.serverId, 'message:update', updated);
  res.json(updated);
});

messagesRouter.delete('/messages/:id', (req, res) => {
  const me = currentUserId(req);
  const message = getMessage(Number(req.params.id));
  if (!message || !isMember(message.serverId, me)) throw new HttpError(404, 'Mensagem não encontrada');
  const isOwner = getServer(message.serverId)?.owner_id === me;
  if (message.author.id !== me && !isOwner) throw new HttpError(403, 'Você não pode apagar esta mensagem');
  q.run('DELETE FROM messages WHERE id = ?', message.id);
  rt.emitToServer(message.serverId, 'message:delete', { id: message.id, channelId: message.channelId });
  res.status(204).end();
});
