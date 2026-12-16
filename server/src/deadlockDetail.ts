/**
 * Placar do Deadlock que o app desktop manda (`activity:detail`, campo `deadlock`): elo, partidas
 * de hoje, última partida e partida ao vivo, lidos pela página na API da comunidade
 * (deadlock-api.com; ver web/src/deadlock.ts). Aqui só limpamos antes de repassar para os outros:
 * textos e números com limite, e imagens só do deadlock-api.com (o navegador de quem vê carrega).
 */

export type DeadlockRank = { name: string; color: string; img: string };
export type DeadlockPlayer = { name: string; hero: string; heroIcon: string; ally: boolean; me: boolean; rank: string };
export type DeadlockLast = {
  hero: string; won: boolean | null; kills: number; deaths: number; assists: number; souls: number; lastHits: number;
  duration: number; endedAt: number; mode: string; rankDelta: number;
};
export type DeadlockLive = { mode: string; startedAt: number; allySouls: number; enemySouls: number; players: DeadlockPlayer[] };
export type DeadlockInfo = {
  rank: DeadlockRank | null; wins: number; losses: number; hero: string; heroImg: string; last: DeadlockLast | null; live: DeadlockLive | null;
};

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const int = (v: unknown, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : min);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const MAX_TIME = 8_640_000_000_000_000;

/** Imagem do deadlock-api.com (https), ou vazio. */
export function deadlockImage(v: unknown): string {
  if (typeof v !== 'string' || v.length > 300) return '';
  try {
    const u = new URL(v);
    const host = u.hostname.toLowerCase();
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return '';
    return host === 'deadlock-api.com' || host.endsWith('.deadlock-api.com') ? u.href : '';
  } catch {
    return '';
  }
}

const color = (v: unknown) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : '#7c7c7c');

function cleanPlayer(o: Record<string, unknown>): DeadlockPlayer {
  return {
    name: str(o.name, 40),
    hero: str(o.hero, 30),
    heroIcon: deadlockImage(o.heroIcon),
    ally: o.ally === true,
    me: o.me === true,
    rank: str(o.rank, 30),
  };
}

export function cleanDeadlock(v: unknown): DeadlockInfo | null {
  const o = obj(v);
  if (!o) return null;
  const r = obj(o.rank);
  const l = obj(o.last);
  const lv = obj(o.live);
  const rank = r && str(r.name, 30) ? { name: str(r.name, 30), color: color(r.color), img: deadlockImage(r.img) } : null;
  return {
    rank,
    wins: int(o.wins, 0, 999),
    losses: int(o.losses, 0, 999),
    hero: str(o.hero, 30),
    heroImg: deadlockImage(o.heroImg),
    last: l
      ? {
          hero: str(l.hero, 30),
          won: typeof l.won === 'boolean' ? l.won : null,
          kills: int(l.kills, 0, 999),
          deaths: int(l.deaths, 0, 999),
          assists: int(l.assists, 0, 999),
          souls: int(l.souls, 0, 9_999_999),
          lastHits: int(l.lastHits, 0, 99_999),
          duration: int(l.duration, 0, 36_000),
          endedAt: int(l.endedAt, 0, MAX_TIME),
          mode: str(l.mode, 30),
          rankDelta: int(l.rankDelta, -99_999, 99_999),
        }
      : null,
    live: lv
      ? {
          mode: str(lv.mode, 30),
          startedAt: int(lv.startedAt, 0, MAX_TIME),
          allySouls: int(lv.allySouls, 0, 9_999_999),
          enemySouls: int(lv.enemySouls, 0, 9_999_999),
          // 6 contra 6.
          players: Array.isArray(lv.players)
            ? lv.players
                .slice(0, 12)
                .map(obj)
                .filter((p): p is Record<string, unknown> => !!p)
                .map(cleanPlayer)
            : [],
        }
      : null,
  };
}
