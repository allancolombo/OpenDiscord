/**
 * Deadlock (app desktop): elo, partidas de hoje, última partida e, quando dá, a partida ao vivo.
 *
 * O Deadlock não tem API local (nem a integração de estado do CS2 e do Dota 2: não há
 * `gamestate_integration` nos arquivos do jogo), e ler a memória do jogo dá ban. Então os dados vêm
 * da API pública da comunidade, deadlock-api.com, pela conta da Steam aberta no PC (o app lê o
 * `ActiveUser` da Steam no registro: comando `steam_account`).
 *
 * - Elo: `/v1/players/{conta}/rank` (o da última ranqueada), a cada 3 min.
 * - Hoje e última partida: `/v1/players/{conta}/match-history`, a cada 5 min (a API guarda 5 min).
 *   As partidas aparecem lá alguns minutos depois de acabar.
 * - Ao vivo: `/v1/matches/active?account_id=`, a cada 30 s. A API só conhece as 200 partidas da aba
 *   "Assistir" do jogo, então quase sempre fica sem partida ao vivo, e tudo bem.
 *
 * Nomes de heróis, elos e imagens vêm de `/v1/assets` (guardados por um dia no navegador).
 */

const API = 'https://api.deadlock-api.com';

export type DeadlockRank = { name: string; color: string; img: string };
export type DeadlockPlayer = { name: string; hero: string; heroIcon: string; ally: boolean; me: boolean; rank: string };
export type DeadlockLast = {
  hero: string;
  /** null = sem resultado (partida anulada) */
  won: boolean | null;
  kills: number;
  deaths: number;
  assists: number;
  /** almas (patrimônio) no fim */
  souls: number;
  lastHits: number;
  /** duração em segundos */
  duration: number;
  /** fim da partida (ms desde 1970) */
  endedAt: number;
  mode: string;
  /** pontos de elo ganhos ou perdidos (0 fora da ranqueada) */
  rankDelta: number;
};
export type DeadlockLive = {
  mode: string;
  /** início da partida (ms desde 1970) */
  startedAt: number;
  allySouls: number;
  enemySouls: number;
  /** Os 12 jogadores, aliados primeiro. */
  players: DeadlockPlayer[];
};
export type DeadlockInfo = {
  rank: DeadlockRank | null;
  /** Vitórias e derrotas de hoje (no fuso de quem joga). */
  wins: number;
  losses: number;
  /** Herói da partida ao vivo ou, fora dela, o da última partida. */
  hero: string;
  /** Retrato do herói (cartão 280×380). */
  heroImg: string;
  last: DeadlockLast | null;
  live: DeadlockLive | null;
};

// ---------------------------------------------------------------------------
// Respostas da API (só o que usamos)

export type HeroAsset = { id: number; name: string; card: string; icon: string };
export type RankAsset = { tier: number; name: string; color: string; images: Record<string, string> };
export type RankApi = { account_id?: number; badge: number; rank: number; subrank: number };
export type HistEntry = {
  match_id: number;
  hero_id: number;
  start_time: number;
  game_mode: number;
  match_mode: number;
  player_team: number;
  player_kills: number;
  player_deaths: number;
  player_assists: number;
  net_worth: number;
  last_hits: number;
  match_duration_s: number;
  match_result: number | null;
  player_match_outcome?: number | null;
  ranked_delta?: number | null;
};
export type ActiveMatch = {
  match_id: number;
  start_time: number;
  game_mode?: number;
  match_mode?: number;
  game_mode_parsed?: string;
  match_mode_parsed?: string;
  net_worth_team_0?: number;
  net_worth_team_1?: number;
  players: { account_id: number; team: number; hero_id: number }[];
};

// ---------------------------------------------------------------------------
// Montagem (sem rede: testada em tests/deadlock.mjs)

const MATCH_MODES = ['', 'Normal', 'Personalizada', 'Contra bots', 'Ranqueada', 'Teste', 'Tutorial', 'Laboratório de Heróis', 'Colocação'];
const MATCH_MODE_IDS: Record<string, number> = { Unranked: 1, PrivateLobby: 2, CoopBot: 3, Ranked: 4, ServerTest: 5, Tutorial: 6, HeroLabs: 7, NewPlayerPlacement: 8 };
/** game_mode 4 = Briga de Rua (KECitadelGameModeStreetBrawl). */
const STREET_BRAWL = 4;

