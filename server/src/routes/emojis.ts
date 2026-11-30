/**
 * Emojis personalizados (M13): imagens pequenas com nome, usadas como :nome: nas mensagens
 * (o texto enviado é <:nome:id>) e como reação (chave c:id) dentro do servidor.
 */
import express, { Router } from 'express';
import { z } from 'zod';
import { q, tx } from '../db.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import { detectImage, storeImage } from '../media.js';
import { Perm, requireMember, requirePerm } from '../permissions.js';
import * as rt from '../realtime.js';
import { audit } from '../audit.js';

export const emojisRouter = Router();

export const MAX_EMOJIS = 50;
export const MAX_EMOJI_BYTES = 256 * 1024;

export interface EmojiRow {
  id: string;
  server_id: string;
  name: string;
  animated: boolean;
  created_by: string | null;
  created_at: string | number;
}

export const toEmoji = (r: EmojiRow) => ({
  id: r.id,
  serverId: r.server_id,
  name: r.name,
  animated: r.animated,
  createdBy: r.created_by,
  createdAt: Number(r.created_at),
});

export async function listEmojis(serverId: string) {
  const rows = await q.all<EmojiRow>('SELECT * FROM emojis WHERE server_id = $1 ORDER BY created_at, id', serverId);
  return rows.map(toEmoji);
}

export async function getEmoji(id: string) {
  return q.one<EmojiRow>('SELECT * FROM emojis WHERE id = $1', id);
}

const emojiName = z
  .string('Informe o nome do emoji')
  .trim()
  .regex(/^[A-Za-z0-9_]{2,32}$/, 'O nome precisa ter de 2 a 32 letras, números ou _ (sem espaços nem acentos).');

async function broadcast(serverId: string) {
  rt.emitToServer(serverId, 'emojis:update', { serverId, emojis: await listEmojis(serverId) });
}

async function nameTaken(serverId: string, name: string, exceptId?: string) {
  const row = await q.one<{ id: string }>(
    'SELECT id FROM emojis WHERE server_id = $1 AND lower(name) = lower($2) AND id <> $3',
    serverId,
    name,
    exceptId ?? '',
  );
  return !!row;
}

const rawEmoji = express.raw({ type: () => true, limit: MAX_EMOJI_BYTES });

emojisRouter.get('/servers/:id/emojis', async (req, res) => {
  const serverId = param(req, 'id');
  await requireMember(serverId, currentUserId(req));
  res.json(await listEmojis(serverId));
});

emojisRouter.post('/servers/:id/emojis', rawEmoji, async (req, res) => {
  const serverId = param(req, 'id');
  const me = currentUserId(req);
  await requirePerm(serverId, me, Perm.MANAGE_EMOJIS, 'gerenciar emojis');
  const name = parse(emojiName, req.query.name);
  if (await nameTaken(serverId, name)) throw new HttpError(409, `Já existe um emoji chamado :${name}:.`);
  const animated = Buffer.isBuffer(req.body) && detectImage(req.body) === 'image/gif';
  const id = await tx(async (t) => {
    const count = await t.one<{ n: string }>('SELECT count(*) AS n FROM emojis WHERE server_id = $1', serverId);
    if (Number(count?.n ?? 0) >= MAX_EMOJIS) throw new HttpError(400, `O servidor já tem ${MAX_EMOJIS} emojis, o máximo.`);
    const mediaId = await storeImage(t, req.body, me);
    await t.run(
      'INSERT INTO emojis (id, server_id, name, animated, created_by, created_at) VALUES ($1, $2, $3, $4, $5, $6)',
      mediaId,
      serverId,
      name,
      animated,
      me,
      Date.now(),
    );
    return mediaId;
  });
  await audit(serverId, me, 'emoji.create', { type: 'emoji', id, name });
  await broadcast(serverId);
  res.status(201).json(toEmoji((await getEmoji(id))!));
});

async function emojiTarget(id: string, me: string) {
  const row = await getEmoji(id);
  if (!row) throw new HttpError(404, 'Emoji não encontrado');
  await requirePerm(row.server_id, me, Perm.MANAGE_EMOJIS, 'gerenciar emojis');
  return row;
}

emojisRouter.patch('/emojis/:id', async (req, res) => {
  const me = currentUserId(req);
  const row = await emojiTarget(param(req, 'id'), me);
  const name = parse(z.object({ name: emojiName }), req.body).name;
  if (name !== row.name) {
    if (await nameTaken(row.server_id, name, row.id)) throw new HttpError(409, `Já existe um emoji chamado :${name}:.`);
    await q.run('UPDATE emojis SET name = $2 WHERE id = $1', row.id, name);
    await audit(row.server_id, me, 'emoji.update', { type: 'emoji', id: row.id, name }, [{ key: 'name', old: row.name, new: name }]);
    await broadcast(row.server_id);
  }
  res.json(toEmoji((await getEmoji(row.id))!));
});

emojisRouter.delete('/emojis/:id', async (req, res) => {
  const me = currentUserId(req);
  const row = await emojiTarget(param(req, 'id'), me);
  // Apagar a imagem apaga o emoji (ON DELETE CASCADE). Mensagens antigas mostram :nome: no lugar.
  await q.run('DELETE FROM media WHERE id = $1', row.id);
  await audit(row.server_id, me, 'emoji.delete', { type: 'emoji', id: row.id, name: row.name });
  await broadcast(row.server_id);
  res.status(204).end();
});
