/**
 * CS2 em estilo graffiti num muro velho: reboco manchado e rachado, cartazes rasgados, tinta de spray
 * gasta (com falhas onde o muro descascou) e adesivos sujos, em cores desbotadas.
 * - Placar no quadro da chamada: o placar dos dois lados (azul do CT, amarelo do TR) como adesivos,
 *   o mapa pichado no meio e, embaixo, os riscos de cada rodada, o seu K/D/A e a bomba.
 * - Cartão ao passar o mouse: o mapa pichado em letras grandes com contorno e escorrido, a etiqueta
 *   "Olá, eu sou" com o seu nome no jogo, o placar em adesivos recortados, a placa da rodada, os
 *   riscos das rodadas, adesivos com K/D/A, MVPs, dinheiro e arma, e fita zebrada no rodapé.
 * Tudo é desenho próprio, em CSS e SVG (classes .gx-*, no fim de styles.css). Os dados vêm da
 * integração de estado do jogo (cs2.ts).
 */
import { useId, type CSSProperties, type ReactNode } from 'react';
import { Bomb, Heart, Star } from 'lucide-react';
import { cls } from '../util';
import { useNow } from './GameActivity';
import { cs2Enemy, cs2MapName, cs2ModeName, cs2Result, cs2Round, cs2Score, cs2WeaponName, type Cs2Info } from '../cs2';
import type { FavoriteThemeProps } from '../types';

// ---------------------------------------------------------------------------
// Letras pichadas

/** Inclinação, deslocamento (em em) e tamanho de cada letra. */
const SPRAY_JITTER: [number, number, number][] = [
  [-7, 0.03, 1.08],
  [4, -0.06, 0.94],
  [-2, 0.05, 1.12],
  [8, -0.02, 0.98],
  [-5, -0.05, 1.04],
  [3, 0.06, 0.92],
  [-9, 0.01, 1.1],
  [6, -0.04, 1],
];

/**
 * Texto pichado: letras tortas e de tamanhos diferentes com contorno escuro, uma borda colorida em
 * volta (`--gx-out`) e sombra, como uma peça de graffiti. `size` é o tamanho da fonte em px (a
 * espessura dos contornos acompanha). `pop` pinta algumas letras com a cor de destaque.
 */
function SprayText({ text, size, className, pop = 0 }: { text: string; size: number; className?: string; pop?: number }) {
  const id = `gxs${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const inner = Math.max(1, size * 0.07);
  const outer = Math.max(2, size * 0.15);
  const shake = Math.max(1.5, size * 0.1);
  const drop = Math.max(1, size * 0.06);
  const mist = Math.max(1.5, size * 0.12);
  let n = 0;
  return (
    <span className={cls('gx-spray', className)} style={{ '--spray': `url(#${id})`, '--gx-gap': `${Math.max(size * 0.05, outer * 0.75).toFixed(1)}px`, fontSize: size } as CSSProperties} role="img" aria-label={text}>
      <svg className="gx-defs" width="0" height="0" aria-hidden>
        <filter id={id} x="-30%" y="-45%" width="160%" height="200%" colorInterpolationFilters="sRGB">
          <feTurbulence type="turbulence" baseFrequency="0.04" numOctaves="2" seed="5" result="n" />
          <feMorphology in="SourceAlpha" operator="dilate" radius={inner} result="a1" />
          <feDisplacementMap in="a1" in2="n" scale={shake * 0.6} xChannelSelector="R" yChannelSelector="G" result="j1" />
          <feFlood className="gx-ink" result="c1" />
          <feComposite in="c1" in2="j1" operator="in" result="ring1" />
          <feMorphology in="SourceAlpha" operator="dilate" radius={outer} result="a2" />
          <feDisplacementMap in="a2" in2="n" scale={shake} xChannelSelector="G" yChannelSelector="R" result="j2" />
          <feFlood className="gx-out" result="c2" />
          <feComposite in="c2" in2="j2" operator="in" result="ring2" />
          <feOffset in="j2" dx={drop} dy={drop * 1.4} result="o" />
          <feFlood floodColor="#140f0b" floodOpacity="0.7" result="c3" />
          <feComposite in="c3" in2="o" operator="in" result="shadow" />
          {/* Névoa do spray em volta da borda. */}
          <feGaussianBlur in="j2" stdDeviation={mist} result="b" />
          <feFlood className="gx-out" floodOpacity="0.32" result="c4" />
          <feComposite in="c4" in2="b" operator="in" result="mist" />
          <feMerge result="paint">
            <feMergeNode in="mist" />
            <feMergeNode in="shadow" />
            <feMergeNode in="ring2" />
            <feMergeNode in="ring1" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
          {/* Falhas na tinta, onde o muro descascou. */}
          <feTurbulence type="fractalNoise" baseFrequency="0.75" numOctaves="1" seed="12" result="g" />
          <feColorMatrix in="g" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -8 0 0 0 6.1" result="holes" />
          <feComposite in="paint" in2="holes" operator="in" />
        </filter>
      </svg>
      {[...text].map((ch, i) => {
        if (ch === ' ') return <span key={i} className="gx-gap" aria-hidden />;
        const k = n++;
        const [r, y, s] = SPRAY_JITTER[(k + text.length) % SPRAY_JITTER.length];
        return (
          <span key={i} className={cls(pop > 0 && k % pop === pop - 1 && 'pop')} style={{ '--r': `${r}deg`, '--y': `${y}em`, '--s': s } as CSSProperties}>
            {ch.toUpperCase()}
          </span>
        );
      })}
    </span>
  );
}

