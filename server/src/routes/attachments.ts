import { Router } from 'express';
import {
  ATTACHMENT_ID,
  attachmentFile,
  cleanFilename,
  cleanMime,
  isInline,
  newAttachmentId,
  removeFiles,
  saveUpload,
  toAttachment,
} from '../attachments.js';
import { q } from '../db.js';
import { currentUserId, HttpError, param } from '../http.js';
import { getChannelAccess } from '../channel-perms.js';
import { has, Perm } from '../permissions.js';
import { getChannel, isMessageChannel } from '../repo.js';

export const attachmentsRouter = Router();

// No máximo 20 arquivos a cada 30 segundos por pessoa.
const recentUploads = new Map<string, number[]>();
function uploadRateLimit(userId: string) {
  const now = Date.now();
  const recent = (recentUploads.get(userId) ?? []).filter((t) => now - t < 30_000);
  if (recent.length >= 20) throw new HttpError(429, 'Calma! Você está enviando arquivos rápido demais.');
  recent.push(now);
  recentUploads.set(userId, recent);
}

/**
 * Envio de um arquivo (corpo cru). O cliente manda `Content-Type: application/octet-stream`
 * e o tipo real em `X-File-Type`, para o parser de JSON nunca consumir o corpo.
 */
attachmentsRouter.post('/channels/:id/attachments', async (req, res) => {
  const me = currentUserId(req);
  const channel = await getChannel(param(req, 'id'));
  const access = channel ? await getChannelAccess(channel.server_id, channel.id, me) : null;
  if (!channel || !has(access, Perm.VIEW_CHANNEL)) throw new HttpError(404, 'Canal não encontrado');
  if (!isMessageChannel(channel.type)) throw new HttpError(400, 'Este canal não aceita mensagens');
  if (!has(access, Perm.SEND_MESSAGES) || !has(access, Perm.ATTACH_FILES)) {
    throw new HttpError(403, 'Você não tem permissão para anexar arquivos aqui.');
  }
  uploadRateLimit(me);
  const filename = cleanFilename(String(req.headers['x-filename'] ?? 'arquivo'));
  const mime = cleanMime(req.headers['x-file-type'] as string | undefined);
  const id = newAttachmentId();
  const size = await saveUpload(req, id);
  try {
    await q.run(
      `INSERT INTO attachments (id, channel_id, uploader_id, filename, mime, size, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      id,
      channel.id,
      me,
      filename,
      mime,
      size,
      Date.now(),
    );
  } catch (err) {
    await removeFiles([id]);
    throw err;
  }
  res.status(201).json(toAttachment({ id, filename, mime, size }));
});

/** Desiste de um anexo ainda não publicado. */
attachmentsRouter.delete('/attachments/:id', async (req, res) => {
  const me = currentUserId(req);
  const id = param(req, 'id');
  const n = ATTACHMENT_ID.test(id)
    ? await q.run('DELETE FROM attachments WHERE id = $1 AND uploader_id = $2 AND message_id IS NULL', id, me)
    : 0;
  if (n) await removeFiles([id]);
  res.status(204).end();
});

/** Download público por id aleatório (o <img>/<video> não manda cabeçalho de login). */
export const attachmentsPublicRouter = Router();

attachmentsPublicRouter.get('/:id/:filename', async (req, res) => {
  const id = param(req, 'id');
  const row = ATTACHMENT_ID.test(id)
    ? await q.one<{ filename: string; mime: string; size: number }>(
        'SELECT filename, mime, size FROM attachments WHERE id = $1',
        id,
      )
    : undefined;
  if (!row) {
    res.status(404).end();
    return;
  }
  const inline = isInline(row.mime);
  const encoded = encodeURIComponent(row.filename);
  res.set({
    'Content-Type': inline ? row.mime : 'application/octet-stream',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${encoded}"; filename*=UTF-8''${encoded}`,
    'Cache-Control': 'private, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cross-Origin-Resource-Policy': 'same-origin',
  });
  // sendFile cuida de Range (necessário para pular em vídeos e áudios).
  res.sendFile(attachmentFile(id), { dotfiles: 'deny', headers: {}, acceptRanges: true, lastModified: false }, (err) => {
    if (err && !res.headersSent) res.status(404).end();
  });
});