export function modeName(matchMode: number | undefined, gameMode: number | undefined): string {
  if (gameMode === STREET_BRAWL) return 'Briga de Rua';
  return MATCH_MODES[matchMode ?? 0] ?? '';
}

function activeModes(m: ActiveMatch): { match: number; game: number } {
  const match = m.match_mode ?? MATCH_MODE_IDS[m.match_mode_parsed ?? ''] ?? 0;
  const game = m.game_mode ?? (/StreetBrawl/i.test(m.game_mode_parsed ?? '') ? STREET_BRAWL : 1);
  return { match, game };
}

/** Venceu? Pelo resultado da pessoa (1 = vitória, 2 = derrota) ou pelo time vencedor. */
export function matchWon(m: HistEntry): boolean | null {
  if (m.player_match_outcome === 1) return true;
  if (m.player_match_outcome === 2) return false;
  if (m.match_result === null || m.match_result === undefined) return null;
  return m.match_result === m.player_team;
}

/** "Ascendente 6" com a cor e o brasão do elo. Sem elo (ou em colocação): null. */
export function rankOf(r: { badge: number; rank: number; subrank: number } | null | undefined, ranks: Map<number, RankAsset>): DeadlockRank | null {
  if (!r || !r.badge || r.rank <= 0) return null;
  const tier = ranks.get(r.rank);
  if (!tier) return null;
  const sub = Math.min(6, Math.max(1, r.subrank || 1));
  return {
    name: `${tier.name} ${sub}`,
    color: tier.color,
    img: tier.images[`small_subrank${sub}_webp`] ?? tier.images[`large_subrank${sub}_webp`] ?? tier.images.large_webp ?? '',
  };
}

export type BuildInput = {
  account: number;
  /** começo do dia de hoje (ms) */
  dayStart: number;
  heroes: Map<number, HeroAsset>;
  ranks: Map<number, RankAsset>;
  rank: RankApi | null;
  history: HistEntry[];
  live: ActiveMatch | null;
  /** nome na Steam de cada conta da partida ao vivo */
  names: Map<number, string>;
  /** elo de cada conta da partida ao vivo */
  playerRanks: Map<number, RankApi>;
};

export function buildDeadlockInfo(i: BuildInput): DeadlockInfo {
  const history = [...i.history].sort((a, b) => b.start_time - a.start_time);
  let wins = 0;
  let losses = 0;
  for (const m of history) {
    if (m.start_time * 1000 < i.dayStart) break;
    const won = matchWon(m);
    if (won === true) wins++;
    else if (won === false) losses++;
  }
  const lastEntry = history[0] ?? null;
  const heroName = (id: number) => i.heroes.get(id)?.name ?? '';
  const last: DeadlockLast | null = lastEntry
    ? {
        hero: heroName(lastEntry.hero_id),
        won: matchWon(lastEntry),
        kills: lastEntry.player_kills,
        deaths: lastEntry.player_deaths,
        assists: lastEntry.player_assists,
        souls: lastEntry.net_worth,
        lastHits: lastEntry.last_hits,
        duration: lastEntry.match_duration_s,
        endedAt: (lastEntry.start_time + lastEntry.match_duration_s) * 1000,
        mode: modeName(lastEntry.match_mode, lastEntry.game_mode),
        rankDelta: lastEntry.ranked_delta ?? 0,
      }
    : null;

  let live: DeadlockLive | null = null;
  let liveHero = 0;
  const meLive = i.live?.players.find((p) => p.account_id === i.account);
  if (i.live && meLive) {
    const team = meLive.team;
    liveHero = meLive.hero_id;
    const souls = (t: number) => (t === 0 ? i.live!.net_worth_team_0 : i.live!.net_worth_team_1) ?? 0;
    const modes = activeModes(i.live);
    const players: DeadlockPlayer[] = i.live.players
      .filter((p) => p.team === 0 || p.team === 1)
      .map((p) => ({
        name: i.names.get(p.account_id) ?? '',
        hero: heroName(p.hero_id),
        heroIcon: i.heroes.get(p.hero_id)?.icon ?? '',
        ally: p.team === team,
        me: p.account_id === i.account,
        rank: rankOf(i.playerRanks.get(p.account_id), i.ranks)?.name ?? '',
      }));
    // Aliados primeiro (eu no topo), como no LoL e no Valorant.
    players.sort((a, b) => Number(b.ally) - Number(a.ally) || Number(b.me) - Number(a.me));
    live = {
      mode: modeName(modes.match, modes.game),
      startedAt: i.live.start_time * 1000,
      allySouls: souls(team),
      enemySouls: souls(team === 0 ? 1 : 0),
      players,
    };
  }

  const heroId = liveHero || lastEntry?.hero_id || 0;
  return {
    rank: rankOf(i.rank, i.ranks),
    wins,
    losses,
    hero: heroName(heroId),
    heroImg: i.heroes.get(heroId)?.card ?? '',
    last,
    live,
  };
}

