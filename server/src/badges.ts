/**
 * U8: insígnias. Quatro sobem de nível com o tempo (jogos, online, em chamada e tempo de casa) e
 * três são especiais: a do beta (automática), a Honraria (só a administração dá) e a Estrela
 * Cadente (sorteada pelo próprio servidor, 1 em 1 bilhão por minuto conectado).
 *
 * U10: as datas comemorativas (badgeCalendar.ts / badgeEvents.ts) são uma insígnia por edição
 * ("natal-2026"), e o Colecionador de Datas sobe de nível conforme a pessoa junta essas.
 *
 * Triunfo e Resiliência sobem com as vitórias e as derrotas nos jogos que o app desktop sabe ler
 * (Valorant, LoL, CS2 e Deadlock), somando todos (gameResults.ts).
 *
 * Mente Brilhante sobe com as ideias da pessoa que a administração marcou como feitas (routes/ideas.ts).
 * Desenvolvedor do Concord é automática para os nomes em DEVELOPER_USERNAMES (config.ts).
 *
 * O catálogo daqui é a única fonte: o app recebe nomes, descrições e limites por GET /badges.
 * As criadas pelo superadmin (pelo painel ou pelo Claude) vêm de customBadges.ts.
 */
import { randomInt } from 'node:crypto';
import type { EventRule } from './badgeCalendar.js';
import { catalogEditions, checkEvents, eventEdition, eventNow } from './badgeEvents.js';
import { isBot } from './bots.js';
import { checkClaimBadges, customBadgeDef, customBadgeDefs } from './customBadges.js';
import { pickResults, recordResults, resultCounts, type ResultGame, type ResultsByGame } from './gameResults.js';
import { turboCount, turboSince } from './turbo.js';
import { BADGE_STAR_ONE_IN, BETA_ENDS_AT } from './config.js';
import { q } from './db.js';
import * as rt from './realtime.js';
import { isDeveloperUsername } from './superadmin.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Níveis das insígnias que sobem com o tempo (o mesmo nome em todas). */
export const TIERS = ['Novato', 'Aprendiz', 'Veterano', 'Experiente', 'Mestre', 'Grão-Mestre', 'Lenda', 'Imortal'];

/** As fixas; as datas comemorativas são "chave-ano" (natal-2026). */
export type TieredBadgeId = 'games' | 'wins' | 'losses' | 'online' | 'voice' | 'age' | 'ideas' | 'collector';
export type BadgeId = string;

export interface BadgeDef {
  id: BadgeId;
  name: string;
  description: string;
  kind: 'tiered' | 'special' | 'event';
  /** tiered: valor (ms, ou quantidade) para chegar em cada nível, em ordem; o índice + 1 é o nível */
  thresholds?: number[];
  /** tiered: em que unidade mostrar os valores */
  unit?: 'hours' | 'days' | 'count';
  /** tiered em quantidade: o que é contado, no singular e no plural ("vitória", "vitórias") */
  noun?: [string, string];
  /** como se ganha (tela da insígnia) */
  how: string;
  /** a administração pode dar e tirar */
  grantable?: boolean;
  /** event: a data, a janela (ms, fim exclusivo) e a regra */
  event?: { key: string; year: number; first: boolean; start: number; end: number; rule: EventRule };
  /** criada pelo superadmin (customBadges.ts): símbolo da lista fixa ou imagem, e as duas cores */
  icon?: { glyph: string | null; colors: [string, string]; image: string | null; symbol?: string | null; credit?: string | null };
  /** criada com período de resgate: quem entra no Concord nele ganha sozinho (fim exclusivo) */
  claim?: { start: number; end: number };
}

const hours = (...h: number[]) => h.map((x) => x * HOUR);
const days = (...d: number[]) => d.map((x) => x * DAY);

