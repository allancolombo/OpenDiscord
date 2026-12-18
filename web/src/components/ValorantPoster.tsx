/**
 * Valorant com as cores do jogo (vermelho, branco-gelo e azul-escuro) e um toque punk: "VALORANT" e o
 * nome dos agentes em letras recortadas à mão, papel rasgado e fita adesiva.
 * - Placar no quadro da chamada com a mesma cara de cartaz: os agentes dos dois times como adesivos
 *   em volta do placar de rodadas, o mapa recortado num papel preso com fita e, embaixo, o adesivo
 *   "VALORANT" com o elo e o grupo.
 * - Cartão ao passar o mouse com cara de cartaz colado: faixa do mapa, o agente de corpo inteiro, o
 *   nome recortado com um risco, fitas adesivas, papel rasgado e retícula.
 * A cor de destaque dos dois muda com o seu agente, inspirada na ultimate dele (valorantArt.ts).
 * Retratos, mapa e elo vêm do valorant-api.com (valorantArt.ts); o resto é desenho próprio, em CSS
 * (classes .vx-*, no fim de styles.css).
 */
import { useId, type CSSProperties, type ReactNode } from 'react';
import { cls } from '../util';
import { valorantResult, useNow, type ValorantInfo, type ValorantPlayer } from './GameActivity';
import { agentArt, agentIcon, agentPortrait, agentTheme, mapBanner, mapId, useValIndex, valRank, type ValIndex } from '../valorantArt';
import type { FavoriteThemeProps } from '../types';

// ---------------------------------------------------------------------------
// Papel rasgado (fixo: o mesmo rasgo em todo render)

function rng(seed: number) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

/** clip-path com a borda de cima rasgada. */
function tornTop(seed: number, teeth: number, amp: number): string {
  const r = rng(seed);
  const pts = ['0 100%', '100% 100%'];
  for (let i = teeth; i >= 0; i--) pts.push(`${((i / teeth) * 100).toFixed(2)}% ${(r() * amp).toFixed(1)}px`);
  return `polygon(${pts.join(', ')})`;
}
const TORN_PAPER = tornTop(11, 40, 9);

// ---------------------------------------------------------------------------
// Peças

/** Rosto do agente (iniciais enquanto o índice não chegou ou se o agente ainda não foi escolhido). */
function AgentFace({ index, name, className, tilt }: { index: ValIndex | null; name: string; className?: string; tilt?: number }) {
  const art = agentArt(index, name);
  return (
    <span className={cls('vx-face', className)} style={tilt === undefined ? undefined : ({ '--tilt': `${tilt}deg` } as CSSProperties)} title={name || 'Escolhendo'}>
      {art ? <img src={agentIcon(art.id)} alt="" draggable={false} /> : <b>{name ? name.slice(0, 2) : '?'}</b>}
    </span>
  );
}

/** Inclinação, deslocamento (em em) e tamanho de cada letra recortada. */
const PUNK_JITTER: [number, number, number][] = [
  [-6, 0.02, 1.1],
  [5, -0.05, 0.92],
  [-3, 0.06, 1.04],
  [8, -0.02, 0.96],
  [-8, 0.04, 1.12],
  [3, -0.06, 0.9],
  [-4, 0.03, 1.02],
  [6, -0.03, 1.08],
  [-2, 0.05, 0.95],
];
/** Cortes de tesoura nos cantos de cada letra. */
const PUNK_CUTS = [
  'polygon(0 6%, 88% 0, 100% 14%, 96% 100%, 6% 94%)',
  'polygon(8% 0, 100% 3%, 92% 88%, 84% 100%, 0 97%)',
  'polygon(0 0, 92% 8%, 100% 100%, 12% 92%, 3% 70%)',
  'polygon(5% 10%, 100% 0, 94% 96%, 0 100%)',
  'polygon(0 3%, 100% 0, 100% 80%, 88% 100%, 4% 96%)',
  'polygon(10% 0, 96% 5%, 100% 92%, 0 100%, 2% 20%)',
  'polygon(0 8%, 76% 0, 100% 10%, 92% 100%, 0 92%)',
  'polygon(3% 0, 100% 10%, 97% 100%, 18% 100%, 0 86%)',
];
/** Como no cartaz: maiúsculas e minúsculas misturadas ("VaLoRaNT"). */
const punkCase = (ch: string, i: number) => (i % 2 === 1 && /[aeo]/i.test(ch) ? ch.toLowerCase() : ch.toUpperCase());

/**
 * Texto em letras recortadas à mão, como cartaz punk: cada letra torta, de um tamanho e com os cantos
 * cortados; o filtro deixa a borda áspera e fura o papel em pontinhos. `rough` é o quanto a borda treme.
 */
