/**
 * B2: armazenamento do bot. Cada bot guarda no servidor um JSON (até 5 MB) e lê de volta quando
 * liga, sem precisar de disco próprio. Só o bot dono acessa, com o token dele. O Lorito guarda aqui
 * sementes, níveis e configurações.
 */
import express, { Router, type NextFunction, type Request, type Response } from 'express';
import { q } from '../db.js';
import { currentUserId, HttpError } from '../http.js';

export const STORAGE_PATH = '/bots/@me/storage';

/** Só token de bot (pessoas não têm armazenamento de bot). Fica antes da leitura do corpo. */
function botOnly(req: Request, _res: Response, next: NextFunction) {
  next(req.isBot ? undefined : new HttpError(403, 'Só bots usam esta rota.'));
}

/** Corpo maior que o normal, lido só depois de conferir que é um bot. */
export const botStorageBody = [botOnly, express.json({ limit: '5mb' })];

export const botStorageRouter = Router();

botStorageRouter.get(STORAGE_PATH, botOnly, async (req, res) => {
  const row = await q.one<{ data: string }>('SELECT data FROM bot_storage WHERE bot_id = $1', currentUserId(req));
  // Já está guardado como JSON: vai direto, sem ler e escrever de novo.
  res.type('json').send(`{"data":${row?.data ?? 'null'}}`);
});

botStorageRouter.put(STORAGE_PATH, botOnly, async (req, res) => {
  const body = req.body as { data?: unknown } | undefined;
  if (!body || typeof body !== 'object' || Array.isArray(body) || !('data' in body)) {
    throw new HttpError(400, 'Mande { "data": ... } em JSON.');
  }
  await q.run(
    `INSERT INTO bot_storage (bot_id, data, updated_at) VALUES ($1, $2, $3)
     ON CONFLICT (bot_id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
    currentUserId(req),
    JSON.stringify(body.data ?? null),
    Date.now(),
  );
  res.status(204).end();
});