export const BADGES: BadgeDef[] = [
  {
    id: 'games',
    name: 'Jogatina',
    description: 'Tempo jogando com o Concord aberto.',
    kind: 'tiered',
    thresholds: hours(10, 50, 150, 300, 600, 1000, 2000, 5000),
    unit: 'hours',
    how: 'Jogue com o app desktop do Concord aberto. Só contam os jogos reconhecidos, e o tempo ausente (sem mexer) fica de fora.',
  },
  {
    id: 'wins',
    name: 'Triunfo',
    description: 'Vitórias no Valorant, LoL, CS2 e Deadlock.',
    kind: 'tiered',
    thresholds: [10, 50, 100, 250, 500, 1000, 2500, 5000],
    unit: 'count',
    noun: ['vitória', 'vitórias'],
    how:
      'Jogue Valorant, League of Legends, CS2 ou Deadlock com o app desktop do Concord aberto. Cada partida que você ' +
      'vence conta uma vitória, somando todos os jogos. Empates, treinos e partidas personalizadas ficam de fora.',
  },
  {
    id: 'losses',
    name: 'Resiliência',
    description: 'Derrotas no Valorant, LoL, CS2 e Deadlock. Perdeu, voltou para a fila.',
    kind: 'tiered',
    thresholds: [10, 50, 100, 250, 500, 1000, 2500, 5000],
    unit: 'count',
    noun: ['derrota', 'derrotas'],
    how:
      'Jogue Valorant, League of Legends, CS2 ou Deadlock com o app desktop do Concord aberto. Cada partida que você ' +
      'perde conta uma derrota, somando todos os jogos. Empates, treinos e partidas personalizadas ficam de fora.',
  },
  {
    id: 'online',
    name: 'Presença',
    description: 'Tempo com o Concord aberto e em uso.',
    kind: 'tiered',
    thresholds: hours(10, 50, 150, 400, 1000, 2500, 5000, 10000),
    unit: 'hours',
    how: 'Fique com o Concord aberto. Quando você fica ausente (sem mexer por alguns minutos), o tempo para de contar.',
  },
  {
    id: 'voice',
    name: 'Resenha',
    description: 'Tempo em chamadas de voz.',
    kind: 'tiered',
    thresholds: hours(5, 25, 75, 200, 500, 1000, 2000, 5000),
    unit: 'hours',
    how: 'Entre em chamadas nos servidores ou nas conversas privadas. O canal de ausentes não conta.',
  },
  {
    id: 'age',
    name: 'Raízes',
    description: 'Tempo de casa no Concord.',
    kind: 'tiered',
    thresholds: days(7, 30, 90, 180, 365, 730, 1095, 1825),
    unit: 'days',
    how: 'Conta sozinho desde o dia em que você criou a conta.',
  },
  {
    id: 'ideas',
    name: 'Mente Brilhante',
    description: 'Ideias suas que viraram parte do Concord.',
    kind: 'tiered',
    thresholds: [1, 3, 5, 10, 15, 25, 40, 60],
    unit: 'count',
    noun: ['ideia aprovada', 'ideias aprovadas'],
    how:
      'Mande ideias e melhorias pela estrela no topo do app. Cada ideia que a administração marca como feita conta uma. ' +
      'As anônimas ficam de fora, para ninguém descobrir de quem são.',
  },
  {
    id: 'collector',
    name: 'Colecionador de Datas',
    description: 'Insígnias de datas comemorativas conquistadas.',
    kind: 'tiered',
    thresholds: [3, 10, 25],
    unit: 'count',
    noun: ['data', 'datas'],
    how: 'Cada data comemorativa (Natal, Virada, Carnaval…) dá uma insígnia que só existe naquela janela. Junte várias para subir de nível.',
  },
  {
    id: 'beta',
    name: 'Pioneiro do Beta',
    description: 'Esteve no Concord durante o beta.',
    kind: 'special',
    how: 'Dada a quem criou a conta enquanto o Concord estava em beta.',
    grantable: true,
  },
  {
    id: 'honor',
    name: 'Honraria',
    description: 'Reconhecimento dado pela administração do Concord.',
    kind: 'special',
    how: 'Só a administração do Concord pode dar, a quem fez algo que merece destaque.',
    grantable: true,
  },
  {
    id: 'star',
    name: 'Estrela Cadente',
    description: 'Caiu do céu: o próprio servidor sorteou.',
    kind: 'special',
    how: 'Ninguém dá esta insígnia. A cada minuto conectado, o servidor sorteia com chance de 0,0000001% (1 em 1 bilhão).',
  },
  {
    id: 'creator',
    name: 'Desenvolvedor do Concord',
    description: 'Faz o Concord.',
    kind: 'special',
    how: 'Só de quem programa e cuida do Concord. Chega sozinha, e o perfil de quem tem abre ainda "em construção".',
    grantable: true,
  },
  {
    id: 'turbo',
    name: 'Turbo',
    description: 'Tem o Concord Turbo.',
    kind: 'special',
    how: 'Fica no perfil enquanto a pessoa tiver o Concord Turbo (Configurações > Turbo). Sai quando o Turbo acaba.',
  },
  {
    id: 'dev',
    name: 'Dev',
    description: 'Tem a conta conectada ao GitHub.',
    kind: 'special',
    how:
      'Fica no perfil enquanto a conta estiver conectada ao GitHub (Configurações > Conta e segurança). Com o GitHub ' +
      'conectado, a pessoa já pode criar bots, sem esperar a aprovação. Sai quando desconecta.',
  },
];