function PunkText({ text, className, rough = 2 }: { text: string; className?: string; rough?: number }) {
  const id = `vxp${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  let n = 0;
  return (
    <span className={cls('vx-punk', className)} style={{ '--punk': `url(#${id})` } as CSSProperties} role="img" aria-label={text}>
      <svg className="vx-punk-defs" width="0" height="0" aria-hidden>
        <filter id={id} x="-6%" y="-20%" width="112%" height="140%">
          <feTurbulence type="fractalNoise" baseFrequency="0.07" numOctaves="2" seed="4" result="w" />
          <feDisplacementMap in="SourceGraphic" in2="w" scale={rough} xChannelSelector="R" yChannelSelector="G" result="r" />
          <feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="1" seed="9" result="g" />
          <feColorMatrix in="g" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -8 0 0 0 6.1" result="s" />
          <feComposite in="r" in2="s" operator="in" />
        </filter>
      </svg>
      {[...text].map((ch, i) => {
        if (ch === ' ') return <span key={i} className="vx-gap" aria-hidden />;
        const k = n++;
        const [r, y, sc] = PUNK_JITTER[k % PUNK_JITTER.length];
        return (
          <span key={i} style={{ '--r': `${r}deg`, '--y': `${y}em`, '--s': sc, clipPath: PUNK_CUTS[k % PUNK_CUTS.length] } as CSSProperties}>
            {punkCase(ch, k)}
          </span>
        );
      })}
    </span>
  );
}

/** Ícone do elo + nome ("Ouro 2"). */
function RankBadge({ rank, short }: { rank: string; short?: boolean }) {
  const r = valRank(rank);
  if (!r) return rank ? <span className="vx-rank">{rank}</span> : null;
  return (
    <span className="vx-rank" style={{ '--tier': r.color } as CSSProperties} title={rank}>
      <img src={r.icon} alt="" draggable={false} />
      {!short && [r.name, r.division].filter(Boolean).join(' ')}
    </span>
  );
}

const partyText = (v: ValorantInfo) => (v.partySize > 1 ? `Grupo de ${v.partySize}` : 'Solo');
/** Última partida, se acabou há menos de uma hora (o placar mostra o resultado no menu). */
const recentOf = (v: ValorantInfo, now: number) => (v.last && now - v.last.endedAt < 60 * 60_000 ? v.last : null);

// ---------------------------------------------------------------------------
// Quadro da chamada

/** Inclinação de cada adesivo de agente no placar. */
const FACE_TILT = [-4, 3, -2, 5, -3, 2, -5, 3, -1, 4];

/**
 * Placar no topo do quadro, com a mesma cara de cartaz do cartão: os agentes como adesivos, o placar
 * de rodadas em blocos escuros, o mapa em letras recortadas num papel rasgado preso com fita e, embaixo,
 * o adesivo "VALORANT" com o elo e o grupo. A cor de destaque é a da ultimate do seu agente.
 */
