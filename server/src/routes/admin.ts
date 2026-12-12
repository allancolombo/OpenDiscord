/** Painel de admin: validar os jogos que o app desktop detectou. */
import express, { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { q, tx } from '../db.js';
import { deleteMedia } from '../media.js';
import { changeItem, changeSchema, createItem, createSchema, deleteItem, listProfileItems, loadProfileItems, setItemFile } from '../profileItems.js';
import { iconPreviews, iconSets, searchIcons } from '../iconCatalog.js';
import { MAX_IMAGE_BYTES } from '../config.js';

/** Fonte ou imagem (GIF de decoração/efeito) de um item de personalização. */
const MAX_PROFILE_ITEM_BYTES = 8 * 1024 * 1024;
import { cleanColor, cleanExe, iconFromApp, seenGame, clearIcon, deleteGame, isAdmin, listGames, setIcon, updateGame } from '../games.js';
import { reloadGame } from '../games.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import { getMailConfig, mailStatus, saveMailConfig, sendTestMail } from '../mail.js';
import * as rt from '../realtime.js';
import { isInviteOnly, setInviteOnly } from '../signupInvites.js';
import { applyCandidate, deleteAlias, findCandidates, listAliases, lookupGame, saveAlias, type Candidate } from '../gameLookup.js';

export const adminRouter = Router();

// ---------------------------------------------------------------------------
// U9: itens de personalização do perfil (fontes, temas, degradês, decorações, efeitos)
// ---------------------------------------------------------------------------

/** Para o editor de perfil de todo mundo: só os ativos. */
adminRouter.get('/profile-items', async (req, res) => {
  res.json(await listProfileItems(false, currentUserId(req)));
});

// Catálogo de ícones (Admin > Personalização): busca no Iconify pelo servidor, com a prévia de cada
// ícone pronta; o navegador não fala com o Iconify. Sem busca, só a lista de coleções.
const iconQuery = z.object({ q: z.string().max(60).optional(), set: z.string().max(40).optional() });
adminRouter.get('/admin/icons', requireAdmin, async (req, res) => {
  const { q: query, set } = parse(iconQuery, req.query);
  if (!query?.trim()) {
    res.json({ icons: [], sets: iconSets() });
    return;
  }
  const hits = await searchIcons(query, { set: set || undefined, limit: 60 });
  const svgs = await iconPreviews(hits);
  res.json({ icons: hits.filter((h) => svgs.has(h.id)).map((h) => ({ ...h, svg: svgs.get(h.id) })), sets: iconSets() });
});

adminRouter.get('/admin/profile-items', requireAdmin, async (_req, res) => {
  res.json(await listProfileItems(true));
});

adminRouter.post('/admin/profile-items', requireAdmin, async (req, res) => {
  res.json(await createItem(parse(createSchema, req.body), currentUserId(req)));
});

adminRouter.patch('/admin/profile-items/:id', requireAdmin, async (req, res) => {
  const item = await changeItem(param(req, 'id'), parse(changeSchema, req.body));
  if (!item) throw new HttpError(404, 'Item não encontrado.');
  res.json(item);
});

adminRouter.put(
  '/admin/profile-items/:id/file',
  requireAdmin,
  express.raw({ type: () => true, limit: MAX_PROFILE_ITEM_BYTES }),
  async (req, res) => {
    const id = param(req, 'id');
    const item = await tx(async (t) => {
      const { item, old } = await setItemFile(t, id, req.body, currentUserId(req));
      await deleteMedia(t, old);
      return item;
    });
    await loadProfileItems();
    res.json(item);
  },
);

adminRouter.delete('/admin/profile-items/:id', requireAdmin, async (req, res) => {
  const id = param(req, 'id');
  const media = await tx((t) => deleteItem(t, id).then(async (m) => {
    if (m) await deleteMedia(t, m);
    return m;
  }));
  if (media === undefined) throw new HttpError(404, 'Item não encontrado.');
  await loadProfileItems();
  res.status(204).end();
});

async function requireAdmin(req: Request, _res: Response, next: NextFunction) {
  if (!(await isAdmin(currentUserId(req)))) throw new HttpError(403, 'Só para administradores.');
  next();
}

/** Executáveis marcados como jogo à mão (o app desktop detecta mesmo em janela). */
adminRouter.get('/games/forced', async (_req, res) => {
  const rows = await q.all<{ exe: string }>("SELECT exe FROM games WHERE forced AND status <> 'rejected'");
  res.json(rows.map((r) => r.exe));
});

/**
 * "Selecionar processo": a pessoa escolhe o programa que é o jogo. Entra na lista direto
 * (aprovado, se for novo; o admin ainda pode renomear ou rejeitar no painel).
 */
adminRouter.post('/games/forced', async (req, res) => {
  const userId = currentUserId(req);
  const exe = cleanExe(req.body?.exe);
  if (!exe) throw new HttpError(400, 'Programa inválido.');
  const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 120) || null : null;
  const existing = await q.one<{ status: string }>('SELECT status FROM games WHERE exe = $1', exe);
  if (existing?.status === 'rejected') throw new HttpError(400, 'Esse programa foi recusado pela administração.');
  await seenGame(exe, title, userId, iconFromApp(req.body?.icon), cleanColor(req.body?.color));
  await q.run(
    `UPDATE games SET forced = TRUE, status = CASE WHEN status = 'pending' THEN 'approved' ELSE status END WHERE exe = $1`,
    exe,
  );
  await reloadGame(exe);
  await rt.gameChanged(exe);
  res.json({ ok: true });
});