const byId = new Map(BADGES.map((b) => [b.id, b]));
const order = new Map(BADGES.map((b, i) => [b.id, i]));

/** Uma edição de data comemorativa como insígnia. A administração só dá as que já começaram. */
function eventDef(id: string): BadgeDef | undefined {
  const e = eventEdition(id);
  if (!e) return undefined;
  return {
    id: e.id,
    name: e.name,
    description: e.description,
    kind: 'event',
    how: e.how,
    grantable: e.start <= eventNow(),
    event: { key: e.key, year: e.year, first: e.first, start: e.start, end: e.end, rule: e.rule },
  };
}

export const badgeDef = (id: string) => byId.get(id) ?? customBadgeDef(id) ?? eventDef(id);

/**
 * O catálogo do app: as fixas, as criadas pelo superadmin e as datas desde o lançamento até daqui
 * a um ano.
 */
export const catalogBadges = (): BadgeDef[] => [...BADGES, ...customBadgeDefs(), ...catalogEditions().map((e) => eventDef(e.id)!)];

/** Insígnias de data no SQL: só elas terminam em "-" e quatro dígitos. */
const EVENT_SQL = "badge ~ '^[a-z-]+-[0-9]{4}$'";

export interface BadgeRow {
  user_id: string;
  badge: string;
  tier: number;
  granted_at: string | number;
  granted_by: string | null;
  note: string | null;
}

export interface UserBadge {
  id: BadgeId;
  /** nível (1..8) nas de nível; 1 nas especiais */
  tier: number;
  grantedAt: number;
  /** nas de nível: valor atual (ms) */
  value?: number;
  /** Triunfo e Resiliência: quantas vieram de cada jogo */
  byGame?: Partial<Record<ResultGame, number>>;
  /** Honraria: quem deu (nome de exibição) e o recado */
  grantedBy?: string | null;
  note?: string | null;
  /** só a própria pessoa recebe: escondida do perfil */
  hidden?: boolean;
}

/** Nível alcançado com este valor (0 = nenhum). */
export function tierFor(def: BadgeDef, value: number): number {
  let tier = 0;
  for (const t of def.thresholds ?? []) if (value >= t) tier++;
  return tier;
}

