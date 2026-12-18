/**
 * Arte das 7 primeiras insígnias de datas comemorativas do Concord, cada uma num estilo artístico
 * próprio (SVG 100x100, sem imagens externas nem fontes de fora).
 */
import { useUid, type Art } from './kit';

/** Gera caminho de estrela/brilho de 4 pontas. */
const sparkPath = (cx: number, cy: number, r: number, inner = 0.24) => {
  const k = r * inner;
  return `M${cx} ${cy - r} Q${cx} ${cy - k} ${cx + r} ${cy} Q${cx + k} ${cy} ${cx} ${cy + r} Q${cx} ${cy + k} ${cx - r} ${cy} Q${cx - k} ${cy} ${cx} ${cy - r}Z`;
};

/** Converte lista de pontos em atributo `points` de polígono SVG. */
const pts = (list: readonly [number, number][]) => list.map(([x, y]) => `${x},${y}`).join(' ');

// ============================================================================
// 1. NATAL — Estilo ponto-cruz / suéter de tricô
// Pinheiro feito de pontinhos quadrados em X sobre tecido claro, com borda
// vermelha de tricô (zigue-zague e flocos de neve pixelados).
// ============================================================================

/** Matriz do pinheiro em ponto-cruz: G=verde, R=vermelho, W=branco, T=tronco. */
const TREE_GRID = [
  '.....R.....',
  '.....G.....',
  '....GGG....',
  '...GRGGG...',
  '....GGG....',
  '...GGWGG...',
  '..GGGGGRG..',
  '...GGGGG...',
  '..GRGGGGG..',
  '.GGGGWGGGG.',
  'GGRGGGGGRGG',
  '....TTT....',
  '....TTT....',
] as const;

type StitchKey = 'G' | 'R' | 'W' | 'T';

const STITCH_PALETTE: Record<StitchKey, { bg: string; x1: string; x2: string }> = {
  G: { bg: '#115e2d', x1: '#2db35c', x2: '#093b1b' },
  R: { bg: '#ba1825', x1: '#ff5c6a', x2: '#7a0a14' },
  W: { bg: '#e5dac2', x1: '#ffffff', x2: '#b8a888' },
  T: { bg: '#63191e', x1: '#992f36', x2: '#3d0c10' },
};

/** Pré-calcula os caminhos agrupados por cor do pinheiro em ponto-cruz (SVG leve e nítido). */
const TREE_PATHS = (() => {
  const cell = 4.55;
  const cols = TREE_GRID[0].length;
  const x0 = 50 - (cols * cell) / 2;
  const y0 = 20.5;
  const pad = 0.72;
  const r = (n: number) => n.toFixed(1);

  const out: Record<StitchKey, { bg: string[]; x1: string[]; x2: string[] }> = {
    G: { bg: [], x1: [], x2: [] },
    R: { bg: [], x1: [], x2: [] },
    W: { bg: [], x1: [], x2: [] },
    T: { bg: [], x1: [], x2: [] },
  };

  TREE_GRID.forEach((row, ri) => {
    for (let ci = 0; ci < row.length; ci++) {
      const ch = row[ci] as StitchKey | '.';
      if (ch === '.') continue;
      const x = x0 + ci * cell;
      const y = y0 + ri * cell;
      const b = cell - 0.8;
      out[ch].bg.push(`M${r(x + 0.4)} ${r(y + 0.4)}h${r(b)}v${r(b)}h${r(-b)}z`);
      out[ch].x2.push(`M${r(x + pad)} ${r(y + pad)}L${r(x + cell - pad)} ${r(y + cell - pad)}`);
      out[ch].x1.push(`M${r(x + cell - pad)} ${r(y + pad)}L${r(x + pad)} ${r(y + cell - pad)}`);
    }
  });

  return (Object.keys(out) as StitchKey[]).map((key) => ({
    key,
    pal: STITCH_PALETTE[key],
    bg: out[key].bg.join(' '),
    x1: out[key].x1.join(' '),
    x2: out[key].x2.join(' '),
  }));
})();

/** Floco de neve pixelado 5x5 em estilo tricô nórdico (cruz vazada + 4 pontas diagonais). */
const SNOW_CELLS: readonly [number, number][] = [
  [-2, -2], [0, -2], [2, -2],
  [0, -1],
  [-2, 0], [-1, 0], [1, 0], [2, 0],
  [0, 1],
  [-2, 2], [0, 2], [2, 2],
];

const snowPath = (cx: number, cy: number, u = 2.15) => {
  const s = (u - 0.15).toFixed(1);
  return SNOW_CELLS.map(([dx, dy]) => `M${(cx + dx * u - u / 2).toFixed(1)} ${(cy + dy * u - u / 2).toFixed(1)}h${s}v${s}h-${s}z`).join(' ');
};

