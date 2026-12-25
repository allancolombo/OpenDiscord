/**
 * Arte das 6 insígnias especiais do Concord, cada uma num estilo artístico próprio:
 * beta (planta técnica), honor (heráldica com hachuras), star (aquarela), turbo (synthwave anos 80),
 * dev (terminal CRT) e creator (glitch de editor de desenho, em CreatorArt.tsx).
 */
import { CreatorArt } from './CreatorArt';
import { useUid, type Art } from './kit';

/** Estrela regular de N pontas para compor a estrela cadente. */
function starPath(cx: number, cy: number, outerR: number, innerR: number, points = 5, rotDeg = -90): string {
  const step = Math.PI / points;
  const start = (rotDeg * Math.PI) / 180;
  const coords: string[] = [];
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = start + i * step;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    coords.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  return `${coords.join(' ')}Z`;
}

/** Brilho fino de quatro pontas. */
function sparkPath(x: number, y: number, s: number): string {
  return `M${x} ${y - s}Q${x} ${y} ${x + s} ${y}Q${x} ${y} ${x} ${y + s}Q${x} ${y} ${x - s} ${y}Q${x} ${y} ${x} ${y - s}Z`;
}

const BETA_SHEET = 'M11 7 H72 L89 24 V93 H11 Z';
const BETA_FIELD = 'M14.5 10.5 H70.5 L85.5 25.5 V89.5 H14.5 Z';
const BETA_FLASK = 'M38.5 19 H49.5 V33 L65.5 63.5 Q67.5 69.5 61.5 69.5 H26.5 Q20.5 69.5 22.5 63.5 L38.5 33 Z';

