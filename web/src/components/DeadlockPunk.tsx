/**
 * Deadlock com cara de punk: colagem de recortes (letras de bilhete de resgate, fita adesiva,
 * carimbo, estrela de gibi, retrato em vermelho e preto), papel cor de osso, tinta preta,
 * vermelho-sangue e o ciano das almas. Desenho nosso, só em CSS (estilos .dhud e .game-card.dl);
 * as únicas imagens são o retrato do herói e o brasão do elo, da API da comunidade (deadlock-api.com).
 *
 * - DeadlockHud: placar no topo do quadro da chamada.
 * - DeadlockCard: o cartão do jogo ao passar o mouse em quem está jogando.
 */
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { shortSouls, type DeadlockInfo, type DeadlockPlayer } from '../deadlock';
import type { FavoriteThemeProps } from '../types';
import { cls } from '../util';

function useTick(ms: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(t);
  }, [ms]);
  return now;
}

const pad = (n: number) => String(n).padStart(2, '0');
/** 4:05, 32:10, 1:02:03 */
function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}
/** "agora", "há 12 min", "há 3 h", "há 2 dias" */
function ago(ms: number): string {
  const m = Math.floor(ms / 60_000);
  if (m < 1) return 'agora';
  if (m < 60) return `há ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.floor(h / 24);
  return `há ${d} ${d === 1 ? 'dia' : 'dias'}`;
}
const souls = (n: number) => n.toLocaleString('pt-BR');
function result(won: boolean | null) {
  if (won === null) return { label: 'Anulada', tone: 'draw' } as const;
  return won ? ({ label: 'Vitória', tone: 'win' } as const) : ({ label: 'Derrota', tone: 'loss' } as const);
}
/** A última partida conta como "agora há pouco" no placar da chamada por 3 h. */
const RECENT_MS = 3 * 60 * 60_000;

/** Letras recortadas de jornal: cada uma com fonte, cor e inclinação diferentes. */
export function Ransom({ text, className }: { text: string; className?: string }) {
  return (
    <span className={cls('dl-ransom', className)} role="img" aria-label={text}>
      {[...text].map((c, i) => (c === ' ' ? <span key={i} className="dl-gap" /> : <span key={i}>{c}</span>))}
    </span>
  );
}

function HeroStrip({ list, side }: { list: DeadlockPlayer[]; side: 'ally' | 'enemy' }) {
  return (
    <span className={`dhud-heroes-side ${side}`}>
      {list.map((p, i) => (
        <span key={i} className={cls('dhud-hero', p.me && 'me')} title={[p.hero, p.name, p.rank].filter(Boolean).join(' · ')}>
          {p.heroIcon ? <img src={p.heroIcon} alt={p.hero} draggable={false} /> : <b>{p.hero.slice(0, 2)}</b>}
        </span>
      ))}
    </span>
  );
}

/** Placar no topo do quadro: ao vivo, as almas dos dois times; fora, o elo, o dia e a última partida. */
export function DeadlockHud({ d }: { d: DeadlockInfo }) {
  const now = useTick(d.live ? 1000 : 60_000);
  if (d.live) {
    const l = d.live;
    const allies = l.players.filter((p) => p.ally);
    const enemies = l.players.filter((p) => !p.ally);
    return (
      <div className="dhud live" aria-label={`Deadlock ao vivo: seu time ${souls(l.allySouls)} almas, inimigos ${souls(l.enemySouls)}`}>
        <div className="dhud-row">
          <span className="dhud-souls ally">
            <small>Seu time</small>
            <b>{shortSouls(l.allySouls)}</b>
          </span>
          <span className="dhud-mid">
            <span className="dhud-live">Ao vivo</span>
            <span className="dhud-clock">{clock(now - l.startedAt)}</span>
          </span>
          <span className="dhud-souls enemy">
            <b>{shortSouls(l.enemySouls)}</b>
            <small>Inimigos</small>
          </span>
        </div>
        <div className="dhud-sub">{[l.mode, d.hero, d.rank?.name].filter(Boolean).join(' · ')}</div>
        {l.players.length > 0 && (
          <div className="dhud-heroes">
            <HeroStrip list={allies} side="ally" />
            <HeroStrip list={enemies} side="enemy" />
          </div>
        )}
      </div>
    );
  }
  const recent = d.last && now - d.last.endedAt < RECENT_MS ? d.last : null;
  const played = d.wins + d.losses > 0;
  if (!d.rank && !played && !recent) return null;
  const r = recent ? result(recent.won) : null;
  return (
    <div className="dhud" aria-label={['Deadlock', d.rank?.name, played && `hoje ${d.wins} vitórias e ${d.losses} derrotas`].filter(Boolean).join(': ')}>
      <div className="dhud-row">
        {d.rank && (
          <span className="dhud-rank" style={{ '--rank': d.rank.color } as CSSProperties}>
            {d.rank.img && <img src={d.rank.img} alt="" draggable={false} />}
            <b>{d.rank.name}</b>
          </span>
        )}
        {played && (
          <span className="dhud-today">
            <small>Hoje</small>
            <b className="win">{d.wins}V</b>
            <b className="loss">{d.losses}D</b>
          </span>
        )}
      </div>
      {recent && r && (
        <div className={cls('dhud-sub dhud-last', r.tone)}>
          <b>{r.label}</b> {[recent.hero, `KDA ${recent.kills}/${recent.deaths}/${recent.assists}`, `${shortSouls(recent.souls)} almas`].filter(Boolean).join(' · ')}
        </div>
      )}
    </div>
  );
}

function PlayerCol({ title, side, list }: { title: string; side: 'ally' | 'enemy'; list: DeadlockPlayer[] }) {
  return (
    <span className={`dl-col ${side}`}>
      <span className="dl-col-title">{title}</span>
      {list.map((p, i) => (
        <span key={i} className={cls('dl-player', p.me && 'me')}>
          {p.heroIcon ? <img src={p.heroIcon} alt="" draggable={false} /> : <span className="dl-player-noimg" />}
          <span className="dl-player-text">
            <b className="truncate">{p.hero || '—'}</b>
            <small className="truncate">
              {p.name || 'Jogador'}
              {p.rank && ` · ${p.rank}`}
            </small>
          </span>
        </span>
      ))}
    </span>
  );
}

/**
 * Cartão do jogo (ao passar o mouse) no lugar do cartão comum: retrato do herói, elo, resultado
 * carimbado, K/D/A, almas e o dia. Ao vivo: as almas dos dois times e os 12 jogadores.
 */
export function DeadlockCard({
  d,
  clockText,
  paused,
  hours,
  ranking,
}: {
  d: DeadlockInfo;
  /** tempo de jogo agora */
  clockText: string;
  paused: boolean;
  /** horas totais (null sem histórico) */
  hours: string | null;
  /** posição no ranking do servidor */
  ranking: ReactNode;
}) {
  const now = useTick(d.live ? 1000 : 60_000);
  const { live, last } = d;
  const r = last ? result(last.won) : null;
  const players = live?.players ?? [];
  const played = d.wins + d.losses > 0;
  const delta = !live && last?.rankDelta ? last.rankDelta : 0;
  return (
    <span className={cls('game-card dl', players.length > 0 && 'with-players')} role="tooltip">
      <span className="dl-bg" aria-hidden>
        <span className="dl-bg-word">{d.hero || 'Deadlock'}</span>
      </span>
      <span className="dl-top">
        <Ransom text="Deadlock" />
        <span className={cls('dl-clock', paused && 'paused')} title={paused ? 'Ausente: o contador está parado' : 'Tempo jogando agora'}>
          {clockText}
          {paused && <small>ausente</small>}
        </span>
      </span>
      <span className="dl-main">
        <span className="dl-portrait">
          {d.heroImg ? <img src={d.heroImg} alt={d.hero} draggable={false} /> : <span className="dl-portrait-empty">?</span>}
        </span>
        <span className="dl-info">
          <span className="dl-name">{d.hero || 'Deadlock'}</span>
          {d.rank ? (
            <span className="dl-rank" style={{ '--rank': d.rank.color } as CSSProperties}>
              <span className="dl-rank-badge">{d.rank.img && <img src={d.rank.img} alt="" draggable={false} />}</span>
              <b>{d.rank.name}</b>
            </span>
          ) : (
            <span className="dl-rank none">
              <b>Sem elo</b>
            </span>
          )}
          {live ? (
            <span className="dl-livetag">
              <i />
              Ao vivo · {live.mode || 'Partida'} · {clock(now - live.startedAt)}
            </span>
          ) : (
            last && r && <span className={cls('dl-stamp', r.tone)}>{r.label}</span>
          )}
        </span>
      </span>
      {live ? (
        <span className="dl-duel">
          <span className="dl-duel-side ally">
            <small>Seu time</small>
            <b>{souls(live.allySouls)}</b>
          </span>
          <span className="dl-vs">vs</span>
          <span className="dl-duel-side enemy">
            <b>{souls(live.enemySouls)}</b>
            <small>Inimigos</small>
          </span>
        </span>
      ) : last ? (
        <>
          <span className="dl-lastline">Última partida · {[last.mode, ago(now - last.endedAt)].filter(Boolean).join(' · ')}</span>
          <span className="dl-row">
            <span className="dl-stats">
              <i>Abates</i>
              <b>{last.kills}</b>
              <i>Mortes</i>
              <b>{last.deaths}</b>
              <i>Assist.</i>
              <b>{last.assists}</b>
              <i>Farm</i>
              <b>{last.lastHits}</b>
            </span>
            <span className="dl-souls">
              <Ransom text="Almas" className="small" />
              <b>{souls(last.souls)}</b>
            </span>
          </span>
        </>
      ) : (
        <span className="dl-lastline">Nenhuma partida na API da comunidade ainda</span>
      )}
      {(played || delta !== 0) && (
        <span className="dl-foot-row">
          {played && (
            <span className="dl-burst" aria-label={`Hoje: ${d.wins} vitórias e ${d.losses} derrotas`}>
              <small>Hoje</small>
              <b>
                {d.wins}V {d.losses}D
              </b>
            </span>
          )}
          {delta !== 0 && (
            <span className={cls('dl-delta', delta > 0 ? 'up' : 'down')}>
              {delta > 0 ? '+' : '−'}
              {Math.abs(delta)} de elo
            </span>
          )}
        </span>
      )}
      {players.length > 0 && (
        <span className="dl-players" aria-label="Jogadores da partida">
          <PlayerCol title="Seu time" side="ally" list={players.filter((p) => p.ally)} />
          <PlayerCol title="Inimigos" side="enemy" list={players.filter((p) => !p.ally)} />
        </span>
      )}
      {(hours !== null || ranking) && (
        <span className="dl-foot">
          {hours !== null && (
            <span>
              Horas totais: <b>{hours}</b>
            </span>
          )}
          {ranking}
        </span>
      )}
    </span>
  );
}

/**
 * O Deadlock como jogo favorito no perfil, na colagem punk do cartão: o nome em letras de bilhete de
 * resgate, o risco vermelho com retícula, "Jogo favorito" no recorte cor de osso, as vitórias e as
 * derrotas no bloco de anotações e as horas em números grandes cor de alma.
 */
export function DeadlockFavorite({ hours, record, winRate }: FavoriteThemeProps) {
  return (
    <section className="game-card dl pf-fav-themed" aria-label="Jogo favorito: Deadlock">
      <span className="dl-bg" aria-hidden>
        <span className="dl-bg-word">Deadlock</span>
      </span>
      <span className="dl-top">
        <Ransom text="Deadlock" className="pf-dl-logo" />
        <span className="dl-clock">favorito</span>
      </span>
      <span className="dl-name pf-dl-name">Jogo favorito</span>
      {(record || hours) && (
        <span className="dl-row">
          {record ? (
            <span className="dl-stats">
              <i>Vitórias</i>
              <b>{record.wins.toLocaleString('pt-BR')}</b>
              <i>Derrotas</i>
              <b>{record.losses.toLocaleString('pt-BR')}</b>
              <i>Aproveit.</i>
              <b>{winRate ?? 0}%</b>
            </span>
          ) : (
            <span />
          )}
          {hours && (
            <span className="dl-souls">
              <Ransom text="Horas" className="small" />
              <b>{hours}</b>
            </span>
          )}
        </span>
      )}
    </section>
  );
}
