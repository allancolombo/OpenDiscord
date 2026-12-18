/**
 * LoL com visual Hextech (latão dourado, azul-escuro e a energia azul da hextec).
 * - Placar no quadro da chamada: asas com moldura dourada e o medalhão hexagonal do relógio.
 * - Cartão ao passar o mouse, com cara de pôster de banda: letras recortadas à mão, papel rasgado,
 *   grão, cantoneiras de latão rebitadas, engrenagens e chamas de energia.
 * Retratos e splash dos campeões vêm do Data Dragon (lolArt.ts); o resto é desenho próprio, em CSS e
 * SVG (classes .lhx-*, no fim de styles.css).
 */
import { useId, type CSSProperties, type ReactNode } from 'react';
import { champIcon, champId, champSplash, rankTier, shortMode, useChampIndex, type ChampIndex } from '../lolArt';
import { cls } from '../util';
import type { LolInfo, LolPlayer } from './GameActivity';
import type { FavoriteThemeProps } from '../types';

const clockOf = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const kda = (p: { kills: number; deaths: number; assists: number }) => `${p.kills}/${p.deaths}/${p.assists}`;
/** 11240 → "11,2k" */
const thousands = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1).replace('.', ',')}k` : String(n));
const decimal = (n: number) => n.toFixed(1).replace('.', ',');

// ---------------------------------------------------------------------------
// Bordas rasgadas (fixas: o mesmo rasgo em todo render)

function rng(seed: number) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}
/** clip-path com a borda de baixo rasgada. */
function tornBottom(seed: number, teeth: number, amp: number): string {
  const r = rng(seed);
  const pts = ['0 0', '100% 0'];
  for (let i = teeth; i >= 0; i--) pts.push(`${((i / teeth) * 100).toFixed(2)}% calc(100% - ${(r() * amp).toFixed(1)}px)`);
  return `polygon(${pts.join(', ')})`;
}
/** clip-path de papel recortado (os quatro lados irregulares). */
function tornAll(seed: number, amp: number): string {
  const r = rng(seed);
  const d = () => (r() * amp).toFixed(1);
  const pts: string[] = [];
  for (let i = 0; i <= 10; i++) pts.push(`${i * 10}% ${d()}px`);
  for (let i = 1; i <= 3; i++) pts.push(`calc(100% - ${d()}px) ${i * 25}%`);
  for (let i = 10; i >= 0; i--) pts.push(`${i * 10}% calc(100% - ${d()}px)`);
  for (let i = 3; i >= 1; i--) pts.push(`${d()}px ${i * 25}%`);
  return `polygon(${pts.join(', ')})`;
}
const TORN_HERO = tornBottom(7, 34, 10);
const TORN_TAGS = [tornAll(11, 3), tornAll(23, 3), tornAll(37, 3), tornAll(51, 3)];
const TORN_STRIP = tornAll(5, 2.5);
const TORN_FOOT = tornAll(61, 3);
const tornStyle = (torn: string) => ({ '--torn': torn }) as CSSProperties;

/** Inclinação de cada letra recortada e de cada adesivo (tudo levemente torto, como colado à mão). */
const JITTER: [number, number, number][] = [
  [-6, -1, 1.06],
  [4, 1, 0.94],
  [-2, 0, 1.1],
  [7, -2, 0.96],
  [-4, 2, 1.02],
  [3, -1, 1.08],
  [-8, 1, 0.95],
  [5, 0, 1.04],
];
const TILT = [-3, 2, -1.5, 3, -2.5, 1.5, -1, 2.5, -2, 1];

// ---------------------------------------------------------------------------
// Peças

/** Letras recortadas à mão: cada uma torta e de um tamanho. */
function CutText({ text, tone = 'gold', className, style }: { text: string; tone?: 'gold' | 'ally' | 'enemy'; className?: string; style?: CSSProperties }) {
  return (
    <span className={cls('lhx-cut', tone, className)} style={style} aria-label={text} role="img">
      {[...text].map((ch, i) => {
        if (ch === ' ') return <span key={i} className="lhx-gap" aria-hidden />;
        const [r, y, s] = JITTER[(i * 3 + ch.charCodeAt(0)) % JITTER.length];
        return (
          <span key={i} aria-hidden style={{ '--r': `${r}deg`, '--y': `${y}px`, '--s': s } as CSSProperties}>
            {ch}
          </span>
        );
      })}
    </span>
  );
}

/** Torre (silhueta própria). */
function TowerIcon() {
  return (
    <svg viewBox="0 0 12 12" aria-hidden>
      <path d="M3 11.5h6l-.8-5.5H9V2.5H7.8V1H6.6v1.5H5.4V1H4.2v1.5H3V6h.8z" fill="currentColor" />
    </svg>
  );
}

/** Asa de dragão (silhueta própria). */
function DragonIcon() {
  return (
    <svg viewBox="0 0 12 12" aria-hidden>
      <path d="M1 10.5C2.4 6.6 5 3.6 11 1.5 9.6 3 8.8 4.2 8.6 5.4c.9 0 1.7.3 2.4.8-1.6.1-2.8.5-3.8 1.2.5.4.9.9 1.1 1.5-1.6-.4-3.2-.2-4.6.5-.7.4-1.4.7-2.7 1.1z" fill="currentColor" />
    </svg>
  );
}

/** Contorno de engrenagem: `teeth` dentes entre os raios `r1` (fundo) e `r2` (ponta). */
function gearPath(teeth: number, r1: number, r2: number): string {
  const step = (Math.PI * 2) / teeth;
  const pt = (a: number, r: number) => `${(Math.cos(a) * r).toFixed(2)} ${(Math.sin(a) * r).toFixed(2)}`;
  let d = '';
  for (let i = 0; i < teeth; i++) {
    const a = i * step;
    d += `${i ? 'L' : 'M'}${pt(a, r1)} L${pt(a + step * 0.12, r2)} L${pt(a + step * 0.43, r2)} L${pt(a + step * 0.55, r1)} `;
  }
  return `${d}Z`;
}
const GEAR_BIG = gearPath(14, 40, 48);
const GEAR_SMALL = gearPath(9, 39, 48);

function Brass({ id }: { id: string }) {
  return (
    <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stopColor="#f0e6d2" />
      <stop offset="0.45" stopColor="#c8aa6e" />
      <stop offset="1" stopColor="#5b4520" />
    </linearGradient>
  );
}

/** Engrenagem vazada de latão (decoração). */
function Gear({ className, small }: { className: string; small?: boolean }) {
  const id = `g${useId().replace(/:/g, '')}`;
  return (
    <svg className={className} viewBox="-50 -50 100 100" aria-hidden>
      <defs>
        <Brass id={id} />
      </defs>
      <path d={`${small ? GEAR_SMALL : GEAR_BIG} M0 -27 A27 27 0 1 0 0 27 A27 27 0 1 0 0 -27 Z`} fill={`url(#${id})`} fillRule="evenodd" />
      <circle r="9" fill={`url(#${id})`} />
      {[0, 60, 120].map((a) => (
        <rect key={a} x="-3" y="-28" width="6" height="56" rx="1.5" fill={`url(#${id})`} transform={`rotate(${a})`} />
      ))}
      <circle r="4" fill="#0a1428" />
    </svg>
  );
}

