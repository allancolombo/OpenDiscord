/**
 * Tema de Natal de 2026: presente para todo mundo. Ele já vem ligado na primeira vez que a pessoa abre
 * o app e ela escolhe se fica. Quem fica até 31/12 (horário de Brasília) guarda o tema na conta para
 * sempre; depois disso não dá mais para resgatar.
 */
import { brt } from './badgeCalendar.js';
import { q } from './db.js';
import { HttpError } from './http.js';

const THEME = 'natal-2026';
/** Fim do resgate (exclusivo): o dia 31 inteiro ainda vale. */
export const NATAL_ENDS_AT = brt(2027, 1, 1);

export interface NatalStatus {
  /** a pessoa resgatou: o tema é dela */
  owned: boolean;
  /** já respondeu se fica ou não */
  decided: boolean;
  /** ainda dá para resgatar */
  open: boolean;
  endsAt: number;
}

/** `kept`: a resposta guardada (null: ainda não respondeu). */
export function natalStatusOf(kept: boolean | null, now: number): NatalStatus {
  return { owned: kept === true, decided: kept !== null, open: now < NATAL_ENDS_AT, endsAt: NATAL_ENDS_AT };
}

export async function natalStatus(userId: string, now = Date.now()): Promise<NatalStatus> {
  const row = await q.one<{ kept: boolean }>('SELECT kept FROM theme_claims WHERE user_id = $1 AND theme = $2', userId, THEME);
  return natalStatusOf(row ? row.kept : null, now);
}

/** Fica com o tema ou não. Quem disse não pode mudar de ideia até o fim; quem resgatou não perde mais. */
export async function decideNatal(userId: string, keep: boolean, now = Date.now()): Promise<NatalStatus> {
  if (keep && now >= NATAL_ENDS_AT) {
    const status = await natalStatus(userId, now);
    if (!status.owned) throw new HttpError(410, 'O resgate do tema de Natal acabou em 31 de dezembro.');
    return status;
  }
  await q.run(
    `INSERT INTO theme_claims (user_id, theme, kept, decided_at) VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, theme) DO UPDATE SET kept = TRUE, decided_at = EXCLUDED.decided_at
     WHERE EXCLUDED.kept AND NOT theme_claims.kept`,
    userId, THEME, keep, now,
  );
  return natalStatus(userId, now);
}
