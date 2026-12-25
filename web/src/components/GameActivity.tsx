/**
 * Jogando agora (app desktop): avatar cortado na diagonal (foto + imagem do jogo), degradê com a
 * cor do jogo, cartão ao passar o mouse e o histórico de jogos do perfil. Também os relógios
 * (tempo no canal de voz e tempo de jogo).
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Clock, Gamepad2, Trophy } from 'lucide-react';
import { uiZoom } from '../appearance';
import { loadGames, peekGames, type GameHistoryItem } from '../profilePrefetch';
import { useApp } from '../state';
import type { User } from '../types';
import { cls } from '../util';
import { Avatar } from './Avatar';
import { Cs2Card } from './Cs2Graffiti';
import { DeadlockCard } from './DeadlockPunk';
import { LolCard } from './LolHextech';
import { ValorantCard } from './ValorantPoster';
import type { DeadlockInfo } from '../deadlock';
import type { Cs2Info } from '../cs2';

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
  /** Jogadores da partida, aliados primeiro (elo só dos aliados). Vazio fora da partida. */
  players?: ValorantPlayer[];
  last: { won: boolean | null; ally: number; enemy: number; kills: number; deaths: number; assists: number; map: string; queue: string; endedAt: number } | null;
};
export type ValorantPlayer = { name: string; agent: string; ally: boolean; me: boolean; rank: string };
export type LolPlayer = { name: string; champion: string; level: number; kills: number; deaths: number; assists: number; cs: number; ally: boolean; me: boolean; rank: string };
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
  /** Os 10 jogadores, aliados primeiro. */
  players?: LolPlayer[];
  last?: { won: boolean | null; champion: string; kills: number; deaths: number; assists: number; mode: string; endedAt: number } | null;
};
export type Activity = { name: string; icon: string | null; color: string | null; since: number; pausedAt?: number | null; detail?: string | null; valorant?: ValorantInfo | null; lol?: LolInfo | null; deadlock?: DeadlockInfo | null; cs2?: Cs2Info | null };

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

/** Total jogado (histórico) por pessoa: o mesmo guardado do cartão de perfil (1 min). */
const historyOf = (userId: string): Promise<HistoryItem[]> => loadGames(userId);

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
  // LoL: cartão Hextech, com o splash do campeão (LolHextech.tsx).
  if (activity.lol)
    return (
      <LolCard
        l={activity.lol}
        clockText={formatClock(current)}
        paused={paused}
        hours={userId ? (total === null ? '…' : formatHours(total)) : null}
        ranking={
          rank ? (
            <span className={cls('lhx-ranking', rank.rank <= 3 && `top${rank.rank}`)}>
              <Trophy size={12} /> <b>{rankLabel(rank.rank)}</b> de {rank.players}
            </span>
          ) : null
        }
      />
    );
  // Valorant: cartão com cara de cartaz, nas cores do jogo (ValorantPoster.tsx).
  if (activity.valorant)
    return (
      <ValorantCard
        v={activity.valorant}
        clockText={formatClock(current)}
        paused={paused}
        hours={userId ? (total === null ? '…' : formatHours(total)) : null}
        ranking={
          rank ? (
            <span className={cls('vx-ranking', rank.rank <= 3 && `top${rank.rank}`)}>
              <Trophy size={12} /> <b>{rankLabel(rank.rank)}</b> de {rank.players}
            </span>
          ) : null
        }
      />
    );
  // CS2: cartão em estilo graffiti de rua (Cs2Graffiti.tsx).
  if (activity.cs2)
    return (
      <Cs2Card
        c={activity.cs2}
        clockText={formatClock(current)}
        paused={paused}
        hours={userId ? (total === null ? '…' : formatHours(total)) : null}
        ranking={
          rank ? (
            <span className={cls('gx-ranking', rank.rank <= 3 && `top${rank.rank}`)}>
              <Trophy size={12} /> <b>{rankLabel(rank.rank)}</b> de {rank.players}
            </span>
          ) : null
        }
      />
    );
  // Deadlock: cartão próprio, com cara de punk (DeadlockPunk.tsx).
  if (activity.deadlock)
    return (
      <DeadlockCard
        d={activity.deadlock}
        clockText={formatClock(current)}
        paused={paused}
        hours={userId ? (total === null ? '…' : formatHours(total)) : null}
        ranking={
          rank ? (
            <span className={cls('dl-ranking', rank.rank <= 3 && `top${rank.rank}`)}>
              Ranking: <b>{rankLabel(rank.rank)}</b> de {rank.players}
            </span>
          ) : null
        }
      />
    );
  return (
    <span className={cls('game-card', matchPlayers(activity).length > 0 && 'with-players')} role="tooltip" style={{ '--game-color': color } as CSSProperties}>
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
        <MatchPlayers players={matchPlayers(activity)} />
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
 * O cartão fica fixo na tela e na raiz do app: dentro da lista, que é uma camada própria
 * (isolation em motion.css), a tela da chamada passaria por cima dele, com qualquer z-index.
 * `side` diz de que lado da linha ele abre.
 */
export function WithGameCard({ activity, userId, side, children }: { activity: Activity | undefined; userId?: string; side: 'left' | 'right'; children: ReactNode }) {
  const [pos, setPos] = useState<CSSProperties | null>(null);
  const cardRef = useRef<HTMLSpanElement>(null);
  // Cartão alto (LoL e Deadlock com os jogadores): sobe o que precisar para caber na janela.
  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!pos || !el || typeof pos.top !== 'number') return;
    const fit = Math.max(8, Math.min(pos.top, (window.innerHeight - el.getBoundingClientRect().height) / uiZoom() - 8));
    if (fit !== pos.top) setPos({ ...pos, top: fit });
  }, [pos]);
  if (!activity) return <>{children}</>;
  const show = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const z = uiZoom();
    const top = Math.min(Math.max(8, r.top / z), window.innerHeight / z - 300);
    setPos(side === 'left' ? { top, right: (window.innerWidth - r.left) / z + 8 } : { top, left: r.right / z + 8 });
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
      {pos &&
        createPortal(
          <span ref={cardRef} className="game-card-pos" style={pos}>
            <GameCard activity={activity} userId={userId} />
          </span>,
          document.getElementById('root') ?? document.body,
        )}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Histórico de jogos (perfil)
