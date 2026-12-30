/**
 * O Concord carente: quem recebe uma mensagem do perfil oficial e não lê vai sendo cobrado, cada vez com
 * mais drama. É piada: ele só fala, não mexe em nada. Com o app aberto, a cobrança sai num balão
 * (web/src/components/ConcordBubble.tsx); fora dele, em notificação. Parou de ler? Para depois de um dia.
 */
import { q } from './db.js';
import { canPushDm } from './pushNotify.js';
import { sendPush } from './push.js';
import * as rt from './realtime.js';

const HOUR = 3_600_000;

interface NagStep {
  after: number;
  title: string;
  text: string;
  /** a partir daqui ele "ameaça": o app mostra que é brincadeira */
  joke?: boolean;
}

export const NAG_STEPS: NagStep[] = [
  { after: 0, title: 'Psiu!', text: 'Tem mensagem minha para você.' },
  { after: HOUR, title: 'Ei, você não me viu?', text: 'Olha a minha mensagem! Eu escrevi com tanto carinho...' },
  { after: 3 * HOUR, title: 'Três horas no vácuo', text: 'Eu sei que você está aí. Olha a minha mensagem. 👀' },
  { after: 5 * HOUR, title: 'Agora ficou sério 😈', text: 'Cinco horas! Achei a pasta System32 e estou com o dedo no Delete.', joke: true },
  { after: 7 * HOUR, title: 'Excluindo System32... 3%', text: 'Ainda dá tempo de cancelar: é só abrir a minha mensagem.', joke: true },
  { after: 10 * HOUR, title: 'Excluindo System32... 99%', text: 'Seu papel de parede novo já é uma foto minha. Última chance!', joke: true },
  { after: 24 * HOUR, title: 'Tá bom, desisto 😭', text: 'Não apaguei nada, eu nem sei onde fica essa pasta. A mensagem continua lá, se quiser ler.' },
];

/** O passo em que a cobrança deveria estar. Depois de uma pausa (noite, servidor fora), pula direto para ele. */
export function nagStepAt(sentAt: number, now: number): number {
  let step = 0;
  for (const [i, s] of NAG_STEPS.entries()) if (now - sentAt >= s.after) step = i;
  return step;
}

/** De madrugada ele dorme (23h às 9h, em Brasília). */
export function nagSleeping(now: number): boolean {
  const hour = new Date(now - 3 * HOUR).getUTCHours();
  return hour >= 23 || hour < 9;
}

interface NagRow {
  user_id: string;
  channel_id: string;
  message_id: string;
  sent_at: string;
  step: number;
}

const out = (r: NagRow) => {
  const s = NAG_STEPS[r.step] ?? NAG_STEPS[0]!;
  return { channelId: r.channel_id, messageId: Number(r.message_id), step: r.step, title: s.title, text: s.text, joke: !!s.joke };
};

const UNREAD = `NOT EXISTS (SELECT 1 FROM read_states s WHERE s.user_id = n.user_id AND s.channel_id = n.channel_id AND s.last_read_id >= n.message_id)
  AND EXISTS (SELECT 1 FROM messages m WHERE m.id = n.message_id)`;

export async function startNag(userId: string, channelId: string, messageId: number, now: number) {
  const row = await q.one<NagRow>(
    `INSERT INTO concord_nags (user_id, channel_id, message_id, sent_at, step) VALUES ($1, $2, $3, $4, 0)
     ON CONFLICT (user_id) DO UPDATE SET channel_id = $2, message_id = $3, sent_at = $4, step = 0 RETURNING *`,
    userId,
    channelId,
    messageId,
    now,
  );
  rt.emitToUser(userId, 'concord:nag', out(row!));
}

/** A cobrança em aberto desta pessoa, para o balão voltar ao abrir o app. */
export async function pendingNag(userId: string) {
  const row = await q.one<NagRow>(`SELECT n.* FROM concord_nags n WHERE n.user_id = $1 AND ${UNREAD}`, userId);
  return row && row.step < NAG_STEPS.length - 1 ? out(row) : null;
}

export async function runNags(now = Date.now()) {
  if (nagSleeping(now)) return;
  await q.run(`DELETE FROM concord_nags n WHERE n.step >= $1 OR NOT (${UNREAD})`, NAG_STEPS.length - 1);
  for (const row of await q.all<NagRow>('SELECT * FROM concord_nags')) {
    const step = nagStepAt(Number(row.sent_at), now);
    if (step <= row.step) continue;
    // Duas cópias do servidor: só uma cobra.
    const mine = await q.one<NagRow>(
      'UPDATE concord_nags SET step = $3 WHERE user_id = $1 AND message_id = $2 AND step < $3 RETURNING *',
      row.user_id,
      row.message_id,
      step,
    );
    if (!mine) continue;
    const nag = out(mine);
    rt.emitToUser(row.user_id, 'concord:nag', nag);
    if (rt.isWatching(row.user_id) || !(await canPushDm(row.user_id, row.channel_id))) continue;
    await sendPush(
      [row.user_id],
      'messages',
      {
        title: `Concord: ${nag.title}`,
        body: nag.joke ? `${nag.text} (É brincadeira!)` : nag.text,
        icon: '/icon-192.png',
        tag: `channel-${row.channel_id}`,
        special: true,
        open: { serverId: rt.DM_VOICE, channelId: row.channel_id, messageId: nag.messageId },
      },
      { ttl: 2 * 3600, urgency: 'high' },
    );
  }
}

export function startNags() {
  if (/^(0|off|false)$/i.test(process.env.CONCORD_NAGS ?? '')) return;
  setInterval(() => void runNags().catch((err) => console.error('[concord] cobranças:', err)), 60_000).unref();
}
