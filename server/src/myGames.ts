/**
 * Início › Meus games: os jogos que cada pessoa joga, juntando três fontes:
 *   - app: detectados pelo app desktop (game_sessions, só jogos aprovados no catálogo);
 *   - steam: biblioteca da Steam conectada (steam_games), só o que a pessoa jogou de verdade;
 *   - manual: postos à mão do catálogo (user_games). Uma linha com hidden tira o jogo da lista.
 *
 * O mesmo jogo pode vir de várias fontes: a chave junta tudo. Executáveis com a mesma base externa
 * (games.external_id, ex. "steam:730") são o mesmo jogo; sem base externa a chave é "exe:<executável>".
 */
import { q } from './db.js';
import * as rt from './realtime.js';
import { mediaUrl } from './repo.js';

export type GameSource = 'app' | 'steam' | 'manual';

export interface MyGame {
  key: string;
  name: string;
  icon: string | null;
  color: string | null;
  /** jogo da Steam: a capa larga vem da loja */
  appid: number | null;
  sources: GameSource[];
  totalMs: number;
  lastPlayed: number | null;
  playingNow: boolean;
  /** quando a pessoa pôs à mão (fonte manual) */
  addedAt: number | null;
}

/** Steam: conta como "jogo que joga" com 1 h no total ou jogado nos últimos 180 dias. */
const STEAM_MIN_MINUTES = 60;
const STEAM_RECENT_MS = 180 * 86_400_000;

/** 'steam:730', 'igdb:1942' ou 'exe:cs2.exe'. */
export function cleanGameKey(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const key = value.trim().toLowerCase();
  return /^(steam:\d{1,10}|igdb:\d{1,10}|exe:[a-z0-9 ._()+\-[\]]{1,80}\.exe)$/.test(key) ? key : null;
}

const appidOf = (key: string) => (key.startsWith('steam:') ? Number(key.slice(6)) : null);

/** Nome, imagem e cor do catálogo para cada chave (a entrada com imagem e mais vista ganha). */
export async function catalogInfo(keys: string[]): Promise<Map<string, { name: string; icon: string | null; color: string | null }>> {
  const out = new Map<string, { name: string; icon: string | null; color: string | null }>();
  if (!keys.length) return out;
  const exes = keys.filter((k) => k.startsWith('exe:')).map((k) => k.slice(4));
  const rows = await q.all<{ key: string; name: string; icon_id: string | null; color: string | null }>(
    `SELECT DISTINCT ON (key) key, name, icon_id, color FROM (
       SELECT COALESCE(external_id, 'exe:' || exe) AS key, name, icon_id, color, seen_count
         FROM games
        WHERE status = 'approved' AND (external_id = ANY($1::text[]) OR (external_id IS NULL AND exe = ANY($2::text[])))
     ) x
     ORDER BY key, (icon_id IS NULL), seen_count DESC`,
    keys,
    exes,
  );
  for (const r of rows) out.set(r.key, { name: r.name, icon: mediaUrl(r.icon_id), color: r.color });
  return out;
}

/**
 * Jogos de cada pessoa (userId → chave → jogo). Com `key`, só aquele jogo (para "quem também joga").
 * `self`: a lista é da própria pessoa (mostra a Steam mesmo com o perfil da Steam escondido).
 */