/** Chamas de energia hextec (como tinta escorrendo): traços ondulados deformados por ruído. */
function Energy({ className }: { className: string }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg className={className} viewBox="0 0 430 120" preserveAspectRatio="none" aria-hidden>
      <defs>
        <filter id={`w${id}`} x="-10%" y="-40%" width="120%" height="180%">
          <feTurbulence type="fractalNoise" baseFrequency="0.011 0.045" numOctaves="3" seed="7" />
          <feDisplacementMap in="SourceGraphic" scale="22" />
          <feGaussianBlur stdDeviation="0.6" />
        </filter>
        <linearGradient id={`t${id}`} x1="0" x2="1">
          <stop offset="0" stopColor="#0ac8b9" stopOpacity="0" />
          <stop offset="0.35" stopColor="#0ac8b9" stopOpacity="0.85" />
          <stop offset="0.75" stopColor="#cdfafa" />
          <stop offset="1" stopColor="#cdfafa" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`o${id}`} x1="0" x2="1">
          <stop offset="0" stopColor="#c89b3c" stopOpacity="0" />
          <stop offset="0.5" stopColor="#c89b3c" />
          <stop offset="1" stopColor="#f0e6d2" stopOpacity="0" />
        </linearGradient>
      </defs>
      <g filter={`url(#w${id})`} fill="none" strokeLinecap="round">
        <path d="M-20 88 C 60 62, 110 104, 190 76 S 330 40, 450 70" stroke={`url(#t${id})`} strokeWidth="9" />
        <path d="M-20 100 C 80 86, 150 112, 240 92 S 360 74, 450 92" stroke={`url(#o${id})`} strokeWidth="4" />
        <path d="M40 72 C 110 56, 170 86, 250 62 S 360 38, 440 52" stroke={`url(#t${id})`} strokeWidth="2.5" />
        <path d="M120 96 C 190 80, 260 100, 330 84" stroke="#f0e6d2" strokeOpacity="0.7" strokeWidth="1.2" />
      </g>
    </svg>
  );
}

