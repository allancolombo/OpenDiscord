/**
 * Entrega de uma mensagem do perfil oficial (concordAccount.ts) para uma pessoa: as cartas do app
 * (concordLetters.ts), os avisos do painel (concordNotices.ts) e a cápsula do tempo (concordCapsule.ts).
 * Cada `key` sai uma vez só por pessoa (tabela concord_letters).
 */
import { randomBytes } from 'node:crypto';
import { q, tx } from './db.js';
import type { MessageCard } from './messageCard.js';
import { startNag } from './concordNag.js';
import * as rt from './realtime.js';
import { getMessage } from './repo.js';
import { ensureDmChannel, reopenDm } from './routes/dms.js';

export interface StoredFile {
  filename: string;
  mime: string;
  mediaId: string;
  size: number;
}

/** `capsule` só existe aqui: o esquema dos bots (cardSchema) descarta o campo. */
export type ConcordCard = MessageCard & { capsule?: number };

export interface OutMessage {
  text: string;
  file?: StoredFile;
  card?: ConcordCard;
}

/** Contas que podem receber: gente de verdade, com conta ativa, que não bloqueou o Concord. $1 = conta do Concord. */
export const REACHABLE = `NOT u.is_bot AND u.deleted_at IS NULL AND u.disabled_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM relationships r WHERE r.user_id = u.id AND r.target_id = $1 AND r.kind = 'blocked')`;

/** Devolve false se a pessoa já tinha recebido. Com `nag`, o Concord cobra até ela ler. */
export async function deliver(key: string, concord: string, userId: string, messages: OutMessage[], { nag = true } = {}): Promise<boolean> {
  const channelId = await ensureDmChannel(concord, userId);
  const now = Date.now();
  const messageIds = await tx(async (t) => {
    const mine = await t.one(
      'INSERT INTO concord_letters (letter, user_id, sent_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING 1 AS ok',
      key,
      userId,
      now,
    );
    if (!mine) return null;
    // É aviso do app: não fica preso em "solicitações de mensagem".
    await t.run('UPDATE dm_participants SET request = FALSE WHERE channel_id = $1 AND user_id = $2', channelId, userId);
    const ids: number[] = [];
    for (const [i, { text, file, card }] of messages.entries()) {
      const m = await t.one<{ id: number }>(
        'INSERT INTO messages (channel_id, author_id, content, created_at, card) VALUES ($1, $2, $3, $4, $5) RETURNING id',
        channelId,
        concord,
        text,
        now + i,
        card ? JSON.stringify(card) : null,
      );
      if (file) {
        await t.run(
          `INSERT INTO attachments (id, message_id, channel_id, uploader_id, filename, mime, size, created_at, media_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          randomBytes(16).toString('hex'),
          m!.id,
          channelId,
          concord,
          file.filename,
          file.mime,
          file.size,
          now,
          file.mediaId,
        );
      }
      ids.push(m!.id);
    }
    await t.run('UPDATE concord_letters SET message_id = $3 WHERE letter = $1 AND user_id = $2', key, userId, ids.at(-1)!);
    return ids;
  });
  if (!messageIds) return false;
  await reopenDm(channelId);
  for (const [i, id] of messageIds.entries()) {
    const message = await getMessage(id);
    // Só a primeira manda notificação para quem está fora.
    if (i === 0) await rt.emitToChannel(null, channelId, 'message:new', message);
    else rt.emitToUser(userId, 'message:new', message);
  }
  if (nag) await startNag(userId, channelId, messageIds.at(-1)!, now);
  return true;
}
