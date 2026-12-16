/**
 * Conquistas da Steam no perfil.
 *
 * - Login: OpenID 2.0 da Steam (o fluxo de "conectar" passa por routes/oauth.ts, como Google e GitHub).
 *   A Steam só devolve o SteamID; o resto vem da Steam Web API com a chave do servidor (STEAM_API_KEY).
 * - Sincronização: jogos da biblioteca (GetOwnedGames) e, por jogo jogado, as conquistas da pessoa
 *   (GetPlayerAchievements). Só busca de novo os jogos jogados desde a última vez.
 * - A Steam não tem platina: aqui platina = 100% das conquistas de um jogo.
 * - Tudo depende de "Detalhes de jogo" públicos no perfil da Steam; fechado, o status fica "private".
 */
import { PUBLIC_URL, STEAM_API_KEY } from './config.js';
import { q } from './db.js';
import { HttpError } from './http.js';

const API = 'https://api.steampowered.com';
const OPENID = 'https://steamcommunity.com/openid/login';
/** Idioma dos nomes e descrições das conquistas. */
const LANG = 'brazilian';

export const steamEnabled = () => !!STEAM_API_KEY;

export class SteamError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function steamGet<T>(path: string, params: Record<string, string | number>, key = true): Promise<T> {
  const url = new URL(`${API}/${path}`);
  if (key) {
    if (!STEAM_API_KEY) throw new SteamError('sem STEAM_API_KEY');
    url.searchParams.set('key', STEAM_API_KEY);
  }
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  // A Steam às vezes devolve 429 (muitas chamadas) ou 5xx passageiro: tenta de novo com espera.
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
    } catch {
      if (attempt < 2) {
        await sleep(800 * (attempt + 1));
        continue;
      }
      throw new SteamError(`${path}: sem resposta`);
    }
    if ((res.status === 429 || res.status >= 500) && attempt < 2) {
      await sleep((res.status === 429 ? 3000 : 800) * (attempt + 1));
      continue;
    }
    if (!res.ok) throw new SteamError(`${path}: HTTP ${res.status}`, res.status);
    return (await res.json()) as T;
  }
}

// --- Login (OpenID 2.0) -------------------------------------------------------------

/** Endereço de volta da Steam; o `state` vai junto (a Steam devolve o return_to como veio). */
const returnTo = (state: string) => `${PUBLIC_URL}/api/auth/oauth/steam/callback?state=${encodeURIComponent(state)}`;

export function steamLoginUrl(state: string): string {
  return `${OPENID}?${new URLSearchParams({
    'openid.ns': 'http://specs.openid.net/auth/2.0',
    'openid.mode': 'checkid_setup',
    'openid.return_to': returnTo(state),
    'openid.realm': `${PUBLIC_URL}/`,
    'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select',
    'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select',
  })}`;
}

/**
 * Confere a volta da Steam com a própria Steam (check_authentication) e devolve o SteamID.
 * null = a pessoa cancelou. Lança SteamError se a resposta não for válida.
 */
export async function verifySteamLogin(query: Record<string, unknown>, state: string): Promise<string | null> {
  const get = (k: string) => (typeof query[k] === 'string' ? (query[k] as string) : '');
  if (get('openid.mode') === 'cancel') return null;
  if (get('openid.mode') !== 'id_res') throw new SteamError('volta da Steam sem id_res');
  if (get('openid.op_endpoint') !== OPENID) throw new SteamError('op_endpoint inesperado');
  if (get('openid.return_to') !== returnTo(state)) throw new SteamError('return_to diferente');
  const claimed = /^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/.exec(get('openid.claimed_id'));
  if (!claimed || get('openid.identity') !== get('openid.claimed_id')) throw new SteamError('claimed_id inválido');
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (k.startsWith('openid.') && typeof v === 'string') body.set(k, v);
  body.set('openid.mode', 'check_authentication');
  let text: string;
  try {
    const res = await fetch(OPENID, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(10_000),
    });
    text = await res.text();
  } catch {
    throw new SteamError('check_authentication sem resposta');
  }
  if (!/^is_valid\s*:\s*true$/m.test(text)) throw new SteamError('a Steam não confirmou o login');
  return claimed[1]!;
}

// --- Dados da Steam ----------------------------------------------------------------------