/** "22,4k" */
export function shortSouls(n: number): string {
  if (n < 1000) return String(n);
  return `${(n / 1000).toLocaleString('pt-BR', { maximumFractionDigits: n < 100_000 ? 1 : 0 })}k`;
}

/** Texto curto da partida (lista de membros e versões antigas da tela): "Ranqueada · 22,4k–21,9k almas". */
export function deadlockDetail(d: DeadlockInfo | null): string {
  if (!d) return '';
  if (d.live) return [d.live.mode, `${shortSouls(d.live.allySouls)}–${shortSouls(d.live.enemySouls)} almas`].filter(Boolean).join(' · ');
  const today = d.wins + d.losses > 0 ? `Hoje ${d.wins}V–${d.losses}D` : '';
  return [d.rank?.name, today].filter(Boolean).join(' · ');
}

// ---------------------------------------------------------------------------
// Rede

/** `cache: 'no-cache'` pergunta de novo à API em vez de reaproveitar a cópia do navegador. */
async function getJson<T>(path: string, cache: RequestCache = 'default'): Promise<T> {
  const r = await fetch(`${API}${path}`, { headers: { accept: 'application/json' }, cache });
  if (!r.ok) throw new Error(`deadlock-api ${r.status}`);
  return (await r.json()) as T;
}

type Assets = { heroes: Map<number, HeroAsset>; ranks: Map<number, RankAsset> };
const ASSETS_KEY = 'concord.deadlock.assets.v1';
const DAY = 24 * 60 * 60_000;
let assets: Promise<Assets> | null = null;

function toAssets(heroes: HeroAsset[], ranks: RankAsset[]): Assets {
  return { heroes: new Map(heroes.map((h) => [h.id, h])), ranks: new Map(ranks.map((r) => [r.tier, r])) };
}

/** Heróis e elos (nomes em português e imagens), guardados por um dia. */
function loadAssets(): Promise<Assets> {
  if (assets) return assets;
  assets = (async () => {
    try {
      const saved = JSON.parse(localStorage.getItem(ASSETS_KEY) ?? 'null') as { at: number; heroes: HeroAsset[]; ranks: RankAsset[] } | null;
      if (saved && Date.now() - saved.at < DAY && saved.heroes.length) return toAssets(saved.heroes, saved.ranks);
    } catch {
      // sem cópia guardada: busca
    }
    type RawHero = { id: number; name: string; images?: Record<string, string> };
    const [rawHeroes, rawRanks] = await Promise.all([
      getJson<RawHero[]>('/v1/assets/heroes?language=brazilian'),
      getJson<{ tier: number; name: string; color: string; images?: Record<string, string> }[]>('/v1/assets/ranks?language=brazilian'),
    ]);
    const heroes: HeroAsset[] = rawHeroes.map((h) => ({
      id: h.id,
      name: h.name,
      card: h.images?.icon_hero_card_webp ?? h.images?.icon_hero_card ?? '',
      icon: h.images?.icon_image_small_webp ?? h.images?.icon_image_small ?? '',
    }));
    const ranks: RankAsset[] = rawRanks.map((r) => ({ tier: r.tier, name: r.name, color: r.color, images: r.images ?? {} }));
    try {
      localStorage.setItem(ASSETS_KEY, JSON.stringify({ at: Date.now(), heroes, ranks }));
    } catch {
      // armazenamento cheio: fica só na memória
    }
    return toAssets(heroes, ranks);
  })().catch((err) => {
    assets = null;
    throw err;
  });
  return assets;
}

