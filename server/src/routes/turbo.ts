/**
 * Turbo: a pessoa vê o próprio status (Configurações > Turbo); a administração (superadmin) dá e
 * tira por Configurações > Admin > Turbo. A assinatura paga ainda não abriu.
 */
import express, { Router } from 'express';
import { z } from 'zod';
import { currentUserId, HttpError, param, parse } from '../http.js';
import { decideNatal, natalStatus } from '../natalTheme.js';
import { claimTurboGift } from '../natalTurbo.js';
import { clearLockedStyle } from '../profileStyle.js';
import { isSuperadmin } from '../superadmin.js';
import { clearTurboSound, findPerson, grantTurbo, listTurbo, MAX_TURBO_DAYS, MAX_TURBO_SOUND_BYTES, revokeTurbo, setTurboSound, turboStatus } from '../turbo.js';

export const turboRouter = Router();

turboRouter.get('/turbo/me', async (req, res) => {
  res.json(await turboStatus(currentUserId(req)));
});

/** Tema de Natal: presente para todos, com ou sem Turbo (natalTheme.ts). */
turboRouter.get('/themes/natal', async (req, res) => {
  res.json(await natalStatus(currentUserId(req)));
});
turboRouter.put('/themes/natal', async (req, res) => {
  const { keep } = parse(z.object({ keep: z.boolean() }), req.body ?? {});
  res.json(await decideNatal(currentUserId(req), keep));
});

/** Presente do dia 25/12: o app pede ao abrir, e só a primeira vez dá os dias (natalTurbo.ts). */
turboRouter.post('/turbo/gift', async (req, res) => {
  res.json(await claimTurboGift(currentUserId(req)));
});

/** Som de entrada na chamada (Turbo): WAV de até 2 s, em bytes crus, recortado pelo app. */
const rawSound = express.raw({ type: () => true, limit: MAX_TURBO_SOUND_BYTES });
turboRouter.put('/turbo/sound', rawSound, async (req, res) => {
  res.json(await setTurboSound(currentUserId(req), req.body));
});
turboRouter.delete('/turbo/sound', async (req, res) => {
  res.json(await clearTurboSound(currentUserId(req)));
});

function onlySuperadmin(userId: string) {
  if (!isSuperadmin(userId)) throw new HttpError(403, 'Só para a administração.');
}

turboRouter.get('/admin/turbo', async (req, res) => {
  onlySuperadmin(currentUserId(req));
  res.json(await listTurbo());
});

const grantSchema = z.object({
  username: z.string().trim().min(1).max(64),
  note: z.string().trim().max(200).nullish(),
  /** por quantos dias (sem: sem prazo); dar de novo troca o prazo, contado de hoje */
  days: z.number().int().min(1, 'O prazo é de pelo menos 1 dia.').max(MAX_TURBO_DAYS, `O prazo vai até ${MAX_TURBO_DAYS} dias.`).nullish(),
});

turboRouter.post('/admin/turbo', async (req, res) => {
  const me = currentUserId(req);
  onlySuperadmin(me);
  const body = parse(grantSchema, req.body ?? {});
  const person = await findPerson(body.username);
  const isNew = await grantTurbo(person.id, me, body.note || null, body.days ?? null);
  res.status(isNew ? 201 : 200).json({ userId: person.id, username: person.username, displayName: person.display_name, isNew });
});

turboRouter.delete('/admin/turbo/:userId', async (req, res) => {
  onlySuperadmin(currentUserId(req));
  const removed = await revokeTurbo(param(req, 'userId'), clearLockedStyle);
  if (!removed) throw new HttpError(404, 'Essa pessoa não tem Turbo.');
  res.status(204).end();
});