interface PlayerSummary {
  steamid: string;
  personaname: string;
  avatarfull?: string;
  profileurl?: string;
  communityvisibilitystate?: number;
  gameid?: string;
  gameextrainfo?: string;
}

async function playerSummary(steamId: string): Promise<PlayerSummary | null> {
  const r = await steamGet<{ response?: { players?: PlayerSummary[] } }>('ISteamUser/GetPlayerSummaries/v2/', { steamids: steamId });
  return r.response?.players?.[0] ?? null;
}

/** "Jogando agora" muda o tempo todo: guarda 60 s por SteamID para não chamar a Steam a cada cartão aberto. */
const nowPlaying = new Map<string, { at: number; game: { appid: number; name: string } | null }>();
async function playingNow(steamId: string) {
  const hit = nowPlaying.get(steamId);
  if (hit && Date.now() - hit.at < 60_000) return hit.game;
  let game: { appid: number; name: string } | null = null;
  try {
    const p = await playerSummary(steamId);
    if (p?.gameid && p.gameextrainfo) game = { appid: Number(p.gameid), name: p.gameextrainfo };
  } catch {
    game = hit?.game ?? null;
  }
  if (nowPlaying.size > 5_000) nowPlaying.clear();
  nowPlaying.set(steamId, { at: Date.now(), game });
  return game;
}

/** Nome de quem fez a Steam, na volta do login (o que aparece em Conexões). */
export async function steamPersona(steamId: string) {
  const p = await playerSummary(steamId).catch(() => null);
  return { persona: p?.personaname ?? '', avatarUrl: p?.avatarfull ?? null, profileUrl: p?.profileurl ?? null };
}

interface OwnedGame {
  appid: number;
  name?: string;
  playtime_forever?: number;
  rtime_last_played?: number;
}

interface PlayerAchievement {
  apiname: string;
  achieved: number;
  unlocktime: number;
  name?: string;
  description?: string;
}

/** Conquistas da pessoa num jogo. [] = o jogo não tem conquistas. Lança SteamError(403) se estiver privado. */
async function playerAchievements(steamId: string, appid: number): Promise<PlayerAchievement[]> {
  try {
    const r = await steamGet<{ playerstats?: { success?: boolean; achievements?: PlayerAchievement[] } }>(
      'ISteamUserStats/GetPlayerAchievements/v1/',
      { steamid: steamId, appid, l: LANG },
    );
    return r.playerstats?.achievements ?? [];
  } catch (err) {
    // 400 = "Requested app has no stats" (jogo sem conquistas).
    if (err instanceof SteamError && err.status === 400) return [];
    throw err;
  }
}

/** % de jogadores que têm cada conquista (apiname → %). Não precisa de chave; guardado por 6 h. */
const globalCache = new Map<number, { at: number; pct: Map<string, number> }>();
async function globalPercentages(appid: number): Promise<Map<string, number>> {
  const hit = globalCache.get(appid);
  if (hit && Date.now() - hit.at < 6 * 3_600_000) return hit.pct;
  const r = await steamGet<{ achievementpercentages?: { achievements?: { name: string; percent: number | string }[] } }>(
    'ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/',
    { gameid: appid },
    false,
  );
  const pct = new Map((r.achievementpercentages?.achievements ?? []).map((a) => [a.name, Number(a.percent)] as const));
  if (globalCache.size > 2_000) globalCache.clear();
  globalCache.set(appid, { at: Date.now(), pct });
  return pct;
}

interface SchemaAchievement {
  name: string;
  displayName: string;
  description?: string;
  icon: string;
  icongray: string;
  hidden: number;
}
/** Nomes, descrições e ícones das conquistas de um jogo. Guardado por 6 h. */
const schemaCache = new Map<number, { at: number; list: SchemaAchievement[] }>();
async function gameSchema(appid: number): Promise<SchemaAchievement[]> {
  const hit = schemaCache.get(appid);
  if (hit && Date.now() - hit.at < 6 * 3_600_000) return hit.list;
  const r = await steamGet<{ game?: { availableGameStats?: { achievements?: SchemaAchievement[] } } }>('ISteamUserStats/GetSchemaForGame/v2/', {
    appid,
    l: LANG,
  });
  const list = r.game?.availableGameStats?.achievements ?? [];
  if (schemaCache.size > 2_000) schemaCache.clear();
  schemaCache.set(appid, { at: Date.now(), list });
  return list;
}