/** Valores atuais das insígnias de nível (banco + o que ainda está em memória). */
export async function badgeValues(userId: string): Promise<Record<TieredBadgeId, number> | null> {
  const now = Date.now();
  const [user, stats, games, events, results, ideas] = await Promise.all([
    q.one<{ created_at: number }>('SELECT created_at FROM users WHERE id = $1', userId),
    q.one<{ online_ms: number; voice_ms: number }>('SELECT online_ms, voice_ms FROM user_stats WHERE user_id = $1', userId),
    // Só jogos reconhecidos (aprovados); sessão aberta conta até agora.
    q.one<{ total: string | null }>(
      `SELECT SUM(COALESCE(s.ended_at, $2) - s.started_at) AS total
         FROM game_sessions s JOIN games g ON g.exe = s.exe
        WHERE s.user_id = $1 AND g.status = 'approved'`,
      userId,
      now,
    ),
    q.one<{ n: string }>(`SELECT COUNT(*) AS n FROM user_badges WHERE user_id = $1 AND tier > 0 AND ${EVENT_SQL}`, userId),
    resultCounts(userId),
    // Anônimas ficam de fora: a insígnia subindo contaria de quem é a ideia.
    q.one<{ n: string }>('SELECT COUNT(*) AS n FROM ideas WHERE user_id = $1 AND done_at IS NOT NULL AND NOT anonymous', userId),
  ]);
  if (!user) return null;
  const live = rt.liveTimes(userId);
  return {
    games: Math.max(0, Number(games?.total ?? 0)),
    wins: results.wins,
    losses: results.losses,
    online: Number(stats?.online_ms ?? 0) + live.onlineMs,
    voice: Number(stats?.voice_ms ?? 0) + live.voiceMs,
    age: Math.max(0, now - Number(user.created_at)),
    ideas: Number(ideas?.n ?? 0),
    collector: Number(events?.n ?? 0),
  };
}

/** Beta ainda aberto para esta conta. */
const inBeta = (createdAt: number) => BETA_ENDS_AT === null || createdAt <= BETA_ENDS_AT;

/**
 * Confere as insígnias automáticas da pessoa e grava o que ela alcançou. Devolve o que é novo
 * (nível novo ou insígnia nova), para avisar.
 */
export async function evaluateBadges(userId: string): Promise<{ id: BadgeId; tier: number }[]> {
  // B2: bots não ganham insígnias.
  if (isBot(userId)) return [];
  const values = await badgeValues(userId);
  if (!values) return [];
  const rows = await q.all<BadgeRow>('SELECT * FROM user_badges WHERE user_id = $1', userId);
  const have = new Map(rows.map((r) => [r.badge, r]));
  const now = Date.now();
  const unlocked: { id: BadgeId; tier: number }[] = [];
  for (const def of BADGES) {
    if (def.kind !== 'tiered') continue;
    const tier = tierFor(def, values[def.id as keyof typeof values]);
    const before = have.get(def.id)?.tier ?? 0;
    if (tier <= before) continue;
    // Só sobe (o WHERE evita voltar um nível numa corrida com outra avaliação).
    const changed = await q.run(
      `INSERT INTO user_badges (user_id, badge, tier, granted_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, badge) DO UPDATE SET tier = $3, granted_at = $4 WHERE user_badges.tier < $3`,
      userId,
      def.id,
      tier,
      now,
    );
    if (changed) unlocked.push({ id: def.id, tier });
  }
  // Beta e Desenvolvedor: automáticas uma vez; se a administração tirou (tier 0), a linha fica e não voltam.
  if (!have.has('beta') || !have.has('creator')) {
    const user = await q.one<{ created_at: number; username: string }>('SELECT created_at, username FROM users WHERE id = $1 AND deleted_at IS NULL', userId);
    const auto = user ? [...(inBeta(Number(user.created_at)) ? ['beta'] : []), ...(isDeveloperUsername(user.username) ? ['creator'] : [])] : [];
    for (const id of auto) {
      if (have.has(id)) continue;
      const added = await q.run(
        'INSERT INTO user_badges (user_id, badge, tier, granted_at) VALUES ($1, $2, 1, $3) ON CONFLICT DO NOTHING',
        userId,
        id,
        now,
      );
      if (added) unlocked.push({ id, tier: 1 });
    }
  }
  return unlocked;
}

