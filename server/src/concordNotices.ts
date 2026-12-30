/**
 * Avisos do Concord escritos no painel de admin: uma mensagem do perfil oficial para todo mundo ou para
 * algumas pessoas. O envio roda em segundo plano e continua de onde parou se o servidor reiniciar.
 */
import { randomUUID } from 'node:crypto';
import { ensureConcord } from './concordAccount.js';
import { deliver, REACHABLE } from './concordDeliver.js';
import { q } from './db.js';
import { HttpError } from './http.js';

interface NoticeRow {
  id: string;
  content: string;
  audience: string[] | null;
  nag: boolean;
}

const keyOf = (id: string) => `aviso-${id}`;

const people = async (concord: string, audience: string[] | null) =>
  (
    await q.all<{ id: string }>(
      `SELECT u.id FROM users u WHERE ${REACHABLE} AND ($2::text[] IS NULL OR u.id = ANY($2::text[])) ORDER BY u.created_at`,
      concord,
      audience,
    )
  ).map((u) => u.id);

/** Quantas pessoas recebem um aviso para todo mundo. */
export const reachableCount = async () => (await people(await ensureConcord(), null)).length;

async function send(notice: NoticeRow) {
  const concord = await ensureConcord();
  let failed = 0;
  for (const id of await people(concord, notice.audience)) {
    await deliver(keyOf(notice.id), concord, id, [{ text: notice.content }], { nag: notice.nag }).catch((err: Error) => {
      failed++;
      console.error('[concord] aviso falhou para uma pessoa:', err.message);
    });
  }
  // Com falha, a próxima partida do servidor tenta de novo só para quem ficou sem.
  if (!failed) await q.run('UPDATE concord_notices SET done_at = $2 WHERE id = $1', notice.id, Date.now());
}

export async function createNotice(authorId: string, content: string, usernames: string[] | null, nag: boolean) {
  let audience: string[] | null = null;
  if (usernames) {
    const rows = await q.all<{ id: string; username: string }>('SELECT id, username FROM users WHERE lower(username) = ANY($1::text[])', usernames);
    const missing = usernames.filter((n) => !rows.some((r) => r.username.toLowerCase() === n));
    if (missing.length) throw new HttpError(404, `Não achei: ${missing.map((n) => `@${n}`).join(', ')}.`);
    audience = rows.map((r) => r.id);
    if (!(await people(await ensureConcord(), audience)).length) throw new HttpError(409, 'Nenhuma dessas pessoas pode receber mensagem do Concord.');
  }
  const notice: NoticeRow = { id: randomUUID(), content, audience, nag };
  await q.run(
    'INSERT INTO concord_notices (id, author_id, content, audience, nag, created_at) VALUES ($1, $2, $3, $4, $5, $6)',
    notice.id,
    authorId,
    content,
    audience,
    nag,
    Date.now(),
  );
  void send(notice).catch((err) => console.error('[concord] aviso:', err));
}

/** Os últimos avisos, com quantas pessoas receberam e quantas já leram. */
export const listNotices = async () =>
  (
    await q.all<{ id: string; content: string; author: string | null; people: number | null; nag: boolean; created_at: string; done_at: string | null; sent: number; read: number }>(
      `SELECT n.id, n.content, n.nag, n.created_at, n.done_at, a.display_name AS author, cardinality(n.audience) AS people,
              count(l.user_id)::int AS sent,
              count(s.user_id)::int AS read
         FROM concord_notices n
         LEFT JOIN users a ON a.id = n.author_id
         LEFT JOIN concord_letters l ON l.letter = 'aviso-' || n.id
         LEFT JOIN messages m ON m.id = l.message_id
         LEFT JOIN read_states s ON s.user_id = l.user_id AND s.channel_id = m.channel_id AND s.last_read_id >= m.id
        GROUP BY n.id, a.display_name ORDER BY n.created_at DESC LIMIT 20`,
    )
  ).map(({ created_at, done_at, people: to, ...n }) => ({ ...n, everyone: to === null, createdAt: Number(created_at), done: done_at !== null }));

export async function resumeNotices() {
  for (const n of await q.all<NoticeRow>('SELECT id, content, audience, nag FROM concord_notices WHERE done_at IS NULL')) await send(n);
}
