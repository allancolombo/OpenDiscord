/**
 * Cápsula do tempo: no fim do ano o Concord pergunta o que a pessoa quer mudar no próximo. A resposta pode
 * mudar até o fim do dia 31/12; depois fica lacrada até para quem escreveu, e abre num dia sorteado do ano
 * seguinte, com uma mensagem do Concord. O dia nunca vai para o app antes da hora. Ninguém mais vê a
 * resposta, nem no painel de admin.
 */
import { randomInt } from 'node:crypto';
import { brt } from './badgeCalendar.js';
import { ensureConcord } from './concordAccount.js';
import { deliver } from './concordDeliver.js';
import { q } from './db.js';
import { HttpError } from './http.js';

export const CAPSULE_YEAR = 2026;
/** meia-noite da virada, em Brasília */
export const CAPSULE_CLOSES_AT = brt(CAPSULE_YEAR + 1, 1, 1);
export const MAX_ANSWER = 1000;

interface CapsuleRow {
  user_id: string;
  year: number;
  answer: string;
  updated_at: string;
  opens_at: string;
}

/** Um dia de fevereiro a 20 de dezembro, entre 12h e 20h: longe o bastante para dar tempo de esquecer. */
export function drawOpening(year = CAPSULE_YEAR, random: (max: number) => number = randomInt): number {
  const first = brt(year + 1, 2, 1, 12);
  const days = Math.round((brt(year + 1, 12, 20, 12) - first) / 86_400_000) + 1;
  return first + random(days) * 86_400_000 + random(8 * 60) * 60_000;
}

/** O que o app pode saber: a resposta só vem enquanto dá para mudar ou depois de aberta. */
export function capsuleView(year: number, row: Pick<CapsuleRow, 'answer' | 'updated_at' | 'opens_at'> | undefined, now: number) {
  const editable = year === CAPSULE_YEAR && now < CAPSULE_CLOSES_AT;
  const opened = !!row && now >= Number(row.opens_at);
  return {
    year,
    closesAt: brt(year + 1, 1, 1),
    editable,
    sealed: !!row,
    opened,
    answer: row && (editable || opened) ? row.answer : null,
    savedAt: row ? Number(row.updated_at) : null,
  };
}

const find = (userId: string, year: number) =>
  q.one<CapsuleRow>('SELECT * FROM concord_capsules WHERE user_id = $1 AND year = $2', userId, year);

export const getCapsule = async (userId: string, year: number, now = Date.now()) => capsuleView(year, await find(userId, year), now);

export async function saveCapsule(userId: string, year: number, answer: string, now = Date.now()) {
  if (year !== CAPSULE_YEAR || now >= CAPSULE_CLOSES_AT) throw new HttpError(409, 'A cápsula já foi lacrada e não muda mais.');
  await q.run(
    `INSERT INTO concord_capsules (user_id, year, answer, created_at, updated_at, opens_at) VALUES ($1, $2, $3, $4, $4, $5)
     ON CONFLICT (user_id, year) DO UPDATE SET answer = $3, updated_at = $4`,
    userId,
    year,
    answer,
    now,
    drawOpening(year),
  );
  return getCapsule(userId, year, now);
}

/** Avisa quem teve a cápsula aberta. A mensagem sai antes da marca: se o servidor cair no meio, ela não se perde nem repete. */
export async function openCapsules(now = Date.now()) {
  const due = await q.all<CapsuleRow>('SELECT * FROM concord_capsules WHERE opened_at IS NULL AND opens_at <= $1', now);
  if (!due.length) return;
  const concord = await ensureConcord();
  for (const c of due) {
    try {
      await deliver(`capsula-aberta-${c.year}`, concord, c.user_id, [
        {
          text: `**Hoje é o dia!** 🔓\n\nA cápsula que você lacrou no fim de ${c.year} acabou de abrir. Lembra do que você queria mudar?`,
          card: { title: 'Cápsula do tempo', capsule: c.year },
        },
      ]);
      await q.run('UPDATE concord_capsules SET opened_at = $3 WHERE user_id = $1 AND year = $2', c.user_id, c.year, now);
    } catch (err) {
      console.error('[concord] cápsula não abriu para uma pessoa:', (err as Error).message);
    }
  }
}

export function startCapsules() {
  const run = () => void openCapsules().catch((err) => console.error('[concord] cápsulas:', err));
  setTimeout(run, 30_000).unref();
  setInterval(run, 10 * 60_000).unref();
}