export async function collectGames(userIds: string[], key: string | null = null, self = false): Promise<Map<string, Map<string, MyGame>>> {
  const out = new Map<string, Map<string, MyGame>>();
  if (!userIds.length) return out;
  const now = Date.now();
  const appid = key ? appidOf(key) : null;

  const [detected, steam, manual] = await Promise.all([
    q.all<{ user_id: string; key: string; name: string; icon_id: string | null; color: string | null; total: string; last_played: string; open: boolean }>(
      `SELECT s.user_id, COALESCE(g.external_id, 'exe:' || g.exe) AS key,
              (array_agg(g.name ORDER BY s.started_at DESC))[1] AS name,
              (array_agg(g.icon_id ORDER BY (g.icon_id IS NULL), s.started_at DESC))[1] AS icon_id,
              (array_agg(g.color ORDER BY (g.color IS NULL), s.started_at DESC))[1] AS color,
              SUM(COALESCE(s.ended_at, $2) - s.started_at) AS total,
              MAX(COALESCE(s.ended_at, $2)) AS last_played,
              BOOL_OR(s.ended_at IS NULL) AS open
         FROM game_sessions s JOIN games g ON g.exe = s.exe
        WHERE s.user_id = ANY($1::text[]) AND g.status = 'approved'
          AND ($3::text IS NULL OR COALESCE(g.external_id, 'exe:' || g.exe) = $3)
        GROUP BY s.user_id, 2`,
      userIds,
      now,
      key,
    ),
    key && appid === null
      ? Promise.resolve([])
      : q.all<{ user_id: string; appid: number; name: string; playtime_min: number; last_played: string | null }>(
          `SELECT sg.user_id, sg.appid, sg.name, sg.playtime_min, sg.last_played
             FROM steam_games sg JOIN steam_accounts sa ON sa.user_id = sg.user_id
            WHERE sg.user_id = ANY($1::text[]) AND sg.playtime_min > 0
              AND ($2::int IS NULL OR sg.appid = $2)
              AND ($3 OR sa.show_profile)
              AND (sg.playtime_min >= $4 OR sg.last_played > $5)`,
          userIds,
          appid,
          self,
          STEAM_MIN_MINUTES,
          now - STEAM_RECENT_MS,
        ),
    q.all<{ user_id: string; game_key: string; name: string; hidden: boolean; added_at: string }>(
      `SELECT user_id, game_key, name, hidden, added_at FROM user_games
        WHERE user_id = ANY($1::text[]) AND ($2::text IS NULL OR game_key = $2)`,
      userIds,
      key,
    ),
  ]);

  const hidden = new Set(manual.filter((m) => m.hidden).map((m) => `${m.user_id}|${m.game_key}`));
  const put = (userId: string, k: string, fill: () => MyGame, merge: (g: MyGame) => void) => {
    if (hidden.has(`${userId}|${k}`)) return;
    const mine = out.get(userId) ?? new Map<string, MyGame>();
    out.set(userId, mine);
    const g = mine.get(k);
    if (g) merge(g);
    else mine.set(k, fill());
  };

  for (const r of detected) {
    put(
      r.user_id,
      r.key,
      () => ({
        key: r.key,
        name: r.name,
        icon: mediaUrl(r.icon_id),
        color: r.color,
        appid: appidOf(r.key),
        sources: ['app'],
        totalMs: Number(r.total),
        lastPlayed: Number(r.last_played),
        playingNow: r.open,
        addedAt: null,
      }),
      () => {},
    );
  }
  for (const r of steam) {
    const k = `steam:${r.appid}`;
    const ms = r.playtime_min * 60_000;
    const last = r.last_played ? Number(r.last_played) : null;
    put(
      r.user_id,
      k,
      () => ({ key: k, name: r.name, icon: null, color: null, appid: r.appid, sources: ['steam'], totalMs: ms, lastPlayed: last, playingNow: false, addedAt: null }),
      (g) => {
        g.sources.push('steam');
        // A Steam já conta o tempo que o app viu: fica o maior, sem somar duas vezes.
        g.totalMs = Math.max(g.totalMs, ms);
        if (last && (!g.lastPlayed || last > g.lastPlayed)) g.lastPlayed = last;
      },
    );
  }
  for (const r of manual) {
    if (r.hidden) continue;
    put(
      r.user_id,
      r.game_key,
      () => ({
        key: r.game_key,
        name: r.name,
        icon: null,
        color: null,
        appid: appidOf(r.game_key),
        sources: ['manual'],
        totalMs: 0,
        lastPlayed: null,
        playingNow: false,
        addedAt: Number(r.added_at),
      }),
      (g) => {
        g.sources.push('manual');
        g.addedAt = Number(r.added_at);
      },
    );
  }

  // Imagem, cor e nome do catálogo para o que veio da Steam ou foi posto à mão.
  const missing = new Set<string>();
  for (const mine of out.values()) for (const g of mine.values()) if (!g.icon || !g.sources.includes('app')) missing.add(g.key);
  const info = await catalogInfo([...missing]);
  for (const mine of out.values()) {
    for (const g of mine.values()) {
      const c = info.get(g.key);
      if (!c) continue;
      g.icon ??= c.icon;
      g.color ??= c.color;
      if (!g.sources.includes('app')) g.name = c.name;
    }
  }

  // Invisível ou offline: ninguém vê "jogando agora" (o app fecha a sessão quando a pessoa sai).
  for (const [userId, mine] of out) {
    if (self) continue;
    if (rt.presenceOf(userId) === 'offline') for (const g of mine.values()) g.playingNow = false;
  }
  return out;
}