type Timed<T> = { at: number; v: T };
type Session = {
  account: number;
  rank?: Timed<RankApi | null>;
  history?: Timed<HistEntry[]>;
  live?: Timed<ActiveMatch | null>;
  /** partida ao vivo cujos nomes e elos já foram buscados */
  liveMatch: number;
  names: Map<number, string>;
  playerRanks: Map<number, RankApi>;
};
const EVERY = { live: 30_000, rank: 3 * 60_000, history: 2 * 60_000 };
/** Depois que a partida ao vivo some, a última partida demora uns minutos para chegar na API. */
const AFTER_MATCH = 90_000;
let session: Session | null = null;

/**
 * Partida do Deadlock da conta da Steam deste PC. Chamada a cada 5 s pelo app: cada parte só vai à
 * rede no seu intervalo; no meio, devolve o que já tem. null sem dados (API fora do ar).
 */
export async function deadlockMatch(account: number): Promise<DeadlockInfo | null> {
  if (session?.account !== account) session = { account, liveMatch: 0, names: new Map(), playerRanks: new Map() };
  const s = session;
  const now = Date.now();
  const due = (t: Timed<unknown> | undefined, ms: number) => !t || now - t.at >= ms;
  const jobs: Promise<void>[] = [];
  const wasLive = !!s.live?.v;
  // Uma falha não repete a cada 5 s: marca a hora e mantém o que tinha.
  if (due(s.live, EVERY.live)) {
    jobs.push(
      getJson<ActiveMatch[]>(`/v1/matches/active?account_id=${account}`)
        .then((list) => {
          s.live = { at: now, v: list.find((m) => m.players?.some((p) => p.account_id === account)) ?? null };
        })
        .catch(() => {
          s.live = { at: now, v: s.live?.v ?? null };
        }),
    );
  }
  if (due(s.rank, EVERY.rank)) {
    jobs.push(
      getJson<RankApi>(`/v1/players/${account}/rank`)
        .then((v) => {
          s.rank = { at: now, v };
        })
        .catch(() => {
          s.rank = { at: now, v: s.rank?.v ?? null };
        }),
    );
  }
  if (due(s.history, EVERY.history)) {
    jobs.push(
      // A API manda o navegador guardar o histórico por 5 min; sem 'no-cache' a busca a cada 2 min
      // devolveria a mesma cópia. A borda da API (Cloudflare) continua segurando as repetições.
      getJson<HistEntry[]>(`/v1/players/${account}/match-history`, 'no-cache')
        .then((v) => {
          s.history = { at: now, v: Array.isArray(v) ? v : [] };
        })
        .catch(() => {
          s.history = { at: now, v: s.history?.v ?? [] };
        }),
    );
  }
  await Promise.all(jobs);
  const live = s.live?.v ?? null;
  // A partida ao vivo acabou: busca a última e o elo de novo daqui a pouco.
  if (wasLive && !live) {
    if (s.history) s.history.at = Math.min(s.history.at, now - EVERY.history + AFTER_MATCH);
    if (s.rank) s.rank.at = Math.min(s.rank.at, now - EVERY.rank + AFTER_MATCH);
  }
  // Partida ao vivo nova: nomes e elos dos 12, uma vez só.
  if (live && live.match_id !== s.liveMatch) {
    s.liveMatch = live.match_id;
    const ids = live.players.map((p) => p.account_id).filter((id) => id > 0);
    await Promise.all([
      getJson<{ account_id: number; personaname?: string }[]>(`/v1/players/steam?account_ids=${ids.join(',')}`)
        .then((list) => list.forEach((p) => p.personaname && s.names.set(p.account_id, p.personaname)))
        .catch(() => {}),
      getJson<RankApi[]>(`/v1/players/rank?account_ids=${ids.join(',')}`)
        .then((list) => list.forEach((r) => r.account_id && s.playerRanks.set(r.account_id, r)))
        .catch(() => {}),
    ]);
  }
  const a = await loadAssets().catch(() => null);
  if (!a) return null;
  const dayStart = new Date(now).setHours(0, 0, 0, 0);
  return buildDeadlockInfo({
    account,
    dayStart,
    heroes: a.heroes,
    ranks: a.ranks,
    rank: s.rank?.v ?? null,
    history: s.history?.v ?? [],
    live,
    names: s.names,
    playerRanks: s.playerRanks,
  });
}
