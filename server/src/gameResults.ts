/**
 * Resultado das partidas (insígnias Triunfo e Resiliência, badges.ts). Junto do placar
 * (`activity:detail`), o app desktop manda a última partida de cada jogo que sabe ler: Valorant,
 * LoL, CS2 e Deadlock (campo `last`). Cada partida terminada em vitória ou derrota vira uma linha
 * em game_results, uma vez só. Empate, partida sem resultado (won null) e partida personalizada não
 * contam.
 *
 * Quem diz o resultado é o app, como o tempo de jogo da Jogatina. Por isso há limites contra
 * repetição e abuso:
 * - a partida tem que ter terminado nas últimas 12 horas;
 * - ela tem que ser mais nova que a última gravada daquele jogo, com 5 minutos de folga;
 * - entra no máximo uma por jogo a cada 5 minutos.
 */
import { q } from './db.js';

export const RESULT_GAMES = ['valorant', 'lol', 'cs2', 'deadlock'] as const;
export type ResultGame = (typeof RESULT_GAMES)[number];
export type MatchResult = { game: ResultGame; endedAt: number; won: boolean };
export type ResultsByGame = { wins: Partial<Record<ResultGame, number>>; losses: Partial<Record<ResultGame, number>> };
export type ResultCounts = { wins: number; losses: number; byGame: ResultsByGame };

const MINUTE = 60_000;
/** Partida terminada há mais tempo que isso não entra (app aberto depois de muito tempo). */
export const RESULT_MAX_AGE = 12 * 60 * MINUTE;
/** Folga entre duas partidas do mesmo jogo, no fim e na hora em que chegam. */
export const RESULT_GAP = 5 * MINUTE;
/** Relógio do PC um pouco adiantado. */
const FUTURE_SLACK = 2 * MINUTE;

type Last = { won: boolean | null; endedAt: number; custom?: boolean } | null | undefined;
export type ResultSource = Partial<Record<ResultGame, { last?: Last } | null>>;

/** As partidas terminadas que valem, a partir do placar já limpo de cada jogo. */
export function pickResults(info: ResultSource, now: number): MatchResult[] {
  const out: MatchResult[] = [];
  for (const game of RESULT_GAMES) {
    const last = info[game]?.last;
    if (!last || typeof last.won !== 'boolean' || last.custom === true) continue;
    const endedAt = Math.round(last.endedAt);
    if (!Number.isFinite(endedAt) || endedAt <= 0) continue;
    if (endedAt > now + FUTURE_SLACK || endedAt < now - RESULT_MAX_AGE) continue;
    out.push({ game, endedAt, won: last.won });
  }
  return out;
}

/**
 * Última partida já conferida de cada pessoa e jogo ("usuário:jogo" → fim). O placar chega a cada
 * poucos segundos com a mesma última partida: só vai ao banco quando ela muda.
 */
const checked = new Map<string, number>();

/** Grava as partidas novas. Devolve quantas entraram. */
export async function recordResults(userId: string, results: MatchResult[], now = Date.now()): Promise<number> {
  let added = 0;
  for (const r of results) {
    const key = `${userId}:${r.game}`;
    if (checked.get(key) === r.endedAt) continue;
    checked.set(key, r.endedAt);
    // Só entra se não houver outra do mesmo jogo terminada depois de (fim - folga), nem gravada
    // nos últimos 5 minutos.
    added += await q.run(
      `INSERT INTO game_results (user_id, game, ended_at, won, recorded_at)
       SELECT $1::text, $2::text, $3::bigint, $4::boolean, $5::bigint
        WHERE NOT EXISTS (
          SELECT 1 FROM game_results
           WHERE user_id = $1::text AND game = $2::text
             AND (ended_at > $3::bigint - $6::bigint OR recorded_at > $5::bigint - $6::bigint))
       ON CONFLICT DO NOTHING`,
      userId,
      r.game,
      r.endedAt,
      r.won,
      now,
      RESULT_GAP,
    );
  }
  return added;
}

/** Vitórias e derrotas da pessoa, no total e por jogo. */
export async function resultCounts(userId: string): Promise<ResultCounts> {
  const rows = await q.all<{ game: string; won: boolean; n: string }>(
    'SELECT game, won, COUNT(*) AS n FROM game_results WHERE user_id = $1 GROUP BY game, won',
    userId,
  );
  const out: ResultCounts = { wins: 0, losses: 0, byGame: { wins: {}, losses: {} } };
  for (const r of rows) {
    if (!(RESULT_GAMES as readonly string[]).includes(r.game)) continue;
    const n = Number(r.n);
    const side = r.won ? 'wins' : 'losses';
    out[side] += n;
    out.byGame[side][r.game as ResultGame] = n;
  }
  return out;
}