/** Ordem da lista: jogando agora, depois o jogado mais recentemente, depois os postos à mão. */
export function sortGames(list: MyGame[]): MyGame[] {
  return list.sort(
    (a, b) =>
      Number(b.playingNow) - Number(a.playingNow) ||
      (b.lastPlayed ?? b.addedAt ?? 0) - (a.lastPlayed ?? a.addedAt ?? 0) ||
      a.name.localeCompare(b.name, 'pt-BR'),
  );
}

export interface CatalogGame {
  key: string;
  name: string;
  icon: string | null;
  color: string | null;
}

/** Busca no catálogo para "Adicionar jogo". Um resultado por nome (a entrada mais conhecida). */
export async function searchCatalog(text: string, limit = 20): Promise<CatalogGame[]> {
  const term = text.trim().slice(0, 60);
  if (term.length < 2) return [];
  const like = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await q.all<{ key: string; name: string; icon_id: string | null; color: string | null; seen_count: number; detected: boolean }>(
    `SELECT COALESCE(external_id, 'exe:' || exe) AS key, name, icon_id, color, seen_count, (source IS NULL) AS detected
       FROM games WHERE status = 'approved' AND name ILIKE $1
      ORDER BY (lower(name) = lower($2)) DESC, (lower(name) LIKE lower($3)) DESC, (icon_id IS NOT NULL) DESC,
               seen_count DESC, length(name)
      LIMIT 200`,
    like,
    term,
    `${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`,
  );
  const byName = new Map<string, CatalogGame>();
  for (const r of rows) {
    const name = r.name.toLowerCase();
    if (byName.has(name)) continue;
    byName.set(name, { key: r.key, name: r.name, icon: mediaUrl(r.icon_id), color: r.color });
    if (byName.size >= limit) break;
  }
  return [...byName.values()];
}

/** As chaves do mesmo jogo no catálogo: a mesma obra pode ter uma entrada por loja. */
export async function sameGameKeys(game: { key: string; name: string }): Promise<string[]> {
  const rows = await q.all<{ key: string }>(
    `SELECT DISTINCT COALESCE(external_id, 'exe:' || exe) AS key FROM games WHERE status = 'approved' AND lower(name) = lower($1) LIMIT 5`,
    game.name,
  );
  return [...new Set([game.key, ...rows.map((r) => r.key)])];
}

/** Um jogo pela chave: o da lista da pessoa ou o do catálogo. */
export async function gameByKey(userId: string, key: string): Promise<MyGame | CatalogGame | null> {
  const mine = (await collectGames([userId], key, true)).get(userId)?.get(key);
  if (mine) return mine;
  const c = (await catalogInfo([key])).get(key);
  return c ? { key, ...c } : null;
}
