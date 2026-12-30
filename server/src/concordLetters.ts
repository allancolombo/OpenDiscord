/**
 * Cartas do Concord: uma mensagem privada do perfil oficial (concordAccount.ts) para cada pessoa que já
 * tem conta. Cada carta sai uma vez só por pessoa (tabela concord_letters), mesmo se o servidor cair no
 * meio ou subir de novo. Quem bloqueou o Concord não recebe. Cada arquivo é guardado uma vez só, e os
 * anexos de todo mundo apontam para ele.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { brt } from './badgeCalendar.js';
import { concordDanceFrames, DANCE_FRAME_MS } from './botArt/concordArt.js';
import { svgToPng } from './botProfile.js';
import { ensureConcord } from './concordAccount.js';
import { CAPSULE_CLOSES_AT, CAPSULE_YEAR, startCapsules } from './concordCapsule.js';
import { deliver, REACHABLE, type ConcordCard, type StoredFile } from './concordDeliver.js';
import { startNags } from './concordNag.js';
import { resumeNotices } from './concordNotices.js';
import { SERVER_ROOT } from './config.js';
import { q, tx } from './db.js';
import { storeAudio, storeImage } from './media.js';

interface LetterFile {
  filename: string;
  mime: 'image/gif' | 'audio/mpeg';
  make(): Promise<Buffer>;
}

interface Letter {
  id: string;
  /** depois disto a carta não faz mais sentido e não sai */
  until: number;
  /** as mensagens, na ordem; só a primeira manda notificação para quem está fora */
  messages: { text: string; file?: LetterFile; card?: ConcordCard }[];
}

async function dancingGif(): Promise<Buffer> {
  const frames = concordDanceFrames();
  const pngs = await Promise.all(frames.map((svg) => svgToPng(svg, 400)));
  return sharp(pngs, { join: { animated: true } })
    .gif({ delay: frames.map(() => DANCE_FRAME_MS), loop: 0, effort: 7, colours: 64, dither: 0 })
    .toBuffer();
}

export const LETTERS: Letter[] = [
  {
    id: 'natal-2026',
    until: brt(2026, 12, 26),
    messages: [
      {
        text: `**Oi! Aqui é o Concord.** 👋

Saiu uma atualização, e desta vez preciso de uma mãozinha: **recarregue o app uma vez**.
- **No navegador:** aperte F5.
- **No app do PC ou do celular:** feche por completo e abra de novo. No PC, veja se ele não ficou aberto perto do relógio.

Nas próximas, eu me atualizo sozinho.

🎁 **Presente de Natal:** abra o Concord no dia 25 e ganhe **6+7 dias de Turbo**, de graça. 6, 7!

**O que tem de novo**
- ✨ Tudo ganhou movimento. Até eu: passe o mouse no meu logo.
- 🎉 Escreva "parabéns" ou "feliz natal" numa conversa e veja o que acontece.
- 🎄 O tema de Natal é seu para sempre se você ficar com ele até 31/12.
- 👆 No celular, puxe uma mensagem para a esquerda para responder a ela.

Boas festas! Agora me deixa dançar.`,
        file: { filename: 'concord-dancando.gif', mime: 'image/gif', make: dancingGif },
      },
      {
        text: 'Ah, e um áudio de Natal para você. É meme, tá? 😂',
        // "mensagem-de-voz-": o app mostra como mensagem de voz.
        file: {
          filename: 'mensagem-de-voz-natal.mp3',
          mime: 'audio/mpeg',
          make: () => readFile(path.join(SERVER_ROOT, 'cartas/natal-2026.mp3')),
        },
      },
    ],
  },
  {
    id: `capsula-${CAPSULE_YEAR}`,
    until: CAPSULE_CLOSES_AT,
    messages: [
      {
        text: `**${CAPSULE_YEAR} está quase no fim!** 🎆

Antes da virada, me conta: **o que você quer mudar em ${CAPSULE_YEAR + 1}?**

Escreva na caixa aqui embaixo e eu lacro a sua resposta. Dá para mudar até o fim do dia 31/12. Depois disso, ela só abre num dia surpresa de ${CAPSULE_YEAR + 1}, e quem escolhe o dia sou eu. 😏`,
        card: { title: 'Cápsula do tempo', capsule: CAPSULE_YEAR },
      },
    ],
  },
];

/** Um arquivo da carta: feito e guardado na primeira vez, reaproveitado se o envio parou no meio. */
async function store(letter: Letter, index: number, concord: string): Promise<StoredFile | undefined> {
  const { file } = letter.messages[index]!;
  if (!file) return undefined;
  const key = `concord_letter_${letter.id}_${index}`;
  const saved = () =>
    q.one<{ id: string; size: number }>('SELECT m.id, m.size FROM app_settings s JOIN media m ON m.id = s.value WHERE s.key = $1', key);
  let row = await saved();
  if (!row) {
    const data = await file.make();
    await tx(async (t) => {
      const mediaId = await (file.mime === 'image/gif' ? storeImage : storeAudio)(t, data, concord);
      await t.run('INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', key, mediaId);
    });
    row = await saved();
  }
  return { filename: file.filename, mime: file.mime, mediaId: row!.id, size: Number(row!.size) };
}

export async function sendLetters(now = Date.now()) {
  for (const letter of LETTERS) {
    if (now >= letter.until) continue;
    const doneKey = `concord_letter_${letter.id}`;
    // Já terminou: quem criou a conta depois não recebe carta velha.
    if (await q.one('SELECT 1 FROM app_settings WHERE key = $1', doneKey)) continue;
    const concord = await ensureConcord();
    const people = await q.all<{ id: string }>(
      `SELECT u.id FROM users u
        WHERE ${REACHABLE}
          AND NOT EXISTS (SELECT 1 FROM concord_letters l WHERE l.letter = $2 AND l.user_id = u.id)
        ORDER BY u.created_at`,
      concord,
      letter.id,
    );
    const messages = [];
    for (const [i, m] of letter.messages.entries()) messages.push({ text: m.text, card: m.card, file: await store(letter, i, concord) });
    let sent = 0;
    let failed = 0;
    for (const { id } of people) {
      try {
        if (await deliver(letter.id, concord, id, messages)) sent++;
      } catch (err) {
        failed++;
        console.error(`[concord] carta ${letter.id} falhou para uma pessoa:`, (err as Error).message);
      }
    }
    // Com alguma falha, a próxima partida do servidor tenta de novo só para quem ficou sem.
    if (!failed) await q.run('INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', doneKey, String(Date.now()));
    console.log(`[concord] carta ${letter.id}: ${sent} enviada(s)${failed ? `, ${failed} com erro` : ''}`);
  }
}

/** Espera o servidor assentar e as pessoas reconectarem, para a carta chegar ao vivo. */
export function startLetters() {
  startNags();
  startCapsules();
  setTimeout(() => void resumeNotices().catch((err) => console.error('[concord] avisos:', err)), 20_000).unref();
  if (/^(0|off|false)$/i.test(process.env.CONCORD_LETTERS ?? '')) return;
  setTimeout(() => void sendLetters().catch((err) => console.error('[concord] cartas:', err)), Number(process.env.CONCORD_LETTERS_DELAY_MS ?? 25_000)).unref();
}
