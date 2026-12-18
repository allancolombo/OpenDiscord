/**
 * Arte das insígnias Triunfo e Resiliência: uma mão fazendo o sinal do rock, em estilo punk de
 * grafite (mancha de spray com escorrido, contorno grosso, munhequeira de tachas). Cada nível tem
 * as suas cores de spray e ganha um detalhe a mais: respingos, brilhos, mais escorrido, riscos de
 * movimento, contorno duplo de grafite, coroa e, no último, brilhos piscando. A Resiliência é a
 * mesma mão com curativo em X no dedo: perdeu, mas segue no rock. Desenho próprio, em SVG.
 */
import { useId } from "react";

/** Cores de spray de cada nível (claro, escuro): concreto, ferrugem, verde tóxico, amarelo, ciano, violeta, rosa, vermelho. */
export const ROCK_COLORS: [string, string][] = [
  ["#cfd3d9", "#646a73"],
  ["#ff9a4d", "#a8401a"],
  ["#c6ff3d", "#3f7d0c"],
  ["#ffe14d", "#b97f00"],
  ["#4df0ff", "#087896"],
  ["#ab8cff", "#4220c4"],
  ["#ff5fb8", "#a3105a"],
  ["#ff4040", "#6e000d"],
];

export const isRockBadge = (id: string) => id === "wins" || id === "losses";

/** Mancha de spray: um círculo irregular (sempre o mesmo), com as curvas suavizadas. */
const SPLAT = (() => {
  const bumps = [
    1, 0.9, 1.06, 0.93, 1.09, 0.95, 1.02, 0.87, 1.07, 0.97, 1.04, 0.9, 1.08,
    0.94, 1.0, 0.89, 1.05, 0.96,
  ];
  const pts = bumps.map((f, i) => {
    const a = (i / bumps.length) * Math.PI * 2 - Math.PI / 2;
    return [50 + Math.cos(a) * 40 * f, 49 + Math.sin(a) * 38 * f];
  });
  const mid = (a: number[], b: number[]) => [
    (a[0] + b[0]) / 2,
    (a[1] + b[1]) / 2,
  ];
  const r = (n: number) => n.toFixed(1);
  const start = mid(pts[pts.length - 1], pts[0]);
  let d = `M${r(start[0])} ${r(start[1])}`;
  pts.forEach((p, i) => {
    const m = mid(p, pts[(i + 1) % pts.length]);
    d += ` Q${r(p[0])} ${r(p[1])} ${r(m[0])} ${r(m[1])}`;
  });
  return `${d}Z`;
})();

/** Escorrido de tinta: [x, largura, comprimento]. Do nível 4 em diante escorre mais. */
const DRIPS: [number, number, number][] = [
  [23, 6, 13],
  [79, 5, 9],
];
const MORE_DRIPS: [number, number, number][] = [
  [31, 4, 8],
  [72, 6, 15],
];

function Drip({ x, w, len }: { x: number; w: number; len: number }) {
  const top = 78;
  return (
    <>
      <rect x={x - w / 2} y={top} width={w} height={len} rx={w / 2} />
      <circle cx={x} cy={top + len} r={w * 0.72} />
    </>
  );
}

/** Brilho de quatro pontas. */
const spark = (x: number, y: number, s: number) =>
  `M${x} ${y - s}Q${x} ${y} ${x + s} ${y}Q${x} ${y} ${x} ${y + s}Q${x} ${y} ${x - s} ${y}Q${x} ${y} ${x} ${y - s}Z`;

/** A mão: indicador e mindinho em pé, médio e anelar dobrados, polegar por cima. */
function HandShapes() {
  return (
    <>
      <rect
        x="30"
        y="12"
        width="13"
        height="46"
        rx="6.5"
        transform="rotate(-14 36.5 35)"
      />
      <rect
        x="61"
        y="20"
        width="11"
        height="38"
        rx="5.5"
        transform="rotate(18 66.5 39)"
      />
      <rect x="29" y="44" width="44" height="36" rx="13" />
      <rect x="37" y="74" width="28" height="30" rx="4" />
      <rect x="43" y="42" width="10.5" height="17" rx="5" />
      <rect x="53" y="43" width="10" height="16" rx="5" />
      <rect
        x="27"
        y="55"
        width="30"
        height="11"
        rx="5.5"
        transform="rotate(-18 42 60.5)"
      />
    </>
  );
}

const SKIN = "#fff6e6";
const INK = "#111114";

