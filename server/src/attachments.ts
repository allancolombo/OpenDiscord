import { randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Request } from 'express';
import { MAX_UPLOAD_MB, UPLOADS_DIR } from './config.js';
import { q, type Queries } from './db.js';
import { HttpError } from './http.js';

export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_MESSAGE = 10;
/** Enviados e não usados numa mensagem por mais que isso são apagados. */
const PENDING_TTL_MS = 60 * 60 * 1000;

/** Tipos que o navegador pode abrir no próprio app. Todo o resto é sempre baixado. */
const INLINE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'video/mp4',
  'video/webm',
  'audio/mpeg',
  'audio/ogg',
  'audio/wav',
  'audio/webm',
]);

export const isInline = (mime: string) => INLINE_TYPES.has(mime);

export const ATTACHMENT_ID = /^[a-f0-9]{32}$/;
const filePath = (id: string) => path.join(UPLOADS_DIR, id);

export async function ensureUploadsDir() {
  await mkdir(UPLOADS_DIR, { recursive: true });
}

/** Nome seguro para exibir e para o download (sem caminhos nem caracteres de controle). */
export function cleanFilename(raw: string): string {
  let name = raw;
  try {
    name = decodeURIComponent(raw);
  } catch {
    // usa como veio
  }
  name = path.basename(name.replace(/\\/g, '/')).replace(/[\u0000-\u001f\u007f"]/g, '').trim();
  if (!name || name === '.' || name === '..') name = 'arquivo';
  return name.slice(0, 180);
}

export function cleanMime(raw: string | undefined): string {
  const mime = (raw ?? '').split(';')[0]!.trim().toLowerCase();
  return /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(mime) ? mime : 'application/octet-stream';
}

/** Grava o corpo da requisição em disco, abortando se passar do limite. Devolve o tamanho. */
export async function saveUpload(req: Request, id: string): Promise<number> {
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) {
    throw new HttpError(413, `Arquivo grande demais (máximo de ${MAX_UPLOAD_MB} MB).`);
  }
  let size = 0;
  const dest = filePath(id);
  try {
    await pipeline(
      req,
      async function* (source) {
        for await (const chunk of source as AsyncIterable<Buffer>) {
          size += chunk.length;
          if (size > MAX_UPLOAD_BYTES) throw new HttpError(413, `Arquivo grande demais (máximo de ${MAX_UPLOAD_MB} MB).`);
          yield chunk;
        }
      },
      createWriteStream(dest, { flags: 'wx' }),
    );
  } catch (err) {
    await rm(dest, { force: true });
    throw err;
  }
  if (size === 0) {
    await rm(dest, { force: true });
    throw new HttpError(400, 'Arquivo vazio.');
  }
  return size;
}

export const newAttachmentId = () => randomBytes(16).toString('hex');

export const attachmentUrl = (id: string, filename: string) =>
  `/api/attachments/${id}/${encodeURIComponent(filename)}`;

export interface AttachmentRow {
  id: string;
  message_id: number | null;
  channel_id: string;
  uploader_id: string;
  filename: string;
  mime: string;
  size: number;
  position: number;
  created_at: number;
}

export const toAttachment = (a: Pick<AttachmentRow, 'id' | 'filename' | 'mime' | 'size'>) => ({
  id: a.id,
  filename: a.filename,
  mime: a.mime,
  size: a.size,
  url: attachmentUrl(a.id, a.filename),
});

export type PublicAttachment = ReturnType<typeof toAttachment>;

/**
 * Liga anexos enviados por `userId` neste canal a uma mensagem nova (dentro da transação).
 * Recusa ids de outra pessoa, de outro canal ou já usados.
 */
export async function claimAttachments(t: Queries, ids: string[], userId: string, channelId: string, messageId: number) {
  for (const [i, id] of ids.entries()) {
    const n = await t.run(
      `UPDATE attachments SET message_id = $1, position = $2
        WHERE id = $3 AND uploader_id = $4 AND channel_id = $5 AND message_id IS NULL`,
      messageId,
      i,
      id,
      userId,
      channelId,
    );
    if (n !== 1) throw new HttpError(400, 'Anexo inválido ou expirado. Envie o arquivo de novo.');
  }
}

/** Apaga do disco arquivos sem registro no banco e pendentes antigos. */
export async function sweepAttachments() {
  const cutoff = Date.now() - PENDING_TTL_MS;
  await q.run('DELETE FROM attachments WHERE message_id IS NULL AND created_at < $1', cutoff);
  let names: string[];
  try {
    names = await readdir(UPLOADS_DIR);
  } catch {
    return;
  }
  const files = names.filter((n) => ATTACHMENT_ID.test(n));
  if (!files.length) return;
  const known = new Set(
    (await q.all<{ id: string }>('SELECT id FROM attachments WHERE id = ANY($1)', files)).map((r) => r.id),
  );
  for (const name of files) {
    if (known.has(name)) continue;
    // Arquivo recém-gravado pode ainda não ter a linha no banco: só apaga se for antigo.
    const info = await stat(filePath(name)).catch(() => null);
    if (info && info.mtimeMs < Date.now() - 10 * 60 * 1000) await rm(filePath(name), { force: true });
  }
}

/** Apaga logo os arquivos de linhas que acabaram de ser removidas. */
export async function removeFiles(ids: string[]) {
  await Promise.all(ids.map((id) => rm(filePath(id), { force: true })));
}

export const attachmentFile = filePath;