/** Insígnias da pessoa como o app recebe. `viewerIsOwner` inclui as ocultas (marcadas). */
export async function userBadges(userId: string, hidden: string[], viewerIsOwner: boolean): Promise<UserBadge[]> {
  const [rows, values, results] = await Promise.all([
    q.all<BadgeRow>('SELECT * FROM user_badges WHERE user_id = $1 AND tier > 0', userId),
    badgeValues(userId),
    resultCounts(userId),
  ]);
  const giverIds = [...new Set(rows.map((r) => r.granted_by).filter((x): x is string => !!x))];
  const givers = new Map(
    giverIds.length
      ? (await q.all<{ id: string; display_name: string }>('SELECT id, display_name FROM users WHERE id = ANY($1)', giverIds)).map((u) => [u.id, u.display_name])
      : [],
  );
  const out: UserBadge[] = [];
  for (const r of rows) {
    const def = badgeDef(r.badge);
    if (!def) continue;
    const isHidden = hidden.includes(def.id);
    if (isHidden && !viewerIsOwner) continue;
    out.push({
      id: def.id,
      tier: r.tier,
      grantedAt: Number(r.granted_at),
      ...(def.kind === 'tiered' && values ? { value: values[def.id as keyof typeof values] } : {}),
      ...(def.id === 'wins' || def.id === 'losses' ? { byGame: results.byGame[def.id] } : {}),
      ...(def.id === 'honor' ? { grantedBy: r.granted_by ? (givers.get(r.granted_by) ?? null) : null, note: r.note } : {}),
      ...(viewerIsOwner ? { hidden: isHidden } : {}),
    });
  }
  // Turbo: não fica em user_badges, vale enquanto a pessoa tiver o plano (e vem primeiro).
  const since = turboSince(userId);
  if (since !== null && (viewerIsOwner || !hidden.includes('turbo'))) {
    out.push({ id: 'turbo', tier: 1, grantedAt: since, ...(viewerIsOwner ? { hidden: hidden.includes('turbo') } : {}) });
  }
  // Dev: também não fica em user_badges, vale enquanto o GitHub estiver conectado (vem logo depois).
  const github = await q.one<{ created_at: string }>("SELECT created_at FROM oauth_accounts WHERE user_id = $1 AND provider = 'github'", userId);
  if (github && (viewerIsOwner || !hidden.includes('dev'))) {
    out.push({ id: 'dev', tier: 1, grantedAt: Number(github.created_at), ...(viewerIsOwner ? { hidden: hidden.includes('dev') } : {}) });
  }
  // As fixas na ordem do catálogo; depois as datas, da mais antiga para a mais nova.
  const rank = (b: UserBadge) => (b.id === 'creator' ? -3 : b.id === 'turbo' ? -2 : b.id === 'dev' ? -1 : (order.get(b.id) ?? BADGES.length));
  const start = (b: UserBadge) => eventEdition(b.id)?.start ?? 0;
  return out.sort((a, b) => rank(a) - rank(b) || start(a) - start(b));
}

/** Progresso da própria pessoa (também nas insígnias que ainda não tem). */
export async function myProgress(userId: string) {
  return (await badgeValues(userId)) ?? { games: 0, wins: 0, losses: 0, online: 0, voice: 0, age: 0, ideas: 0, collector: 0 };
}

/** Triunfo e Resiliência da própria pessoa por jogo (também antes de ganhar). */
export async function myResultsByGame(userId: string): Promise<ResultsByGame> {
  return (await resultCounts(userId)).byGame;
}