export function RockBadgeArt({
  kind,
  tier,
  size,
}: {
  kind: "wins" | "losses";
  tier: number;
  size: number;
}) {
  const t = Math.min(Math.max(tier, 1), 8);
  const [c1, c2] = ROCK_COLORS[t - 1];
  const gid = `rb${useId().replace(/[^a-z0-9]/gi, "")}`;
  const drips = t >= 4 ? [...DRIPS, ...MORE_DRIPS] : DRIPS;
  const splat = (
    <>
      <path d={SPLAT} />
      {drips.map(([x, w, len]) => (
        <Drip key={x} x={x} w={w} len={len} />
      ))}
    </>
  );
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden>
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0.35" y2="1">
          <stop offset="0" stopColor={c1} />
          <stop offset="1" stopColor={c2} />
        </linearGradient>
      </defs>

      {/* Respingos de spray em volta (nível 2 em diante). */}
      {t >= 2 && (
        <g fill={c1}>
          <circle cx="9" cy="22" r="2" />
          <circle cx="91" cy="60" r="2.2" />
          <circle cx="8" cy="66" r="1.6" />
          <circle cx="93" cy="33" r="1.4" />
          <circle cx="14" cy="88" r="1.5" />
          <circle cx="88" cy="90" r="1.8" />
        </g>
      )}

      {/* Mancha com escorrido: contorno branco de grafite (nível 6 em diante), contorno preto e a tinta. */}
      {t >= 6 && (
        <g fill="#fff" stroke="#fff" strokeWidth="11" strokeLinejoin="round">
          {splat}
        </g>
      )}
      <g fill={INK} stroke={INK} strokeWidth="5" strokeLinejoin="round">
        {splat}
      </g>
      <g fill={`url(#${gid})`}>{splat}</g>
      {/* Névoa do spray por cima da tinta. */}
      <path
        d={SPLAT}
        fill="none"
        stroke={c1}
        strokeOpacity="0.35"
        strokeWidth="2"
        strokeDasharray="1 3"
        transform="translate(50 49) scale(0.86) translate(-50 -49)"
      />

      {/* Riscos de movimento (nível 5 em diante). */}
      {t >= 5 && (
        <g stroke={INK} strokeWidth="3.2" strokeLinecap="round">
          <path d="M17 17 L24 23" />
          <path d="M12 29 L21 31" />
          <path d="M84 47 L91 44" />
          <path d="M83 56 L91 57" />
        </g>
      )}

      {/* A mão (um pouco menor, para a tinta aparecer em volta): primeiro a silhueta em preto
          grosso, depois a pele, depois os detalhes. */}
      <g transform="translate(50 58) scale(0.8) translate(-50 -58)">
        <g fill={INK} stroke={INK} strokeWidth="8" strokeLinejoin="round">
          <HandShapes />
        </g>
        <g fill={SKIN}>
          <HandShapes />
        </g>
        <g fill={SKIN} stroke={INK} strokeWidth="2.6">
          <rect x="43" y="42" width="10.5" height="17" rx="5" />
          <rect x="53" y="43" width="10" height="16" rx="5" />
          <rect
            x="27"
            y="55"
            width="30"
            height="11"
            rx="5.5"
            transform="rotate(-18 42 60.5)"
          />
        </g>
        <path
          d="M33.5 19.5 L31.6 31"
          stroke="#fff"
          strokeWidth="2.6"
          strokeLinecap="round"
        />
        <path
          d="M68.4 26 L66.4 33"
          stroke="#fff"
          strokeWidth="2.2"
          strokeLinecap="round"
        />

        {/* Munhequeira com tachas. */}
        <rect
          x="33.5"
          y="79"
          width="35"
          height="11"
          rx="3"
          fill="#1c1c22"
          stroke={INK}
          strokeWidth="2"
        />
        <g fill="#d9dee6">
          {[40, 47, 54, 61].map((x) => (
            <path
              key={x}
              d={`M${x} 81.2 L${x + 2.3} 84.5 L${x} 87.8 L${x - 2.3} 84.5Z`}
            />
          ))}
        </g>

        {/* Resiliência: curativo em X no indicador. */}
        {kind === "losses" && (
          <g
            transform="translate(35.2 29)"
            stroke={INK}
            strokeWidth="2"
            fill="#f2c39a"
          >
            <rect
              x="-10.5"
              y="-3.6"
              width="21"
              height="7.2"
              rx="3.6"
              transform="rotate(32)"
            />
            <rect
              x="-10.5"
              y="-3.6"
              width="21"
              height="7.2"
              rx="3.6"
              transform="rotate(-32)"
            />
            <rect
              x="-3"
              y="-3"
              width="6"
              height="6"
              rx="1.5"
              fill="#fbe3cc"
              strokeWidth="1.4"
            />
          </g>
        )}
      </g>

      {/* Coroa torta (nível 7 em diante). */}
      {t >= 7 && (
        <path
          d="M70 17 L71 6 L76.5 11.5 L80 3 L83.5 11.5 L89 6 L90 17 Z"
          fill="#ffd23f"
          stroke={INK}
          strokeWidth="2.4"
          strokeLinejoin="round"
          transform="rotate(14 80 11)"
        />
      )}

      {/* Brilhos (nível 3 em diante; piscam no último). */}
      {t >= 3 && (
        <g
          fill="#fff"
          stroke={INK}
          strokeWidth="1.6"
          strokeLinejoin="round"
          className={t === 8 ? "rb-twinkle" : undefined}
        >
          <path d={spark(t >= 7 ? 15 : 82, t >= 7 ? 16 : 20, 7)} />
          <path d={spark(13, 47, 4.5)} />
          {t >= 4 && <path d={spark(88, 72, 4)} />}
        </g>
      )}
    </svg>
  );
}