/** O app pergunta para mostrar (ou não) o painel. */
adminRouter.get('/admin/me', async (req, res) => {
  res.json({ admin: await isAdmin(currentUserId(req)) });
});

adminRouter.get('/admin/games', requireAdmin, async (_req, res) => {
  const games = await listGames();
  const playing = rt.playersByGame();
  const ids = [...new Set([...Object.values(playing).flat(), ...games.map((g) => g.firstUserId).filter((x): x is string => !!x)])];
  const users = ids.length
    ? await q.all<{ id: string; display_name: string; username: string }>('SELECT id, display_name, username FROM users WHERE id = ANY($1)', ids)
    : [];
  const name = new Map(users.map((u) => [u.id, u.display_name || u.username]));
  res.json(
    games.map((g) => ({
      ...g,
      firstUser: g.firstUserId ? (name.get(g.firstUserId) ?? null) : null,
      playingNow: (playing[g.exe] ?? []).map((id) => name.get(id) ?? 'Usuário'),
    })),
  );
});

const change = z.object({
  name: z.string().trim().min(1, 'Informe o nome do jogo').max(64, 'Nome muito longo').optional(),
  status: z.enum(['pending', 'approved', 'rejected']).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Cor inválida').nullable().optional(),
});

adminRouter.patch('/admin/games/:exe', requireAdmin, async (req, res) => {
  const exe = param(req, 'exe');
  const game = await updateGame(exe, parse(change, req.body));
  if (!game) throw new HttpError(404, 'Jogo não encontrado.');
  await rt.gameChanged(exe);
  res.json(game);
});

adminRouter.delete('/admin/games/:exe', requireAdmin, async (req, res) => {
  const exe = param(req, 'exe');
  if (!(await deleteGame(exe))) throw new HttpError(404, 'Jogo não encontrado.');
  await rt.gameChanged(exe);
  res.status(204).end();
});

/** Imagem do jogo enviada pelo admin (bytes crus no corpo, como a foto de perfil). */
adminRouter.put('/admin/games/:exe/icon', requireAdmin, express.raw({ type: () => true, limit: MAX_IMAGE_BYTES }), async (req, res) => {
  const exe = param(req, 'exe');
  // A página calcula a cor predominante da imagem e manda em ?color=%23rrggbb.
  const game = await setIcon(exe, req.body, currentUserId(req), true, cleanColor(req.query.color));
  if (!game) throw new HttpError(404, 'Jogo não encontrado.');
  await rt.gameChanged(exe);
  res.json(game);
});

adminRouter.delete('/admin/games/:exe/icon', requireAdmin, async (req, res) => {
  const exe = param(req, 'exe');
  const game = await clearIcon(exe);
  if (!game) throw new HttpError(404, 'Jogo não encontrado.');
  await rt.gameChanged(exe);
  res.json(game);
});

/** Busca de novo na Steam/IGDB (atualiza as sugestões; com nota alta já aplica). */
adminRouter.post('/admin/games/:exe/lookup', requireAdmin, async (req, res) => {
  const exe = param(req, 'exe');
  const row = await lookupGame(exe, true);
  if (!row) throw new HttpError(404, 'Jogo não encontrado.');
  await rt.gameChanged(exe);
  res.json((await listGames()).find((g) => g.exe === exe));
});

