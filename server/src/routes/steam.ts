/**
 * Conquistas da Steam no perfil: configurações da conexão (Configurações › Conexões) e a tela
 * "Ver tudo" do cartão. Conectar passa por /api/auth/oauth/steam/begin (routes/oauth.ts).
 */
import { Router } from 'express';
import { z } from 'zod';
import { q } from '../db.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import {
  isSyncing,
  MANUAL_SYNC_COOLDOWN,
  steamAccount,
  steamDetails,
  steamEnabled,
  steamGameAchievements,
  steamCoverUrl,
  steamSummary,
  SteamError,
  syncSteam,
  unlinkSteam,
} from '../steam.js';
import { assertCanSeeProfile } from './profile.js';

export const steamRouter = Router();

/** Minha conexão (null se não conectei) e se a Steam está ativada neste servidor. */
steamRouter.get('/me/steam', async (req, res) => {
  const me = currentUserId(req);
  res.json({ enabled: steamEnabled(), account: await steamSummary(me, true) });
});

steamRouter.patch('/me/steam', async (req, res) => {
  const me = currentUserId(req);
  const body = parse(z.object({ showProfile: z.boolean().optional(), showBadge: z.boolean().optional() }), req.body ?? {});
  const acc = await steamAccount(me);
  if (!acc) throw new HttpError(404, 'A Steam não está conectada.');

  await q.run(
    'UPDATE steam_accounts SET show_profile = $2, show_badge = $3 WHERE user_id = $1',
    me,
    body.showProfile ?? acc.show_profile,
    body.showBadge ?? acc.show_badge,
  );
  res.json({ account: await steamSummary(me, true) });
});

/** "Sincronizar agora". Espera terminar (normalmente poucos segundos). */
steamRouter.post('/me/steam/sync', async (req, res) => {
  const me = currentUserId(req);
  const acc = await steamAccount(me);
  if (!acc) throw new HttpError(404, 'A Steam não está conectada.');
  if (!steamEnabled()) throw new HttpError(503, 'A Steam não está ativada neste servidor.');
  if (!isSyncing(me) && acc.synced_at && acc.sync_status === 'ok' && Date.now() - acc.synced_at < MANUAL_SYNC_COOLDOWN) {
    throw new HttpError(429, 'Acabou de sincronizar. Tente de novo em alguns minutos.');
  }
  await syncSteam(me);
  res.json({ account: await steamSummary(me, true) });
});

steamRouter.delete('/me/steam', async (req, res) => {
  const me = currentUserId(req);
  if (!(await unlinkSteam(me))) throw new HttpError(404, 'A Steam não está conectada.');
  res.status(204).end();
});

/** Tela "Ver tudo": todos os jogos com conquistas. */
steamRouter.get('/users/:id/steam', async (req, res) => {
  const me = currentUserId(req);
  const id = param(req, 'id');
  await assertCanSeeProfile(me, id);
  const details = await steamDetails(id, id === me);
  if (!details) throw new HttpError(404, 'Esta pessoa não mostra a Steam no perfil.');
  res.json(details);
});

/** Conquistas de um jogo (lista com ícones, datas e raridade). */
steamRouter.get('/users/:id/steam/games/:appid', async (req, res) => {
  const me = currentUserId(req);
  const id = param(req, 'id');
  const appid = Number(param(req, 'appid'));
  if (!Number.isInteger(appid) || appid <= 0) throw new HttpError(400, 'Jogo inválido');
  await assertCanSeeProfile(me, id);
  try {
    const data = await steamGameAchievements(id, id === me, appid);
    if (!data) throw new HttpError(404, 'Esta pessoa não mostra a Steam no perfil.');
    res.json(data);
  } catch (err) {
    if (err instanceof SteamError) {
      throw new HttpError(502, err.status === 403 ? 'Os detalhes de jogo desta conta estão privados na Steam.' : 'A Steam não respondeu. Tente de novo.');
    }
    throw err;
  }
});

/**
 * Capa de um jogo (sem login: é uma <img>). Redireciona para a imagem da Steam; o app só chama quando
 * a capa no endereço fixo não existe (jogos mais novos).
 */
export const steamPublicRouter = Router();
steamPublicRouter.get('/cover/:appid', async (req, res) => {
  const appid = Number(param(req, 'appid'));
  if (!Number.isInteger(appid) || appid <= 0 || appid > 2 ** 31) throw new HttpError(400, 'Jogo inválido');
  const url = await steamCoverUrl(appid);
  if (!url) {
    res.set('Cache-Control', 'public, max-age=3600').status(404).end();
    return;
  }
  res.set('Cache-Control', 'public, max-age=86400').redirect(302, url);
});