// --- Sincronização -----------------------------------------------------------------------

/** Jogos com conquistas buscadas por rodada; se sobrar, outra rodada começa logo em seguida. */
const MAX_GAMES_PER_SYNC = 150;
/** Jogo sem mudança é conferido de novo depois disso (conquistas novas de DLC, desbloqueio offline). */
const RECHECK_AFTER = 7 * 24 * 3_600_000;
/** Sincroniza sozinho ao abrir um perfil se a última foi há mais que isso. */
const STALE_AFTER = 6 * 3_600_000;
/** "Sincronizar agora": no máximo uma vez a cada 2 minutos. */
export const MANUAL_SYNC_COOLDOWN = 2 * 60_000;

const running = new Map<string, Promise<void>>();

/** Sincroniza uma pessoa (uma de cada vez por pessoa). */
export function syncSteam(userId: string): Promise<void> {
  const busy = running.get(userId);
  if (busy) return busy;
  const job = doSync(userId)
    .then((left) => {
      // Biblioteca grande: continua a contagem numa nova rodada.
      if (left > 0) setTimeout(() => void syncSteam(userId), 30_000).unref();
    })
    .catch((err) => {
      console.warn(`[steam] sincronização de ${userId} falhou:`, err instanceof Error ? err.message : err);
    })
    .finally(() => running.delete(userId));
  running.set(userId, job);
  return job;
}

export const isSyncing = (userId: string) => running.has(userId);

interface AccountRow {
  user_id: string;
  steam_id: string;
  persona: string;
  avatar_url: string | null;
  profile_url: string | null;
  level: number | null;
  linked_at: number;
  synced_at: number | null;
  sync_status: 'pending' | 'ok' | 'private' | 'error';
  show_profile: boolean;
  show_badge: boolean;
}

export const steamAccount = (userId: string) => q.one<AccountRow>('SELECT * FROM steam_accounts WHERE user_id = $1', userId);

async function setStatus(userId: string, status: AccountRow['sync_status']) {
  await q.run('UPDATE steam_accounts SET sync_status = $2, synced_at = $3 WHERE user_id = $1', userId, status, Date.now());
}

