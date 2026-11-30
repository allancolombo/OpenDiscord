import express, { Router } from 'express';
import { z } from 'zod';
import { MAX_IMAGE_BYTES } from '../config.js';
import { q, tx } from '../db.js';
import { currentUserId, parse } from '../http.js';
import { deleteMedia, storeImage } from '../media.js';
import { broadcastUserUpdate } from '../membership.js';
import { getUser, toPublicUser, type UserRow } from '../repo.js';
import * as rt from '../realtime.js';

export const profileRouter = Router();

/** Corpo cru (bytes da imagem); o tipo real é conferido pelos primeiros bytes. */
export const rawImage = express.raw({ type: () => true, limit: MAX_IMAGE_BYTES });

const profileSchema = z.object({
  displayName: z
    .string('Informe o nome de exibição')
    .trim()
    .min(1, 'Informe o nome de exibição')
    .max(32, 'O nome de exibição pode ter no máximo 32 caracteres'),
});

profileRouter.patch('/me', async (req, res) => {
  const me = currentUserId(req);
  const { displayName } = parse(profileSchema, req.body);
  await q.run('UPDATE users SET display_name = $2 WHERE id = $1', me, displayName);
  const user = (await getUser(me))!;
  await broadcastUserUpdate(user);
  res.json(toPublicUser(user));
});

profileRouter.put('/me/avatar', rawImage, async (req, res) => {
  const me = currentUserId(req);
  const user = await tx(async (t) => {
    const old = await t.one<{ avatar_id: string | null }>('SELECT avatar_id FROM users WHERE id = $1 FOR UPDATE', me);
    const mediaId = await storeImage(t, req.body, me);
    await t.run('UPDATE users SET avatar_id = $2 WHERE id = $1', me, mediaId);
    await deleteMedia(t, old?.avatar_id ?? null);
    return (await t.one<UserRow>('SELECT * FROM users WHERE id = $1', me))!;
  });
  await broadcastUserUpdate(user);
  res.json(toPublicUser(user));
});

profileRouter.delete('/me/avatar', async (req, res) => {
  const me = currentUserId(req);
  const user = await tx(async (t) => {
    const old = await t.one<{ avatar_id: string | null }>('SELECT avatar_id FROM users WHERE id = $1 FOR UPDATE', me);
    await t.run('UPDATE users SET avatar_id = NULL WHERE id = $1', me);
    await deleteMedia(t, old?.avatar_id ?? null);
    return (await t.one<UserRow>('SELECT * FROM users WHERE id = $1', me))!;
  });
  await broadcastUserUpdate(user);
  res.json(toPublicUser(user));
});

/** Status escolhido (U1): online, ausente, não perturbe ou invisível. Vale em todos os aparelhos. */
profileRouter.patch('/me/status', async (req, res) => {
  const me = currentUserId(req);
  const { status } = parse(z.object({ status: z.enum(['online', 'idle', 'dnd', 'invisible']) }), req.body);
  await q.run('UPDATE users SET status = $2 WHERE id = $1', me, status);
  await rt.setChosenStatus(me, status);
  res.json({ status });
});
