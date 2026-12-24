import express, { Router } from 'express';
import { currentUserId, param, parse } from '../http.js';
import { mapSizeSchema, openOverlay, requireGm, setMapImage, setNoteImage, setTokenImage } from '../table.js';
import { rawImage } from './profile.js';

/** Imagens da mesa de RPG (o resto vai pelo socket: table.ts). O app já manda a imagem reduzida. */
export const tableRouter = Router();
/** Overlay da live: a página do OBS não faz login; o segredo está no próprio link. */
export const tableOverlayRouter = Router();
tableOverlayRouter.get('/table-overlay/:serverId/:key', async (req, res) => {
  await openOverlay(param(req, 'serverId'), param(req, 'key'), res);
});

const rawMap = express.raw({ type: () => true, limit: 8 * 1024 * 1024 });

// O papel é conferido antes de ler o arquivo.
const gmOnly: express.RequestHandler = async (req, _res, next) => {
  await requireGm(param(req, 'id'), currentUserId(req));
  next();
};

tableRouter.put('/servers/:id/table/scenes/:sceneId/map', gmOnly, rawMap, async (req, res) => {
  await setMapImage(param(req, 'id'), param(req, 'sceneId'), req.body, parse(mapSizeSchema, req.query));
  res.status(204).end();
});

tableRouter.put('/servers/:id/table/tokens/:tokenId/image', gmOnly, rawImage, async (req, res) => {
  await setTokenImage(param(req, 'id'), param(req, 'tokenId'), req.body);
  res.status(204).end();
});

tableRouter.delete('/servers/:id/table/tokens/:tokenId/image', gmOnly, async (req, res) => {
  await setTokenImage(param(req, 'id'), param(req, 'tokenId'), null);
  res.status(204).end();
});

tableRouter.put('/servers/:id/table/notes/:noteId/image', gmOnly, rawImage, async (req, res) => {
  await setNoteImage(param(req, 'id'), param(req, 'noteId'), req.body);
  res.status(204).end();
});

tableRouter.delete('/servers/:id/table/notes/:noteId/image', gmOnly, async (req, res) => {
  await setNoteImage(param(req, 'id'), param(req, 'noteId'), null);
  res.status(204).end();
});
