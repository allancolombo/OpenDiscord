/**
 * Atividades (jogos web na chamada): a lista de jogos do servidor, enviar e apagar jogos,
 * e a entrega dos arquivos dos jogos e do SDK.
 *
 * Quem pode enviar: qualquer membro do servidor (com limites por pessoa e por servidor).
 * Quem pode apagar: quem enviou ou quem tem "Gerenciar servidor".
 * Abrir um jogo numa chamada é pelo act:start do realtime (permissão de vídeo no canal).
 */
import path from 'node:path';
import express, { Router } from 'express';
import { z } from 'zod';
import {
  ACTIVITIES_DIR,
  builtinFile,
  builtinGames,
  checkGameLink,
  createGame,
  createLinkGame,
  deleteGame,
  GAME_ID,
  gameFile,
  gameFileHeaders,
  gamesFor,
  getGame,
  MAX_UPLOAD_BYTES,
  mimeOf,
  parseGameLink,
  precheckLinkGame,
  unpackGame,
} from '../activities.js';
import { audit } from '../audit.js';
import { PUBLIC_URL } from '../config.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import { getAccess, has, Perm, requireMember } from '../permissions.js';
import * as rt from '../realtime.js';

export const activitiesRouter = Router();
/** Sem login: o <iframe> do jogo não manda o cabeçalho de autorização. */
export const activitiesPublicRouter = Router();

/** Avisa o servidor que a lista de jogos mudou (o app busca de novo quando precisa). */
async function broadcastGames(serverId: string) {
  rt.emitToServer(serverId, 'activities:update', { serverId, games: await gamesFor(serverId) });
}

// --- Lista ---------------------------------------------------------------------

activitiesRouter.get('/servers/:id/activities', async (req, res) => {
  const serverId = param(req, 'id');
  await requireMember(serverId, currentUserId(req));
  res.json(await gamesFor(serverId));
});

/** Chamadas de conversa privada: só os jogos de fábrica. */
activitiesRouter.get('/activities/builtin', (_req, res) => {
  res.json(builtinGames());
});

// --- Enviar --------------------------------------------------------------------

const rawGame = express.raw({ type: () => true, limit: MAX_UPLOAD_BYTES });

const gameMeta = {
  name: z.string('Dê um nome ao jogo').trim().min(1, 'Dê um nome ao jogo').max(40, 'O nome pode ter até 40 caracteres.'),
  description: z.string().trim().max(200, 'A descrição pode ter até 200 caracteres.').optional().default(''),
};

activitiesRouter.post('/servers/:id/activities', rawGame, async (req, res) => {
  const serverId = param(req, 'id');
  const me = currentUserId(req);
  await requireMember(serverId, me);
  const meta = parse(z.object(gameMeta), req.query);
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const filename = decodeURIComponent(String(req.get('x-filename') ?? ''));
  const unpacked = unpackGame(body, filename);
  const game = await createGame(serverId, me, meta, unpacked);
  await audit(serverId, me, 'activity.create', { type: 'activity', id: game.id, name: game.name });
  await broadcastGames(serverId);
  res.status(201).json(game);
});

// --- Adicionar por link ----------------------------------------------------------

/** Endereços do próprio app (o link não pode ser um deles; e é para eles que o site precisa deixar abrir). */
function appOrigins(req: express.Request): string[] {
  const out = new Set<string>();
  for (const o of [PUBLIC_URL, req.get('origin'), `${req.protocol}://${req.get('host')}`]) {
    if (o && URL.canParse(o)) out.add(new URL(o).origin);
  }
  return [...out];
}

/** O servidor busca o site a cada tentativa: no máximo 10 por minuto por pessoa. */
const recentLinkChecks = new Map<string, number[]>();
function linkRateLimit(userId: string) {
  const now = Date.now();
  const recent = (recentLinkChecks.get(userId) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= 10) throw new HttpError(429, 'Calma! Espere um pouco antes de tentar outro link.');
  recent.push(now);
  recentLinkChecks.set(userId, recent);
}

activitiesRouter.post('/servers/:id/activities/link', async (req, res) => {
  const serverId = param(req, 'id');
  const me = currentUserId(req);
  await requireMember(serverId, me);
  const body = parse(
    z.object({
      url: z.string('Cole o link do jogo.').trim().min(1, 'Cole o link do jogo.').max(2000, 'O link é grande demais.'),
      ...gameMeta,
    }),
    req.body,
  );
  const origins = appOrigins(req);
  const url = parseGameLink(body.url, origins);
  await precheckLinkGame(serverId, me, url.href);
  // Só conta o que vai mesmo buscar o site.
  linkRateLimit(me);
  const link = await checkGameLink(url, origins);
  const game = await createLinkGame(serverId, me, { name: body.name, description: body.description }, link);
  await audit(serverId, me, 'activity.create', { type: 'activity', id: game.id, name: game.name });
  await broadcastGames(serverId);
  res.status(201).json(game);
});

// --- Apagar --------------------------------------------------------------------

activitiesRouter.delete('/activities/:id', async (req, res) => {
  const me = currentUserId(req);
  const game = await getGame(param(req, 'id'));
  if (!game || game.builtin || !game.serverId) throw new HttpError(404, 'Jogo não encontrado.');
  await requireMember(game.serverId, me);
  if (game.createdBy !== me && !has(await getAccess(game.serverId, me), Perm.MANAGE_SERVER)) {
    throw new HttpError(403, 'Só quem enviou o jogo ou quem gerencia o servidor pode apagar.');
  }
  rt.endActivitiesOfGame(game.id);
  await deleteGame(game.id);
  await audit(game.serverId, me, 'activity.delete', { type: 'activity', id: game.id, name: game.name });
  await broadcastGames(game.serverId);
  res.status(204).end();
});

// --- Arquivos (públicos) -------------------------------------------------------

const SDK_FILE = path.join(ACTIVITIES_DIR, 'sdk.js');

activitiesPublicRouter.get('/sdk.js', (_req, res) => {
  res.set(gameFileHeaders('text/javascript; charset=utf-8', false));
  res.sendFile(SDK_FILE);
});

activitiesPublicRouter.get('/files/:id/{*file}', async (req, res) => {
  const id = param(req, 'id');
  const parts = (req.params as { file?: string[] }).file ?? [];
  const file = parts.join('/');
  if (!GAME_ID.test(id) || !file || parts.some((p) => !p || p === '.' || p === '..')) {
    res.status(404).end();
    return;
  }
  if (id.startsWith('builtin-')) {
    const full = builtinFile(id, file);
    if (!full) {
      res.status(404).end();
      return;
    }
    // Os de fábrica mudam com o deploy: sempre confere (ETag) em vez de guardar para sempre.
    res.set(gameFileHeaders(mimeOf(full), false));
    res.sendFile(full);
    return;
  }
  const row = await gameFile(id, file);
  if (!row) {
    res.status(404).end();
    return;
  }
  // Jogo enviado nunca muda (para trocar, apaga e envia de novo): cache eterno.
  res.set(gameFileHeaders(row.mime, true));
  res.send(row.data);
});
