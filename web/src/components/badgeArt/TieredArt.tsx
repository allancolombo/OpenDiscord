/**
 * Arte das insígnias de nível, cada uma num estilo artístico próprio. Todas recebem o nível (1 a 8)
 * e as duas cores do nível (ferro, bronze, prata, ouro, turquesa, safira, ametista, rubi) e ganham
 * mais detalhes conforme sobem:
 * - Jogatina: controle em pixel art de 8 bits.
 * - Presença: letreiro de neon com o sinal de conexão.
 * - Resenha: fone de ouvido em quadrinho pop art, com retícula e balão de fala.
 * - Raízes: papel recortado em camadas; a planta cresce e as raízes se espalham com o tempo.
 * - Mente Brilhante: lâmpada art nouveau; acende, ganha raios, moldura, folhas e vira um sol.
 * - Colecionador de Datas: selo postal com picote e carimbo; a coleção de selos aumenta.
 */
import type { JSX } from 'react';
import { useUid, type TierArt, type TierArtProps } from './kit';

const INK = '#121216';

const svgProps = (size: number) => ({ viewBox: '0 0 100 100', width: size, height: size, 'aria-hidden': true });

/* ------------------------------------------------------------------ Jogatina: pixel art */

/** Controle em grade de 16 × 16 (cada pixel tem 6 unidades). K contorno, A e B cores do nível, W brilho, D direcional, R e Y botões. */
const PAD = [
  '..KKKKKKKKKKKK..',
  '.KWWWAAAAAAAAAK.',
  'KWAADAAAAAAAAAAK',
  'KAADDDAAAAARAYAK',
  'KAAADAAADDAAAAAK',
  'KAAAAAAAAAAAAABK',
  'KBAAAAKKKKAAAABK',
  'KBBBBK....KBBBBK',
  '.KBBK......KBBK.',
  '..KK........KK..',
];
const SPARKLE = ['.W.', 'WWW', '.W.'];
const COIN = ['.KK.', 'KYWK', 'KYYK', '.KK.'];
const CROWN = ['Y.YY.Y', 'YYYYYY', 'YRYYRY'];
/** Aura do nível máximo: um losango de pixels atrás do controle. */
const AURA = Array.from({ length: 16 }, (_, r) =>
  Array.from({ length: 16 }, (_, c) => (Math.abs(c - 7.5) + Math.abs(r - 8.5) < 8.5 ? 'A' : '.')).join(''),
);

function pixels(rows: string[], col0: number, row0: number, colors: Record<string, string>, key: string, opacity?: number) {
  const out: JSX.Element[] = [];
  rows.forEach((row, r) => {
    let c = 0;
    while (c < row.length) {
      const ch = row[c];
      if (ch === '.') {
        c++;
        continue;
      }
      let end = c;
      while (end + 1 < row.length && row[end + 1] === ch) end++;
      out.push(
        <rect
          key={`${key}${r}-${c}`}
          x={2 + (col0 + c) * 6}
          y={2 + (row0 + r) * 6}
          width={(end - c + 1) * 6}
          height={6}
          fill={colors[ch]}
          opacity={opacity}
        />,
      );
      c = end + 1;
    }
  });
  return out;
}

function PixelPad({ tier, size, c1, c2 }: TierArtProps) {
  const colors = { K: INK, W: '#ffffff', A: c1, B: c2, D: '#26262e', R: '#ff4d5e', Y: '#ffd23f' };
  return (
    <svg {...svgProps(size)} shapeRendering="crispEdges">
      {tier >= 8 && pixels(AURA, 0, 0, colors, 'au', 0.3)}
      {/* Sombra de um pixel, do nível 5 em diante. */}
      {tier >= 5 && <g opacity="0.35">{pixels(PAD, 0.5, 4.5, { ...colors, W: INK, A: INK, B: INK, D: INK, R: INK, Y: INK }, 'sh')}</g>}
      {pixels(PAD, 0, 4, colors, 'pad')}
      {tier >= 2 && pixels(SPARKLE, 0, 0, colors, 's1')}
      {tier >= 3 && pixels(SPARKLE, 6, 13, colors, 's2')}
      {tier >= 4 && pixels(COIN, 12, 0, colors, 'co')}
      {tier >= 6 && pixels(SPARKLE, 13, 13, colors, 's3')}
      {tier >= 7 && pixels(CROWN, 5, 1, colors, 'cr')}
    </svg>
  );
}