/** Pincelada embaixo dos títulos dos times. */
function Brush() {
  return (
    <svg className="lhx-brush" viewBox="0 0 120 8" preserveAspectRatio="none" aria-hidden>
      <path d="M2 5.5 C 25 2.5, 45 6.5, 70 4 S 105 3, 118 4.5" stroke="currentColor" strokeWidth="3.2" fill="none" strokeLinecap="round" />
      <path d="M8 6.8 C 35 5.5, 60 7.5, 96 5.6" stroke="currentColor" strokeOpacity="0.5" strokeWidth="1.2" fill="none" strokeLinecap="round" />
    </svg>
  );
}

/** Retrato do campeão como adesivo (iniciais enquanto o Data Dragon não chegou). */
function Portrait({ index, name, className, tier, tilt }: { index: ChampIndex | null; name: string; className?: string; tier?: string; tilt?: number }) {
  const id = champId(index, name);
  const style = { ...(tier ? { '--tier': tier } : {}), ...(tilt !== undefined ? { '--tilt': `${tilt}deg` } : {}) } as CSSProperties;
  return (
    <span className={cls('lhx-portrait', className)} style={style} title={name || undefined}>
      {id && index ? <img src={champIcon(index, id)} alt="" draggable={false} /> : <b>{(name || '?').slice(0, 2)}</b>}
    </span>
  );
}

/** Gema do elo (losango na cor do elo) + texto. */
function RankGem({ rank, full }: { rank: string; full?: boolean }) {
  const t = rankTier(rank);
  if (!t) return null;
  const text = full ? rank : [t.name, t.division].filter(Boolean).join(' ');
  return (
    <span className={cls('lhx-rank', t.key)} style={{ '--tier': t.color } as CSSProperties}>
      <i aria-hidden />
      {text}
    </span>
  );
}

const objectives = (towers: number, dragons: number) => (
  <>
    <span title="Torres">
      <TowerIcon />
      {towers}
    </span>
    <span title="Dragões">
      <DragonIcon />
      {dragons}
    </span>
  </>
);

// ---------------------------------------------------------------------------
// Quadro da chamada