/** Pioneiro do Beta: folha de planta técnica azul com grade, frasco Erlenmeyer, cotas e carimbo. */
const BetaArt: Art = ({ size }) => {
  const id = useUid();
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden>
      <defs>
        <linearGradient id={`${id}-bg`} x1="0" y1="0" x2="0.85" y2="1">
          <stop offset="0" stopColor="#1b5fb3" />
          <stop offset="0.58" stopColor="#104386" />
          <stop offset="1" stopColor="#092857" />
        </linearGradient>
        <linearGradient id={`${id}-fold`} x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#b5d8ff" />
        </linearGradient>
        <linearGradient id={`${id}-liq`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#80e6ff" stopOpacity="0.76" />
          <stop offset="1" stopColor="#2692e6" stopOpacity="0.86" />
        </linearGradient>
        <pattern id={`${id}-grid`} width="6" height="6" patternUnits="userSpaceOnUse">
          <path d="M6 0 H0 V6" fill="none" stroke="#9cd0ff" strokeOpacity="0.24" strokeWidth="0.65" />
        </pattern>
        <pattern id={`${id}-grid-lg`} width="18" height="18" patternUnits="userSpaceOnUse">
          <path d="M18 0 H0 V18" fill="none" stroke="#c8e6ff" strokeOpacity="0.36" strokeWidth="0.9" />
        </pattern>
        <pattern id={`${id}-hatch`} width="4.8" height="4.8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="4.8" stroke="#e6f7ff" strokeOpacity="0.48" strokeWidth="1" />
        </pattern>
        <clipPath id={`${id}-field`}>
          <path d={BETA_FIELD} />
        </clipPath>
        <clipPath id={`${id}-flask`}>
          <path d={BETA_FLASK} />
        </clipPath>
      </defs>

      {/* Folha da planta com contorno escuro externo e margem clara de papel. */}
      <path d={BETA_SHEET} fill="#e8f4ff" stroke="#081b38" strokeWidth="4" strokeLinejoin="round" />

      {/* Campo azul-planta com grade técnica fina e moldura interna. */}
      <g clipPath={`url(#${id}-field)`}>
        <rect x="14" y="10" width="72" height="80" fill={`url(#${id}-bg)`} />
        <rect x="14" y="10" width="72" height="80" fill={`url(#${id}-grid)`} />
        <rect x="14" y="10" width="72" height="80" fill={`url(#${id}-grid-lg)`} />
        <path
          d="M17 13 H69.5 L83 26.5 V87 H17 Z"
          fill="none"
          stroke="#d4ecff"
          strokeOpacity="0.65"
          strokeWidth="0.9"
        />
        {/* Eixo de construção vertical do frasco. */}
        <line
          x1="44"
          y1="14"
          x2="44"
          y2="75"
          stroke="#a8d8ff"
          strokeOpacity="0.52"
          strokeWidth="0.9"
          strokeDasharray="4 2 1 2"
        />
        {/* Sombra da orelha dobrada no canto superior direito. */}
        <path d="M70.5 10.5 V27.5 L85.5 25.5 Z" fill="#061938" fillOpacity="0.48" />
      </g>

      {/* Orelha dobrada da folha. */}
      <path d="M72 7 V24 H89 Z" fill={`url(#${id}-fold)`} stroke="#081b38" strokeWidth="2.2" strokeLinejoin="round" />

      {/* Linhas de cota com setinhas (altura à esquerda e largura da base embaixo). */}
      <g stroke="#d6f0ff" strokeWidth="1.2" fill="#ebf7ff">
        <path d="M16.2 19 H34 M16.2 69.5 H22" strokeOpacity="0.72" strokeWidth="0.9" fill="none" />
        <line x1="18.6" y1="22.5" x2="18.6" y2="41.5" fill="none" />
        <line x1="18.6" y1="47.5" x2="18.6" y2="66" fill="none" />
        <line x1="17.2" y1="44.5" x2="20" y2="44.5" strokeWidth="1" fill="none" />
        <path d="M18.6 19 L16.2 24.2 H21 Z" stroke="none" />
        <path d="M18.6 69.5 L16.2 64.3 H21 Z" stroke="none" />

        <path d="M22 71.5 V83 M66 71.5 V83" strokeOpacity="0.72" strokeWidth="0.9" fill="none" />
        <line x1="25.5" y1="80" x2="40" y2="80" fill="none" />
        <line x1="48" y1="80" x2="62.5" y2="80" fill="none" />
        <line x1="42" y1="80" x2="46" y2="80" strokeWidth="1.4" strokeOpacity="0.85" fill="none" />
        <path d="M22 80 L27.2 77.6 V82.4 Z" stroke="none" />
        <path d="M66 80 L60.8 77.6 V82.4 Z" stroke="none" />
      </g>

      {/* Frasco Erlenmeyer em desenho técnico branco, com líquido hachurado e bolhas. */}
      <path d={BETA_FLASK} fill="#4eb2ff" fillOpacity="0.22" />
      <g clipPath={`url(#${id}-flask)`}>
        <rect x="19" y="49.5" width="50" height="22" fill={`url(#${id}-liq)`} />
        <rect x="19" y="49.5" width="50" height="22" fill={`url(#${id}-hatch)`} />
        <line x1="27" y1="49.5" x2="61" y2="49.5" stroke="#ffffff" strokeWidth="2.4" />
        <circle cx="39" cy="60" r="3.1" fill="none" stroke="#ffffff" strokeWidth="1.9" />
        <circle cx="50" cy="56" r="2.2" fill="none" stroke="#ffffff" strokeWidth="1.6" />
        <circle cx="45" cy="43" r="2.1" fill="none" stroke="#dcf2ff" strokeWidth="1.5" />
      </g>
      <path d={BETA_FLASK} fill="none" stroke="#ffffff" strokeWidth="3.9" strokeLinejoin="round" />
      {/* Boca do frasco e marcas de medição na lateral. */}
      <line x1="35.5" y1="19" x2="52.5" y2="19" stroke="#ffffff" strokeWidth="4" strokeLinecap="round" />
      <g stroke="#dcf2ff" strokeWidth="1.5" strokeLinecap="round">
        <line x1="52.5" y1="44" x2="56.5" y2="44" />
        <line x1="55.5" y1="50" x2="59.5" y2="50" />
        <line x1="58.5" y1="56" x2="62.5" y2="56" />
      </g>

      {/* Carimbo redondo de aprovação no canto inferior direito. */}
      <g transform="translate(80.5 79) rotate(-14)">
        <circle r="10.2" fill="#0b2857" fillOpacity="0.94" stroke="#ff7a66" strokeWidth="1.9" />
        <circle r="7.4" fill="none" stroke="#ff8f7d" strokeWidth="0.9" strokeDasharray="2.1 1.2" />
        {/* Letra beta desenhada em traço vetorial centralizado no carimbo. */}
        <path
          d="M-2.2 4.6 V-3 C-2.2 -5 1.8 -5 1.8 -2.6 C1.8 -1.1 0.5 -0.4 -0.7 -0.3 C1.2 -0.2 2.7 0.7 2.7 2.3 C2.7 4.2 -0.6 4.4 -2.2 3.1"
          fill="none"
          stroke="#ffa394"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="-5.2" cy="0" r="0.8" fill="#ffa394" />
        <circle cx="5.2" cy="0" r="0.8" fill="#ffa394" />
      </g>
    </svg>
  );
};

const HONOR_SHIELD = 'M24 23 Q50 20 76 23 V48 C76 64 64 73.5 50 78.5 C36 73.5 24 64 24 48 Z';
const HONOR_FIELD = 'M30 28 Q50 25.6 70 28 V47.5 C70 60 59.8 67.8 50 72.2 C40.2 67.8 30 60 30 47.5 Z';
const HONOR_INK = '#220c06';

/** Pares de folhas de louro acompanhando suavemente o arco para cima (lado esquerdo; espelhado na direita). */
const LAUREL_LEAVES: [number, number, number][] = [
  [22.5, 27.5, 22],
  [16, 33.5, -18],
  [19.5, 38.5, 16],
  [12.5, 44.5, -24],
  [17.5, 49.5, 12],
  [12, 56, -34],
  [18, 60.5, -2],
  [15.5, 67, -48],
  [22.5, 70.5, -16],
];