// ---------------------------------------------------------------------------

type HistoryItem = GameHistoryItem;

/** "3º lugar" */
function rankLabel(rank: number): string {
  return `${rank}º lugar`;
}

export function GameHistory({ user, separateStatus = false, collection = false }: { user: Pick<User, 'id'>; separateStatus?: boolean; collection?: boolean }) {
  // Guardados (e pré-carregados junto do perfil): o cartão já nasce com eles, sem crescer depois.
  const [items, setItems] = useState<HistoryItem[] | null>(() => peekGames(user.id));
  const now = useNow(60_000);
  const live = useActivity(user.id);
  const liveName = live?.name;
  const seen = useRef<{ id: string; live: string | undefined } | null>(null);
  useEffect(() => {
    let alive = true;
    // Recarrega de verdade quando a pessoa começa/para de jogar com o cartão aberto.
    const changed = seen.current?.id === user.id && seen.current.live !== liveName;
    seen.current = { id: user.id, live: liveName };
    if (!changed) setItems(peekGames(user.id));
    loadGames(user.id, changed).then((list) => alive && setItems(list));
    return () => {
      alive = false;
    };
  }, [user.id, liveName]);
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

/** Jogador da partida em formato comum ao LoL e ao Valorant. */
export type MatchPlayer = { key: string; name: string; pick: string; kda: string; rank: string; ally: boolean; me: boolean };

/** Jogadores da partida atual (LoL, Valorant ou Deadlock ao vivo), aliados primeiro. Lista vazia sem partida. */
export function matchPlayers(a: Pick<Activity, 'valorant' | 'lol' | 'deadlock'>): MatchPlayer[] {
  if (a.deadlock?.live?.players.length)
    return a.deadlock.live.players.map((p, i) => ({ key: `${i}-${p.name}`, name: p.name, pick: p.hero, kda: '', rank: p.rank, ally: p.ally, me: p.me }));
  if (a.lol?.players?.length)
    return a.lol.players.map((p, i) => ({ key: `${i}-${p.name}`, name: p.name, pick: p.champion, kda: `${p.kills}/${p.deaths}/${p.assists}`, rank: p.rank, ally: p.ally, me: p.me }));
  if (a.valorant?.players?.length)
    return a.valorant.players.map((p, i) => ({ key: `${i}-${p.name}`, name: p.name, pick: p.agent, kda: '', rank: p.rank, ally: p.ally, me: p.me }));
  return [];
}

/** "Ouro II · 54 PdL" -> "Ouro II" (a pílula mostra só o elo; os pontos ficam no título). */
export const shortRank = (rank: string) => rank.split(' · ')[0];

function PlayerColumn({ title, list }: { title: string; list: MatchPlayer[] }) {
  return (
    <span className="match-col">
      <span className="match-col-title">
        {title} <small>{list.length}</small>
      </span>
      {list.map((p) => (
        <span key={p.key} className={cls('match-player', p.me && 'me')}>
          <span className="match-player-top">
            <b className="truncate">{p.pick || '—'}</b>
            {p.rank && (
              <span className="rank-pill" title={p.rank}>
                {shortRank(p.rank)}
              </span>
            )}
          </span>
          <span className="match-player-sub">
            <span className="truncate">{p.name || 'Jogador'}</span>
            {p.kda && <span className="match-kda">{p.kda}</span>}
          </span>
        </span>
      ))}
    </span>
  );
}

/**
 * Jogadores da partida no cartão: aliados e inimigos lado a lado. O cartão aparece ao passar o
 * mouse e não recebe cliques, então a seção abre inteira (só existe enquanto há partida).
 */
export function MatchPlayers({ players }: { players: MatchPlayer[] }) {
  if (players.length === 0) return null;
  const allies = players.filter((p) => p.ally);
  const enemies = players.filter((p) => !p.ally);
  return (
    <span className="match-players" aria-label="Jogadores da partida">
      <span className="match-players-title">Jogadores</span>
      <span className="match-cols">
        {allies.length > 0 && <PlayerColumn title="Aliados" list={allies} />}
        {enemies.length > 0 && <PlayerColumn title="Inimigos" list={enemies} />}
      </span>
    </span>
  );
}
