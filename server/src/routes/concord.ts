/** Perfil oficial do Concord: cápsula do tempo, cobranças de quem não leu e os avisos do painel de admin. */
import { Router } from 'express';
import { z } from 'zod';
import { getCapsule, MAX_ANSWER, saveCapsule } from '../concordCapsule.js';
import { pendingNag } from '../concordNag.js';
import { createNotice, listNotices, reachableCount } from '../concordNotices.js';
import { isAdmin } from '../games.js';
import { currentUserId, HttpError, param, parse } from '../http.js';

export const concordRouter = Router();

concordRouter.get('/me/concord-nag', async (req, res) => {
  res.json({ nag: await pendingNag(currentUserId(req)) });
});

const yearParam = z.coerce.number().int().min(2026).max(2100);
concordRouter.get('/me/capsules/:year', async (req, res) => {
  res.json(await getCapsule(currentUserId(req), parse(yearParam, param(req, 'year'))));
});

const answerSchema = z.object({ answer: z.string().trim().min(1, 'Escreva alguma coisa antes de lacrar.').max(MAX_ANSWER) });
concordRouter.put('/me/capsules/:year', async (req, res) => {
  const { answer } = parse(answerSchema, req.body);
  res.json(await saveCapsule(currentUserId(req), parse(yearParam, param(req, 'year')), answer));
});

async function requireAdmin(userId: string) {
  if (!(await isAdmin(userId))) throw new HttpError(403, 'Só para administradores.');
}

concordRouter.get('/admin/concord-notices', async (req, res) => {
  await requireAdmin(currentUserId(req));
  const [notices, reach] = await Promise.all([listNotices(), reachableCount()]);
  res.json({ notices, reach });
});

const noticeSchema = z.object({
  text: z.string().trim().min(1, 'Escreva a mensagem.').max(4000),
  /** nomes de usuário, sem @; null = todo mundo */
  to: z.array(z.string().trim().toLowerCase().min(1).max(40)).min(1).max(50).nullable(),
  nag: z.boolean(),
});
concordRouter.post('/admin/concord-notices', async (req, res) => {
  const me = currentUserId(req);
  await requireAdmin(me);
  const { text, to, nag } = parse(noticeSchema, req.body);
  await createNotice(me, text, to && [...new Set(to)], nag);
  res.status(201).json({ ok: true });
});