/** Honraria: brasão heráldico em ouro e vermelho com hachuras de gravura, louros, coroa e fita. */
const HonorArt: Art = ({ size }) => {
  const id = useUid();
  const laurelBranch = (
    <g>
      <path d="M23 26 Q9 49 28 77" fill="none" stroke={HONOR_INK} strokeWidth="4" strokeLinecap="round" />
      <path d="M23 26 Q9 49 28 77" fill="none" stroke={`url(#${id}-gold)`} strokeWidth="2" strokeLinecap="round" />
      {LAUREL_LEAVES.map(([x, y, deg], idx) => (
        <g key={idx} transform={`translate(${x} ${y}) rotate(${deg})`}>
          <path
            d="M0 -6.4 C3.6 -3.4 3.6 3.4 0 6.4 C-3.6 3.4 -3.6 -3.4 0 -6.4 Z"
            fill={`url(#${id}-gold)`}
            stroke={HONOR_INK}
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <line x1="0" y1="-3.6" x2="0" y2="3.8" stroke="#854d08" strokeWidth="0.9" />
        </g>
      ))}
    </g>
  );

  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden>
      <defs>
        <linearGradient id={`${id}-gold`} x1="0" y1="0" x2="0.8" y2="1">
          <stop offset="0" stopColor="#fff7bd" />
          <stop offset="0.45" stopColor="#f5c43d" />
          <stop offset="1" stopColor="#ab680c" />
        </linearGradient>
        <linearGradient id={`${id}-gold-hi`} x1="0" y1="0" x2="1" y2="0.4">
          <stop offset="0" stopColor="#fff9cc" />
          <stop offset="0.52" stopColor="#f7cc4a" />
          <stop offset="0.55" stopColor="#c47c14" />
          <stop offset="1" stopColor="#9c5a09" />
        </linearGradient>
        <linearGradient id={`${id}-red`} x1="0.1" y1="0" x2="0.9" y2="1">
          <stop offset="0" stopColor="#e32938" />
          <stop offset="0.55" stopColor="#b01322" />
          <stop offset="1" stopColor="#6b0814" />
        </linearGradient>
        {/* Hachura vertical clássica de gravura heráldica (gules / vermelho). */}
        <pattern id={`${id}-gules`} width="3" height="6" patternUnits="userSpaceOnUse">
          <line x1="1.5" y1="0" x2="1.5" y2="6" stroke="#380309" strokeOpacity="0.55" strokeWidth="0.95" />
        </pattern>
        {/* Hachura diagonal para sombra de gravura na metade direita e na fita. */}
        <pattern id={`${id}-cross`} width="3.4" height="3.4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="3.4" stroke="#290608" strokeOpacity="0.58" strokeWidth="0.95" />
        </pattern>
        <clipPath id={`${id}-field`}>
          <path d={HONOR_FIELD} />
        </clipPath>
      </defs>

      {/* Ramos de louro dourados nos dois lados do brasão. */}
      {laurelBranch}
      <g transform="translate(100 0) scale(-1 1)">{laurelBranch}</g>

      {/* Coroa pequena heráldica no topo. */}
      <g stroke={HONOR_INK} strokeLinejoin="round">
        <path d="M37 19.5 Q50 11.5 63 19.5 Z" fill={`url(#${id}-red)`} strokeWidth="2.2" />
        <path
          d="M35 20.5 L33 10.5 L42 15.2 L50 8 L58 15.2 L67 10.5 L65 20.5 Z"
          fill={`url(#${id}-gold)`}
          strokeWidth="2.6"
        />
        <rect x="34.8" y="17.6" width="30.4" height="4.4" rx="1.2" fill={`url(#${id}-gold)`} strokeWidth="2.2" />
        <circle cx="33" cy="9.8" r="2.1" fill="#fff6bd" strokeWidth="1.7" />
        <circle cx="50" cy="7.2" r="2.2" fill="#fff6bd" strokeWidth="1.7" />
        <circle cx="67" cy="9.8" r="2.1" fill="#fff6bd" strokeWidth="1.7" />
        <circle cx="50" cy="19.8" r="1.5" fill="#e02434" stroke="none" />
        <circle cx="42" cy="19.8" r="1.1" fill="#fff7cc" stroke="none" />
        <circle cx="58" cy="19.8" r="1.1" fill="#fff7cc" stroke="none" />
      </g>

      {/* Escudo central com borda dourada grossa e campo vermelho com hachura de gravura. */}
      <path d={HONOR_SHIELD} fill={`url(#${id}-gold)`} stroke={HONOR_INK} strokeWidth="4.2" strokeLinejoin="round" />
      <path
        d={HONOR_SHIELD}
        fill="none"
        stroke="#fff7c4"
        strokeOpacity="0.72"
        strokeWidth="1.5"
        transform="translate(50 49.5) scale(0.935) translate(-50 -49.5)"
      />
      <g clipPath={`url(#${id}-field)`}>
        <rect x="28" y="24" width="44" height="50" fill={`url(#${id}-red)`} />
        <rect x="28" y="24" width="44" height="50" fill={`url(#${id}-gules)`} />
        {/* Sombra gravada em hachura cruzada na metade direita do escudo. */}
        <path d="M50 24 H72 V74 H50 Z" fill={`url(#${id}-cross)`} fillOpacity="0.68" />
      </g>
      <path d={HONOR_FIELD} fill="none" stroke={HONOR_INK} strokeWidth="2.1" strokeLinejoin="round" />

      {/* Flor-de-lis dourada facetada no centro do escudo (alta leitura em 24 px). */}
      <g fill={`url(#${id}-gold-hi)`} stroke={HONOR_INK} strokeWidth="2.1" strokeLinejoin="round">
        <path d="M50 29.2 C56.6 36.8 56.8 45.8 53.6 52 H46.4 C43.2 45.8 43.4 36.8 50 29.2 Z" />
        <path d="M46.2 51.6 C44.2 43 37.2 36.2 32.8 41 C30 44.2 32.4 50.4 37.6 49.8 C36.2 47.7 37.2 45.4 39.6 46.8 C41.8 48 42.8 50.2 43.4 52 Z" />
        <path d="M53.8 51.6 C55.8 43 62.8 36.2 67.2 41 C70 44.2 67.6 50.4 62.4 49.8 C63.8 47.7 62.8 45.4 60.4 46.8 C58.2 48 57.2 50.2 56.6 52 Z" />
        <path d="M46.2 55.8 H53.8 L50 66.5 Z" />
        <path d="M44.2 55.8 C42.6 59.8 39.4 62.4 37.6 61.2 C39.6 59.4 41.2 57.4 41.5 55.8 Z" />
        <path d="M55.8 55.8 C57.4 59.8 60.6 62.4 62.4 61.2 C60.4 59.4 58.8 57.4 58.5 55.8 Z" />
        <rect x="38.8" y="51.2" width="22.4" height="5" rx="1.8" fill={`url(#${id}-gold)`} />
      </g>
      <path d="M49.5 32.5 V50" stroke="#fffad4" strokeWidth="1.3" strokeLinecap="round" />

      {/* Fita heráldica dobrada embaixo do escudo com hachura nas dobras. */}
      <g stroke={HONOR_INK} strokeLinejoin="round">
        <path d="M16 78 L31 77 V87.5 L16 89.5 L21.5 83.7 Z" fill={`url(#${id}-red)`} strokeWidth="2.5" />
        <path d="M84 78 L69 77 V87.5 L84 89.5 L78.5 83.7 Z" fill={`url(#${id}-red)`} strokeWidth="2.5" />
        <path d="M16 78 L31 77 V87.5 L16 89.5 L21.5 83.7 Z" fill={`url(#${id}-cross)`} stroke="none" />
        <path d="M84 78 L69 77 V87.5 L84 89.5 L78.5 83.7 Z" fill={`url(#${id}-cross)`} stroke="none" />
        <path d="M26.5 75 L31 77 V87.5 L26.5 87 Z" fill="#52070e" strokeWidth="1.6" />
        <path d="M73.5 75 L69 77 V87.5 L73.5 87 Z" fill="#52070e" strokeWidth="1.6" />
        <path d="M26 74.5 Q50 81.8 74 74.5 V87.3 Q50 94.5 26 87.3 Z" fill={`url(#${id}-gold)`} strokeWidth="2.8" />
        <path d="M29.8 78 Q50 84 70.2 78" fill="none" stroke="#a61321" strokeWidth="1.4" strokeLinecap="round" />
        <path d="M29.8 85 Q50 91 70.2 85" fill="none" stroke="#a61321" strokeWidth="1.4" strokeLinecap="round" />
        <path d="M50 81.5 L53.4 84.6 L50 87.7 L46.6 84.6 Z" fill="#d41e2e" stroke={HONOR_INK} strokeWidth="1.3" />
      </g>
    </svg>
  );
};

