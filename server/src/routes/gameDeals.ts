import { Router } from 'express';
import { z } from 'zod';
import { integrationAvailable } from '../integrationSecrets.js';
import { q, tx } from '../db.js';
import { getChannelAccess } from '../channel-perms.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import { has, Perm, requirePerm } from '../permissions.js';
import { getChannel } from '../repo.js';
import { audit } from '../audit.js';
import { syncChannels } from '../realtime.js';
import { currentDeals, dealSource, refreshGameDeals, requestDealsFor, type DealFeed } from '../gameDeals.js';

export const gameDealsRouter = Router();
async function readFeed(serverId: string, me: string) {
  const feed = await q.one<DealFeed>('SELECT server_id, channel_id, enabled, min_cut FROM game_deal_feeds WHERE server_id = $1', serverId);
  if (feed && !has(await getChannelAccess(serverId, feed.channel_id, me), Perm.VIEW_CHANNEL)) {
    throw new HttpError(403, 'Você não tem acesso ao canal de promoções configurado.');
  }
  const source = await dealSource();
  return { available: await integrationAvailable(), feed: feed ? {
    channelId: feed.channel_id, enabled: feed.enabled, minCut: feed.min_cut,
    lastCheckAt: source.last_check_at, lastError: source.last_error, nextCheckAt: source.next_check_at,
  } : null };
}
/** O que o canal de promoções mostra, para quem vê o canal. */
gameDealsRouter.get('/channels/:id/game-deals', async (req, res) => {
  const channel = await getChannel(param(req, 'id'));
  const access = channel?.server_id ? await getChannelAccess(channel.server_id, channel.id, currentUserId(req)) : null;
  const feed = channel && has(access, Perm.VIEW_CHANNEL)
    ? await q.one<DealFeed>('SELECT server_id, channel_id, enabled, min_cut FROM game_deal_feeds WHERE channel_id = $1 AND enabled', channel.id)
    : undefined;
  if (!feed) throw new HttpError(404, 'Canal de promoções não encontrado.');
  res.json({ minCut: feed.min_cut, updatedAt: (await dealSource()).last_check_at, deals: await currentDeals(feed.min_cut) });
});
gameDealsRouter.get('/servers/:id/game-deals', async (req, res) => {
  const serverId = param(req, 'id');
  const me = currentUserId(req);
  await requirePerm(serverId, me, Perm.MANAGE_SERVER, 'gerenciar promoções');
  res.json(await readFeed(serverId, me));
});
gameDealsRouter.put('/servers/:id/game-deals', async (req, res) => {
  const serverId = param(req, 'id');
  const me = currentUserId(req);
  await requirePerm(serverId, me, Perm.MANAGE_SERVER, 'gerenciar promoções');
  await readFeed(serverId, me);
  const body = parse(z.object({ channelId: z.string().min(1).max(64), enabled: z.boolean(), minCut: z.number().int().min(0).max(100) }), req.body);
  const channel = await getChannel(body.channelId);
  if (!channel || channel.server_id !== serverId || channel.type !== 'text' ||
      !has(await getChannelAccess(serverId, channel.id, me), Perm.VIEW_CHANNEL)) {
    throw new HttpError(404, 'Canal de texto não encontrado.');
  }
  await tx(async (t) => {
    await t.run(
      `INSERT INTO game_deal_feeds (server_id, channel_id, enabled, min_cut) VALUES ($1,$2,$3,$4)
       ON CONFLICT (server_id) DO UPDATE SET channel_id = $2, enabled = $3, min_cut = $4`,
      serverId, channel.id, body.enabled, body.minCut,
    );
    // Só o canal escolhido mostra promoções; o anterior volta a mostrar as mensagens dele.
    await t.run('UPDATE channels SET game_deals = (id = $2 AND $3) WHERE server_id = $1 AND (game_deals OR id = $2)', serverId, channel.id, body.enabled);
  });
  if (body.enabled) await requestDealsFor(body.minCut);
  await syncChannels(serverId);
  await audit(serverId, me, 'server.update', { type: 'server', id: serverId }, [
    { key: 'gameDeals', new: { channelId: channel.id, enabled: body.enabled, minCut: body.minCut } },
  ]);
  res.json(await readFeed(serverId, me));
});
gameDealsRouter.post('/servers/:id/game-deals/check', async (req, res) => {
  const serverId = param(req, 'id');
  const me = currentUserId(req);
  await requirePerm(serverId, me, Perm.MANAGE_SERVER, 'gerenciar promoções');
  const state = await readFeed(serverId, me);
  if (!state.available) throw new HttpError(503, 'Configure a chave em Admin > Integrações para consultar promoções.');
  if (!state.feed?.enabled) throw new HttpError(400, 'Ative e salve o canal de promoções primeiro.');
  let result;
  try { result = await refreshGameDeals(true); }
  catch (err) { throw new HttpError(502, (err as Error).message); }
  if (!result.checked) throw new HttpError(429, 'As promoções foram consultadas há pouco. Aguarde cinco minutos entre consultas.');
  res.json({ ...await readFeed(serverId, me), added: result.added });
});
