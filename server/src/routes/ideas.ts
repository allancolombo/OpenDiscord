/**
 * Ideias da comunidade: qualquer pessoa manda uma ideia de melhoria (estrela no topo do app) e vê
 * o mural com as ideias de todos; a administração (superadmin) marca como feita.
 * Ideia anônima: o servidor nunca manda quem foi (author null, o app mostra @anônimo), nem para a
 * administração; só a própria pessoa sabe que é dela (mine), para poder apagar.
 * Imagens: a pessoa envia cada imagem antes (POST /ideas/images, vira mídia pública por id) e manda
 * os ids junto com a ideia, para mostrar melhor o que quer.
 */
import { Router } from 'express';
import { z } from 'zod';
import { newId, q, tx } from '../db.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import { toPublicUser } from '../repo.js';
import { ideasApproved } from '../badges.js';
import { createJob, ideasPrompt } from '../claudeLink.js';
import { isSuperadmin } from '../superadmin.js';
import { deleteMedia, storeImage } from '../media.js';
import { rawImage } from './profile.js';

export const ideasRouter = Router();

/** Por pessoa, por dia (evita enxurrada). */
const MAX_PER_DAY = 5;
const DAY = 24 * 60 * 60 * 1000;
/** Imagens por ideia, e envios de imagem por pessoa por hora (inclui as que a pessoa tirou antes de mandar). */
const MAX_IMAGES = 4;
const MAX_IMAGE_UPLOADS_PER_HOUR = 20;
const HOUR = 60 * 60 * 1000;
const MEDIA_ID = /^[0-9a-f]{32}$/;

type IdeaRow = {
  id: string;
  text: string;
  created_at: string;
  done_at: string | null;
  anonymous: boolean;
  image_ids: string[] | null;
  user_id: string;
  username: string;
  display_name: string | null;
  avatar_color: string | null;
  avatar_id: string | null;
};

async function listIdeas(me: string) {
  const rows = await q.all<IdeaRow>(
    `SELECT i.id, i.text, i.created_at, i.done_at, i.anonymous, i.image_ids, u.id AS user_id, u.username, u.display_name, u.avatar_color, u.avatar_id
       FROM ideas i JOIN users u ON u.id = i.user_id
      ORDER BY (i.done_at IS NOT NULL), i.created_at DESC
      LIMIT 300`,
  );
  return rows.map((r) => ({
    id: r.id,
    text: r.text,
    createdAt: Number(r.created_at),
    doneAt: r.done_at === null ? null : Number(r.done_at),
    mine: r.user_id === me,
    anonymous: r.anonymous,
    /** ids de mídia: a imagem fica em /api/media/<id> */
    images: r.image_ids ?? [],
    author: r.anonymous ? null : toPublicUser({ id: r.user_id, username: r.username, display_name: r.display_name, avatar_color: r.avatar_color, avatar_id: r.avatar_id } as Parameters<typeof toPublicUser>[0]),
  }));
}

ideasRouter.get('/ideas', async (req, res) => {
  res.json(await listIdeas(currentUserId(req)));
});

const ideaSchema = z.object({
  text: z.string().trim().min(5, 'Conte um pouco mais (pelo menos 5 letras).').max(1000, 'A ideia vai até 1000 caracteres.'),
  anonymous: z.boolean().optional(),
  images: z.array(z.string().regex(MEDIA_ID)).max(MAX_IMAGES, `No máximo ${MAX_IMAGES} imagens por ideia.`).optional(),
});

async function ideasToday(me: string) {
  const recent = await q.one<{ n: string }>(`SELECT COUNT(*) AS n FROM ideas WHERE user_id = $1 AND created_at > $2`, me, Date.now() - DAY);
  return Number(recent?.n ?? 0);
}

const recentImageUploads = new Map<string, number[]>();

/** Envia uma imagem para anexar a uma ideia (corpo cru, PNG/JPG/WEBP/GIF até 2 MB). */
ideasRouter.post('/ideas/images', rawImage, async (req, res) => {
  const me = currentUserId(req);
  if ((await ideasToday(me)) >= MAX_PER_DAY) throw new HttpError(429, `Você já mandou ${MAX_PER_DAY} ideias hoje. Volte amanhã.`);
  const now = Date.now();
  const recent = (recentImageUploads.get(me) ?? []).filter((t) => now - t < HOUR);
  if (recent.length >= MAX_IMAGE_UPLOADS_PER_HOUR) throw new HttpError(429, 'Muitas imagens em pouco tempo. Tente de novo mais tarde.');
  const id = await tx((t) => storeImage(t, req.body, me));
  recent.push(now);
  recentImageUploads.set(me, recent);
  res.status(201).json({ id });
});