export function ValorantHud({ v }: { v: ValorantInfo }) {
  const index = useValIndex();
  const now = useNow(60_000);
  const players = v.players ?? [];
  const allies = players.filter((p) => p.ally);
  const enemies = players.filter((p) => !p.ally);
  const recent = recentOf(v, now);
  const theme = agentTheme(index, players.find((p) => p.me)?.agent ?? '');
  const roster = (list: ValorantPlayer[], side: 'ally' | 'enemy', from: number) =>
    list.length > 0 && (
      <span className={cls('vx-roster', side)}>
        {list.map((p, i) => (
          <AgentFace key={`${i}-${p.name}`} index={index} name={p.agent} className={cls(p.me && 'me')} tilt={FACE_TILT[(from + i) % FACE_TILT.length]} />
        ))}
      </span>
    );
  const paper = (small: string, big: string, wide = false) => (
    <span className={cls('vx-mid', wide && 'wide')}>
      <span className="vx-mid-paper">
        <small>{small}</small>
        <PunkText text={big} className="bare" rough={1.3} />
      </span>
    </span>
  );
  let bar: ReactNode;
  if (v.state === 'INGAME') {
    bar = (
      <>
        {roster(allies, 'ally', 0)}
        <span className="vx-score ally">
          <PunkText text={String(v.ally)} className="bare" rough={1.4} />
        </span>
        {paper(`${v.queue || 'Partida'} · Rodada ${v.ally + v.enemy + 1}`, v.map || 'Valorant')}
        <span className="vx-score enemy">
          <PunkText text={String(v.enemy)} className="bare" rough={1.4} />
        </span>
        {roster(enemies, 'enemy', 5)}
      </>
    );
  } else if (v.state === 'PREGAME') {
    bar = (
      <>
        {roster(allies, 'ally', 0)}
        {paper([v.queue, v.map].filter(Boolean).join(' · ') || 'Valorant', 'Seleção de agente', true)}
      </>
    );
  } else if (recent) {
    const r = valorantResult(recent);
    bar = (
      <>
        <span className={cls('vx-banner', r.tone)}>
          <PunkText text={r.label} className="bare" rough={1.4} />
        </span>
        {paper(`${recent.kills}/${recent.deaths}/${recent.assists}${recent.map ? ` · ${recent.map}` : ''}`, `${recent.ally} – ${recent.enemy}`)}
      </>
    );
  } else {
    bar = paper('Valorant', 'No menu', true);
  }
  return (
    <div
      className="vx-hud"
      style={{ '--vx-accent': theme.accent, '--vx-glow': theme.glow, '--vx-accent-ink': theme.ink } as CSSProperties}
      aria-label={`Valorant: ${[v.map, v.state === 'INGAME' ? `${v.ally} a ${v.enemy}` : '', v.rank, partyText(v)].filter(Boolean).join(', ')}`}
    >
      <div className="vx-bar">{bar}</div>
      <div className="vx-sub" title={v.party.length ? `Com ${v.party.join(', ')}` : undefined}>
        <span className="vx-sticker">
          <PunkText text="Valorant" rough={1.2} />
        </span>
        <span className="vx-sub-paper">
          {v.rank && <RankBadge rank={v.rank} />}
          <span>{partyText(v)}</span>
        </span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Cartão (ao passar o mouse)

function TeamColumn({ index, title, list, side }: { index: ValIndex | null; title: string; list: ValorantPlayer[]; side: 'ally' | 'enemy' }) {
  return (
    <span className={cls('vx-team', side)}>
      <span className="vx-team-title">
        {title} <small>{list.length}</small>
      </span>
      {list.map((p, i) => (
        <span key={`${i}-${p.name}`} className={cls('vx-player', p.me && 'me')}>
          <AgentFace index={index} name={p.agent} />
          <span className="vx-player-text">
            <b className="truncate">{p.agent || 'Escolhendo'}</b>
            <small className="truncate">{p.me ? 'Você' : p.name || 'Jogador'}</small>
          </span>
          {p.rank && <RankBadge rank={p.rank} short />}
        </span>
      ))}
    </span>
  );
}

export function ValorantCard({
  v,
  clockText,
  paused,
  hours,
  ranking,
}: {
  v: ValorantInfo;
  clockText: string;
  paused: boolean;
  hours: string | null;
  ranking: ReactNode;
}) {
  const index = useValIndex();
  const now = useNow(60_000);
  const players = v.players ?? [];
  const allies = players.filter((p) => p.ally);
  const enemies = players.filter((p) => !p.ally);
  const inMatch = v.state === 'INGAME' || v.state === 'PREGAME';
  const recent = recentOf(v, now);
  const agent = players.find((p) => p.me)?.agent ?? '';
  const art = agentArt(index, agent);
  const map = inMatch ? v.map : recent?.map || '';
  const queue = inMatch ? v.queue : recent?.queue || '';
  const banner = mapId(index, map);
  const title = agent || (v.state === 'PREGAME' ? 'Seleção' : inMatch ? 'Valorant' : 'No menu');
  // Nome grande, mas cabendo ao lado do agente ("Brimstone" fica menor que "Jett").
  const titleSize = Math.min(52, Math.floor(220 / (title.length * 0.56)));
  const last = v.last && (inMatch || v.last !== recent) ? v.last : null;
  const result = !inMatch && recent ? valorantResult(recent) : null;
  // Cores do cartão inspiradas na ultimate do agente (sem agente, o vermelho do Valorant).
  const theme = agentTheme(index, agent);
  const style = {
    '--vx-accent': theme.accent,
    '--vx-glow': theme.glow,
    '--vx-accent-ink': theme.ink,
    ...(banner ? { '--map': `url("${mapBanner(banner)}")` } : {}),
  } as CSSProperties;
  return (
    <span className={cls('game-card vx-card', players.length > 0 && 'with-players')} role="tooltip" style={style}>
      <i className="vx-tape tl" aria-hidden />
      <i className="vx-tape tr" aria-hidden />
      <span className="vx-hero">
        <span className="vx-hero-map" aria-hidden />
        {art && <img className="vx-hero-agent" src={agentPortrait(art.id)} alt="" draggable={false} />}
        <span className="vx-hero-top">
          <PunkText text="Valorant" className="vx-mark" rough={1.6} />
          <span className={cls('vx-clock', paused && 'paused')} title={paused ? 'Ausente: o contador está parado' : undefined}>
            {clockText}
            {paused && <em>ausente</em>}
          </span>
        </span>
        <span className="vx-title">
          <b className="vx-name" style={{ '--size': `${titleSize}px` } as CSSProperties}>
            <PunkText text={title} rough={3} />
          </b>
          {(map || queue) && <span className="vx-stencil">{[map, queue].filter(Boolean).join(' // ')}</span>}
        </span>
      </span>
      <span className="vx-paper" style={{ '--torn': TORN_PAPER } as CSSProperties}>
        {v.state === 'INGAME' && (
          <span className="vx-slab">
            <b className="ally">{v.ally}</b>
            <span className="vx-slab-mid">
              <small>Rodada</small>
              <b>{v.ally + v.enemy + 1}</b>
            </span>
            <b className="enemy">{v.enemy}</b>
          </span>
        )}
        {v.state === 'PREGAME' && (
          <span className="vx-slab wide">
            <span className="vx-slab-mid">
              <small>Escolhendo</small>
              <b>Seleção de agente</b>
            </span>
          </span>
        )}
        {result && recent && (
          <span className={cls('vx-slab result', result.tone)}>
            <span className="vx-slab-label">{result.label}</span>
            <span className="vx-slab-mid">
              <small>
                K/D/A {recent.kills}/{recent.deaths}/{recent.assists}
              </small>
              <b>
                {recent.ally} – {recent.enemy}
              </b>
            </span>
          </span>
        )}
        <span className="vx-chips">
          {v.rank ? <RankBadge rank={v.rank} /> : <span className="vx-chip-muted">Sem elo</span>}
          <span className="vx-party truncate" title={v.party.join(', ') || undefined}>
            <b>{partyText(v)}</b>
            {v.partySize > 1 && v.party.length > 0 && ` · ${v.party.join(', ')}`}
          </span>
        </span>
        {last && (
          <span className={cls('vx-last', valorantResult(last).tone)}>
            Última: <b>{valorantResult(last).label} {last.ally}–{last.enemy}</b> · {last.kills}/{last.deaths}/{last.assists}
            {last.map && ` · ${last.map}`}
          </span>
        )}
        {players.length > 0 && (
          <span className="vx-teams" aria-label="Jogadores da partida">
            {allies.length > 0 && <TeamColumn index={index} title="Aliados" list={allies} side="ally" />}
            {enemies.length > 0 && <TeamColumn index={index} title="Inimigos" list={enemies} side="enemy" />}
          </span>
        )}
        {(hours !== null || ranking) && (
          <span className="vx-foot">
            {hours !== null && (
              <span>
                Horas totais <b>{hours}</b>
              </span>
            )}
            {ranking}
          </span>
        )}
      </span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// Jogo favorito no perfil

/**
 * O Valorant como jogo favorito no perfil, com a cara de cartaz do cartão: "VALORANT" e "Favorito" em
 * letras recortadas, o risco vermelho, a retícula e, no papel rasgado, as vitórias e as derrotas.
 */
export function ValorantFavorite({ playtime, record, winRate }: FavoriteThemeProps) {
  return (
    <section className={cls('game-card vx-card pf-fav-themed', !record && 'no-paper')} aria-label="Jogo favorito: VALORANT">
      <span className="vx-hero">
        <span className="vx-hero-map" aria-hidden />
        <span className="vx-hero-top">
          <PunkText text="Valorant" className="vx-mark" rough={1.6} />
          <span className="vx-clock">Jogo favorito</span>
        </span>
        <span className="vx-title">
          <b className="vx-name" style={{ '--size': '46px' } as CSSProperties}>
            <PunkText text="Favorito" rough={3} />
          </b>
          {playtime && <span className="vx-stencil">{playtime}</span>}
        </span>
      </span>
      {record && (
        <span className="vx-paper" style={{ '--torn': TORN_PAPER } as CSSProperties}>
          <span className="vx-slab pf-vx-record" aria-label={`${record.wins} vitórias e ${record.losses} derrotas`}>
            <span className="pf-vx-side">
              <small>Vitórias</small>
              <b className="ally">{record.wins.toLocaleString('pt-BR')}</b>
            </span>
            <span className="vx-slab-mid">
              <b>{winRate ?? 0}%</b>
              <small>de vitórias</small>
            </span>
            <span className="pf-vx-side">
              <small>Derrotas</small>
              <b className="enemy">{record.losses.toLocaleString('pt-BR')}</b>
            </span>
          </span>
        </span>
      )}
    </section>
  );
}