/** Zigue-zague contínuo da borda de tricô. */
const knitZigzag = (yTop: number, yBot: number) => {
  const segs: string[] = [];
  for (let i = 0; i <= 12; i++) {
    const x = 11 + i * 6.5;
    segs.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${i % 2 === 0 ? yBot : yTop}`);
  }
  return segs.join(' ');
};

const NATAL_ZIG_TOP = knitZigzag(9.3, 16.3);
const NATAL_ZIG_BOT = knitZigzag(83.7, 90.7);
const NATAL_SNOW_PATH = `${snowPath(20.5, 31.5)} ${snowPath(79.5, 31.5)}`;

const NatalArt: Art = ({ size }) => {
  const uid = useUid();

  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden>
      <defs>
        <clipPath id={`${uid}-patch`}>
          <rect x="6" y="6" width="88" height="88" rx="11" />
        </clipPath>
        <pattern id={`${uid}-aida`} width="4.55" height="4.55" patternUnits="userSpaceOnUse">
          <path d="M4.55 0 H0 V4.55" fill="none" stroke="#e3d6ba" strokeWidth="0.55" />
          <circle cx="0" cy="0" r="0.45" fill="#d0bf9b" />
        </pattern>
      </defs>

      {/* Base do retalho de tecido/tricô com contorno escuro firme. */}
      <rect x="6" y="6" width="88" height="88" rx="11" fill="#faf3e3" stroke="#360b12" strokeWidth="3.6" />

      <g clipPath={`url(#${uid}-patch)`}>
        {/* Trama do tecido (etamine) sob o bordado. */}
        <rect x="6" y="19.5" width="88" height="61" fill={`url(#${uid}-aida)`} />

        {/* Faixas vermelhas de tricô no topo, na base e nas laterais. */}
        <rect x="6" y="6" width="88" height="14" fill="#bf1b28" />
        <rect x="6" y="80" width="88" height="14" fill="#bf1b28" />
        <rect x="6" y="19.5" width="6.2" height="61" fill="#bf1b28" />
        <rect x="87.8" y="19.5" width="6.2" height="61" fill="#bf1b28" />

        {/* Filete verde de acabamento entre o tricô e o tecido. */}
        <path d="M12.2 20 H87.8 M12.2 80 H87.8" stroke="#136b33" strokeWidth="2.1" />

        {/* Zigue-zague branco clássico de suéter de tricô no topo e na base. */}
        <path d={NATAL_ZIG_TOP} fill="none" stroke="#fff9ef" strokeWidth="2.8" strokeLinecap="square" strokeLinejoin="miter" />
        <path d={NATAL_ZIG_BOT} fill="none" stroke="#fff9ef" strokeWidth="2.8" strokeLinecap="square" strokeLinejoin="miter" />

        {/* Pontinhos brancos de malha nas bordas laterais. */}
        {[27, 36, 45, 54, 63, 72].map((y) => (
          <g key={y} fill="#fff9ef">
            <rect x="7.8" y={y - 1.3} width="2.6" height="2.6" />
            <rect x="89.6" y={y - 1.3} width="2.6" height="2.6" />
          </g>
        ))}

        {/* Flocos de neve pixelados vermelhos nos cantos superiores e mini cruzes embaixo. */}
        <path d={NATAL_SNOW_PATH} fill="#c81e2c" />
        <path
          d="M16 70 H23 M19.5 66.5 V73.5 M77 70 H84 M80.5 66.5 V73.5"
          stroke="#c81e2c"
          strokeWidth="2"
          strokeLinecap="square"
        />

        {/* Pinheiro em ponto-cruz: base quadrada + fios cruzados em X por cor. */}
        {TREE_PATHS.map(({ key, pal, bg, x1, x2 }) => (
          <g key={key}>
            <path d={bg} fill={pal.bg} />
            <path d={x2} fill="none" stroke={pal.x2} strokeWidth="1.45" strokeLinecap="round" />
            <path d={x1} fill="none" stroke={pal.x1} strokeWidth="1.45" strokeLinecap="round" />
          </g>
        ))}
      </g>

      {/* Moldura costurada interna clara e contorno externo firme. */}
      <rect x="6" y="6" width="88" height="88" rx="11" fill="none" stroke="#360b12" strokeWidth="3.4" />
      <rect x="8.2" y="8.2" width="83.6" height="83.6" rx="9" fill="none" stroke="#fff6e6" strokeWidth="1.1" strokeOpacity="0.6" />
    </svg>
  );
};

// ============================================================================
// 2. CEIA NA CALL — Estilo vitral
// Medalhão em arco gótico com duas taças brindando em vidro de cores de joia
// (vinho, âmbar e azul safira) separado por chumbo preto grosso.
// ============================================================================

const ARCH_PATH = 'M13 93 V46 Q13 18 50 7 Q87 18 87 46 V93 Z';

const CeiaArt: Art = ({ size }) => {
  const uid = useUid();

  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden>
      <defs>
        <clipPath id={`${uid}-arch`}>
          <path d={ARCH_PATH} />
        </clipPath>
        <radialGradient id={`${uid}-glow`} cx="50%" cy="28%" r="65%">
          <stop offset="0%" stopColor="#ffea99" stopOpacity="0.5" />
          <stop offset="55%" stopColor="#60c5ff" stopOpacity="0.18" />
          <stop offset="100%" stopColor="#0b1a42" stopOpacity="0.34" />
        </radialGradient>
        <linearGradient id={`${uid}-wine`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#f22959" />
          <stop offset="52%" stopColor="#b0143d" />
          <stop offset="100%" stopColor="#6e0924" />
        </linearGradient>
        <linearGradient id={`${uid}-amber`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fff3ba" />
          <stop offset="55%" stopColor="#f7b736" />
          <stop offset="100%" stopColor="#c9770e" />
        </linearGradient>
        <linearGradient id={`${uid}-glass`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#fffbef" />
          <stop offset="100%" stopColor="#f7da8f" />
        </linearGradient>
      </defs>

      {/* Halo metálico fino fora do chumbo para recortar o arco no tema escuro. */}
      <path d={ARCH_PATH} fill="#0e1017" stroke="#dfc47e" strokeWidth="6" strokeLinejoin="round" />

      <g clipPath={`url(#${uid}-arch)`}>
        {/* Mosaico de vidro azul-safira luminoso no fundo do vitral. */}
        <polygon points="50,27 50,5 12,18 12,38" fill="#2c73eb" />
        <polygon points="50,27 50,5 88,18 88,38" fill="#215cc9" />
        <polygon points="50,27 12,38 12,67 34,58" fill="#1b4fb8" />
        <polygon points="50,27 88,38 88,67 66,58" fill="#153f99" />
        <polygon points="50,27 34,58 50,94 66,58" fill="#3282f6" />
        <polygon points="12,67 34,58 50,94 12,94" fill="#13337a" />
        <polygon points="88,67 66,58 50,94 88,94" fill="#0f2863" />

        {/* Peças de vidro âmbar no topo do arco irradiando do brinde. */}
        <polygon points="50,7 31,20 50,33 69,20" fill={`url(#${uid}-amber)`} />
        <polygon points="31,20 13,32 31,38 50,33" fill="#eb9f21" />
        <polygon points="69,20 87,32 69,38 50,33" fill="#d48617" />

        {/* Faixa inferior de borda em vidro vinho e âmbar. */}
        <polygon points="12,85 36,85 36,94 12,94" fill="#99143a" />
        <polygon points="36,85 64,85 64,94 36,94" fill="#e0921b" />
        <polygon points="64,85 88,85 88,94 64,94" fill="#99143a" />

        {/* Chumbo preto grosso entre as peças do mosaico de fundo. */}
        <g stroke="#0d0f15" strokeWidth="2.9" fill="none" strokeLinejoin="round">
          <path d="M50 7 V33 M31 20 L50 33 L69 20 M12 38 L50 27 L88 38" />
          <path d="M12 67 L34 58 L50 94 L66 58 L88 67 M12 85 H88" />
          <path d="M36 85 V94 M64 85 V94" />
        </g>

        {/* Luz atravessando o vidro colorido. */}
        <rect x="10" y="5" width="80" height="90" fill={`url(#${uid}-glow)`} />

        {/* Taça da esquerda inclinada para o brinde (base inteira dentro do arco). */}
        <g transform="rotate(17 39 51)">
          <path d="M31.8 60 L30.2 78.5 H22 L20 83 H43 L41 78.5 H35.2 L33.8 60 Z" fill={`url(#${uid}-amber)`} stroke="#0d0f15" strokeWidth="3.2" strokeLinejoin="round" />
          <path d="M20.5 31 H44.5 L43 49 C42.3 57 38.3 61.5 32.5 61.5 C26.7 61.5 22.7 57 22 49 Z" fill={`url(#${uid}-glass)`} stroke="#0d0f15" strokeWidth="3.4" strokeLinejoin="round" />
          <path d="M21.7 42 H43.3 L42.7 49 C42.1 56.5 38.1 61 32.5 61 C26.9 61 22.9 56.5 22.3 49 Z" fill={`url(#${uid}-wine)`} stroke="#0d0f15" strokeWidth="2.8" strokeLinejoin="round" />
          <path d="M32.5 42 L37.2 59.8" stroke="#0d0f15" strokeWidth="2.4" />
          <path d="M26 35.5 L26.7 47.5" stroke="#ffffff" strokeWidth="2.1" strokeLinecap="round" strokeOpacity="0.7" />
        </g>

        {/* Taça da direita inclinada para o brinde, encostando a borda na da esquerda. */}
        <g transform="rotate(-17 61 51)">
          <path d="M68.2 60 L69.8 78.5 H78 L80 83 H57 L59 78.5 H64.8 L66.2 60 Z" fill={`url(#${uid}-amber)`} stroke="#0d0f15" strokeWidth="3.2" strokeLinejoin="round" />
          <path d="M55.5 31 H79.5 L78 49 C77.3 57 73.3 61.5 67.5 61.5 C61.7 61.5 57.7 57 57 49 Z" fill={`url(#${uid}-glass)`} stroke="#0d0f15" strokeWidth="3.4" strokeLinejoin="round" />
          <path d="M56.7 42 H78.3 L77.7 49 C77.1 56.5 73.1 61 67.5 61 C61.9 61 57.9 56.5 57.3 49 Z" fill={`url(#${uid}-wine)`} stroke="#0d0f15" strokeWidth="2.8" strokeLinejoin="round" />
          <path d="M67.5 42 L62.8 59.8" stroke="#0d0f15" strokeWidth="2.4" />
          <path d="M74 35.5 L73.3 47.5" stroke="#ffffff" strokeWidth="2.1" strokeLinecap="round" strokeOpacity="0.6" />
        </g>

        {/* Estrela de brilho do brinde em vidro branco-dourado no topo. */}
        <path d={sparkPath(50, 20, 9.2, 0.25)} fill="#fff9db" stroke="#0d0f15" strokeWidth="2.6" strokeLinejoin="round" />
      </g>

      {/* Moldura grossa de chumbo preto fechando todo o arco do vitral. */}
      <path d={ARCH_PATH} fill="none" stroke="#0d0f15" strokeWidth="4" strokeLinejoin="round" />
    </svg>
  );
};

// ============================================================================
// 3. VIRADA — Estilo Art Déco
// Moldura octogonal dourada com fogos de artifício em leque dourado sobre
// preto, raios simétricos e linhas geométricas Art Déco.
// ============================================================================

const OCTAGON: readonly [number, number][] = [
  [30.5, 7.5], [69.5, 7.5], [92.5, 30.5], [92.5, 69.5],
  [69.5, 92.5], [30.5, 92.5], [7.5, 69.5], [7.5, 30.5],
];

const OCTAGON_INNER: readonly [number, number][] = [
  [33.3, 13.5], [66.7, 13.5], [86.5, 33.3], [86.5, 66.7],
  [66.7, 86.5], [33.3, 86.5], [13.5, 66.7], [13.5, 33.3],
];

const ViradaArt: Art = ({ size }) => {
  const uid = useUid();
  // 7 raios largos e bem espaçados do leque de fogos saindo de (50, 73).
  const ox = 50;
  const oy = 73;
  const rays: readonly [number, number, number][] = [
    [-72, 34, 3.6],
    [-48, 44, 4.0],
    [-24, 50, 4.2],
    [0, 52.5, 4.8],
    [24, 50, 4.2],
    [48, 44, 4.0],
    [72, 34, 3.6],
  ];

  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden>
      <defs>
        <linearGradient id={`${uid}-gold`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#fff5c2" />
          <stop offset="38%" stopColor="#edb93e" />
          <stop offset="72%" stopColor="#b57d14" />
          <stop offset="100%" stopColor="#f5d570" />
        </linearGradient>
        <linearGradient id={`${uid}-ray`} x1="0" y1="1" x2="0" y2="0">
          <stop offset="0%" stopColor="#b87e16" />
          <stop offset="52%" stopColor="#f5c84e" />
          <stop offset="100%" stopColor="#fff8cc" />
        </linearGradient>
        <radialGradient id={`${uid}-bg`} cx="50%" cy="66%" r="60%">
          <stop offset="0%" stopColor="#261d0c" />
          <stop offset="65%" stopColor="#0f1015" />
          <stop offset="100%" stopColor="#08090c" />
        </radialGradient>
      </defs>

      {/* Contorno escuro externo para recortar a moldura dourada em fundo claro. */}
      <polygon points={pts(OCTAGON)} fill={`url(#${uid}-bg)`} stroke="#141008" strokeWidth="6.4" strokeLinejoin="miter" />
      {/* Moldura octogonal dourada Art Déco. */}
      <polygon points={pts(OCTAGON)} fill={`url(#${uid}-bg)`} stroke={`url(#${uid}-gold)`} strokeWidth="3.8" strokeLinejoin="miter" />
      {/* Filete octogonal interno dourado. */}
      <polygon points={pts(OCTAGON_INNER)} fill="none" stroke={`url(#${uid}-gold)`} strokeWidth="1.5" strokeOpacity="0.88" />

      {/* Arcos geométricos concêntricos ligando o leque de fogos. */}
      <path d="M23 64 A29 29 0 0 1 77 64" fill="none" stroke={`url(#${uid}-gold)`} strokeWidth="2.4" strokeOpacity="0.9" />
      <path d="M17.5 55 A37.5 37.5 0 0 1 82.5 55" fill="none" stroke={`url(#${uid}-gold)`} strokeWidth="1.6" strokeOpacity="0.65" />

      {/* 7 raios geométricos simétricos do leque de fogos de artifício. */}
      {rays.map(([deg, len, w], i) => {
        const rad = ((deg - 90) * Math.PI) / 180;
        const tx = ox + Math.cos(rad) * len;
        const ty = oy + Math.sin(rad) * len;
        const px = -Math.sin(rad) * (w * 0.55);
        const py = Math.cos(rad) * (w * 0.55);
        const bx = ox + Math.cos(rad) * 9;
        const by = oy + Math.sin(rad) * 9;
        const tipX = ox + Math.cos(rad) * (len - 5);
        const tipY = oy + Math.sin(rad) * (len - 5);
        return (
          <g key={i}>
            <polygon
              points={`${bx - px * 0.4},${by - py * 0.4} ${tipX - px},${tipY - py} ${tx},${ty} ${tipX + px},${tipY + py} ${bx + px * 0.4},${by + py * 0.4}`}
              fill={`url(#${uid}-ray)`}
            />
            <path d={sparkPath(tx, ty, i === 3 ? 6.2 : i % 2 === 1 ? 4.4 : 3.5, 0.27)} fill="#fff9d9" />
          </g>
        );
      })}

      {/* Fagulhas geométricas de estouro entre os raios do leque. */}
      {([
        [37.5, 22], [62.5, 22], [23.5, 36.5], [76.5, 36.5],
      ] as const).map(([x, y], i) => (
        <polygon key={i} points={`${x},${y - 3.6} ${x + 2.6},${y} ${x},${y + 3.6} ${x - 2.6},${y}`} fill="#ffea8f" />
      ))}

      {/* Chevron Art Déco limpo e núcleo losangular na base do leque. */}
      <path d="M29 76.5 L50 84.5 L71 76.5" fill="none" stroke={`url(#${uid}-gold)`} strokeWidth="2.8" strokeLinecap="square" />
      <polygon points="50,65 58,73 50,81 42,73" fill={`url(#${uid}-gold)`} stroke="#0c0d12" strokeWidth="2" />
      <polygon points="50,69.2 53.8,73 50,76.8 46.2,73" fill="#fff9db" />
    </svg>
  );
};

// ============================================================================
// 4. VIRADA NA CALL — Estilo relógio de plaquinhas (flip clock) retrô
// Relógio retrô de virar mostrando 00:00, com dobra central em cada plaquinha,
// sombra da aba e brilho festivo de meia-noite no topo.
// ============================================================================

const FLIP_X = [12.5, 30, 53.5, 71] as const;

const ViradaCallArt: Art = ({ size }) => {
  const uid = useUid();

  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden>
      <defs>
        <radialGradient id={`${uid}-party`} cx="50%" cy="22%" r="42%">
          <stop offset="0%" stopColor="#ffe566" stopOpacity="0.6" />
          <stop offset="50%" stopColor="#ff7ac0" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#ffe566" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${uid}-case`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fbf4e4" />
          <stop offset="55%" stopColor="#e5d5b6" />
          <stop offset="100%" stopColor="#bfa985" />
        </linearGradient>
        <linearGradient id={`${uid}-top`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#353b4d" />
          <stop offset="100%" stopColor="#212533" />
        </linearGradient>
        <linearGradient id={`${uid}-bot`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#141720" />
          <stop offset="28%" stopColor="#1e222e" />
          <stop offset="100%" stopColor="#161922" />
        </linearGradient>
        <linearGradient id={`${uid}-fold`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#000000" stopOpacity="0.62" />
          <stop offset="100%" stopColor="#000000" stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* Halo luminoso festivo atrás das estrelinhas no topo do relógio. */}
      <ellipse cx="50" cy="21" rx="38" ry="15" fill={`url(#${uid}-party)`} />

      {/* Estrelinhas e raios de festa estourando na virada. */}
      <g stroke="#171922" strokeWidth="2.4" strokeLinejoin="round">
        <path d={sparkPath(50, 14.5, 8.6, 0.25)} fill="#ffe04d" />
        <path d={sparkPath(22, 16, 6.4, 0.25)} fill="#46e8ff" />
        <path d={sparkPath(78.5, 15.5, 6.8, 0.25)} fill="#ff66ad" />
      </g>
      {/* Traços e bolinhas de festa com contorno escuro para aparecer no fundo claro. */}
      <g strokeLinecap="round">
        <line x1="34.5" y1="12.5" x2="38.5" y2="18.5" stroke="#171922" strokeWidth="5.2" />
        <line x1="34.5" y1="12.5" x2="38.5" y2="18.5" stroke="#ffe04d" strokeWidth="2.6" />
        <line x1="65.5" y1="12.5" x2="61.5" y2="18.5" stroke="#171922" strokeWidth="5.2" />
        <line x1="65.5" y1="12.5" x2="61.5" y2="18.5" stroke="#46e8ff" strokeWidth="2.6" />
        <circle cx="11.5" cy="21.5" r="2.6" fill="#ff66ad" stroke="#171922" strokeWidth="1.8" />
        <circle cx="88.5" cy="21.5" r="2.6" fill="#ffe04d" stroke="#171922" strokeWidth="1.8" />
      </g>

      {/* Sombra projetada no chão abaixo do relógio. */}
      <ellipse cx="50" cy="91.5" rx="38" ry="3.4" fill="#000000" fillOpacity="0.28" />

      {/* Pés retrô do relógio. */}
      <rect x="16" y="81" width="13" height="9.5" rx="3" fill="#2c303d" stroke="#151720" strokeWidth="2.8" />
      <rect x="71" y="81" width="13" height="9.5" rx="3" fill="#2c303d" stroke="#151720" strokeWidth="2.8" />

      {/* Carcaça retrô em creme vintage com chanfro luminoso e contorno escuro. */}
      <rect x="6" y="27" width="88" height="57" rx="11" fill={`url(#${uid}-case)`} stroke="#151720" strokeWidth="3.4" />
      <path d="M16 30.5 H84" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeOpacity="0.8" />

      {/* Janela interna escura que abriga as 4 plaquinhas. */}
      <rect x="9.5" y="32.5" width="81" height="46" rx="6" fill="#0d0f15" stroke="#5c5344" strokeWidth="1.6" />

      {/* 4 plaquinhas de virar mostrando 00:00. */}
      {FLIP_X.map((tx, idx) => (
        <g key={idx}>
          {/* Pilha de abas embaixo de cada plaquinha. */}
          <rect x={tx + 0.6} y="73.5" width="15.3" height="3.2" rx="1.2" fill="#3a4052" />
          {/* Metade superior da plaquinha. */}
          <rect x={tx} y="35.5" width="16.5" height="19.2" rx="2.6" fill={`url(#${uid}-top)`} />
          {/* Metade inferior da plaquinha. */}
          <rect x={tx} y="56.3" width="16.5" height="19.2" rx="2.6" fill={`url(#${uid}-bot)`} />

          {/* Dígito 0 geométrico desenhado em vetor (nítido em 24 px, sem depender de fonte). */}
          <rect x={tx + 3.4} y="41" width="9.7" height="29" rx="4.5" fill="none" stroke="#fffef7" strokeWidth="3.3" />

          {/* Sombra da dobra superior projetada sobre a metade inferior da plaquinha. */}
          <rect x={tx} y="56.3" width="16.5" height="7.6" fill={`url(#${uid}-fold)`} />

          {/* Dobra/vinco central cortando a plaquinha e o dígito ao meio + fio de luz na borda. */}
          <rect x={tx - 0.3} y="54.2" width="17.1" height="2.4" fill="#07080c" />
          <line x1={tx + 0.8} y1="56.8" x2={tx + 15.7} y2="56.8" stroke="#4d556b" strokeWidth="0.9" strokeOpacity="0.7" />

          {/* Pinos metálicos laterais da dobradiça. */}
          <rect x={tx - 0.6} y="53.3" width="1.7" height="4.4" rx="0.6" fill="#9aa4b8" />
          <rect x={tx + 15.4} y="53.3" width="1.7" height="4.4" rx="0.6" fill="#9aa4b8" />
        </g>
      ))}

      {/* Dois-pontos dourados no centro do 00:00. */}
      <circle cx="50" cy="49" r="2.4" fill="#ffe04d" />
      <circle cx="50" cy="62" r="2.4" fill="#ffe04d" />
    </svg>
  );
};

// ============================================================================
// 5. CARNAVAL — Estilo Memphis anos 80
// Máscara de carnaval em cores chapadas (rosa, amarelo e turquesa) com contorno
// preto, sombra deslocada, formas geométricas, rabiscos, confetes e zigue-zagues.
// ============================================================================

const MASK_PATH =
  'M50 32 C64 32 76 23 93 27 C91 46 87 60 76 69 C67 76 57 71 50 63 C43 71 33 76 24 69 C13 60 9 46 7 27 C24 23 36 32 50 32 Z';

const CarnavalArt: Art = ({ size }) => {
  const uid = useUid();

  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden>
      <defs>
        <clipPath id={`${uid}-mask`}>
          <path d={MASK_PATH} />
        </clipPath>
      </defs>

      {/* Enfeites geométricos Memphis no topo: triângulo turquesa, círculo rosa e zigue-zague amarelo. */}
      <polygon points="21,8 37,27 12,26" fill="#22ece0" stroke="#141418" strokeWidth="3.2" strokeLinejoin="round" />
      <circle cx="77" cy="18" r="10.2" fill="#f53293" stroke="#141418" strokeWidth="3.2" />
      <circle cx="74" cy="15" r="2.4" fill="#ffffff" />
      <circle cx="81" cy="18.5" r="2" fill="#ffffff" />
      <path d="M46 7.8 L55 14 L44 20.8 L54 27.5 L48 33" fill="none" stroke="#141418" strokeWidth="6.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M46 7.8 L55 14 L44 20.8 L54 27.5 L48 33" fill="none" stroke="#ffe12e" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />

      {/* Rabisco ondulado turquesa, confete rosa e triângulo amarelo na base. */}
      <path d="M11 86 Q18.5 78 26 86 T41 86" fill="none" stroke="#141418" strokeWidth="6.4" strokeLinecap="round" />
      <path d="M11 86 Q18.5 78 26 86 T41 86" fill="none" stroke="#22ece0" strokeWidth="3.2" strokeLinecap="round" />
      <polygon points="73,76 90,85 71,92" fill="#ffe12e" stroke="#141418" strokeWidth="3.2" strokeLinejoin="round" />
      <rect x="49" y="80" width="12" height="6.2" rx="1.6" transform="rotate(-16 55 83)" fill="#f53293" stroke="#141418" strokeWidth="2.8" />
      <circle cx="9.5" cy="71" r="3.6" fill="#ffe12e" stroke="#141418" strokeWidth="2.6" />
      <circle cx="90.5" cy="69" r="3.6" fill="#22ece0" stroke="#141418" strokeWidth="2.6" />

      {/* Sombra preta chapada deslocada atrás da máscara (clássico anos 80). */}
      <path d={MASK_PATH} transform="translate(2.8 3.8)" fill="#141418" />

      {/* Máscara principal bem grande com blocos chapados (rosa, turquesa, amarelo) e padrões Memphis. */}
      <g clipPath={`url(#${uid}-mask)`}>
        <rect x="4" y="20" width="92" height="58" fill="#f53293" />
        {/* Bloco diagonal turquesa na asa direita. */}
        <polygon points="52,20 96,20 96,78 44,78" fill="#22ece0" />
        {/* Faixa amarela e listra branca gráfica no canto superior esquerdo. */}
        <polygon points="4,20 29,20 14,44 4,44" fill="#ffe12e" />
        <polygon points="29,20 35,20 20,44 14,44" fill="#ffffff" />
        {/* Zigue-zague preto decorando a asa turquesa. */}
        <path d="M78 28 L87 34.5 L79 41 L88 47.5 L80 54" fill="none" stroke="#141418" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
        {/* Bolinhas pretas Memphis na asa rosa. */}
        <g fill="#141418">
          <circle cx="16" cy="54" r="2.5" />
          <circle cx="24" cy="64" r="2.5" />
          <circle cx="39" cy="64" r="2.2" />
        </g>
        {/* Losango amarelo central na testa e ponte do nariz. */}
        <polygon points="50,30 61,47 50,65 39,47" fill="#ffe12e" stroke="#141418" strokeWidth="3" strokeLinejoin="round" />
        <circle cx="50" cy="47" r="2.8" fill="#f53293" stroke="#141418" strokeWidth="1.9" />
      </g>

      {/* Contorno preto grosso da máscara. */}
      <path d={MASK_PATH} fill="none" stroke="#141418" strokeWidth="3.6" strokeLinejoin="round" />

      {/* Recortes dos olhos maiores com aro amarelo vivo e abertura preta nítida. */}
      <g transform="rotate(-10 30.5 47.5)">
        <ellipse cx="30.5" cy="47.5" rx="11.2" ry="7.1" fill="#141418" stroke="#ffe12e" strokeWidth="3.4" />
        <ellipse cx="30.5" cy="47.5" rx="12.7" ry="8.5" fill="none" stroke="#141418" strokeWidth="2.1" />
        <path d="M24.5 45.2 Q30.5 42.3 36.5 45.2" fill="none" stroke="#ffffff" strokeWidth="2.1" strokeLinecap="round" />
      </g>
      <g transform="rotate(10 69.5 47.5)">
        <ellipse cx="69.5" cy="47.5" rx="11.2" ry="7.1" fill="#141418" stroke="#ffe12e" strokeWidth="3.4" />
        <ellipse cx="69.5" cy="47.5" rx="12.7" ry="8.5" fill="none" stroke="#141418" strokeWidth="2.1" />
        <path d="M63.5 45.2 Q69.5 42.3 75.5 45.2" fill="none" stroke="#ffffff" strokeWidth="2.1" strokeLinecap="round" />
      </g>
    </svg>
  );
};

// ============================================================================
// 6. PÁSCOA — Estilo arte popular
// Ovo pintado à mão com faixas curvas de ornamentos tradicionais
// (flores, ondas e pontos) em cores vivas.
// ============================================================================

const EGG_PATH =
  'M50 6.5 C72.5 6.5 87 32.5 87 57 C87 79.5 72.5 93.5 50 93.5 C27.5 93.5 13 79.5 13 57 C13 32.5 27.5 6.5 50 6.5 Z';

const PascoaArt: Art = ({ size }) => {
  const uid = useUid();
  // Pétalas da flor popular central (8 pétalas radiais).
  const petals = [0, 45, 90, 135, 180, 225, 270, 315];

  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden>
      <defs>
        <clipPath id={`${uid}-egg`}>
          <path d={EGG_PATH} />
        </clipPath>
        <linearGradient id={`${uid}-shade`} x1="0" y1="0" x2="1" y2="0.2">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.18" />
          <stop offset="45%" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="100%" stopColor="#1e081a" stopOpacity="0.25" />
        </linearGradient>
      </defs>

      {/* Base do ovo com contorno escuro bem definido. */}
      <path d={EGG_PATH} fill="#e63541" stroke="#251120" strokeWidth="3.8" />

      <g clipPath={`url(#${uid}-egg)`}>
        {/* Faixa 1 (topo): vermelho vivo com roseta dourada e pontos creme. */}
        <path d="M10 5 H90 V24 Q50 28 10 24 Z" fill="#e63541" />
        {[38, 44, 50, 56, 62].map((x, i) => (
          <ellipse
            key={x}
            cx={x}
            cy={12.8 + Math.abs(i - 2) * 1.4}
            rx="2.5"
            ry="4.5"
            transform={`rotate(${(i - 2) * 20} ${x} 13)`}
            fill="#ffc726"
          />
        ))}
        {[29, 37.5, 46, 54, 62.5, 71].map((x, i) => (
          <circle key={x} cx={x} cy={20.5 + (i === 2 || i === 3 ? 1.4 : i === 1 || i === 4 ? 0.8 : 0)} r="2" fill="#fff6e0" />
        ))}

        {/* Faixa 2 (ondas): azul-turquesa curva com onda tradicional creme e bolinhas. */}
        <path d="M10 24 Q50 28 90 24 V38 Q50 42 10 38 Z" fill="#1292bd" />
        <path d="M10 24 Q50 28 90 24 M10 38 Q50 42 90 38" fill="none" stroke="#ffc726" strokeWidth="2.8" />
        <path
          d="M11 32 Q18.5 26.2 26 32.5 T41 33.4 T56 33.4 T71 32.5 T86 31.8"
          fill="none"
          stroke="#fff7e3"
          strokeWidth="3.1"
          strokeLinecap="round"
        />
        {[19, 34, 49.5, 65, 80].map((x, i) => (
          <circle key={x} cx={x} cy={i % 2 === 0 ? 35.4 : 30.2} r="2.1" fill={i % 2 === 0 ? '#ffc726' : '#ff6b8b'} />
        ))}

        {/* Faixa 3 (central — flores): ameixa vibrante com flor popular central e folhas verdes. */}
        <path d="M10 38 Q50 42 90 38 V66 Q50 70 10 66 Z" fill="#4e1961" />
        <path d="M10 39 Q50 43 90 39 M10 65.5 Q50 69.5 90 65.5" fill="none" stroke="#251120" strokeWidth="1.9" />

        {/* Folhas populares em verde-esmeralda ligando as flores. */}
        <g fill="#2bb362" stroke="#251120" strokeWidth="1.4">
          <ellipse cx="32.5" cy="47.5" rx="5.8" ry="2.8" transform="rotate(-24 32.5 47.5)" />
          <ellipse cx="32.5" cy="58.5" rx="5.8" ry="2.8" transform="rotate(24 32.5 58.5)" />
          <ellipse cx="67.5" cy="47.5" rx="5.8" ry="2.8" transform="rotate(24 67.5 47.5)" />
          <ellipse cx="67.5" cy="58.5" rx="5.8" ry="2.8" transform="rotate(-24 67.5 58.5)" />
        </g>

        {/* Flores laterais rosa-coral saindo das bordas do ovo (mantém a cintura luminosa no fundo escuro). */}
        {([17.5, 82.5] as const).map((fx) => (
          <g key={fx}>
            {[0, 60, 120, 180, 240, 300].map((deg) => (
              <ellipse
                key={deg}
                cx={fx}
                cy="46"
                rx="3.1"
                ry="5.3"
                transform={`rotate(${deg} ${fx} 53)`}
                fill="#ff6e91"
              />
            ))}
            <circle cx={fx} cy="53" r="3.6" fill="#ffc726" />
          </g>
        ))}

        {/* Flor popular principal no centro em amarelo-ouro, creme e miolo vermelho. */}
        <g>
          {petals.map((deg) => (
            <ellipse
              key={deg}
              cx="50"
              cy="44.2"
              rx="3.5"
              ry="6.8"
              transform={`rotate(${deg} 50 53)`}
              fill={deg % 90 === 0 ? '#ffc726' : '#fff6de'}
              stroke="#251120"
              strokeWidth="1.1"
            />
          ))}
          <circle cx="50" cy="53" r="5" fill="#e63541" stroke="#251120" strokeWidth="1.3" />
          <circle cx="50" cy="53" r="2.2" fill="#fff6e0" />
        </g>

        {/* Faixa 4 (inferior — ondas e pontos): amarelo-ouro curvo com onda vermelha e pontos verdes. */}
        <path d="M10 66 Q50 70 90 66 V80 Q50 84 10 80 Z" fill="#faba16" />
        <path d="M10 66 Q50 70 90 66 M10 80 Q50 84 90 80" fill="none" stroke="#251120" strokeWidth="2.2" />
        <path
          d="M13 76 L20.5 70.5 L28 76.5 L35.5 71 L43 77 L50.5 71.5 L58 77 L65.5 71 L73 76.5 L80.5 70.5 L88 76"
          fill="none"
          stroke="#e63541"
          strokeWidth="3.1"
          strokeLinejoin="round"
        />
        {[20.5, 35.5, 50.5, 65.5, 80.5].map((x, i) => (
          <circle key={x} cx={x} cy={i === 2 ? 77.6 : i === 1 || i === 3 ? 77 : 76} r="2.2" fill="#158f4a" />
        ))}

        {/* Faixa 5 (base): vermelho vivo com pétalas creme e turquesa. */}
        <path d="M10 80 Q50 84 90 80 V96 H10 Z" fill="#e63541" />
        {[34, 42, 50, 58, 66].map((x, i) => (
          <ellipse
            key={x}
            cx={x}
            cy={87.5 - Math.abs(i - 2) * 1.1}
            rx="3"
            ry="5"
            fill={i % 2 === 0 ? '#fff6e0' : '#26c9e0'}
          />
        ))}

        {/* Sombreamento suave de volume e brilho de guache. */}
        <rect x="10" y="5" width="80" height="90" fill={`url(#${uid}-shade)`} />
        <path d="M25.5 25 Q20 38 21 51" fill="none" stroke="#ffffff" strokeWidth="3.2" strokeLinecap="round" strokeOpacity="0.34" />
      </g>

      {/* Contorno externo final fechando perfeitamente a silhueta do ovo. */}
      <path d={EGG_PATH} fill="none" stroke="#251120" strokeWidth="3.6" />
    </svg>
  );
};

// ============================================================================
// 7. DIA DO ORGULHO NERD — Estilo Low Poly
// Dado de 20 faces (D20) em triângulos facetados com sombreado plano por face,
// em tons de azul e ciano, com o 20 angular na face frontal.
// ============================================================================

const D20_O: readonly [number, number][] = [
  [50, 7.5],
  [86.8, 28.8],
  [86.8, 71.2],
  [50, 92.5],
  [13.2, 71.2],
  [13.2, 28.8],
];

const D20_I: readonly [number, number][] = [
  [50, 24.4],
  [72.2, 62.8],
  [27.8, 62.8],
];

/** 10 faces visíveis do icosaedro (D20), cada uma com seu tom próprio de ciano/azul. */
const D20_FACES: readonly { v: readonly [number, number][]; fill: string }[] = [
  { v: [D20_I[0], D20_O[5], D20_O[0]], fill: '#affaff' }, // borda superior esquerda (luz direta)
  { v: [D20_I[0], D20_O[0], D20_O[1]], fill: '#6ae8ff' }, // borda superior direita
  { v: [D20_I[2], D20_O[5], D20_I[0]], fill: '#38d3fa' }, // face superior esquerda
  { v: [D20_I[2], D20_O[4], D20_O[5]], fill: '#22b5ee' }, // borda lateral esquerda
  { v: [D20_I[0], D20_I[1], D20_I[2]], fill: '#1594e8' }, // face frontal principal
  { v: [D20_I[0], D20_O[1], D20_I[1]], fill: '#1373d1' }, // face superior direita
  { v: [D20_I[2], D20_O[3], D20_O[4]], fill: '#125ec0' }, // borda inferior esquerda
  { v: [D20_I[1], D20_O[3], D20_I[2]], fill: '#104ba6' }, // face inferior
  { v: [D20_I[1], D20_O[1], D20_O[2]], fill: '#0f3e91' }, // borda lateral direita
  { v: [D20_I[1], D20_O[2], D20_O[3]], fill: '#0d3175' }, // borda inferior direita (sombra)
];

/** Número 20 geométrico angular (facetado no mesmo estilo low poly do dado). */
const D20_NUM_2 = 'M39.5 46.2 L42 43.6 H46.8 L48.3 45.4 V48.2 L39.8 54.4 V56.8 H48.5';
const D20_NUM_0 = 'M53.8 43.6 H58 L60.3 45.9 V54.5 L58 56.8 H53.8 L51.5 54.5 V45.9 Z';

const OrgulhoNerdArt: Art = ({ size }) => {
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden>
      {/* Contorno externo escuro garantindo recorte nítido no tema claro. */}
      <polygon points={pts(D20_O)} fill="#08204d" stroke="#07183b" strokeWidth="6" strokeLinejoin="round" />

      {/* 10 triângulos facetados do D20 com sombreado plano por face. */}
      {D20_FACES.map((face, i) => (
        <polygon
          key={i}
          points={pts(face.v)}
          fill={face.fill}
          stroke="#072152"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
      ))}

      {/* Arestas especulares claras nos vincos iluminados pelo topo esquerdo. */}
      <g stroke="#e6feff" strokeWidth="1.7" strokeLinecap="round" strokeOpacity="0.9">
        <line x1={D20_O[0][0]} y1={D20_O[0][1] + 1.5} x2={D20_I[0][0]} y2={D20_I[0][1]} />
        <line x1={D20_O[5][0] + 1.5} y1={D20_O[5][1] + 0.5} x2={D20_I[0][0]} y2={D20_I[0][1]} />
        <line x1={D20_I[0][0]} y1={D20_I[0][1]} x2={D20_I[2][0]} y2={D20_I[2][1]} />
      </g>

      {/* Reflexo ciano na quina inferior direita para destacar o polígono no tema escuro. */}
      <polyline
        points={`${D20_O[1][0]},${D20_O[1][1]} ${D20_O[2][0]},${D20_O[2][1]} ${D20_O[3][0]},${D20_O[3][1]}`}
        fill="none"
        stroke="#62e3ff"
        strokeWidth="2.1"
        strokeOpacity="0.72"
        strokeLinejoin="round"
      />

      {/* Número 20 geométrico angular na face central (sombra + traço branco-ciano). */}
      <g transform="translate(1 1.2)" fill="none" stroke="#072154" strokeWidth="3.3" strokeLinecap="round" strokeLinejoin="round" strokeOpacity="0.55">
        <path d={D20_NUM_2} />
        <path d={D20_NUM_0} />
      </g>
      <g fill="none" stroke="#f0fdff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <path d={D20_NUM_2} />
        <path d={D20_NUM_0} />
      </g>

      {/* Contorno externo final do hexágono do D20. */}
      <polygon points={pts(D20_O)} fill="none" stroke="#07183b" strokeWidth="3" strokeLinejoin="round" />
    </svg>
  );
};

export const EVENT_ART_A: Record<string, Art> = {
  natal: NatalArt,
  ceia: CeiaArt,
  virada: ViradaArt,
  'virada-call': ViradaCallArt,
  carnaval: CarnavalArt,
  pascoa: PascoaArt,
  'orgulho-nerd': OrgulhoNerdArt,
};