/** Devolve quantos jogos ainda faltam conferir (0 = terminou). */
async function doSync(userId: string): Promise<number> {
  const acc = await steamAccount(userId);
  if (!acc || !STEAM_API_KEY) return 0;
  const steamId = acc.steam_id;
  try {
    const p = await playerSummary(steamId);
    if (p) {
      await q.run(
        'UPDATE steam_accounts SET persona = $2, avatar_url = $3, profile_url = $4 WHERE user_id = $1',
        userId,
        p.personaname ?? '',
        p.avatarfull ?? null,
        p.profileurl ?? null,
      );
    }
    const level = await steamGet<{ response?: { player_level?: number } }>('IPlayerService/GetSteamLevel/v1/', { steamid: steamId }).catch(() => null);
    if (level?.response?.player_level !== undefined) await q.run('UPDATE steam_accounts SET level = $2 WHERE user_id = $1', userId, level.response.player_level);

    const owned = await steamGet<{ response?: { game_count?: number; games?: OwnedGame[] } }>('IPlayerService/GetOwnedGames/v1/', {
      steamid: steamId,
      include_appinfo: 1,
      include_played_free_games: 1,
      skip_unvetted_apps: 0,
    });
    // Com "Detalhes de jogo" fechados a Steam responde {} (sem lista de jogos).
    if (!owned.response?.games) {
      await setStatus(userId, 'private');
      return 0;
    }
    const known = new Map(
      (await q.all<{ appid: number; fetched_at: number | null; total: number; rarest_name: string | null; playtime_min: number }>(
        'SELECT appid, fetched_at, total, rarest_name, playtime_min FROM steam_games WHERE user_id = $1',
        userId,
      )).map((r) => [r.appid, r]),
    );
    const games = owned.response.games;
    // Saiu da biblioteca (reembolso, conta trocada): não conta mais.
    await q.run('DELETE FROM steam_games WHERE user_id = $1 AND NOT (appid = ANY($2::INT[]))', userId, games.map((g) => String(g.appid)));
    for (const g of games) {
      await q.run(
        `INSERT INTO steam_games (user_id, appid, name, playtime_min, last_played) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (user_id, appid) DO UPDATE SET name = EXCLUDED.name, playtime_min = EXCLUDED.playtime_min, last_played = EXCLUDED.last_played`,
        userId,
        g.appid,
        (g.name ?? `App ${g.appid}`).slice(0, 200),
        g.playtime_forever ?? 0,
        g.rtime_last_played ? g.rtime_last_played * 1000 : null,
      );
    }
    // Confere: o que nunca foi buscado (mesmo sem horas: a Steam nem sempre conta o tempo), o que foi
    // jogado ou ganhou horas desde a última busca, e o que não é conferido há uma semana.
    // Antes só entravam jogos com horas e que tinham "último jogo" mais novo, e platinas ficavam de fora.
    const now = Date.now();
    const pending = games
      .filter((g) => {
        const k = known.get(g.appid);
        if (!k?.fetched_at) return true;
        if ((g.rtime_last_played ?? 0) * 1000 > k.fetched_at) return true;
        if ((g.playtime_forever ?? 0) !== k.playtime_min) return true;
        return now - k.fetched_at > RECHECK_AFTER;
      })
      // jogados primeiro, os mais recentes antes
      .sort((a, b) => Number((b.playtime_forever ?? 0) > 0) - Number((a.playtime_forever ?? 0) > 0) || (b.rtime_last_played ?? 0) - (a.rtime_last_played ?? 0));
    const todo = pending.slice(0, MAX_GAMES_PER_SYNC);

    let i = 0;
    // Alguns jogos respondem 403 mesmo com o perfil aberto: ver o status no fim.
    let privateHit = false;
    let okCount = 0;
    const worker = async () => {
      while (i < todo.length && !(privateHit && okCount === 0 && i > 8)) {
        const g = todo[i++]!;
        let list: PlayerAchievement[];
        try {
          list = await playerAchievements(steamId, g.appid);
        } catch (err) {
          if (err instanceof SteamError && err.status === 403) {
            privateHit = true;
            // Jogo marcado como privado na Steam: não mostra nem conta (confere de novo na semana).
            await q.run(
              `UPDATE steam_games SET private_game = TRUE, achieved = 0, total = 0, completed_at = NULL, fetched_at = $3
                WHERE user_id = $1 AND appid = $2`,
              userId,
              g.appid,
              Date.now(),
            );
          }
          // Outros erros (a Steam falhou): fica sem fetched_at e tenta na próxima.
          continue;
        }
        okCount++;
        const achieved = list.filter((a) => a.achieved);
        const total = list.length;
        const done = total > 0 && achieved.length === total;
        const completedAt = done ? Math.max(...achieved.map((a) => a.unlocktime)) * 1000 || Date.now() : null;
        let rarest: { name: string; percent: number } | null = null;
        if (done && !known.get(g.appid)?.rarest_name) {
          const pct = await globalPercentages(g.appid).catch(() => null);
          for (const a of list) {
            const p = pct?.get(a.apiname);
            if (p !== undefined && (!rarest || p < rarest.percent)) rarest = { name: a.name || a.apiname, percent: p };
          }
        }
        await q.run(
          `UPDATE steam_games SET achieved = $3, total = $4, completed_at = $5, fetched_at = $6, private_game = FALSE,
                  rarest_name = COALESCE($7, CASE WHEN $5::BIGINT IS NULL THEN NULL ELSE rarest_name END),
                  rarest_percent = COALESCE($8, CASE WHEN $5::BIGINT IS NULL THEN NULL ELSE rarest_percent END)
            WHERE user_id = $1 AND appid = $2`,
          userId,
          g.appid,
          achieved.length,
          total,
          completedAt,
          Date.now(),
          rarest?.name.slice(0, 200) ?? null,
          rarest?.percent ?? null,
        );
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    // Privado só se nenhum jogo respondeu, nem agora nem antes (os que já vieram mostram que está aberto).
    const fetchedBefore = [...known.values()].some((k) => k.fetched_at);
    // Um jogo marcado como privado também dá 403: só é perfil privado se nenhum jogo respondeu.
    const allPrivate = privateHit && okCount === 0 && !fetchedBefore && todo.length > 0;
    await setStatus(userId, allPrivate ? 'private' : 'ok');
    return allPrivate ? 0 : pending.length - todo.length;
  } catch (err) {
    await setStatus(userId, 'error');
    throw err;
  }
}

/** Liga a conta da Steam (volta do login) e começa a primeira sincronização. */
export async function linkSteam(userId: string, steamId: string, persona: string) {
  const other = await q.one<{ user_id: string }>('SELECT user_id FROM steam_accounts WHERE steam_id = $1', steamId);
  if (other && other.user_id !== userId) throw new HttpError(409, 'Essa conta da Steam já está conectada a outro usuário do Concord.');
  if (!other) {
    // Trocou de conta da Steam: o que veio da anterior sai.
    await q.run('DELETE FROM steam_games WHERE user_id = $1', userId);
    await q.run(
      `INSERT INTO steam_accounts (user_id, steam_id, persona, linked_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id) DO UPDATE SET steam_id = EXCLUDED.steam_id, persona = EXCLUDED.persona, linked_at = EXCLUDED.linked_at,
         synced_at = NULL, sync_status = 'pending', level = NULL, avatar_url = NULL, profile_url = NULL`,
      userId,
      steamId,
      persona.slice(0, 100),
      Date.now(),
    );
  }
  void syncSteam(userId);
  return { provider: 'steam' as const, label: persona };
}

export async function unlinkSteam(userId: string) {
  await q.run('DELETE FROM steam_games WHERE user_id = $1', userId);
  return q.run('DELETE FROM steam_accounts WHERE user_id = $1', userId);
}

/** Ao abrir um perfil: se a última sincronização é velha, atualiza em segundo plano. */
export function refreshIfStale(acc: AccountRow) {
  if (!STEAM_API_KEY || running.has(acc.user_id)) return;
  if (!acc.synced_at || Date.now() - acc.synced_at > STALE_AFTER) void syncSteam(acc.user_id);
}

// --- Capas -------------------------------------------------------------------------------

/**
 * Endereço da capa de um jogo. Os jogos antigos têm a capa num endereço fixo; os mais novos só num
 * endereço com um código, que vem da loja (appdetails). Guardado por 24 h (null = sem capa).
 */
const coverCache = new Map<number, { at: number; url: string | null }>();
export async function steamCoverUrl(appid: number): Promise<string | null> {
  const hit = coverCache.get(appid);
  if (hit && Date.now() - hit.at < 24 * 3_600_000) return hit.url;
  let url: string | null = null;
  try {
    const res = await fetch(`https://store.steampowered.com/api/appdetails?appids=${appid}&filters=basic`, { signal: AbortSignal.timeout(8_000) });
    const data = (await res.json()) as Record<string, { success?: boolean; data?: { header_image?: string } }>;
    const img = data?.[appid]?.data?.header_image;
    if (img && /^https:\/\/[a-z0-9.-]+\.(steamstatic|akamaihd)\.(com|net)\//.test(img)) url = img;
  } catch {
    // A loja limita as chamadas: sem resposta, tenta de novo daqui a pouco.
    coverCache.set(appid, { at: Date.now() - 23 * 3_600_000, url: null });
    return null;
  }
  if (coverCache.size > 5_000) coverCache.clear();
  coverCache.set(appid, { at: Date.now(), url });
  return url;
}

// --- O que vai para o app ----------------------------------------------------------------

interface GameRow {
  appid: number;
  name: string;
  playtime_min: number;
  last_played: number | null;
  achieved: number;
  total: number;
  completed_at: number | null;
  rarest_name: string | null;
  rarest_percent: number | null;
}

const toGame = (g: GameRow) => ({
  appid: g.appid,
  name: g.name,
  playtimeMin: g.playtime_min,
  lastPlayed: g.last_played,
  achieved: g.achieved,
  total: g.total,
  completedAt: g.completed_at,
  rarest: g.rarest_name ? { name: g.rarest_name, percent: g.rarest_percent ?? 0 } : null,
});

const accountView = (acc: AccountRow) => ({
  persona: acc.persona,
  avatarUrl: acc.avatar_url,
  profileUrl: acc.profile_url,
  level: acc.level,
  syncedAt: acc.synced_at,
  status: acc.sync_status,
  syncing: running.has(acc.user_id),
});

/** Resumo para o cartão do perfil. null = sem Steam ou escondida pela pessoa (para os outros). */
export async function steamSummary(userId: string, self: boolean) {
  const acc = await steamAccount(userId);
  if (!acc || (!self && !acc.show_profile)) return null;
  refreshIfStale(acc);
  const [counts, recent, near, playing] = await Promise.all([
    q.one<{ games: number; achievements: number; platinums: number; private_games: number }>(
      `SELECT count(*)::INT AS games, COALESCE(sum(achieved), 0)::INT AS achievements,
              count(*) FILTER (WHERE completed_at IS NOT NULL AND total > 0 AND achieved >= total)::INT AS platinums,
              count(*) FILTER (WHERE private_game)::INT AS private_games
         FROM steam_games WHERE user_id = $1`,
      userId,
    ),
    q.all<GameRow>('SELECT * FROM steam_games WHERE user_id = $1 AND completed_at IS NOT NULL ORDER BY completed_at DESC LIMIT 7', userId),
    q.all<GameRow>(
      `SELECT * FROM steam_games WHERE user_id = $1 AND total > 0 AND achieved > 0 AND achieved < total
        ORDER BY achieved::REAL / total DESC, last_played DESC NULLS LAST LIMIT 3`,
      userId,
    ),
    acc.sync_status === 'ok' && STEAM_API_KEY ? playingNow(acc.steam_id) : Promise.resolve(null),
  ]);
  return {
    ...accountView(acc),
    showProfile: acc.show_profile,
    showBadge: acc.show_badge,
    games: counts?.games ?? 0,
    achievements: counts?.achievements ?? 0,
    platinums: counts?.platinums ?? 0,
    // Só a própria pessoa vê quantos jogos ela deixou privados na Steam (ficam fora da conta).
    privateGames: self ? (counts?.private_games ?? 0) : 0,
    recentPlatinums: recent.map(toGame),
    nearPlatinum: near.map(toGame),
    playingNow: playing,
  };
}

/** Tela "Ver tudo": platinas, em andamento e todos os jogos com conquistas. */
export async function steamDetails(userId: string, self: boolean) {
  const acc = await steamAccount(userId);
  if (!acc || (!self && !acc.show_profile)) return null;
  const games = await q.all<GameRow>(
    `SELECT * FROM steam_games WHERE user_id = $1 AND NOT private_game AND (total > 0 OR playtime_min > 0)
      ORDER BY completed_at DESC NULLS LAST, last_played DESC NULLS LAST LIMIT 1000`,
    userId,
  );
  return { ...accountView(acc), games: games.map(toGame) };
}

/** Conquistas de um jogo (aberto na tela "Ver tudo"). */
export async function steamGameAchievements(userId: string, self: boolean, appid: number) {
  const acc = await steamAccount(userId);
  if (!acc || (!self && !acc.show_profile)) return null;
  const [mine, schema, pct] = await Promise.all([
    playerAchievements(acc.steam_id, appid),
    gameSchema(appid).catch(() => [] as SchemaAchievement[]),
    globalPercentages(appid).catch(() => new Map<string, number>()),
  ]);
  const byName = new Map(mine.map((a) => [a.apiname, a]));
  const base = schema.length ? schema : mine.map((a) => ({ name: a.apiname, displayName: a.name ?? a.apiname, description: a.description, icon: '', icongray: '', hidden: 0 }));
  const list = base.map((s) => {
    const m = byName.get(s.name);
    const got = !!m?.achieved;
    // Conquista secreta ainda não feita: não entrega o nome nem a descrição.
    const secret = !got && !!s.hidden;
    return {
      id: s.name,
      name: secret ? 'Conquista secreta' : s.displayName,
      description: secret ? '' : (s.description ?? m?.description ?? ''),
      icon: (got ? s.icon : s.icongray) || null,
      achieved: got,
      unlockedAt: got && m?.unlocktime ? m.unlocktime * 1000 : null,
      percent: pct.get(s.name) ?? null,
      secret,
    };
  });
  list.sort((a, b) => Number(b.achieved) - Number(a.achieved) || (b.unlockedAt ?? 0) - (a.unlockedAt ?? 0) || (b.percent ?? 0) - (a.percent ?? 0));
  return { appid, achievements: list };
}