const STAR_HERO = starPath(65.5, 34, 22.5, 9.6, 5, -78);
const STAR_INNER = starPath(65.5, 34, 12.2, 5.4, 5, -78);

/** Estrela Cadente: mancha de céu noturno em aquarela com estrela grande e rastro luminoso. */
const StarArt: Art = ({ size }) => {
  const id = useUid();
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden>
      <defs>
        {/* Um único filtro leve de turbulência para as bordas orgânicas da aquarela. */}
        <filter id={`${id}-wc`} x="-15%" y="-15%" width="130%" height="130%">
          <feTurbulence type="fractalNoise" baseFrequency="0.052" numOctaves="2" seed="11" result="noise" />
          <feDisplacementMap in="SourceGraphic" in2="noise" scale="6.2" xChannelSelector="R" yChannelSelector="G" />
        </filter>
        <radialGradient id={`${id}-wash-a`} cx="55%" cy="42%" r="58%">
          <stop offset="0" stopColor="#1c1f70" stopOpacity="0.96" />
          <stop offset="0.65" stopColor="#4942b8" stopOpacity="0.82" />
          <stop offset="1" stopColor="#7260db" stopOpacity="0.54" />
        </radialGradient>
        <radialGradient id={`${id}-wash-b`} cx="60%" cy="38%" r="50%">
          <stop offset="0" stopColor="#111245" stopOpacity="0.96" />
          <stop offset="0.7" stopColor="#1d226e" stopOpacity="0.86" />
          <stop offset="1" stopColor="#2e3594" stopOpacity="0.18" />
        </radialGradient>
        <radialGradient id={`${id}-bloom-m`} cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#bd40a8" stopOpacity="0.6" />
          <stop offset="0.7" stopColor="#86268f" stopOpacity="0.28" />
          <stop offset="1" stopColor="#7a2485" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${id}-bloom-c`} cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#2da8e0" stopOpacity="0.58" />
          <stop offset="0.72" stopColor="#1f68b8" stopOpacity="0.24" />
          <stop offset="1" stopColor="#1e5fa8" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${id}-tail-aura`} x1="0.05" y1="0.95" x2="0.95" y2="0.1">
          <stop offset="0" stopColor="#70e4ff" stopOpacity="0" />
          <stop offset="0.28" stopColor="#8ae0ff" stopOpacity="0.52" />
          <stop offset="0.72" stopColor="#ffd466" stopOpacity="0.88" />
          <stop offset="1" stopColor="#fff9db" stopOpacity="0.96" />
        </linearGradient>
        <linearGradient id={`${id}-tail-gold`} x1="0.05" y1="0.95" x2="0.95" y2="0.1">
          <stop offset="0" stopColor="#ff7ab8" stopOpacity="0" />
          <stop offset="0.28" stopColor="#ffae42" stopOpacity="0.88" />
          <stop offset="0.76" stopColor="#ffea85" stopOpacity="0.97" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="1" />
        </linearGradient>
        <radialGradient id={`${id}-star-glow`} cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#fff5b8" stopOpacity="0.82" />
          <stop offset="0.52" stopColor="#ffbf47" stopOpacity="0.34" />
          <stop offset="1" stopColor="#ffbf47" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${id}-star-fill`} cx="46%" cy="44%" r="58%">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.48" stopColor="#fff29e" />
          <stop offset="1" stopColor="#f5981f" />
        </radialGradient>
      </defs>

      {/* Camadas translúcidas de céu noturno em aquarela com bordas orgânicas e sobreposição de pigmento. */}
      <g filter={`url(#${id}-wc)`}>
        {/* Mancha principal irregular inclinada na diagonal da estrela. */}
        <path
          d="M17 50 C10 36 22 18 42 15 C57 12 77 10 86 24 C93 36 88 57 76 70 C65 82 47 89 31 85 C15 81 9 68 17 50 Z"
          fill={`url(#${id}-wash-a)`}
          stroke="#2d2485"
          strokeOpacity="0.42"
          strokeWidth="2.4"
        />
        {/* Segundo banho translúcido deslocado (borda úmida característica da aquarela). */}
        <path
          d="M27 32 C34 15 59 12 75 21 C89 29 88 51 77 65 C65 78 40 77 27 65 C18 56 21 44 27 32 Z"
          fill={`url(#${id}-wash-b)`}
          stroke="#191b66"
          strokeOpacity="0.35"
          strokeWidth="1.8"
        />
        {/* Núcleo índigo bem escuro logo atrás da estrela para contraste em qualquer tema. */}
        <ellipse cx="64" cy="37" rx="22" ry="19" fill="#101140" fillOpacity="0.72" />
        {/* Nuvens de pigmento magenta e azul-turquesa misturadas no papel úmido. */}
        <ellipse cx="62" cy="64" rx="23" ry="16" fill={`url(#${id}-bloom-m)`} />
        <ellipse cx="30" cy="36" rx="21" ry="16" fill={`url(#${id}-bloom-c)`} />
        {/* Respingos de tinta aquarela em volta da mancha. */}
        <circle cx="13" cy="24" r="2.8" fill="#5278de" fillOpacity="0.82" />
        <circle cx="88" cy="60" r="2.5" fill="#a844b8" fillOpacity="0.8" />
        <circle cx="22" cy="87" r="2.2" fill="#467cd6" fillOpacity="0.78" />
        <circle cx="78" cy="11" r="2.1" fill="#ffd970" fillOpacity="0.88" />
        <circle cx="71" cy="86" r="2" fill="#7758d4" fillOpacity="0.78" />
        <circle cx="11" cy="62" r="1.7" fill="#63b8e8" fillOpacity="0.76" />
      </g>

      {/* Estrelinhas cintilantes espalhadas no céu noturno. */}
      <g fill="#fff8d6">
        <path d={sparkPath(31, 29, 5.4)} />
        <path d={sparkPath(72, 65, 4.6)} fill="#c2f2ff" />
        <path d={sparkPath(47, 74, 3.6)} />
        <circle cx="23" cy="46" r="1.4" fillOpacity="0.85" />
        <circle cx="46" cy="20" r="1.5" fillOpacity="0.9" />
        <circle cx="81" cy="51" r="1.3" fill="#c2f2ff" fillOpacity="0.88" />
      </g>

      {/* Rastro luminoso em arco varrendo a mancha de aquarela. */}
      <path d="M11 76 Q33 49 61 27 L71 39 Q41 64 14 79 Z" fill={`url(#${id}-tail-aura)`} />
      <path d="M15 74 Q37 50 61 30 L68 38 Q42 59 17 76 Z" fill={`url(#${id}-tail-gold)`} />
      <path
        d="M21 69 Q43 51 63 34"
        fill="none"
        stroke="#fffef5"
        strokeWidth="3.9"
        strokeLinecap="round"
        strokeOpacity="0.96"
      />
      <path
        d="M19 63 Q36 46 54 33"
        fill="none"
        stroke="#b8f5ff"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeOpacity="0.8"
      />
      <path
        d="M28 72 Q46 58 61 44"
        fill="none"
        stroke="#ffe17d"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeOpacity="0.84"
      />
      {/* Poeira estelar acompanhando o rastro. */}
      <circle cx="26" cy="60" r="1.8" fill="#fff7cc" />
      <circle cx="38" cy="63" r="1.5" fill="#ffd970" />
      <circle cx="44" cy="44" r="1.4" fill="#c7f5ff" />

      {/* Estrela cadente grande com aura pictórica e acabamento suave de aquarela. */}
      <circle cx="65.5" cy="34" r="24" fill={`url(#${id}-star-glow)`} />
      <path
        d={STAR_HERO}
        fill={`url(#${id}-star-fill)`}
        stroke="#d67812"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path d={STAR_INNER} fill="#ffffff" fillOpacity="0.88" />
    </svg>
  );
};

