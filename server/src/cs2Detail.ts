/**
 * Placar do CS2 que o app desktop manda (`activity:detail`, campo `cs2`), lido pela integração de
 * estado oficial do jogo (desktop/src-tauri/src/cs2.rs). Aqui só limpamos antes de repassar para os
 * outros: textos com limite e formato conhecido, números com limite.
 */

export type Cs2Last = {
  won: boolean | null; ally: number; enemy: number; kills: number; deaths: number; assists: number; mvps: number;
  map: string; mode: string; endedAt: number;
};
export type Cs2Info = {
  state: 'MENU' | 'WARMUP' | 'LIVE' | 'GAMEOVER';
  map: string; mode: string; team: 'CT' | 'T' | ''; ct: number; t: number; rounds: string; roundPhase: string; bomb: string;
  kills: number; deaths: number; assists: number; mvps: number; score: number;
  health: number; armor: number; money: number; roundKills: number; weapon: string; name: string;
  last: Cs2Last | null;
};

const STATES = new Set(['MENU', 'WARMUP', 'LIVE', 'GAMEOVER']);
const ROUND_PHASES = new Set(['freezetime', 'live', 'over']);
const BOMB = new Set(['planted', 'exploded', 'defused']);
const MAX_TIME = 8_640_000_000_000_000;

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const int = (v: unknown, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : min);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
/** Nome interno do jogo ("de_mirage", "competitive", "ak47"). */
const id = (v: unknown, max: number) => (typeof v === 'string' && new RegExp(`^[a-z0-9_]{0,${max}}$`, 'i').test(v) ? v.toLowerCase() : '');

export function cleanCs2(v: unknown): Cs2Info | null {
  const o = obj(v);
  if (!o || typeof o.state !== 'string' || !STATES.has(o.state)) return null;
  const l = obj(o.last);
  return {
    state: o.state as Cs2Info['state'],
    map: id(o.map, 40),
    mode: id(o.mode, 30),
    team: o.team === 'CT' || o.team === 'T' ? o.team : '',
    ct: int(o.ct, 0, 99),
    t: int(o.t, 0, 99),
    rounds: typeof o.rounds === 'string' && /^[CT]{0,40}$/.test(o.rounds) ? o.rounds : '',
    roundPhase: typeof o.roundPhase === 'string' && ROUND_PHASES.has(o.roundPhase) ? o.roundPhase : '',
    bomb: typeof o.bomb === 'string' && BOMB.has(o.bomb) ? o.bomb : '',
    kills: int(o.kills, 0, 999),
    deaths: int(o.deaths, 0, 999),
    assists: int(o.assists, 0, 999),
    mvps: int(o.mvps, 0, 99),
    score: int(o.score, -999, 9999),
    health: int(o.health, -1, 100),
    armor: int(o.armor, -1, 100),
    money: int(o.money, -1, 99_999),
    roundKills: int(o.roundKills, -1, 10),
    weapon: id(o.weapon, 30),
    name: str(o.name, 40),
    last: l
      ? {
          won: typeof l.won === 'boolean' ? l.won : null,
          ally: int(l.ally, 0, 99),
          enemy: int(l.enemy, 0, 99),
          kills: int(l.kills, 0, 999),
          deaths: int(l.deaths, 0, 999),
          assists: int(l.assists, 0, 999),
          mvps: int(l.mvps, 0, 99),
          map: id(l.map, 40),
          mode: id(l.mode, 30),
          endedAt: int(l.endedAt, 0, MAX_TIME),
        }
      : null,
  };
}