/* ------------------------------------------------------------------ Presença: neon */

/** Brilho de quatro pontas. */
const spark = (x: number, y: number, s: number) =>
  `M${x} ${y - s}Q${x} ${y} ${x + s} ${y}Q${x} ${y} ${x} ${y + s}Q${x} ${y} ${x - s} ${y}Q${x} ${y} ${x} ${y - s}Z`;

const WIFI_ARCS = [16, 29, 42].map((r) => {
  const d = r * Math.SQRT1_2;
  return `M${(50 - d).toFixed(1)} ${(72 - d).toFixed(1)}A${r} ${r} 0 0 1 ${(50 + d).toFixed(1)} ${(72 - d).toFixed(1)}`;
});

function NeonSign({ tier, size, c1, c2 }: TierArtProps) {
  const u = useUid();
  const sparks = [spark(21, 22, 6), spark(80, 80, 5), spark(20, 80, 4), spark(80, 21, 4)].slice(0, tier >= 8 ? 4 : tier >= 4 ? 2 : tier >= 3 ? 1 : 0);
  const tubes = (
    <>
      {WIFI_ARCS.map((d) => (
        <path key={d} d={d} />
      ))}
      {tier >= 2 && <rect x="14" y="16" width="72" height="70" rx="9" />}
      {tier >= 6 && <rect x="18.5" y="20.5" width="63" height="61" rx="6" />}
      {sparks.map((d) => (
        <path key={d} d={d} />
      ))}
    </>
  );
  return (
    <svg {...svgProps(size)}>
      <defs>
        <filter id={`${u}g`} x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="2.6" />
        </filter>
        <linearGradient id={`${u}p`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#221a2b" />
          <stop offset="1" stopColor="#0c0a10" />
        </linearGradient>
      </defs>
      {/* Correntes que seguram a placa (nível 5 em diante). */}
      {tier >= 5 && (
        <g stroke="#8a8f99" strokeWidth="1.6" strokeDasharray="2 1.4">
          <path d="M26 2V10" />
          <path d="M74 2V10" />
        </g>
      )}
      <rect x="7" y="9" width="86" height="84" rx="13" fill={`url(#${u}p)`} stroke={INK} strokeWidth="2" />
      <rect x="8.5" y="10.5" width="83" height="81" rx="11.5" fill="none" stroke="#ffffff" strokeOpacity="0.12" strokeWidth="1.2" />
      {/* Parede de tijolos na placa (nível 7 em diante). */}
      {tier >= 7 && (
        <g stroke="#ffffff" strokeOpacity="0.06" strokeWidth="1">
          {[25, 41, 57, 73].map((y) => (
            <path key={y} d={`M9 ${y}H91`} />
          ))}
          {[17, 33, 49, 65, 81].map((y, i) =>
            [0, 1, 2, 3].map((k) => <path key={`${y}-${k}`} d={`M${(i % 2 ? 22 : 30) + k * 20} ${y - 8}V${y + 8}`} />),
          )}
        </g>
      )}
      {[
        [13, 15],
        [87, 15],
        [13, 87],
        [87, 87],
      ].map(([x, y]) => (
        <circle key={`${x}${y}`} cx={x} cy={y} r="1.6" fill="#6b6f78" />
      ))}
      {/* Neon: o brilho borrado, o tubo colorido e o miolo branco. */}
      <g fill="none" stroke={c1} strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" opacity="0.8" filter={`url(#${u}g)`}>
        {tubes}
        <circle cx="50" cy="72" r="4" fill={c1} />
      </g>
      <g fill="none" stroke={c1} strokeWidth="6.5" strokeLinecap="round" strokeLinejoin="round">
        {WIFI_ARCS.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
      <g fill="none" stroke={c2} strokeOpacity="0.9" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
        {tier >= 2 && <rect x="14" y="16" width="72" height="70" rx="9" stroke={c1} />}
        {tier >= 6 && <rect x="18.5" y="20.5" width="63" height="61" rx="6" />}
      </g>
      {sparks.map((d) => (
        <path key={d} d={d} fill={c1} stroke="#ffffff" strokeWidth="1" />
      ))}
      <circle cx="50" cy="72" r="6" fill={c1} />
      <g fill="none" stroke="#ffffff" strokeWidth={tier >= 8 ? 2.8 : 2.2} strokeLinecap="round" opacity="0.9">
        {WIFI_ARCS.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
      <circle cx="50" cy="72" r="2.6" fill="#ffffff" />
    </svg>
  );
}

/* ------------------------------------------------------------------ Resenha: quadrinho pop art */

const burst = (n: number, outer: number, inner: number, rot: number) =>
  Array.from({ length: n * 2 }, (_, i) => {
    const a = ((i / (n * 2)) * 360 + rot) * (Math.PI / 180);
    const r = i % 2 ? inner : outer;
    return `${(50 + Math.cos(a) * r).toFixed(1)},${(50 + Math.sin(a) * r).toFixed(1)}`;
  }).join(' ');

const STAR5 = (cx: number, cy: number, r: number) =>
  Array.from({ length: 10 }, (_, i) => {
    const a = (i * 36 - 90) * (Math.PI / 180);
    const rr = i % 2 ? r * 0.45 : r;
    return `${(cx + Math.cos(a) * rr).toFixed(1)},${(cy + Math.sin(a) * rr).toFixed(1)}`;
  }).join(' ');

function PopHeadphones({ tier, size, c1, c2 }: TierArtProps) {
  const u = useUid();
  return (
    <svg {...svgProps(size)}>
      <defs>
        <pattern id={`${u}d`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <circle cx="3" cy="3" r="1.5" fill={c2} />
        </pattern>
      </defs>
      {tier >= 8 && <polygon points={burst(14, 49, 40, 13)} fill={c2} stroke={INK} strokeWidth="3" strokeLinejoin="round" />}
      <polygon points={burst(14, 46, 37, 0)} fill={c1} stroke={INK} strokeWidth="3.5" strokeLinejoin="round" />
      <polygon points={burst(14, 46, 37, 0)} fill={`url(#${u}d)`} opacity="0.55" />
      {tier >= 5 && <polygon points={burst(14, 40, 32, 0)} fill="none" stroke="#ffffff" strokeWidth="2" strokeLinejoin="round" opacity="0.85" />}

      {/* Riscos de som saindo do fone (nível 2 em diante). */}
      {tier >= 2 && (
        <g stroke={INK} strokeWidth="3.2" strokeLinecap="round">
          <path d="M12 58 L5 55" />
          <path d="M12 66 L4 67" />
          <path d="M88 58 L95 55" />
          <path d="M88 66 L96 67" />
        </g>
      )}

      {/* Fone: arco e conchas com contorno grosso de quadrinho. */}
      <path d="M27 60 A23 23 0 0 1 73 60" fill="none" stroke={INK} strokeWidth="13" strokeLinecap="round" />
      <path d="M27 60 A23 23 0 0 1 73 60" fill="none" stroke="#ffffff" strokeWidth="6" strokeLinecap="round" />
      <rect x="17" y="52" width="18" height="28" rx="8" fill="#ff3b5c" stroke={INK} strokeWidth="3.5" />
      <rect x="65" y="52" width="18" height="28" rx="8" fill="#ff3b5c" stroke={INK} strokeWidth="3.5" />
      <rect x="21" y="56.5" width="4.5" height="11" rx="2.2" fill="#ffffff" />
      <rect x="69" y="56.5" width="4.5" height="11" rx="2.2" fill="#ffffff" />

      {tier >= 3 && <polygon points={STAR5(16, 84, 8)} fill="#ffe14d" stroke={INK} strokeWidth="2.4" strokeLinejoin="round" />}
      {tier >= 6 && <polygon points={STAR5(84, 84, 8)} fill="#4df0ff" stroke={INK} strokeWidth="2.4" strokeLinejoin="round" />}

      {/* Balões de fala (nível 4 e nível 7). */}
      {tier >= 4 && (
        <g>
          <path
            d="M58 14 Q58 5 73 5 Q90 5 90 15 Q90 25 74 25 L66 33 L68 24.5 Q58 23 58 14Z"
            fill="#ffffff"
            stroke={INK}
            strokeWidth="2.8"
            strokeLinejoin="round"
          />
          <text x="74" y="18.5" textAnchor="middle" fontSize="10" fontWeight="900" fontFamily="Impact, 'Arial Black', sans-serif" fill={INK}>
            BLA!
          </text>
        </g>
      )}
      {tier >= 7 && (
        <g>
          <path d="M8 16 Q8 8 20 8 Q32 8 32 16 Q32 24 21 24 L15 30 L16 23.5 Q8 22.5 8 16Z" fill="#ffe14d" stroke={INK} strokeWidth="2.6" strokeLinejoin="round" />
          <text x="20" y="19.5" textAnchor="middle" fontSize="9" fontWeight="900" fontFamily="Impact, 'Arial Black', sans-serif" fill={INK}>
            HA!
          </text>
        </g>
      )}
    </svg>
  );
}

/* ------------------------------------------------------------------ Raízes: papel recortado */

const ROOTS = [
  'M50 61C50 68 48 74 46 80',
  'M50 63C55 68 60 70 64 76',
  'M49 64C44 67 38 68 33 73',
  'M46 72C42 76 40 81 41 86',
  'M58 69C63 72 70 72 75 70',
  'M38 69C33 70 28 74 26 79',
  'M62 75C62 80 60 84 57 88',
  'M47 79C52 83 54 86 53 90',
];

const LEAF = '#86d46f';
const LEAF_DARK = '#3f9a4c';

function Plant({ tier, sh }: { tier: number; sh: string }) {
  if (tier <= 3) {
    const top = [49, 45, 40][tier - 1];
    const leaves: [number, number, number][] = [
      [44.5, top + 2, -32],
      [55.5, top, 32],
      [50, top - 5, 0],
      [44, top + 9, -38],
    ].slice(0, tier + 1) as [number, number, number][];
    return (
      <g filter={sh}>
        <path d={`M50 62V${top}`} stroke={LEAF_DARK} strokeWidth="3.2" strokeLinecap="round" />
        {leaves.map(([x, y, r], i) => (
          <ellipse key={i} cx={x} cy={y} rx="6" ry="3.4" transform={`rotate(${r} ${x} ${y})`} fill={i % 2 ? LEAF_DARK : LEAF} />
        ))}
      </g>
    );
  }
  const big = tier >= 6;
  const crown: [number, number, number, string][] =
    tier === 4
      ? [[50, 36, 13, LEAF]]
      : tier === 5
        ? [
            [40, 41, 9, LEAF_DARK],
            [60, 41, 9, LEAF_DARK],
            [50, 33, 14, LEAF],
          ]
        : [
            [36, 39, 11, LEAF_DARK],
            [64, 39, 11, LEAF_DARK],
            [50, 29, 16, LEAF],
          ];
  const fruit = tier >= 8 ? '#ffd23f' : '#ff5a6a';
  return (
    <g filter={sh}>
      <path d={`M47.5 62 L48.5 ${big ? 36 : 42} H51.5 L52.5 62Z`} fill="#a8703f" />
      {big && <path d="M50 46 L41 40 M50 44 L59 39" stroke="#a8703f" strokeWidth="2.4" strokeLinecap="round" />}
      {crown.map(([x, y, r, c], i) => (
        <circle key={i} cx={x} cy={y} r={r} fill={c} />
      ))}
      {tier >= 7 &&
        [
          [44, 26],
          [56, 31],
          [38, 40],
          [62, 41],
          [50, 38],
        ].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="2.2" fill={fruit} />)}
    </g>
  );
}

function PaperRoots({ tier, size, c1, c2 }: TierArtProps) {
  const u = useUid();
  const sh = `url(#${u}s)`;
  return (
    <svg {...svgProps(size)}>
      <defs>
        <filter id={`${u}s`} x="-10%" y="-10%" width="120%" height="130%">
          <feDropShadow dx="0" dy="1.4" stdDeviation="1.1" floodColor="#000" floodOpacity="0.45" />
        </filter>
        <clipPath id={`${u}c`}>
          <circle cx="50" cy="50" r="42" />
        </clipPath>
      </defs>
      <circle cx="50" cy="50" r="46" fill={INK} />
      <circle cx="50" cy="50" r="44.5" fill="#f6ead3" />
      <g clipPath={`url(#${u}c)`}>
        <rect x="0" y="0" width="100" height="100" fill={c1} />
        {/* Sol de papel, com raios no nível máximo. */}
        {tier >= 8 && (
          <g stroke="#ffffff" strokeOpacity="0.6" strokeWidth="2.4" strokeLinecap="round">
            {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => {
              const r = (a * Math.PI) / 180;
              return <path key={a} d={`M${72 + Math.cos(r) * 12} ${24 + Math.sin(r) * 12}L${72 + Math.cos(r) * 16} ${24 + Math.sin(r) * 16}`} />;
            })}
          </g>
        )}
        <circle cx="72" cy="24" r="8" fill="#ffffff" fillOpacity="0.6" filter={sh} />
        <path d="M0 56 Q20 44 38 52 T76 48 T100 50 V100 H0Z" fill={c2} filter={sh} />
        <path d="M0 61 Q18 57 34 60 T68 59 T100 60 V100 H0Z" fill="#8a5a33" filter={sh} />
        <path d="M0 78 Q22 73 44 77 T86 75 T100 76 V100 H0Z" fill="#5f3b22" filter={sh} />
        <g fill="none" stroke="#f1dfc0" strokeWidth="2.6" strokeLinecap="round" filter={sh}>
          {ROOTS.slice(0, tier).map((d) => (
            <path key={d} d={d} />
          ))}
        </g>
        <Plant tier={tier} sh={sh} />
      </g>
    </svg>
  );
}

/* ------------------------------------------------------------------ Colecionador de Datas: selo postal */

const HOLES = [
  ...Array.from({ length: 9 }, (_, i) => [16 + i * 8.5, 10]),
  ...Array.from({ length: 9 }, (_, i) => [16 + i * 8.5, 90]),
  ...Array.from({ length: 10 }, (_, i) => [16, 10 + i * 8.9]),
  ...Array.from({ length: 10 }, (_, i) => [84, 10 + i * 8.9]),
];

const HEART = 'M50 63C41 57 40 51 44.5 49C47.5 47.7 49.5 49.5 50 51C50.5 49.5 52.5 47.7 55.5 49C60 51 59 57 50 63Z';

function Stamp({ mask, rim, inner, children }: { mask: string; rim: string; inner: string; children?: JSX.Element }) {
  return (
    <g>
      <g mask={mask}>
        <rect x="16" y="10" width="68" height="80" fill={rim} />
        <rect x="17.4" y="11.4" width="65.2" height="77.2" fill="#fbf5e6" />
      </g>
      <rect x="23" y="17" width="54" height="66" fill={inner} />
      <rect x="25.5" y="19.5" width="49" height="61" fill="none" stroke="#ffffff" strokeOpacity="0.6" strokeWidth="1" />
      {children}
    </g>
  );
}

function PostageStamp({ tier, size, c1, c2 }: TierArtProps) {
  const u = useUid();
  const mask = `url(#${u}m)`;
  const rim = tier >= 8 ? '#d4a017' : '#9a8a68';
  return (
    <svg {...svgProps(size)}>
      <defs>
        <mask id={`${u}m`} maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">
          <rect x="16" y="10" width="68" height="80" fill="#ffffff" />
          {HOLES.map(([x, y], i) => (
            <circle key={i} cx={x} cy={y} r="3.1" fill="#000000" />
          ))}
        </mask>
        <linearGradient id={`${u}i`} x1="0" y1="0" x2="0.4" y2="1">
          <stop offset="0" stopColor={c1} />
          <stop offset="1" stopColor={c2} />
        </linearGradient>
      </defs>

      {/* Os selos de trás são a coleção crescendo (níveis 4 e 6). */}
      {tier >= 6 && (
        <g transform="translate(-6 3) rotate(-14 50 50) translate(5 5) scale(0.9)">
          <Stamp mask={mask} rim={rim} inner={c2} />
        </g>
      )}
      {tier >= 4 && (
        <g transform="translate(8 -4) rotate(8 50 50) translate(5 5) scale(0.9)">
          <Stamp mask={mask} rim={rim} inner={c2}>
            <polygon points={STAR5(50, 50, 16)} fill="#ffffff" fillOpacity="0.85" />
          </Stamp>
        </g>
      )}

      <g transform="rotate(-6 50 50)">
        <Stamp mask={mask} rim={rim} inner={`url(#${u}i)`}>
          <g>
            {tier >= 5 && <rect x="27.5" y="21.5" width="45" height="57" fill="none" stroke="#ffd23f" strokeWidth="1.6" />}
            <text x="29" y="29" fontSize="8" fontWeight="800" fontFamily="Georgia, serif" fill="#ffffff">
              {tier}
            </text>
            {/* Calendário com coração, como numa gravura de selo. */}
            <rect x="33" y="35" width="34" height="32" rx="3" fill="#ffffff" stroke={INK} strokeWidth="2.2" />
            <path d="M33 44V38A3 3 0 0 1 36 35H64A3 3 0 0 1 67 38V44Z" fill="#e8455a" stroke={INK} strokeWidth="2.2" />
            <rect x="39" y="30.5" width="3.6" height="8" rx="1.6" fill={INK} />
            <rect x="57.4" y="30.5" width="3.6" height="8" rx="1.6" fill={INK} />
            <path d={HEART} fill="#e8455a" stroke={INK} strokeWidth="1.4" />
          </g>
        </Stamp>
      </g>

      {/* Carimbo do correio: ondas (nível 2) e o círculo com a data (nível 3). */}
      {tier >= 2 && (
        <g fill="none" stroke="#2a2340" strokeOpacity="0.75" strokeWidth="2.2" strokeLinecap="round">
          {[22, 28, 34].map((y) => (
            <path key={y} d={`M54 ${y}q4 -3 8 0t8 0t8 0t8 0t8 0`} />
          ))}
        </g>
      )}
      {tier >= 3 && (
        <g fill="none" stroke="#2a2340" strokeOpacity="0.75">
          <circle cx="70" cy="28" r="13" strokeWidth="2.2" />
          <circle cx="70" cy="28" r="9.5" strokeWidth="1" />
        </g>
      )}
      {/* Lacre de cera (nível 7 em diante). */}
      {tier >= 7 && (
        <g>
          <path
            d="M24 70 Q28 69 30 72 Q34 73 33 77 Q35 81 31 83 Q30 87 26 86 Q22 89 19 86 Q15 85 16 81 Q13 77 17 75 Q17 71 21 71 Q22 69 24 70Z"
            fill="#c8233c"
            stroke={INK}
            strokeWidth="1.8"
          />
          <polygon points={STAR5(24.5, 78.5, 5)} fill="#ffb3c0" />
        </g>
      )}
    </svg>
  );
}

/* ------------------------------------------------------------------ Mente Brilhante: art nouveau */

const BULB = 'M50 15C34.5 15 25 26.5 25 39.5C25 49.5 30.5 54.5 34.5 61C36.8 64.8 37.4 67.5 37.8 70.5H62.2C62.6 67.5 63.2 64.8 65.5 61C69.5 54.5 75 49.5 75 39.5C75 26.5 65.5 15 50 15Z';
/** Folha comprida e curva da moldura, do lado esquerdo (espelhada na direita). */
const LEAVES = ['M22 78C11 75 6 66 6 56C15 59 21 67 22 78Z', 'M17 60C7 55 4 46 6 36C14 41 18 50 17 60Z', 'M30 88C20 89 12 84 9 77C18 75 26 80 30 88Z'];
/** Raios em volta do vidro, de um lado ao outro por cima. */
const RAYS = [-110, -82, -55, -28, 0, 28, 55, 82, 110];

function BrightMind({ tier, size, c1, c2 }: TierArtProps) {
  const u = useUid();
  const lit = tier >= 2;
  const gold = tier >= 8;
  return (
    <svg {...svgProps(size)}>
      <defs>
        <radialGradient id={`${u}g`} cx="50%" cy="44%" r="60%">
          <stop offset="0" stopColor={lit ? '#fffef2' : c1} />
          <stop offset="0.45" stopColor={lit ? '#ffe98a' : c1} />
          <stop offset="1" stopColor={lit ? c1 : c2} />
        </radialGradient>
        <radialGradient id={`${u}a`} cx="50%" cy="50%" r="50%">
          <stop offset="0.45" stopColor={gold ? '#ffdf5e' : c1} stopOpacity="0.95" />
          <stop offset="1" stopColor={gold ? '#ff9d1f' : c1} stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${u}r`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={c1} />
          <stop offset="1" stopColor={c2} />
        </linearGradient>
      </defs>

      {/* Sol de raios longos atrás de tudo (nível máximo). */}
      {gold && (
        <g fill="#ffcb2e" stroke={INK} strokeWidth="1.4" strokeLinejoin="round">
          {Array.from({ length: 16 }, (_, i) => (
            <path key={i} d={i % 2 ? 'M46.6 8L50 0.8L53.4 8Z' : 'M45.6 8Q48 4 50 -1.5Q52 4 54.4 8Z'} transform={`rotate(${i * 22.5} 50 50)`} />
          ))}
        </g>
      )}
      {/* Moldura redonda (nível 4 em diante) com contas (nível 7). */}
      {tier >= 4 && (
        <>
          <circle cx="50" cy="50" r="41" fill={c2} stroke={INK} strokeWidth="2.6" />
          <circle cx="50" cy="50" r="37" fill="none" stroke={`url(#${u}r)`} strokeWidth="4.4" />
          <circle cx="50" cy="50" r="34.4" fill="none" stroke={INK} strokeOpacity="0.55" strokeWidth="1" />
        </>
      )}
      {tier >= 7 &&
        Array.from({ length: 12 }, (_, i) => (
          <circle key={i} cx="50" cy="11" r="2.3" fill={gold ? '#fff3b8' : '#ffffff'} stroke={INK} strokeWidth="1" transform={`rotate(${i * 30 + 15} 50 50)`} />
        ))}
      {/* Luz em volta do vidro: acende no nível 2. */}
      {lit && <circle cx="50" cy="40" r={tier >= 4 ? 34 : 38} fill={`url(#${u}a)`} className="bm-glow" />}
      {tier >= 3 && (
        <g stroke={gold ? '#fff3b8' : tier >= 4 ? c1 : '#ffe98a'} strokeWidth="3.4" strokeLinecap="round">
          {RAYS.map((a, i) => (
            <path key={a} d={i % 2 ? 'M50 9.5V5.5' : 'M50 10V3'} transform={`translate(0 ${tier >= 4 ? 8 : 0}) rotate(${a} 50 40)`} />
          ))}
        </g>
      )}
      {/* Folhas da moldura (nível 5; a terceira no 6). */}
      {tier >= 5 &&
        [false, true].map((flip) => (
          <g key={String(flip)} transform={flip ? 'translate(100 0) scale(-1 1)' : undefined} fill={gold ? '#ffcb2e' : c1} stroke={INK} strokeWidth="2" strokeLinejoin="round">
            {LEAVES.slice(0, tier >= 6 ? 3 : 2).map((d) => (
              <path key={d} d={d} />
            ))}
          </g>
        ))}

      {/* Vidro, filamento e rosca. */}
      <path d={BULB} fill={`url(#${u}g)`} stroke={INK} strokeWidth="3.6" strokeLinejoin="round" />
      <path d="M33 37C33.6 29.5 38 24.5 44 22.8" fill="none" stroke="#ffffff" strokeOpacity="0.85" strokeWidth="3.2" strokeLinecap="round" />
      {tier >= 6 ? (
        <>
          <path d="M44.5 70V58M55.5 70V58" stroke={INK} strokeWidth="2.4" strokeLinecap="round" />
          <polygon points={STAR5(50, 46, 13)} fill={gold ? '#ff8a1f' : c2} stroke={INK} strokeWidth="2.2" strokeLinejoin="round" />
        </>
      ) : (
        <path d="M43.5 70L41 50Q43.5 42.5 46.5 49Q50 57.5 53.5 49Q56.5 42.5 59 50L56.5 70" fill="none" stroke={lit ? '#c2410c' : INK} strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
      )}
      <g fill="#c9ced8" stroke={INK} strokeWidth="2.4" strokeLinejoin="round">
        <rect x="36.8" y="70.5" width="26.4" height="6.6" rx="3" />
        <rect x="38.4" y="77.1" width="23.2" height="6.4" rx="3" />
        <path d="M42.5 83.5H57.5L54 90Q50 92.5 46 90Z" fill="#4c515e" />
      </g>
    </svg>
  );
}

/** Arte de cada insígnia de nível, pelo id. */
export const TIER_ART: Record<string, TierArt> = {
  games: PixelPad,
  online: NeonSign,
  voice: PopHeadphones,
  age: PaperRoots,
  ideas: BrightMind,
  collector: PostageStamp,
};