/** Placar no topo do quadro: abates dos dois times em volta do relógio, você e os 10 campeões. */
export function LolHud({ l }: { l: LolInfo }) {
  const index = useChampIndex();
  const players = l.players ?? [];
  const allies = players.filter((p) => p.ally);
  const enemies = players.filter((p) => !p.ally);
  const roster = (list: LolPlayer[], side: string) => (
    <span className={cls('lhx-roster-side', side)}>
      {list.map((p, i) => (
        <Portrait key={`${i}-${p.name}`} index={index} name={p.champion} className={cls(p.me && 'me')} tier={rankTier(p.rank)?.color} />
      ))}
    </span>
  );
  return (
    <div className="lhx-hud" aria-label={`League of Legends: ${l.champion} ${kda(l)}, ${l.allyKills} a ${l.enemyKills}`}>
      <div className="lhx-bar">
        <span className="lhx-wing ally">
          <span className="lhx-objs">{objectives(l.allyTowers, l.allyDragons)}</span>
          <b className="lhx-kills">{l.allyKills}</b>
        </span>
        <span className="lhx-medal">
          <span className="lhx-time">{clockOf(l.time)}</span>
          {l.mode && <small>{shortMode(l.mode)}</small>}
        </span>
        <span className="lhx-wing enemy">
          <b className="lhx-kills">{l.enemyKills}</b>
          <span className="lhx-objs">{objectives(l.enemyTowers, l.enemyDragons)}</span>
        </span>
      </div>
      {l.champion && (
        <div className="lhx-me">
          <Portrait index={index} name={l.champion} className="round" />
          <b className="lhx-me-champ">{l.champion}</b>
          <span>nv {l.level}</span>
          <span className="lhx-me-kda">{kda(l)}</span>
          <span>{l.cs} CS</span>
          {l.rank && <RankGem rank={l.rank} />}
        </div>
      )}
      {players.length > 0 && (
        <div className="lhx-roster">
          {roster(allies, 'ally')}
          {enemies.length > 0 && <i className="lhx-roster-gem" aria-hidden />}
          {enemies.length > 0 && roster(enemies, 'enemy')}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Cartão (ao passar o mouse)

function TeamColumn({ index, title, list, side }: { index: ChampIndex | null; title: string; list: LolPlayer[]; side: 'ally' | 'enemy' }) {
  return (
    <span className={cls('lhx-team', side)}>
      <span className="lhx-team-title">
        <CutText text={title} tone={side} />
        <small>{list.length}</small>
        <Brush />
      </span>
      {list.map((p, i) => (
        <span key={`${i}-${p.name}`} className={cls('lhx-player', p.me && 'me')} style={p.me ? tornStyle(TORN_STRIP) : undefined}>
          <Portrait index={index} name={p.champion} tier={rankTier(p.rank)?.color} tilt={TILT[(i + (side === 'enemy' ? 5 : 0)) % TILT.length]} />
          <span className="lhx-player-text">
            <b className="truncate">{p.champion || '—'}</b>
            <small className="truncate">{p.me ? 'Você' : p.name || 'Jogador'}</small>
          </span>
          <span className="lhx-player-side">
            <span className="lhx-player-kda">{kda(p)}</span>
            {p.rank ? <RankGem rank={p.rank} /> : <small className="lhx-player-cs">{p.cs} CS</small>}
          </span>
        </span>
      ))}
    </span>
  );
}

export function LolCard({
  l,
  clockText,
  paused,
  hours,
  ranking,
}: {
  l: LolInfo;
  /** tempo de jogo agora */
  clockText: string;
  paused: boolean;
  /** horas totais (null sem histórico) */
  hours: string | null;
  ranking: ReactNode;
}) {
  const index = useChampIndex();
  const id = champId(index, l.champion);
  const players = l.players ?? [];
  const allies = players.filter((p) => p.ally);
  const enemies = players.filter((p) => !p.ally);
  const total = l.allyKills + l.enemyKills;
  const share = total ? Math.round((l.allyKills / total) * 100) : 50;
  const minutes = l.time / 60;
  const takedowns = l.kills + l.assists;
  const ratio = l.deaths ? decimal(takedowns / l.deaths) : 'perfeito';
  const participation = l.allyKills ? Math.min(100, Math.round((takedowns / l.allyKills) * 100)) : 0;
  // Nome grande, mas cabendo na largura do cartão ("Nunu e Willump" fica menor que "Jinx").
  const title = l.champion || 'League of Legends';
  const titleSize = Math.min(34, Math.floor((players.length ? 390 : 340) / (title.length * 0.82)));
  const stats: [string, ReactNode, string][] = [
    [
      'K / D / A',
      <>
        {l.kills}
        <i>/</i>
        <em>{l.deaths}</em>
        <i>/</i>
        {l.assists}
      </>,
      `KDA ${ratio}`,
    ],
    ['Farm', l.cs, minutes >= 1 ? `${decimal(l.cs / minutes)} por min` : 'CS'],
    ['Ouro atual', thousands(l.gold), 'na mão'],
    ['Participação', `${participation}%`, `${takedowns} de ${l.allyKills}`],
  ];
  return (
    <span className={cls('game-card lhx', players.length > 0 && 'with-players')} role="tooltip">
      {(['tl', 'tr', 'bl', 'br'] as const).map((c) => (
        <i key={c} className={`lhx-clamp ${c}`} aria-hidden />
      ))}
      <span className="lhx-hero-rim" style={tornStyle(TORN_HERO)}>
        <span className="lhx-hero" style={{ ...tornStyle(TORN_HERO), ...(id ? { '--splash': `url("${champSplash(id)}")` } : {}) } as CSSProperties}>
          <Gear className="lhx-gear big" />
          <Gear className="lhx-gear small" small />
          <span className="lhx-hero-top">
            <span className="lhx-plaque">League of Legends</span>
            <span className={cls('lhx-clock', paused && 'paused')} title={paused ? 'Ausente: o contador está parado' : undefined}>
              <Gear className="lhx-clock-gear" small />
              {clockText}
              {paused && <em>ausente</em>}
            </span>
          </span>
        </span>
      </span>
      <Energy className="lhx-energy" />

      <span className="lhx-title">
        <CutText text={title} className="lhx-champ" style={{ '--size': `${titleSize}px` } as CSSProperties} />
        <span className="lhx-stamp">{[l.mode, l.champion && `nível ${l.level}`].filter(Boolean).join(' · ')}</span>
      </span>

      <span className="lhx-stats">
        {stats.map(([label, value, sub], i) => (
          <span key={label} className="lhx-stat lhx-torn" style={{ ...tornStyle(TORN_TAGS[i]), '--tilt': `${[-1.6, 1.2, -0.8, 1.6][i]}deg` } as CSSProperties}>
            <small>{label}</small>
            <b>{value}</b>
            <span className="lhx-stat-sub">{sub}</span>
          </span>
        ))}
      </span>

      <span className="lhx-score">
        <span className="lhx-score-side ally">
          <CutText text={String(l.allyKills)} tone="ally" />
          <span className="lhx-objs">{objectives(l.allyTowers, l.allyDragons)}</span>
        </span>
        <span className="lhx-fuse" aria-label={`Abates: ${l.allyKills} a ${l.enemyKills}`} style={{ '--share': `${share}%` } as CSSProperties}>
          <i className="lhx-fuse-ally" />
          <i className="lhx-spark" />
        </span>
        <span className="lhx-score-side enemy">
          <span className="lhx-objs">{objectives(l.enemyTowers, l.enemyDragons)}</span>
          <CutText text={String(l.enemyKills)} tone="enemy" />
        </span>
      </span>

      {players.length > 0 && (
        <span className="lhx-teams">
          <TeamColumn index={index} title="Aliados" list={allies} side="ally" />
          {enemies.length > 0 && <TeamColumn index={index} title="Inimigos" list={enemies} side="enemy" />}
        </span>
      )}

      <span className="lhx-foot lhx-torn" style={tornStyle(TORN_FOOT)}>
        {l.rank ? <RankGem rank={l.rank} full /> : <span className="lhx-foot-norank">Sem elo na Solo/Duo</span>}
        <span className="lhx-foot-right">
          {hours !== null && (
            <span>
              Horas totais <b>{hours}</b>
            </span>
          )}
          {ranking}
        </span>
      </span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// Jogo favorito no perfil

/**
 * O LoL como jogo favorito no perfil, com o visual Hextech do cartão: cantoneiras de latão, a
 * plaquinha, as engrenagens girando, a energia azul, "Favorito" em letras recortadas e, nas
 * etiquetas, as vitórias, as derrotas e o aproveitamento.
 */
export function LolFavorite({ playtime, record, winRate }: FavoriteThemeProps) {
  const stats: [string, string][] = record
    ? [
        ['Vitórias', record.wins.toLocaleString('pt-BR')],
        ['Derrotas', record.losses.toLocaleString('pt-BR')],
        ['% de vitória', `${winRate ?? 0}%`],
      ]
    : [];
  return (
    <section className="game-card lhx pf-fav-themed" aria-label="Jogo favorito: League of Legends">
      {(['tl', 'tr', 'bl', 'br'] as const).map((c) => (
        <i key={c} className={`lhx-clamp ${c}`} aria-hidden />
      ))}
      <span className="lhx-hero-rim" style={tornStyle(TORN_HERO)}>
        <span className="lhx-hero" style={tornStyle(TORN_HERO)}>
          <Gear className="lhx-gear big" />
          <Gear className="lhx-gear small" small />
          <span className="lhx-hero-top">
            <span className="lhx-plaque">League of Legends</span>
            <span className="lhx-clock">
              <Gear className="lhx-clock-gear" small />
              Jogo favorito
            </span>
          </span>
        </span>
      </span>
      <Energy className="lhx-energy" />
      <span className="lhx-title">
        <CutText text="Favorito" className="lhx-champ" style={{ '--size': '30px' } as CSSProperties} />
        {playtime && <span className="lhx-stamp">{playtime}</span>}
      </span>
      {stats.length > 0 && (
        <span className="lhx-stats pf-lhx-record">
          {stats.map(([label, value], i) => (
            <span key={label} className="lhx-stat lhx-torn" style={{ ...tornStyle(TORN_TAGS[i]), '--tilt': `${[-1.6, 1.2, -0.8][i]}deg` } as CSSProperties}>
              <small>{label}</small>
              <b className={cls(i === 0 && 'pf-lhx-win', i === 1 && 'pf-lhx-loss')}>{value}</b>
            </span>
          ))}
        </span>
      )}
    </section>
  );
}