/** Busca livre (o admin digita o nome): não grava nada, só devolve os resultados. */
adminRouter.get('/admin/games-search', requireAdmin, async (req, res) => {
  const { q: term } = parse(z.object({ q: z.string().trim().min(2).max(80) }), req.query);
  res.json(await findCandidates(`${term}.exe`, term));
});

const candidate = z.object({
  id: z.string().regex(/^(steam|igdb|alias):[\w .-]{1,80}$/),
  source: z.enum(['steam', 'igdb', 'alias']),
  name: z.string().trim().min(1).max(120),
  image: z.string().url().max(400).nullable(),
  score: z.number().min(0).max(1),
});

/** Usar um resultado: nome, capa (a cor sai dela) e o vínculo com o jogo da base externa. */
adminRouter.post('/admin/games/:exe/apply', requireAdmin, async (req, res) => {
  const exe = param(req, 'exe');
  const c = parse(candidate, req.body) as Candidate;
  // A imagem só é baixada de hosts conhecidos (fetchCover confere).
  const row = await applyCandidate(exe, c, currentUserId(req), true);
  if (!row) throw new HttpError(404, 'Jogo não encontrado.');
  await rt.gameChanged(exe);
  res.json((await listGames()).find((g) => g.exe === exe));
});

adminRouter.get('/admin/game-aliases', requireAdmin, async (_req, res) => {
  res.json(await listAliases());
});

adminRouter.put('/admin/game-aliases', requireAdmin, async (req, res) => {
  const body = parse(
    z.object({
      keyword: z.string().trim().min(2, 'Palavra-chave muito curta').max(40),
      name: z.string().trim().min(1, 'Informe o nome do jogo').max(64),
    }),
    req.body,
  );
  await saveAlias(body.keyword, body.name);
  res.json(await listAliases());
});

adminRouter.delete('/admin/game-aliases/:keyword', requireAdmin, async (req, res) => {
  if (!(await deleteAlias(param(req, 'keyword')))) throw new HttpError(404, 'Palavra-chave não encontrada.');
  res.status(204).end();
});

// ---------------------------------------------------------------------------
// E-mail (A1): configurar o SMTP e enviar um teste. Só superadmin (requireAdmin).
// ---------------------------------------------------------------------------

// Recursos que o superadmin liga e desliga para todo mundo.
adminRouter.get('/admin/features', requireAdmin, async (_req, res) => {
  res.json({ nudge: rt.isNudgeEnabled(), inviteOnly: isInviteOnly() });
});

adminRouter.put('/admin/features', requireAdmin, async (req, res) => {
  const body = parse(z.object({ nudge: z.boolean().optional(), inviteOnly: z.boolean().optional() }), req.body);
  if (body.nudge !== undefined) await rt.setNudgeEnabled(body.nudge);
  if (body.inviteOnly !== undefined) await setInviteOnly(body.inviteOnly);
  res.json({ nudge: rt.isNudgeEnabled(), inviteOnly: isInviteOnly() });
});

adminRouter.get('/admin/mail', requireAdmin, async (_req, res) => {
  res.json(mailStatus());
});

const mailConfigSchema = z.object({
  host: z.string().trim().min(1, 'Informe o servidor SMTP').max(255),
  port: z.coerce.number().int().min(1).max(65535),
  secure: z.boolean(),
  user: z.string().trim().max(255).optional().default(''),
  // Vazio = manter a senha já salva (o painel não recebe a senha de volta para reexibir).
  pass: z.string().max(255).optional(),
  from: z.string().trim().min(3, 'Informe o remetente').max(255),
});

adminRouter.put('/admin/mail', requireAdmin, async (req, res) => {
  const body = parse(mailConfigSchema, req.body);
  const current = getMailConfig();
  const pass = body.pass && body.pass.length > 0 ? body.pass : (current?.pass ?? '');
  await saveMailConfig({ host: body.host, port: body.port, secure: body.secure, user: body.user, pass, from: body.from });
  res.json(mailStatus());
});

/** Volta a usar o ambiente (SMTP_URL), apagando a config do banco. */
adminRouter.delete('/admin/mail', requireAdmin, async (_req, res) => {
  await saveMailConfig(null);
  res.json(mailStatus());
});

adminRouter.post('/admin/mail/test', requireAdmin, async (req, res) => {
  const { to } = parse(z.object({ to: z.string().trim().max(254).email('E-mail inválido') }), req.body);
  try {
    await sendTestMail(to);
  } catch (err) {
    throw new HttpError(400, `Não deu para enviar: ${err instanceof Error ? err.message : String(err)}`);
  }
  res.json({ ok: true });
});