/** Escorridos de tinta embaixo do texto pichado (posição em % da largura e comprimento em px). */
const DRIPS: [number, number][] = [
  [14, 16],
  [37, 9],
  [61, 22],
  [83, 12],
];

// ---------------------------------------------------------------------------
// Peças

/** Riscos das rodadas na parede, na cor de quem venceu cada uma, de cinco em cinco. */
function Tally({ rounds }: { rounds: string }) {
  if (!rounds) return null;
  const groups: string[] = [];
  for (let i = 0; i < rounds.length; i += 5) groups.push(rounds.slice(i, i + 5));
  return (
    <span className="gx-tally" aria-label={`Rodadas: ${[...rounds].map((r) => (r === 'C' ? 'CT' : 'TR')).join(', ')}`}>
      {groups.map((g, gi) => (
        <span key={gi} className="gx-tally-group">
          {[...g].map((r, i) => (
            <i key={i} className={cls(r === 'C' ? 'ct' : 't', i === 4 && 'five')} />
          ))}
        </span>
      ))}
    </span>
  );
}

/** Placa de atenção (losango amarelo). */
function Caution({ children, className, title }: { children: ReactNode; className?: string; title?: string }) {
  return (
    <span className={cls('gx-caution', className)} title={title}>
      <span className="gx-caution-in">{children}</span>
    </span>
  );
}

const BOMB_TEXT: Record<string, string> = { planted: 'Bomba plantada', exploded: 'Explodiu', defused: 'Desarmada' };

const sideName = (team: 'CT' | 'T') => (team === 'CT' ? 'CT' : 'TR');
/** Última partida, se acabou há menos de uma hora (no menu o placar mostra o resultado). */
const recentOf = (c: Cs2Info, now: number) => (c.last && now - c.last.endedAt < 60 * 60_000 ? c.last : null);
const money = (n: number) => `$${n.toLocaleString('pt-BR')}`;

/** Cores dos lados: o seu e o do adversário (sem lado: CT contra TR). */
function sideStyle(c: Cs2Info): CSSProperties {
  const mine = c.team || 'CT';
  const color = (t: 'CT' | 'T') => (t === 'CT' ? 'var(--gx-ct)' : 'var(--gx-t)');
  return { '--gx-ally': color(mine), '--gx-enemy': color(cs2Enemy(mine)), '--gx-out': color(mine) } as CSSProperties;
}

// ---------------------------------------------------------------------------
// Quadro da chamada

