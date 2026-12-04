/**
 * U10: dá as insígnias das datas comemorativas (o calendário fica em badgeCalendar.ts). Quem só
 * precisa entrar ganha na hora em que conecta; as regras de minutos (chamada, chamada a dois,
 * jogo) são medidas a cada minuto pelo laço de badges.ts. O tempo medido fica em memória: se o
 * servidor reiniciar no meio da janela, a contagem daquela data recomeça.
 */
import { BADGE_EVENT_CLOCK_OFFSET, BETA_ENDS_AT } from './config.js';
import {
  activeEditions,
  edition,
  listedEditions,
  ruleDone,
  sampleStreak,
  type EventEdition,
  type EventRule,
  type Streak,
} from './badgeCalendar.js';
import { q } from './db.js';
import * as rt from './realtime.js';

const opts = { betaEndsAt: BETA_ENDS_AT };

/** Agora, no relógio das datas (adiantado só em teste, com BADGE_EVENT_CLOCK). */
export const eventNow = () => Date.now() + BADGE_EVENT_CLOCK_OFFSET;
export const eventEdition = (id: string) => edition(id, opts);
export const catalogEditions = () => listedEditions(eventNow(), opts);

/** edição → pessoa → tempo medido nas regras de minutos. */
const progress = new Map<string, Map<string, Streak>>();
/** edição → quem já tem (ou teve e a administração tirou): não olha mais. */
const settled = new Map<string, Set<string>>();
/** edição → quem já foi conferido no banco e não tinha. */
const checked = new Map<string, Set<string>>();

function setOf(map: Map<string, Set<string>>, key: string) {
  let set = map.get(key);
  if (!set) map.set(key, (set = new Set()));
  return set;
}

/** A regra vale agora para a pessoa (só as de minutos; `online` não passa por aqui). */
function holds(rule: EventRule, userId: string, voice: ReturnType<typeof rt.voiceNow>): boolean {
  switch (rule.kind) {
    case 'voice':
      return voice.has(userId);
    case 'pair':
      return voice.get(userId)?.people === 2;
    case 'game':
      return rt.isPlaying(userId);
    default:
      return false;
  }
}

/** Grava a insígnia para estas pessoas; devolve quem ganhou agora (quem já tinha fica de fora). */
async function grant(e: EventEdition, userIds: string[], at: number): Promise<string[]> {
  if (!userIds.length) return [];
  const rows = await q.all<{ user_id: string }>(
    `INSERT INTO user_badges (user_id, badge, tier, granted_at)
     SELECT id, $2, 1, $3 FROM users WHERE id = ANY($1) AND deleted_at IS NULL
     ON CONFLICT (user_id, badge) DO NOTHING RETURNING user_id`,
    userIds,
    e.id,
    at,
  );
  return rows.map((r) => r.user_id);
}

/**
 * Confere as datas acontecendo agora para estas pessoas (conectadas). `measure`: também mede as
 * regras de minutos (só o laço de cada minuto faz isso). Devolve pessoa → insígnias ganhas.
 */
export async function checkEvents(userIds: string[], measure: boolean): Promise<Map<string, string[]>> {
  const now = eventNow();
  const won = new Map<string, string[]>();
  const active = activeEditions(now, opts);
  // Esquece o que já acabou.
  const live = new Set(active.map((e) => e.id));
  for (const map of [progress, settled, checked]) for (const id of [...map.keys()]) if (!live.has(id)) map.delete(id);
  if (!userIds.length) return won;
  const voice = measure ? rt.voiceNow() : null;

  for (const e of active) {
    const done = setOf(settled, e.id);
    const pending = userIds.filter((u) => !done.has(u));
    if (!pending.length) continue;
    let ready: string[];
    if (e.rule.kind === 'online') {
      ready = pending;
    } else {
      if (!voice) continue;
      // Quem já tem não precisa ser medido (uma consulta só para quem ainda não foi conferido).
      const seen = setOf(checked, e.id);
      const unknown = pending.filter((u) => !seen.has(u));
      if (unknown.length) {
        const have = await q.all<{ user_id: string }>('SELECT user_id FROM user_badges WHERE badge = $1 AND user_id = ANY($2)', e.id, unknown);
        for (const r of have) done.add(r.user_id);
        for (const u of unknown) seen.add(u);
      }
      let times = progress.get(e.id);
      if (!times) progress.set(e.id, (times = new Map()));
      ready = [];
      for (const u of pending) {
        if (done.has(u)) continue;
        const ok = holds(e.rule, u, voice);
        const s = sampleStreak(times.get(u) ?? { ms: 0, at: null }, ok, now);
        times.set(u, s);
        if (ok && ruleDone(e.rule, s.ms)) ready.push(u);
      }
    }
    if (!ready.length) continue;
    const added = await grant(e, ready, now);
    for (const u of ready) {
      done.add(u);
      progress.get(e.id)?.delete(u);
    }
    for (const u of added) won.set(u, [...(won.get(u) ?? []), e.id]);
    if (added.length) console.log(`[insígnias] ${e.name}: ${added.length} pessoa(s) ganharam`);
  }
  return won;
}

/** Tempo já medido nas datas de minutos acontecendo agora (só a própria pessoa vê). */
export function eventProgress(userId: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of activeEditions(eventNow(), opts)) {
    if (e.rule.kind !== 'online') out[e.id] = Math.round(progress.get(e.id)?.get(userId)?.ms ?? 0);
  }
  return out;
}
