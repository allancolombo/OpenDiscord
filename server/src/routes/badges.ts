/** U8: catálogo das insígnias e o que só a administração (superadmin) pode fazer com elas. */
import { Router } from 'express';
import { z } from 'zod';
import { announce, badgeDef, badgeHolders, BADGES, grantBadge, revokeBadge, TIERS } from '../badges.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import { getUser } from '../repo.js';
import { isSuperadmin } from '../superadmin.js';

export const badgesRouter = Router();

/** Nomes, como se ganha, limites de cada nível e quantas pessoas têm cada uma. */
badgesRouter.get('/badges', async (_req, res) => {
  res.json({ tiers: TIERS, badges: BADGES, holders: await badgeHolders() });
});

function grantable(req: Parameters<typeof param>[0]) {
  const me = currentUserId(req);
  if (!isSuperadmin(me)) throw new HttpError(403, 'Só a administração do Concord pode dar ou tirar esta insígnia.');
  const def = badgeDef(param(req, 'badge'));
  if (!def) throw new HttpError(404, 'Insígnia não encontrada.');
  if (!def.grantable) throw new HttpError(400, `A insígnia ${def.name} não é dada à mão.`);
  return { me, def };
}

badgesRouter.put('/admin/users/:id/badges/:badge', async (req, res) => {
  const { me, def } = grantable(req);
  const { note } = parse(
    z.object({ note: z.string().trim().max(120, 'O recado pode ter até 120 caracteres.').nullable().optional() }),
    req.body ?? {},
  );
  const id = param(req, 'id');
  const user = await getUser(id);
  if (!user || user.deleted_at) throw new HttpError(404, 'Pessoa não encontrada');
  const isNew = await grantBadge(id, def.id, me, def.id === 'honor' ? note || null : null);
  if (isNew) announce(id, [{ id: def.id, tier: 1 }]);
  res.json({ ok: true, new: isNew });
});

badgesRouter.delete('/admin/users/:id/badges/:badge', async (req, res) => {
  const { def } = grantable(req);
  if (!(await revokeBadge(param(req, 'id'), def.id))) throw new HttpError(404, 'A pessoa não tem esta insígnia.');
  res.status(204).end();
});
