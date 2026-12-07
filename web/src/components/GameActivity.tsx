/**
 * Jogando agora (app desktop): avatar cortado na diagonal (foto + imagem do jogo), degradê com a
 * cor do jogo, cartão ao passar o mouse e o histórico de jogos do perfil. Também os relógios
 * (tempo no canal de voz e tempo de jogo).
 */
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Clock, Gamepad2, Trophy } from 'lucide-react';
import { api } from '../api';
import { useApp } from '../state';
import type { User } from '../types';
import { cls } from '../util';
import { Avatar } from './Avatar';

/** pausedAt: ausente (sem teclado/mouse) desde então; o contador fica parado. */
/** Valorant (app desktop): partida, grupo, elo e última partida. */
export type ValorantInfo = {
  state: string;
  map: string;
  queue: string;
  ally: number;
  enemy: number;
  partySize: number;
  partyId: string;
  party: string[];
  rank: string;
  last: { won: boolean | null; ally: number; enemy: number; kills: number; deaths: number; assists: number; map: string; queue: string; endedAt: number } | null;
};
/** LoL (app desktop): campeão, K/D/A, farm e placar dos times. */
export type LolInfo = {
  champion: string;
  level: number;
  kills: number;
  deaths: number;
  assists: number;
  cs: number;
  gold: number;
  /** segundos de jogo (no momento em que o app leu) */
  time: number;
  allyKills: number;
  enemyKills: number;
  allyTowers: number;
  enemyTowers: number;
  allyDragons: number;
  enemyDragons: number;
  mode: string;
  rank: string;
};
export type Activity = { name: string; icon: string | null; color: string | null; since: number; pausedAt?: number | null; detail?: string | null; valorant?: ValorantInfo | null; lol?: LolInfo | null };

/** Tempo de jogo agora (parado enquanto ausente). */
export const playedMs = (a: Activity, now: number) => Math.max(0, (a.pausedAt ?? now) - a.since);

/** Hora atual que se atualiza sozinha (um relógio por intervalo, compartilhado). */
const listeners = new Map<number, Set<(t: number) => void>>();
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let set = listeners.get(intervalMs);
    if (!set) {
      set = new Set();
      listeners.set(intervalMs, set);
      const timer = setInterval(() => {
        const t = Date.now();
        for (const fn of listeners.get(intervalMs) ?? []) fn(t);
      }, intervalMs);
      (set as Set<(t: number) => void> & { timer?: ReturnType<typeof setInterval> }).timer = timer;
    }
    set.add(setNow);
    return () => {
      set!.delete(setNow);
      if (set!.size === 0) {
        clearInterval((set as Set<(t: number) => void> & { timer?: ReturnType<typeof setInterval> }).timer);
        listeners.delete(intervalMs);
      }
    };
  }, [intervalMs]);
  return now;
}

/** 5:02, 42:15, 1:24:08 */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return `${h ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}`;
}

/** "3 min", "1h 05min", "12h" */
export function formatLong(ms: number): string {
  const min = Math.max(0, Math.floor(ms / 60000));
  if (min < 1) return 'menos de 1 min';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const rest = min % 60;
  return rest ? `${h}h ${String(rest).padStart(2, '0')}min` : `${h}h`;
}

/** Quanto tempo atrás, curto: "agora", "há 5 min", "há 3 h", "há 2 dias". */
function ago(ms: number, now: number): string {
  const min = Math.floor((now - ms) / 60000);
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'ontem' : `há ${d} dias`;
}

export function useActivity(userId: string | undefined): Activity | undefined {
  return useApp((s) => (userId ? s.activities[userId] : undefined));
}

/** Degradê vindo da esquerda com a cor do jogo (cor padrão se o jogo não tiver uma). */
export function gameRowStyle(a: Activity | undefined): CSSProperties | undefined {
  if (!a) return undefined;
  return { '--game-color': a.color ?? '#5865f2' } as CSSProperties;
}

/** Avatar da pessoa com a imagem do jogo ocupando a metade de baixo/direita, na diagonal. */
export function GameAvatar({
  user,
  activity,
  size,
  status,
  speaking,
}: {
  user: Parameters<typeof Avatar>[0]['user'];
  activity: Activity | undefined;
  size: number;
  status?: Parameters<typeof Avatar>[0]['status'];
  speaking?: boolean;
}) {
  if (!activity) return <Avatar user={user} size={size} status={status} speaking={speaking} />;
  return (
    <span className="game-split" style={{ width: size, height: size }}>
      <Avatar user={user} size={size} status={status} speaking={speaking} />
      <span className="game-split-half" style={{ background: activity.color ?? '#5865f2' }} aria-hidden>
        {activity.icon ? <img src={activity.icon} alt="" draggable={false} /> : <Gamepad2 size={Math.round(size * 0.4)} />}
      </span>
    </span>
  );
}