const TURBO_BOLT = 'M62.5 7.5 L25 53 H48 L36.5 92.5 L75.5 44 H53 Z';

/** Turbo: synthwave anos 80 com sol listrado rosa e laranja, grade roxa em perspectiva e raio cromado. */
const TurboArt: Art = ({ size }) => {
  const id = useUid();
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden>
      <defs>
        <linearGradient id={`${id}-sky`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#120529" />
          <stop offset="1" stopColor="#3b0c61" />
        </linearGradient>
        <linearGradient id={`${id}-ground`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2c0957" />
          <stop offset="1" stopColor="#120424" />
        </linearGradient>
        <linearGradient id={`${id}-rim`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ff3ca8" />
          <stop offset="0.5" stopColor="#a84dff" />
          <stop offset="1" stopColor="#3bf0ff" />
        </linearGradient>
        <linearGradient id={`${id}-sun`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff570" />
          <stop offset="0.38" stopColor="#ff8e24" />
          <stop offset="0.74" stopColor="#ff2e84" />
          <stop offset="1" stopColor="#d11378" />
        </linearGradient>
        {/* Reflexo cromado clássico anos 80: céu azul-claro em cima, linha do horizonte e rosa embaixo. */}
        <linearGradient id={`${id}-chrome`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.22" stopColor="#b2f3ff" />
          <stop offset="0.45" stopColor="#3c6bd4" />
          <stop offset="0.5" stopColor="#190736" />
          <stop offset="0.54" stopColor="#ff3da8" />
          <stop offset="0.76" stopColor="#ffd1f2" />
          <stop offset="1" stopColor="#ffffff" />
        </linearGradient>
        <clipPath id={`${id}-disc`}>
          <circle cx="50" cy="50" r="40" />
        </clipPath>
        <clipPath id={`${id}-sky-clip`}>
          <rect x="8" y="8" width="84" height="53" />
        </clipPath>
        <clipPath id={`${id}-ground-clip`}>
          <rect x="8" y="61" width="84" height="31" />
        </clipPath>
        <clipPath id={`${id}-bolt-clip`}>
          <path d={TURBO_BOLT} />
        </clipPath>
        {/* Máscara das listras horizontais do sol synthwave. */}
        <mask id={`${id}-sun-mask`}>
          <rect x="14" y="12" width="72" height="52" fill="#ffffff" />
          <rect x="14" y="39.5" width="72" height="1.8" fill="#000000" />
          <rect x="14" y="44.2" width="72" height="2.6" fill="#000000" />
          <rect x="14" y="49.8" width="72" height="3.4" fill="#000000" />
          <rect x="14" y="55.8" width="72" height="4.4" fill="#000000" />
        </mask>
      </defs>

      {/* Disco synthwave com contorno escuro para contraste em tema claro e aro neon. */}
      <circle cx="50" cy="50" r="40" fill="#120529" stroke="#110424" strokeWidth="4.6" />

      <g clipPath={`url(#${id}-disc)`}>
        {/* Céu noturno e sol grande listrado rosa e laranja acima do horizonte. */}
        <g clipPath={`url(#${id}-sky-clip)`}>
          <rect x="8" y="8" width="84" height="53" fill={`url(#${id}-sky)`} />
          <circle cx="24" cy="25" r="1.2" fill="#ffffff" fillOpacity="0.88" />
          <circle cx="77" cy="24" r="1.2" fill="#9cf3ff" fillOpacity="0.92" />
          <circle cx="17" cy="43" r="1.1" fill="#ffb8f0" fillOpacity="0.82" />
          <circle cx="83" cy="40" r="1.1" fill="#ffffff" fillOpacity="0.78" />
          <circle cx="50" cy="47" r="32.5" fill={`url(#${id}-sun)`} mask={`url(#${id}-sun-mask)`} />
        </g>

        {/* Grade em perspectiva roxa neon abaixo do horizonte. */}
        <g clipPath={`url(#${id}-ground-clip)`}>
          <rect x="8" y="61" width="84" height="31" fill={`url(#${id}-ground)`} />
          <g stroke="#d15cff" strokeLinecap="round">
            <line x1="50" y1="45" x2="50" y2="92" strokeWidth="1.7" />
            <line x1="50" y1="45" x2="31" y2="92" strokeWidth="1.7" />
            <line x1="50" y1="45" x2="69" y2="92" strokeWidth="1.7" />
            <line x1="50" y1="45" x2="10" y2="92" strokeWidth="1.7" />
            <line x1="50" y1="45" x2="90" y2="92" strokeWidth="1.7" />
            <line x1="50" y1="45" x2="-10" y2="92" strokeWidth="1.5" />
            <line x1="50" y1="45" x2="110" y2="92" strokeWidth="1.5" />
            {/* Linhas horizontais em profundidade crescente. */}
            <line x1="8" y1="64.8" x2="92" y2="64.8" strokeWidth="1.4" stroke="#eb78ff" />
            <line x1="8" y1="69.5" x2="92" y2="69.5" strokeWidth="1.6" />
            <line x1="8" y1="75.5" x2="92" y2="75.5" strokeWidth="1.8" />
            <line x1="8" y1="83" x2="92" y2="83" strokeWidth="2" />
          </g>
        </g>

        {/* Linha brilhante do horizonte. */}
        <line x1="8" y1="61" x2="92" y2="61" stroke="#ff52c8" strokeWidth="3" />
        <line x1="8" y1="61" x2="92" y2="61" stroke="#fff2fb" strokeWidth="1.1" />
      </g>

      {/* Borda neon do emblema synthwave. */}
      <circle cx="50" cy="50" r="40" fill="none" stroke={`url(#${id}-rim)`} strokeWidth="2.3" />

      {/* Raio cromado grande na frente, cortando o disco de ponta a ponta. */}
      <path d={TURBO_BOLT} fill={`url(#${id}-chrome)`} stroke="#110424" strokeWidth="5.4" strokeLinejoin="round" />
      <g clipPath={`url(#${id}-bolt-clip)`}>
        {/* Faceta esquerda clara e reflexo fino da linha do horizonte no cromo. */}
        <path d="M61.5 8.5 L27 52 H49 L52.5 44 H73.5 L38.5 90.5 L47 54 H30 Z" fill="#ffffff" fillOpacity="0.24" />
        <path d="M60.5 11 L29 51 H49.5" fill="none" stroke="#ffffff" strokeOpacity="0.92" strokeWidth="2" strokeLinejoin="round" />
        <path d="M71.5 46 L40.5 88" fill="none" stroke="#ffffff" strokeOpacity="0.86" strokeWidth="1.8" strokeLinecap="round" />
        <line x1="22" y1="50" x2="78" y2="50" stroke="#fff4cc" strokeOpacity="0.65" strokeWidth="1.3" />
      </g>

      {/* Brilhos especulares nas pontas do cromo. */}
      <path d={sparkPath(61.5, 11.5, 5.6)} fill="#ffffff" />
      <path d={sparkPath(73.5, 44.5, 5)} fill="#b5f6ff" />
    </svg>
  );
};

const CRT_SCREEN =
  'M22 19 Q50 16.5 78 19 Q83.5 19.5 83.5 25 Q85 40.5 83.5 56 Q83.5 61.5 78 62 Q50 64.5 22 62 Q16.5 61.5 16.5 56 Q15 40.5 16.5 25 Q16.5 19.5 22 19 Z';

/** Dev: monitor CRT antigo de cantos arredondados com prompt verde fósforo brilhante e varredura. */
const DevArt: Art = ({ size }) => {
  const id = useUid();
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden>
      <defs>
        {/* Um único filtro leve de brilho para o fósforo verde do terminal. */}
        <filter id={`${id}-glow`} x="-25%" y="-25%" width="150%" height="150%">
          <feGaussianBlur stdDeviation="2.5" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <linearGradient id={`${id}-case`} x1="0.1" y1="0" x2="0.85" y2="1">
          <stop offset="0" stopColor="#ede6d6" />
          <stop offset="0.55" stopColor="#c9c1ab" />
          <stop offset="1" stopColor="#948b78" />
        </linearGradient>
        <linearGradient id={`${id}-stand`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8f8674" />
          <stop offset="0.55" stopColor="#d1c9b6" />
          <stop offset="1" stopColor="#827a68" />
        </linearGradient>
        <linearGradient id={`${id}-bezel`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#524d43" />
          <stop offset="1" stopColor="#24221d" />
        </linearGradient>
        <radialGradient id={`${id}-tube`} cx="50%" cy="46%" r="58%">
          <stop offset="0" stopColor="#114221" />
          <stop offset="0.65" stopColor="#072110" />
          <stop offset="1" stopColor="#020a05" />
        </radialGradient>
        {/* Linhas horizontais de varredura (scanlines) do monitor CRT. */}
        <pattern id={`${id}-scan`} width="4" height="3.2" patternUnits="userSpaceOnUse">
          <rect y="1.8" width="4" height="1.35" fill="#000000" fillOpacity="0.42" />
        </pattern>
        <clipPath id={`${id}-screen`}>
          <path d={CRT_SCREEN} />
        </clipPath>
      </defs>

      {/* Base e pescoço do monitor CRT. */}
      <rect x="38" y="75" width="24" height="10" fill="#787060" stroke="#181c19" strokeWidth="3.2" />
      <rect x="39.5" y="77.5" width="21" height="3" fill="#4f493e" />
      <path
        d="M24 84.5 Q50 81 76 84.5 L79 90 Q50 93 21 90 Z"
        fill={`url(#${id}-stand)`}
        stroke="#181c19"
        strokeWidth="3.2"
        strokeLinejoin="round"
      />

      {/* Carcaça antiga arredondada do monitor. */}
      <rect
        x="8"
        y="9"
        width="84"
        height="69"
        rx="13"
        fill={`url(#${id}-case)`}
        stroke="#181c19"
        strokeWidth="3.8"
      />
      {/* Vinco claro no topo da carcaça para volume retro. */}
      <path
        d="M19 12.2 H81"
        stroke="#fbf8ef"
        strokeOpacity="0.75"
        strokeWidth="2.2"
        strokeLinecap="round"
      />

      {/* Moldura interna funda do tubo com leve reflexo verde do fósforo. */}
      <rect
        x="13.5"
        y="14.5"
        width="73"
        height="52"
        rx="9.5"
        fill={`url(#${id}-bezel)`}
        stroke="#1c1d1b"
        strokeWidth="1.8"
      />
      <rect
        x="14.8"
        y="15.8"
        width="70.4"
        height="49.4"
        rx="8.5"
        fill="none"
        stroke="#3dff6e"
        strokeOpacity="0.14"
        strokeWidth="1.2"
      />

      {/* Tela de vidro curvada com fósforo verde, prompt >_ brilhante e scanlines. */}
      <g clipPath={`url(#${id}-screen)`}>
        <rect x="14" y="16" width="72" height="50" fill={`url(#${id}-tube)`} />

        {/* Linhas sutis de texto apagado no fundo do terminal. */}
        <g stroke="#3dff6e" strokeOpacity="0.18" strokeWidth="1.8" strokeLinecap="round">
          <line x1="23" y1="23.5" x2="46" y2="23.5" />
          <line x1="51" y1="23.5" x2="62" y2="23.5" />
        </g>

        {/* Símbolo >_ em verde fósforo brilhante. */}
        <g filter={`url(#${id}-glow)`}>
          <path
            d="M27 28.5 L45 40 L27 51.5"
            fill="none"
            stroke="#3dff6e"
            strokeWidth="6.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect x="51" y="47.2" width="21" height="6.6" rx="1.8" fill="#3dff6e" />
          {/* Núcleo mais claro do fósforo aceso. */}
          <path
            d="M27 28.5 L45 40 L27 51.5"
            fill="none"
            stroke="#dcffe5"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect x="53" y="48.9" width="17" height="2.4" rx="1" fill="#dcffe5" />
        </g>

        {/* Linhas de varredura sobre a tela inteira. */}
        <rect x="14" y="16" width="72" height="50" fill={`url(#${id}-scan)`} />

        {/* Reflexo suave no vidro curvo do tubo CRT. */}
        <path
          d="M21 21 Q45 19 69 21 Q44 23.5 23 36.5 Q19.5 27.5 21 21 Z"
          fill="#dbffe4"
          fillOpacity="0.14"
        />
        <path d={CRT_SCREEN} fill="none" stroke="#000000" strokeOpacity="0.58" strokeWidth="3" />
      </g>

      {/* Detalhes da barra frontal: frestas de ventilação e LED verde ligado. */}
      <g fill="#6b6455">
        <rect x="20" y="70" width="2.2" height="4.4" rx="1" />
        <rect x="24.5" y="70" width="2.2" height="4.4" rx="1" />
        <rect x="29" y="70" width="2.2" height="4.4" rx="1" />
        <rect x="33.5" y="70" width="2.2" height="4.4" rx="1" />
      </g>
      <circle cx="78.5" cy="72.2" r="2.7" fill="#1d211d" />
      <circle cx="78.5" cy="72.2" r="1.9" fill="#42ff73" />
      <circle cx="77.9" cy="71.6" r="0.65" fill="#e0ffe8" />
    </svg>
  );
};

export const SPECIAL_ART: Record<string, Art> = {
  beta: BetaArt,
  honor: HonorArt,
  star: StarArt,
  turbo: TurboArt,
  dev: DevArt,
  creator: CreatorArt,
};