ideasRouter.post('/ideas', async (req, res) => {
  const me = currentUserId(req);
  const { text, anonymous = false, images: rawImages = [] } = parse(ideaSchema, req.body ?? {});
  const images = [...new Set(rawImages)];
  if ((await ideasToday(me)) >= MAX_PER_DAY) throw new HttpError(429, `Você já mandou ${MAX_PER_DAY} ideias hoje. Volte amanhã.`);
  if (images.length) {
    // Só imagens que a própria pessoa enviou e que ainda não estão em outra ideia.
    const ok = await q.one<{ n: string }>(
      `SELECT COUNT(*) AS n FROM media m
        WHERE m.id = ANY($1) AND m.owner_id = $2 AND m.mime LIKE 'image/%'
          AND NOT EXISTS (SELECT 1 FROM ideas i WHERE m.id = ANY(i.image_ids))`,
      images,
      me,
    );
    if (Number(ok?.n ?? 0) !== images.length) throw new HttpError(400, 'Alguma imagem não vale mais. Anexe de novo.');
  }
  await q.run(
    `INSERT INTO ideas (id, user_id, text, created_at, anonymous, image_ids) VALUES ($1, $2, $3, $4, $5, $6)`,
    newId(),
    me,
    text,
    Date.now(),
    anonymous,
    images,
  );
  res.status(201).json(await listIdeas(me));
});

/** A pessoa apaga a própria ideia (ainda não feita); a administração apaga qualquer uma. */
ideasRouter.delete('/ideas/:id', async (req, res) => {
  const me = currentUserId(req);
  const id = param(req, 'id');
  const gone = isSuperadmin(me)
    ? await q.all<{ image_ids: string[] | null }>(`DELETE FROM ideas WHERE id = $1 RETURNING image_ids`, id)
    : await q.all<{ image_ids: string[] | null }>(`DELETE FROM ideas WHERE id = $1 AND user_id = $2 AND done_at IS NULL RETURNING image_ids`, id, me);
  if (!gone.length) throw new HttpError(404, 'Ideia não encontrada.');
  // As imagens só existiam para a ideia: vão junto.
  for (const mediaId of gone[0]!.image_ids ?? []) await deleteMedia(q, mediaId);
  res.json(await listIdeas(me));
});

const doneSchema = z.object({ done: z.boolean() });

/** Administração: marca (ou desmarca) como feita. */
ideasRouter.patch('/admin/ideas/:id', async (req, res) => {
  const me = currentUserId(req);
  if (!isSuperadmin(me)) throw new HttpError(403, 'Só para a administração.');
  const { done } = parse(doneSchema, req.body ?? {});
  const id = param(req, 'id');
  const n = await q.run(
    `UPDATE ideas SET done_at = $2, done_by = $3 WHERE id = $1`,
    id,
    done ? Date.now() : null,
    done ? me : null,
  );
  if (!n) throw new HttpError(404, 'Ideia não encontrada.');
  if (done) void ideasApproved([id]).catch((err) => console.error('[insígnias] ideia aprovada', err));
  res.json(await listIdeas(me));
});

const implementSchema = z.object({ ideaIds: z.array(z.string().regex(/^[0-9a-f]{32}$/)).min(1, 'Escolha pelo menos uma ideia.').max(20, 'No máximo 20 ideias por versão.') });

/**
 * Administração: manda as ideias escolhidas para o Claude da máquina implementar numa branch (pedido
 * 'code'). Só um script com a permissão dada na máquina pega esse pedido; publicar é outro clique.
 */
ideasRouter.post('/admin/ideas/implement', async (req, res) => {
  const me = currentUserId(req);
  if (!isSuperadmin(me)) throw new HttpError(403, 'Só para a administração.');
  const { ideaIds } = parse(implementSchema, req.body ?? {});
  const rows = await q.all<{ id: string; text: string; anonymous: boolean; username: string; image_ids: string[] | null }>(
    `SELECT i.id, i.text, i.anonymous, i.image_ids, u.username FROM ideas i JOIN users u ON u.id = i.user_id
      WHERE i.id = ANY($1) AND i.done_at IS NULL ORDER BY i.created_at`,
    ideaIds,
  );
  if (!rows.length) throw new HttpError(400, 'Nenhuma dessas ideias está em aberto.');
  const prompt = ideasPrompt(rows.map((r) => ({ text: r.text, handle: r.anonymous ? '@anônimo' : `@${r.username}`, images: r.image_ids ?? [] })));
  const job = await createJob(me, prompt, [], null, 'code', { ideaIds: rows.map((r) => r.id) });
  res.status(201).json(job);
});