/** Total jogado (histórico) por pessoa, guardado por 1 min para o hover não ir ao servidor toda vez. */
const historyCache = new Map<string, { at: number; list: Promise<HistoryItem[]> }>();
function historyOf(userId: string): Promise<HistoryItem[]> {
  const hit = historyCache.get(userId);
  if (hit && Date.now() - hit.at < 60_000) return hit.list;
  const list = api<HistoryItem[]>(`/users/${userId}/games`).catch(() => []);
  historyCache.set(userId, { at: Date.now(), list });
  return list;
}

/** "10h", "1h", "1000h"; menos de 1h em minutos. */
function formatHours(ms: number): string {
  const h = Math.floor(ms / 3_600_000);
  return h >= 1 ? `${h.toLocaleString('pt-BR')}h` : `${Math.max(0, Math.floor(ms / 60000))} min`;
}

/** Cartão do jogo (ao passar o mouse): imagem grande, "Nome - tempo atual" e as horas totais. */
export function GameCard({ activity, userId }: { activity: Activity; userId?: string }) {
  const now = useNow();
  // Total do histórico na hora da busca; enquanto joga (sem estar ausente) soma ao vivo.
  const [hist, setHist] = useState<{ totalMs: number; at: number; open: boolean } | null>(null);
  const [rank, setRank] = useState<{ rank: number; players: number } | null>(null);
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    void historyOf(userId).then((list) => {
      const item = list.find((g) => g.name === activity.name);
      // O histórico já conta a sessão aberta até a hora da busca; tira ela para somar ao vivo.
      if (alive && item?.rank) setRank({ rank: item.rank, players: item.players });
      if (alive) setHist({ totalMs: item?.totalMs ?? 0, at: Date.now(), open: !!item?.playingNow });
    });
    return () => {
      alive = false;
    };
  }, [userId, activity.name, activity.since, activity.pausedAt]);
  const color = activity.color ?? '#5865f2';
  const current = playedMs(activity, now);
  const paused = !!activity.pausedAt;
  const total = hist ? hist.totalMs + (hist.open && !paused ? now - hist.at : 0) : null;
  return (
    <span className="game-card" role="tooltip" style={{ '--game-color': color } as CSSProperties}>
      <span className="game-card-cover">
        {activity.icon ? <img src={activity.icon} alt="" draggable={false} /> : <Gamepad2 size={28} />}
      </span>
      <span className="game-card-body">
        <span className="game-card-name">
          <b className="truncate">{activity.name}</b>
          <span className={cls('game-card-now', paused && 'paused')} title={paused ? 'Ausente: o contador está parado' : undefined}>
            {formatClock(current)}
            {paused && <span className="game-card-afk">ausente</span>}
          </span>
        </span>
        {activity.detail && <span className="game-card-detail truncate">{activity.detail}</span>}
        {activity.valorant && <ValorantCardLines v={activity.valorant} />}
        {activity.lol && (
          <span className="game-card-time">
            {activity.lol.champion && (
              <>
                <b>{activity.lol.champion}</b> nv {activity.lol.level} · {activity.lol.cs} CS
              </>
            )}
            {activity.lol.rank && ` · ${activity.lol.rank}`}
          </span>
        )}
        {userId && (
          <span className="game-card-time">
            <Clock size={12} /> Horas totais: <b>{total === null ? '…' : formatHours(total)}</b>
          </span>
        )}
        {rank && (
          <span className={cls('game-card-rank', rank.rank <= 3 && `top${rank.rank}`)}>
            <Trophy size={12} /> Ranking: <b>{rankLabel(rank.rank)}</b>
            <span className="game-card-of">de {rank.players}</span>
          </span>
        )}
      </span>
    </span>
  );
}

/**
 * Envolve uma linha (membro, pessoa na chamada) e mostra o cartão do jogo no hover/foco.
 * O cartão fica fixo na tela (as listas rolam e cortariam um cartão posicionado dentro delas):
 * `side` diz de que lado da linha ele abre.
 */