/** Quantas pessoas têm cada insígnia (raridade). */
export async function badgeHolders(): Promise<Record<string, number>> {
  const [rows, devs] = await Promise.all([
    q.all<{ badge: string; n: string }>('SELECT badge, COUNT(*) AS n FROM user_badges WHERE tier > 0 GROUP BY badge'),
    q.one<{ n: string }>(
      `SELECT COUNT(DISTINCT o.user_id) AS n FROM oauth_accounts o JOIN users u ON u.id = o.user_id
        WHERE o.provider = 'github' AND u.deleted_at IS NULL`,
    ),
  ]);
  return { ...Object.fromEntries(rows.map((r) => [r.badge, Number(r.n)])), turbo: turboCount(), dev: Number(devs?.n ?? 0) };
}

/** Dá (ou atualiza o recado de) uma insígnia especial. Devolve se ela é nova para a pessoa. */
export async function grantBadge(userId: string, badge: BadgeId, by: string, note: string | null): Promise<boolean> {
  const before = await q.one<{ tier: number }>('SELECT tier FROM user_badges WHERE user_id = $1 AND badge = $2', userId, badge);
  await q.run(
    `INSERT INTO user_badges (user_id, badge, tier, granted_at, granted_by, note) VALUES ($1, $2, 1, $3, $4, $5)
     ON CONFLICT (user_id, badge) DO UPDATE SET tier = 1, granted_by = $4, note = $5,
       granted_at = CASE WHEN user_badges.tier > 0 THEN user_badges.granted_at ELSE $3 END`,
    userId,
    badge,
    Date.now(),
    by,
    note,
  );
  return !before || before.tier === 0;
}

/** Tira uma insígnia especial (fica tier 0: a automática do beta não volta sozinha). */
export async function revokeBadge(userId: string, badge: BadgeId): Promise<boolean> {
  return (await q.run('UPDATE user_badges SET tier = 0, note = NULL WHERE user_id = $1 AND badge = $2 AND tier > 0', userId, badge)) > 0;
}

/** Avisa a pessoa (todas as abas) que ganhou algo. */
export function announce(userId: string, list: { id: BadgeId; tier: number }[]) {
  for (const b of list) rt.emitToUser(userId, 'badge:unlocked', { badge: b.id, tier: b.tier });
}

/** Ideias marcadas como feitas: confere a Mente Brilhante de quem mandou, sem esperar 5 minutos. */
export async function ideasApproved(ideaIds: string[]) {
  const rows = await q.all<{ user_id: string }>(
    'SELECT DISTINCT user_id FROM ideas WHERE id = ANY($1) AND done_at IS NOT NULL AND NOT anonymous',
    ideaIds,
  );
  for (const r of rows) announce(r.user_id, await evaluateBadges(r.user_id));
}

// --- Laço de fundo ---------------------------------------------------------------

/**
 * Grava o tempo online/em chamada que está em memória: no total de sempre (user_stats, insígnias)
 * e na hora cheia de agora (user_usage, painel geral do superadmin; sem bots). Um comando só, para
 * as duas tabelas nunca ficarem diferentes se der erro no meio.
 */
export async function flushTimes() {
  const times = rt.takeUnsavedTimes();
  if (times.size === 0) return;
  try {
    const ids = [...times.keys()];
    await q.run(
      `WITH t AS (
         SELECT u.id AS user_id, u.is_bot, t.online_ms, t.voice_ms
           FROM UNNEST($1::text[], $2::bigint[], $3::bigint[]) AS t(user_id, online_ms, voice_ms)
           JOIN users u ON u.id = t.user_id
       ), total AS (
         INSERT INTO user_stats (user_id, online_ms, voice_ms)
         SELECT user_id, online_ms, voice_ms FROM t
         ON CONFLICT (user_id) DO UPDATE SET online_ms = user_stats.online_ms + EXCLUDED.online_ms,
           voice_ms = user_stats.voice_ms + EXCLUDED.voice_ms
       )
       INSERT INTO user_usage (user_id, hour, online_ms, voice_ms)
       SELECT user_id, $4, online_ms, voice_ms FROM t WHERE NOT is_bot
       ON CONFLICT (user_id, hour) DO UPDATE SET online_ms = user_usage.online_ms + EXCLUDED.online_ms,
         voice_ms = user_usage.voice_ms + EXCLUDED.voice_ms`,
      ids,
      ids.map((id) => String(Math.round(times.get(id)!.onlineMs))),
      ids.map((id) => String(Math.round(times.get(id)!.voiceMs))),
      Math.floor(Date.now() / 3_600_000) * 3_600_000,
    );
  } catch (err) {
    rt.restoreUnsavedTimes(times);
    throw err;
  }
}

