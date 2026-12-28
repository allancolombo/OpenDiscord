import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../audit.js';
import { getChannelAccess } from '../channel-perms.js';
import { newId, q, tx } from '../db.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import { has, Perm, requirePerm } from '../permissions.js';
import { getChannel, getMessage } from '../repo.js';
import { emitToChannel } from '../realtime.js';
import { requireNotDeals } from './messages.js';

export const webhooksRouter = Router();
export const webhookPublicRouter = Router();
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const name = z.string().trim().min(1).max(80);
const avatar = z.string().max(2048).url().refine((value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch { return false; }
}, 'O avatar precisa ser um endereço HTTPS sem credenciais.');
const settings = z.object({ name, avatarUrl: avatar.nullish() });
const delivery = z.object({ content: z.string().trim().min(1).max(2000), username: name.optional(), avatar_url: avatar.nullish() });

interface WebhookRow {
  id: string; channel_id: string; server_id: string; name: string; avatar_url: string | null;
  token_hash: string; created_at: number; window_at: number; window_count: number; game_deals?: boolean;
}
const metadata = (row: WebhookRow) => ({
  id: row.id, channelId: row.channel_id, name: row.name, avatarUrl: row.avatar_url, createdAt: Number(row.created_at),
});

async function managedChannel(channelId: string, me: string) {
  const channel = await getChannel(channelId);
  if (!channel?.server_id || channel.type !== 'text') throw new HttpError(404, 'Canal de texto não encontrado.');
  await requirePerm(channel.server_id, me, Perm.MANAGE_SERVER, 'gerenciar webhooks');
  if (!has(await getChannelAccess(channel.server_id, channelId, me), Perm.VIEW_CHANNEL)) {
    throw new HttpError(404, 'Canal de texto não encontrado.');
  }
  return channel;
}

async function managedWebhook(id: string, me: string) {
  const row = await q.one<WebhookRow>('SELECT w.*, c.server_id FROM webhooks w JOIN channels c ON c.id = w.channel_id WHERE w.id = $1', id);
  if (!row) throw new HttpError(404, 'Webhook não encontrado.');
  await managedChannel(row.channel_id, me);
  return row;
}

webhooksRouter.get('/servers/:id/webhooks', async (req, res) => {
  const serverId = param(req, 'id');
  const me = currentUserId(req);
  await requirePerm(serverId, me, Perm.MANAGE_SERVER, 'gerenciar webhooks');
  const rows = await q.all<WebhookRow>(
    'SELECT w.* FROM webhooks w JOIN channels c ON c.id = w.channel_id WHERE c.server_id = $1 ORDER BY w.created_at, w.id', serverId,
  );
  const visible = await Promise.all(rows.map(async (row) =>
    has(await getChannelAccess(serverId, row.channel_id, me), Perm.VIEW_CHANNEL) ? metadata(row) : null,
  ));
  res.json(visible.filter(Boolean));
});

webhooksRouter.post('/channels/:id/webhooks', async (req, res) => {
  const me = currentUserId(req);
  const channel = await managedChannel(param(req, 'id'), me);
  const body = parse(settings, req.body);
  const token = randomBytes(32).toString('hex');
  const row = await tx(async (t) => {
    // Serializa criações no mesmo canal para respeitar o limite mesmo em paralelo.
    await t.one('SELECT id FROM channels WHERE id = $1 FOR UPDATE', channel.id);
    const count = await t.one<{ n: number }>('SELECT count(*)::int AS n FROM webhooks WHERE channel_id = $1', channel.id);
    if ((count?.n ?? 0) >= 10) throw new HttpError(400, 'Este canal já tem o máximo de 10 webhooks.');
    return (await t.one<WebhookRow>(
      'INSERT INTO webhooks (id, channel_id, name, avatar_url, token_hash, created_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
      newId(), channel.id, body.name, body.avatarUrl ?? null, hash(token), Date.now(),
    ))!;
  });
  await audit(channel.server_id!, me, 'webhook.create', { type: 'webhook', id: row.id, name: row.name });
  res.status(201).json({ ...metadata(row), token });
});

webhooksRouter.patch('/webhooks/:id', async (req, res) => {
  const me = currentUserId(req);
  const row = await managedWebhook(param(req, 'id'), me);
  const token = randomBytes(32).toString('hex');
  const changed = await q.run('UPDATE webhooks SET token_hash = $2 WHERE id = $1', row.id, hash(token));
  if (!changed) throw new HttpError(404, 'Webhook não encontrado.');
  await audit(row.server_id, me, 'webhook.rotate', { type: 'webhook', id: row.id, name: row.name });
  res.json({ ...metadata(row), token });
});

webhooksRouter.delete('/webhooks/:id', async (req, res) => {
  const me = currentUserId(req);
  const row = await managedWebhook(param(req, 'id'), me);
  await q.run('DELETE FROM webhooks WHERE id = $1', row.id);
  await audit(row.server_id, me, 'webhook.delete', { type: 'webhook', id: row.id, name: row.name });
  res.status(204).end();
});

webhookPublicRouter.post('/webhooks/:id/:token', async (req, res) => {
  const token = param(req, 'token');
  if (!/^[a-f0-9]{64}$/.test(token)) throw new HttpError(404, 'Webhook não encontrado.');
  const result = await tx(async (t) => {
    // A trava também ordena envios em relação à renovação/revogação do token.
    const row = await t.one<WebhookRow>(
      'SELECT w.*, c.server_id, c.game_deals FROM webhooks w JOIN channels c ON c.id = w.channel_id WHERE w.id = $1 FOR UPDATE OF w', param(req, 'id'),
    );
    if (!row || !timingSafeEqual(Buffer.from(row.token_hash, 'hex'), Buffer.from(hash(token), 'hex'))) {
      throw new HttpError(404, 'Webhook não encontrado.');
    }
    requireNotDeals(row);
    const body = parse(delivery, req.body);
    const now = Date.now();
    const freshWindow = now - Number(row.window_at) >= 5000;
    if (!freshWindow && row.window_count >= 8) {
      const retryAfter = Math.max(1, Math.ceil((Number(row.window_at) + 5000 - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      throw new HttpError(429, 'Aguarde antes de enviar outra mensagem pelo webhook.', { retryAfter });
    }
    await t.run('UPDATE webhooks SET window_at = $2, window_count = $3 WHERE id = $1', row.id,
      freshWindow ? now : Number(row.window_at), freshWindow ? 1 : row.window_count + 1);
    const inserted = await t.one<{ id: number }>(
      `INSERT INTO messages (channel_id, author_id, content, created_at, reply_mention, webhook_id, webhook_name, webhook_avatar_url)
       VALUES ($1,NULL,$2,$3,FALSE,$4,$5,$6) RETURNING id`,
      row.channel_id, body.content, now, row.id, body.username ?? row.name, body.avatar_url ?? row.avatar_url,
    );
    return { id: inserted!.id, serverId: row.server_id, channelId: row.channel_id };
  });
  const message = (await getMessage(result.id))!;
  await emitToChannel(result.serverId, result.channelId, 'message:new', message);
  res.status(201).json(message);
});