export function WithGameCard({ activity, userId, side, children }: { activity: Activity | undefined; userId?: string; side: 'left' | 'right'; children: ReactNode }) {
  const [pos, setPos] = useState<CSSProperties | null>(null);
  if (!activity) return <>{children}</>;
  const show = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const top = Math.min(Math.max(8, r.top), window.innerHeight - 300);
    setPos(side === 'left' ? { top, right: window.innerWidth - r.left + 8 } : { top, left: r.right + 8 });
  };
  return (
    <span
      className="game-hover"
      onMouseEnter={(e) => show(e.currentTarget)}
      onMouseLeave={() => setPos(null)}
      onFocus={(e) => show(e.currentTarget)}
      onBlur={() => setPos(null)}
    >
      {children}
      {pos && (
        <span className="game-card-pos" style={pos}>
          <GameCard activity={activity} userId={userId} />
        </span>
      )}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Histórico de jogos (perfil)
// ---------------------------------------------------------------------------

interface HistoryItem {
  exe: string;
  name: string;
  icon: string | null;
  color: string | null;
  totalMs: number;
  sessions: number;
  lastPlayed: number;
  playingNow: boolean;
  rank: number;
  players: number;
}

/** "3º lugar" */
function rankLabel(rank: number): string {
  return `${rank}º lugar`;
}

export function GameHistory({ user, separateStatus = false, collection = false }: { user: Pick<User, 'id'>; separateStatus?: boolean; collection?: boolean }) {
  const [items, setItems] = useState<HistoryItem[] | null>(null);
  const now = useNow(60_000);
  const live = useActivity(user.id);
  useEffect(() => {
    let alive = true;
    api<HistoryItem[]>(`/users/${user.id}/games`)
      .then((list) => alive && setItems(list))
      .catch(() => alive && setItems([]));
    return () => {
      alive = false;
    };
    // Recarrega quando a pessoa começa/para de jogar.
  }, [user.id, live?.name]);
  if (!items || items.length === 0) return null;
  const history = (
    <div className="field game-history">
      <span>Jogos recentes</span>
      <ul>
        {items.map((g) => (
          <li key={g.exe} className={cls('game-history-item', g.playingNow && 'live')} style={{ '--game-color': g.color ?? '#5865f2' } as CSSProperties}>
            <span className="game-history-icon">{g.icon ? <img src={g.icon} alt="" /> : <Gamepad2 size={18} />}</span>
            <span className="game-history-info">
              <span className="game-history-name truncate">{g.name}</span>
              <span className="game-history-meta">
                {formatLong(g.totalMs)} no total · {rankLabel(g.rank)} de {g.players}
                {!separateStatus && <> · {g.playingNow ? <strong>jogando agora</strong> : ago(g.lastPlayed, now)}</>}
              </span>
              {separateStatus && (
                <span className={cls('game-history-when', g.playingNow && 'live')}>
                  {g.playingNow ? 'jogando agora' : ago(g.lastPlayed, now)}
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
  if (!collection) return history;
  return (
    <details className="profile-game-collection">
      <summary>
        <span>Coleção de jogos</span>
        <span className="profile-game-previews" aria-hidden>
          {items.slice(0, 3).map((g) => <span key={g.exe} title={g.name}>
            {g.icon ? <img src={g.icon} alt="" /> : <Gamepad2 size={18} />}
          </span>)}
          {items.length > 3 && <span>+{items.length - 3}</span>}
        </span>
      </summary>
      {history}
    </details>
  );
}

/** Cronômetro que conta desde `since` (canal de voz e tempo de cada pessoa na chamada). */
export function VoiceClock({ since, className, label }: { since: number; className?: string; label: string }) {
  const now = useNow();
  const text = formatClock(now - since);
  return (
    <span className={className} title={`${label}: ${formatLong(now - since)}`} aria-label={`${label}: ${formatLong(now - since)}`}>
      {text}
    </span>
  );
}

/** "Vitória 13–9" / "Derrota 9–13" / "Empate 12–12". */
export function valorantResult(l: NonNullable<ValorantInfo['last']>) {
  return { label: l.won === null ? 'Empate' : l.won ? 'Vitória' : 'Derrota', tone: l.won === null ? 'draw' : l.won ? 'win' : 'loss' } as const;
}

function ValorantCardLines({ v }: { v: ValorantInfo }) {
  const r = v.last ? valorantResult(v.last) : null;
  return (
    <>
      {(v.rank || v.partySize > 1) && (
        <span className="game-card-time">
          {v.rank && (
            <>
              Elo: <b>{v.rank}</b>
            </>
          )}
          {v.rank && v.partySize > 1 && ' · '}
          {v.partySize > 1 && (
            <span className="truncate" title={v.party.join(', ')}>
              Grupo de <b>{v.partySize}</b>
              {v.party.length > 0 && ` com ${v.party.join(', ')}`}
            </span>
          )}
        </span>
      )}
      {v.last && r && (
        <span className={cls('game-card-last', r.tone)}>
          Última: <b>{r.label} {v.last.ally}–{v.last.enemy}</b> · {v.last.kills}/{v.last.deaths}/{v.last.assists}
          {v.last.map && ` · ${v.last.map}`}
        </span>
      )}
    </>
  )
}
