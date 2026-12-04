/** XP por conversa: cada mensagem dá um pouco de XP, no máximo uma vez por minuto. */

export const XP_COOLDOWN_MS = 60_000;
export const XP_MIN = 15;
export const XP_MAX = 25;

/** XP para ir do nível `level` ao seguinte (cresce devagar). */
export const xpToNext = (level: number) => 5 * level * level + 50 * level + 100;

/** Nível, XP dentro do nível e quanto falta para o próximo, a partir do XP total. */
export function levelOf(total: number): { level: number; into: number; need: number } {
  let level = 0;
  let rest = total;
  while (rest >= xpToNext(level)) {
    rest -= xpToNext(level);
    level++;
  }
  return { level, into: rest, need: xpToNext(level) };
}
