import type { Queries } from './db.js';
import { newId } from './db.js';
import { HttpError } from './http.js';

/** Identifica o formato pelos primeiros bytes (não confia no Content-Type do cliente). */
export function detectImage(buf: Buffer): string | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 6 && buf.subarray(0, 4).toString('ascii') === 'GIF8') return 'image/gif';
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

/** Valida e grava uma imagem; retorna o id da mídia. */
export async function storeImage(t: Queries, body: unknown, ownerId: string | null): Promise<string> {
  if (!Buffer.isBuffer(body) || body.length === 0) throw new HttpError(400, 'Envie uma imagem.');
  const mime = detectImage(body);
  if (!mime) throw new HttpError(400, 'Formato não suportado. Use PNG, JPG, WEBP ou GIF.');
  const id = newId();
  await t.run(
    'INSERT INTO media (id, owner_id, mime, size, data, created_at) VALUES ($1, $2, $3, $4, $5, $6)',
    id,
    ownerId,
    mime,
    body.length,
    body,
    Date.now(),
  );
  return id;
}

/** Formato de áudio pelos primeiros bytes (MP3, OGG/Opus, WAV, WebM, M4A, FLAC). */
export function detectAudio(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  const ascii = (from: number, to: number) => buf.subarray(from, to).toString('latin1');
  if (ascii(0, 3) === 'ID3') return 'audio/mpeg';
  // Quadro MP3 sem etiqueta: 11 bits de sincronia (0xFFE…).
  if (buf[0] === 0xff && (buf[1]! & 0xe0) === 0xe0 && (buf[1]! & 0x06) !== 0) return 'audio/mpeg';
  if (ascii(0, 4) === 'OggS') return 'audio/ogg';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return 'audio/wav';
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'audio/webm';
  if (ascii(4, 8) === 'ftyp') return 'audio/mp4';
  if (ascii(0, 4) === 'fLaC') return 'audio/flac';
  return null;
}

/** Valida e grava um áudio curto; retorna o id da mídia. */
export async function storeAudio(t: Queries, body: unknown, ownerId: string): Promise<string> {
  if (!Buffer.isBuffer(body) || body.length === 0) throw new HttpError(400, 'Envie um arquivo de áudio.');
  const mime = detectAudio(body);
  if (!mime) throw new HttpError(400, 'Formato não suportado. Use MP3, OGG, WAV, WEBM, M4A ou FLAC.');
  const id = newId();
  await t.run(
    'INSERT INTO media (id, owner_id, mime, size, data, created_at) VALUES ($1, $2, $3, $4, $5, $6)',
    id,
    ownerId,
    mime,
    body.length,
    body,
    Date.now(),
  );
  return id;
}

export async function deleteMedia(t: Queries, id: string | null) {
  if (id) await t.run('DELETE FROM media WHERE id = $1', id);
}
