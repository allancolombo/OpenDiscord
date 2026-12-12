import { Router } from 'express';
import { z } from 'zod';
import { currentUserId, parse } from '../http.js';
import { avatarLookSchema, getOfficeLook, removeOfficeSkin, saveOfficeLook, saveOfficeSkin } from '../office.js';
import { rawImage } from './profile.js';

/** O boneco de cada pessoa no escritório virtual: as opções e a skin no molde (office.ts). */
export const officeLookRouter = Router();

officeLookRouter.get('/me/office-look', async (req, res) => {
  res.json(await getOfficeLook(currentUserId(req)));
});

const saveSchema = z.object({ look: avatarLookSchema, dropSkin: z.boolean().optional() });

officeLookRouter.put('/me/office-look', async (req, res) => {
  const body = parse(saveSchema, req.body);
  res.json(await saveOfficeLook(currentUserId(req), body.look, body.dropSkin ?? false));
});

officeLookRouter.put('/me/office-skin', rawImage, async (req, res) => {
  res.json(await saveOfficeSkin(currentUserId(req), req.body));
});

officeLookRouter.delete('/me/office-skin', async (req, res) => {
  res.json(await removeOfficeSkin(currentUserId(req)));
});