/** Placar no topo do quadro da chamada: adesivos com o placar e o mapa pichado no meio. */
export function Cs2Hud({ c }: { c: Cs2Info }) {
  const now = useNow(60_000);
  const recent = recentOf(c, now);
  const mine = c.team || 'CT';
  const { ally, enemy } = cs2Score(c);
  const map = cs2MapName(c.map);
  const mode = cs2ModeName(c.mode);
  const mid = (small: string, big: string) => (
    <span className="gx-hmid">
      <small>{small}</small>
      <SprayText text={big} size={19} />
    </span>
  );
  let bar: ReactNode;
  if (c.state !== 'MENU') {
    const small = c.state === 'WARMUP' ? `${mode || 'Partida'} · Aquecimento` : c.state === 'GAMEOVER' ? 'Fim de partida' : `${mode || 'Partida'} · Rodada ${cs2Round(c)}`;
    bar = (
      <>
        <span className="gx-hscore ally">
          <small>{sideName(mine)}</small>
          <SprayText text={String(ally)} size={24} />
        </span>
        {mid(small, map || 'CS2')}
        <span className="gx-hscore enemy">
          <small>{sideName(cs2Enemy(mine))}</small>
          <SprayText text={String(enemy)} size={24} />
        </span>
      </>
    );
  } else if (recent) {
    const r = cs2Result(recent);
    bar = (
      <>
        <span className={cls('gx-hresult', r.tone)}>{r.label}</span>
        {mid(`${recent.kills}/${recent.deaths}/${recent.assists}${recent.map ? ` · ${cs2MapName(recent.map)}` : ''}`, `${recent.ally} – ${recent.enemy}`)}
      </>
    );
  } else {
    bar = mid('Counter-Strike 2', 'No menu');
  }
  const inMatch = c.state === 'LIVE' || c.state === 'GAMEOVER';
  return (
    <div className="gx-hud" style={sideStyle(c)} aria-label={`CS2: ${[map, c.state !== 'MENU' ? `${ally} a ${enemy}` : 'no menu'].filter(Boolean).join(', ')}`}>
      <div className="gx-bar">{bar}</div>
      {inMatch && (
        <div className="gx-hsub">
          <Tally rounds={c.rounds} />
          <span className="gx-hkda">
            {c.kills}/{c.deaths}/{c.assists}
          </span>
          {c.bomb && <span className={cls('gx-hbomb', c.bomb)}>{c.bomb === 'planted' && <Bomb size={10} />}{BOMB_TEXT[c.bomb]}</span>}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Cartão (ao passar o mouse)

export function Cs2Card({ c, clockText, paused, hours, ranking }: { c: Cs2Info; clockText: string; paused: boolean; hours: string | null; ranking: ReactNode }) {
  const now = useNow(60_000);
  const recent = recentOf(c, now);
  const mine = c.team || 'CT';
  const { ally, enemy } = cs2Score(c);
  const map = cs2MapName(c.map);
  const mode = cs2ModeName(c.mode);
  const title = c.state === 'MENU' ? 'No menu' : map || 'CS2';
  const titleSize = Math.min(54, Math.floor(270 / (title.length * 0.56)));
  const stateText = c.state === 'WARMUP' ? 'Aquecimento' : c.state === 'GAMEOVER' ? 'Fim de partida' : c.state === 'LIVE' ? 'Ao vivo' : 'Esperando partida';
  const weapon = cs2WeaponName(c.weapon);
  const result = c.state === 'GAMEOVER' ? cs2Result({ won: ally === enemy ? null : ally > enemy }) : null;
  return (
    <span className="game-card gx-card" role="tooltip" style={sideStyle(c)}>
      <span className="gx-wall">
        <i className="gx-poster" />
        <i className="gx-poster b" />
        <i className="gx-crack" />
        <span className="gx-top">
          <span className="gx-tag">Counter-Strike 2</span>
          <span className={cls('gx-clock', paused && 'paused')} title={paused ? 'Ausente: o tempo está parado' : undefined}>
            {clockText}
          </span>
        </span>
        <span className="gx-title">
          <SprayText text={title} size={titleSize} pop={3} />
          {DRIPS.map(([left, h], i) => (
            <i key={i} className="gx-drip" style={{ left: `${left}%`, '--h': `${Math.round((h * titleSize) / 54)}px` } as CSSProperties} />
          ))}
        </span>
        <span className="gx-stencil">{[mode || 'CS2', stateText].join(' // ')}</span>
        {c.name && (
          <span className="gx-name">
            <span className="gx-name-head">
              <b>Olá!</b> eu sou
            </span>
            <span className="gx-name-body">{c.name}</span>
          </span>
        )}
      </span>

      <span className="gx-street">
        {c.state !== 'MENU' ? (
          <>
            <span className="gx-board">
              <span className="gx-side ally">
                <small>{sideName(mine)} · você</small>
                <SprayText text={String(ally)} size={40} />
              </span>
              {result ? (
                <span className={cls('gx-result', result.tone)}>{result.label}</span>
              ) : (
                <span className="gx-round">
                  <Caution>
                    <b>{c.state === 'WARMUP' ? '—' : cs2Round(c)}</b>
                  </Caution>
                  <small>{c.state === 'WARMUP' ? 'Aquecimento' : 'Rodada'}</small>
                </span>
              )}
              <span className="gx-side enemy">
                <small>{sideName(cs2Enemy(mine))}</small>
                <SprayText text={String(enemy)} size={40} />
              </span>
            </span>
            <Tally rounds={c.rounds} />
            <span className="gx-stickers">
              <span className="gx-sticker kda">
                <small>K/D/A</small>
                <b>
                  {c.kills}/{c.deaths}/{c.assists}
                </b>
              </span>
              {c.mvps > 0 && (
                <span className="gx-sticker mvp">
                  <Star size={11} fill="currentColor" /> <b>{c.mvps}</b> MVP
                </span>
              )}
              {c.money >= 0 && <span className="gx-sticker cash">{money(c.money)}</span>}
              {c.health >= 0 && (
                <span className={cls('gx-sticker hp', c.health === 0 && 'dead')}>
                  <Heart size={11} fill="currentColor" /> <b>{c.health}</b>
                </span>
              )}
              {weapon && <span className="gx-sticker gun">{weapon}</span>}
            </span>
            {c.bomb && (
              <span className={cls('gx-bomb', c.bomb)}>
                <Caution className="small">
                  <Bomb size={14} />
                </Caution>
                {BOMB_TEXT[c.bomb]}
              </span>
            )}
          </>
        ) : recent ? (
          <span className="gx-last">
            <span className={cls('gx-result', cs2Result(recent).tone)}>{cs2Result(recent).label}</span>
            <span className="gx-last-text">
              <b>
                {recent.ally} – {recent.enemy}
              </b>
              <span>
                {[cs2MapName(recent.map), cs2ModeName(recent.mode)].filter(Boolean).join(' · ')}
                <br />
                K/D/A {recent.kills}/{recent.deaths}/{recent.assists}
                {recent.mvps > 0 && ` · ${recent.mvps} MVP`}
              </span>
            </span>
          </span>
        ) : (
          <span className="gx-idle">Esperando a próxima partida</span>
        )}
      </span>

      {(hours || ranking) && (
        <span className="gx-tape">
          <span className="gx-tape-label">
            {hours && (
              <span>
                Horas totais <b>{hours}</b>
              </span>
            )}
            {ranking}
          </span>
        </span>
      )}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Jogo favorito no perfil

/**
 * O CS2 como jogo favorito no perfil: o mesmo muro pichado do cartão, com "Favorito" em graffiti, as
 * horas em estêncil, as vitórias e derrotas em adesivos e a fita zebrada embaixo.
 */
export function Cs2Favorite({ playtime, record, winRate }: FavoriteThemeProps) {
  const size = 50;
  return (
    <section className="game-card gx-card pf-fav-themed" aria-label="Jogo favorito: Counter-Strike 2" style={{ '--gx-out': 'var(--gx-t)', '--gx-pop': 'var(--gx-ct)' } as CSSProperties}>
      <span className="gx-wall">
        <i className="gx-poster" aria-hidden />
        <i className="gx-poster b" aria-hidden />
        <i className="gx-crack" aria-hidden />
        <span className="gx-top">
          <span className="gx-tag">Counter-Strike 2</span>
          <span className="gx-clock pf-gx-star">
            <Star size={11} fill="currentColor" /> Jogo favorito
          </span>
        </span>
        <span className="gx-title">
          <SprayText text="Favorito" size={size} pop={3} />
          {DRIPS.map(([left, h], i) => (
            <i key={i} className="gx-drip" style={{ left: `${left}%`, '--h': `${Math.round((h * size) / 54)}px` } as CSSProperties} aria-hidden />
          ))}
        </span>
        {playtime && <span className="gx-stencil">{playtime}</span>}
        {record && (
          <span className="pf-gx-record">
            <span className="gx-sticker kda">
              <small>Vitórias</small> <b>{record.wins.toLocaleString('pt-BR')}</b>
            </span>
            <span className="gx-sticker hp">
              <small>Derrotas</small> <b>{record.losses.toLocaleString('pt-BR')}</b>
            </span>
            {winRate !== null && <span className="gx-sticker mvp">{winRate}% de vitórias</span>}
          </span>
        )}
      </span>
      <span className="gx-tape pf-gx-tape" aria-hidden />
    </section>
  );
}