/** Sorteio da Estrela Cadente para quem está conectado agora. */
async function rollStars() {
  for (const userId of rt.connectedUserIds()) {
    if (randomInt(BADGE_STAR_ONE_IN) !== 0) continue;
    const added = await q.run(
      'INSERT INTO user_badges (user_id, badge, tier, granted_at) VALUES ($1, $2, 1, $3) ON CONFLICT DO NOTHING',
      userId,
      'star',
      Date.now(),
    );
    if (added) {
      console.log(`[insígnias] Estrela Cadente sorteada para ${userId}`);
      announce(userId, [{ id: 'star', tier: 1 }]);
    }
  }
}

let ticks = 0;

/** Avisa as datas ganhas e confere os níveis (o Colecionador sobe junto). */
async function settle(userId: string, events: string[]) {
  const unlocked = await evaluateBadges(userId).catch((err) => {
    console.error('[insígnias] avaliar', err);
    return [];
  });
  announce(userId, [...events.map((id) => ({ id, tier: 1 })), ...unlocked]);
}

/**
 * A cada minuto: grava os tempos, sorteia a estrela e confere as datas comemorativas; a cada 5,
 * confere os níveis de quem está conectado.
 */
async function tick() {
  ticks++;
  await flushTimes();
  await rollStars();
  const connected = rt.connectedUserIds();
  const won = await automatic(connected, true);
  for (const userId of ticks % 5 === 1 ? connected : [...won.keys()]) await settle(userId, won.get(userId) ?? []);
}

/** Datas comemorativas e insígnias criadas com período de resgate aberto: pessoa → ganhas agora. */
async function automatic(userIds: string[], measure: boolean): Promise<Map<string, string[]>> {
  const [events, claims] = await Promise.all([
    checkEvents(userIds, measure).catch((err) => {
      console.error('[insígnias] datas', err);
      return new Map<string, string[]>();
    }),
    checkClaimBadges(userIds).catch((err) => {
      console.error('[insígnias] resgate', err);
      return new Map<string, string[]>();
    }),
  ]);
  for (const [u, ids] of claims) events.set(u, [...(events.get(u) ?? []), ...ids]);
  return events;
}

/** Entrou numa data comemorativa ou num período de resgate: ganha na hora (sem esperar o minuto). */
async function onConnect(userId: string) {
  const won = await automatic([userId], false);
  const events = won.get(userId);
  if (events?.length) await settle(userId, events);
}

/** Terminou uma partida (Triunfo e Resiliência): grava e já confere o nível, sem esperar 5 minutos. */
async function onMatchDetail(userId: string, info: rt.MatchDetail) {
  if (isBot(userId)) return;
  const results = pickResults(info, Date.now());
  if (!results.length || (await recordResults(userId, results)) === 0) return;
  announce(userId, await evaluateBadges(userId));
}

export function startBadges() {
  setInterval(() => void tick().catch((err) => console.error('[insígnias]', err)), 60_000).unref();
  rt.onUserConnect((userId) => void onConnect(userId).catch((err) => console.error('[insígnias] datas ao conectar', err)));
  rt.onMatchDetail((userId, info) => void onMatchDetail(userId, info).catch((err) => console.error('[insígnias] resultado da partida', err)));
}
