/**
 * O Groove em estilo anime, em SVG (texto): cabelo preto com mecha verde-limão, sorriso serrilhado,
 * fones com discos de vinil, um olho enorme e uma lente que mostra o que ele está fazendo (equalizador,
 * pausa, coração, erro...). É usado aqui no perfil dele (grooveArt.ts) e no app, nos cartões do chat
 * (web: components/BotAnime.tsx). Sem <text>: o servidor não tem fontes instaladas.
 */
export const INK = '#1a1226';

const SKIN = '#fff3e4';
const SKIN_SHADE = '#f6c9a8';
const HAIR = '#30234f';
const HAIR_SHINE = '#6d57a8';
const ORANGE = '#ff5a2a';

const BACK_HAIR =
  'M100 4 C152 2 186 40 184 92 C184 116 188 132 197 146 C183 147 174 143 168 137 C168 147 170 155 175 162 C157 160 146 152 139 143 L61 143 C54 152 43 160 25 162 C30 155 32 147 32 137 C26 143 17 147 3 146 C12 132 16 116 16 92 C14 40 48 2 100 4 Z';
const FACE = 'M44 84 C42 126 62 164 101 170 C140 164 158 126 156 84 C152 58 132 48 100 48 C68 48 48 58 44 84 Z';
const BANGS =
  'M28 98 C20 46 54 10 100 10 C148 10 180 46 172 98 C168 88 162 79 155 74 C156 83 153 90 148 96 C143 83 135 74 126 68 C126 77 123 84 117 89 C112 78 106 71 98 66 C96 77 89 85 79 91 C80 82 78 75 73 69 C68 79 60 87 51 92 C52 84 50 79 48 75 C41 81 33 89 28 98 Z';
const STREAK = 'M108 10 C101 30 98 48 98 66 C106 71 112 78 117 89 C123 84 126 77 126 68 C122 48 124 28 132 15 C124 12 116 10 108 10 Z';
const HAIR_LIGHT = 'M38 62 L50 42 L56 52 L68 33 L76 43 L90 28 L92 40 L80 52 L74 48 L64 62 L57 58 L46 74 Z';
const HOODIE = 'M66 160 C48 170 40 192 38 222 L162 222 C160 192 152 170 134 160 Z';
const HOOD = 'M54 163 C62 155 74 157 80 163 C92 171 110 171 121 163 C128 157 139 155 147 163 C153 173 148 183 138 188 C114 199 86 199 62 188 C52 183 47 173 54 163 Z';
const SLEEVE_UP = 'M60 164 C44 168 32 164 24 152 L2 163 C8 188 34 202 62 196 Z';
const HAND_UP =
  'M4 160 C-3 150 -3 141 -1 132 L-7 113 C-8 105 1 103 4 110 L9 127 C12 124 17 124 20 127 L26 110 C29 103 37 107 35 114 L29 137 C31 147 28 155 23 160 Z';
const HEART = 'M0 7 C-3 -1 -15 -3 -15 -12 C-15 -21 -4 -22 0 -14 C4 -22 15 -21 15 -12 C15 -3 3 -1 0 7 Z';
const BOLT = 'M5 -14 L-8 3 L0 3 L-5 15 L9 -3 L1 -3 Z';

const stroke = (d: string, width = 5, color = INK) =>
  `<path d="${d}" stroke="${color}" stroke-width="${width}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;

/** Disco de vinil. `spin` gira o brilho (graus). */
export function vinyl(cx: number, cy: number, r: number, label: string, spin = 0): string {
  const n = (k: number) => (r * k).toFixed(1);
  return `<g transform="translate(${cx} ${cy})">
    <circle r="${r}" fill="${INK}"/>
    <g transform="rotate(${spin})" fill="#ffffff" fill-opacity="0.2"><path d="M0 0 L${n(-0.3)} ${n(-0.9)} A${r} ${r} 0 0 1 ${n(0.3)} ${n(-0.9)} Z"/><path d="M0 0 L${n(-0.3)} ${n(0.9)} A${r} ${r} 0 0 0 ${n(0.3)} ${n(0.9)} Z"/></g>
    <g fill="none" stroke="#5a4a80" stroke-width="${(r * 0.035).toFixed(2)}"><circle r="${n(0.82)}"/><circle r="${n(0.66)}"/><circle r="${n(0.5)}"/></g>
    <circle r="${n(0.36)}" fill="${label}"/><circle r="${n(0.09)}" fill="#ffffff"/>
  </g>`;
}

type Eye = 'open' | 'half' | 'happy' | 'sleep' | 'shock' | 'heart' | 'spiral' | 'sad' | 'star';
type Lens = 'bars' | 'pause' | 'search' | 'loop' | 'error' | 'heart' | 'flat' | 'play';
type Mouth = 'grin' | 'laugh' | 'smirk' | 'wavy' | 'small' | 'frown';

/** O olho grande, com centro em (72, 107). `look`: para onde ele olha. */
function eye(kind: Eye, [dx, dy]: [number, number]): string {
  if (kind === 'happy') return stroke('M50 114 Q72 84 94 114', 8);
  if (kind === 'sleep') return stroke('M50 104 Q72 124 94 104', 7) + stroke('M56 112 l-6 6 M88 112 l6 6', 5);
  if (kind === 'heart')
    return `<g transform="translate(72 116) scale(1.6)"><path d="${HEART}" fill="#ff2d5f" stroke="${INK}" stroke-width="3"/><ellipse cx="-7" cy="-13" rx="3" ry="4" fill="#ffffff" transform="rotate(-30 -7 -13)"/></g>`;
  const white = `<circle cx="72" cy="107" r="24" fill="#ffffff" stroke="${INK}" stroke-width="5"/>`;
  if (kind === 'shock') return `${white}<circle cx="72" cy="107" r="5" fill="${INK}"/>`;
  if (kind === 'spiral') return white + stroke('M72 107 c4 -5 10 1 6 7 c-6 8 -19 2 -17 -9 c3 -15 25 -15 27 2 c1 12 -9 19 -18 17', 4);
  const x = 72 + dx;
  const y = 107 + dy;
  const iris = `<circle cx="${x}" cy="${y}" r="16.5" fill="#ffb01f"/><circle cx="${x}" cy="${y}" r="11.5" fill="none" stroke="#e86a10" stroke-width="3"/><circle cx="${x}" cy="${y}" r="15.8" fill="none" stroke="#c94a08" stroke-width="2.4"/>`;
  const pupil =
    kind === 'star'
      ? `<path d="M${x} ${y - 14} Q${x + 2} ${y - 2} ${x + 14} ${y} Q${x + 2} ${y + 2} ${x} ${y + 14} Q${x - 2} ${y + 2} ${x - 14} ${y} Q${x - 2} ${y - 2} ${x} ${y - 14} Z" fill="#ffffff" stroke="${INK}" stroke-width="2.6"/>`
      : `<circle cx="${x}" cy="${y}" r="5" fill="${INK}"/><circle cx="${x + 8}" cy="${y + 8}" r="4.6" fill="#ffffff"/><circle cx="${x - 7}" cy="${y - 8}" r="2.8" fill="#ffffff"/>`;
  // Pálpebra: pele por cima da parte de cima do olho, com a linha dos cílios embaixo dela.
  const lid =
    kind === 'half'
      ? `<path d="M45 104 C46 82 60 80 72 80 C84 80 98 82 99 104 Z" fill="${SKIN}"/>${stroke('M46 104 L99 101', 7)}`
      : kind === 'sad'
        ? `<path d="M45 108 C44 84 60 80 72 80 C86 80 98 84 99 92 Z" fill="${SKIN}"/>${stroke('M47 107 L97 92', 7)}`
        : stroke('M49 97 C54 84 64 80 73 80 C84 80 92 85 96 97', 7.5);
  return `${white}${iris}${pupil}${lid}`;
}

/** A lente presa no fone, com centro em (128, 106): uma telinha. `beat`: 0 a 1, o compasso das barras. */
function lens(kind: Lens, beat: number): string {
  const bars = [0.55, 1, 0.7, 0.9].map((h, i) => {
    const v = 7 + 17 * h * (0.55 + 0.45 * Math.abs(Math.sin(Math.PI * (beat * 2 + i * 0.29))));
    return `<rect x="${111 + i * 9}" y="${(120 - v).toFixed(1)}" width="6.4" height="${v.toFixed(1)}" fill="${i % 2 ? '#22c06a' : ORANGE}"/>`;
  });
  const screens: Record<Lens, string> = {
    bars: bars.join(''),
    play: `<path d="M119 94 L141 106 L119 118 Z" fill="#22c06a" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>`,
    pause: `<path d="M117 95 h8 v22 h-8 Z M131 95 h8 v22 h-8 Z" fill="${INK}"/>`,
    search: `<circle cx="125" cy="103" r="8" fill="#ffffff" stroke="${INK}" stroke-width="4"/>${stroke('M131 110 L139 118', 5)}`,
    loop: `${stroke('M116 106 a12 11 0 0 1 21 -7 M140 106 a12 11 0 0 1 -21 7', 4)}<path d="M140 92 v10 h-10 Z M116 120 v-10 h10 Z" fill="${INK}"/>`,
    error: stroke('M118 96 L138 116 M138 96 L118 116', 7, '#e8193f'),
    heart: `<path d="${HEART}" transform="translate(128 113) scale(1.05)" fill="#ff2d5f"/>`,
    flat: stroke('M108 107 H121 L125 101 L130 113 L134 107 H148', 3.4, '#e8193f'),
  };
  return `<g>
    ${stroke('M150 104 L172 104', 13)}${stroke('M150 104 L172 104', 5, ORANGE)}
    <rect x="101" y="82" width="54" height="48" rx="14" fill="${ORANGE}" stroke="${INK}" stroke-width="5"/>
    <rect x="107" y="88" width="42" height="36" rx="9" fill="#d6fbff" stroke="${INK}" stroke-width="3.4"/>
    ${screens[kind]}
    <path d="M112 90 L122 90 L112 108 L109 108 L109 95 Z" fill="#ffffff" opacity="0.85"/>
  </g>`;
}

function mouth(kind: Mouth): string {
  switch (kind) {
    case 'grin':
      return `<path d="M64 134 C82 145 116 145 138 131 C138 146 122 157 101 157 C82 157 66 149 64 134 Z" fill="#ffffff" stroke="${INK}" stroke-width="4.5" stroke-linejoin="round"/>${stroke('M69 141 L77 149 L85 141 L94 152 L103 142 L112 151 L120 140 L128 146 L134 137', 2.8)}${stroke('M60 131 l5 4 M142 127 l-5 5', 4)}`;
    case 'laugh':
      return `<path d="M70 132 C86 138 114 138 132 131 C134 148 120 159 101 159 C82 159 69 149 70 132 Z" fill="#8c1230" stroke="${INK}" stroke-width="4.5" stroke-linejoin="round"/><path d="M73 134 L80 142 L88 136 L96 144 L104 137 L112 143 L120 135 L128 139 L130 133 C114 138 88 138 73 134 Z" fill="#ffffff"/><path d="M84 153 C90 146 112 146 118 152 C110 159 92 159 84 153 Z" fill="#ff7a8f"/>`;
    case 'smirk':
      return `${stroke('M78 142 C92 149 112 146 126 134', 5)}<path d="M106 144 L111 153 L116 141 Z" fill="#ffffff" stroke="${INK}" stroke-width="2.8" stroke-linejoin="round"/>`;
    case 'wavy':
      return stroke('M76 144 q7 -8 13 0 t13 0 t13 0 t10 -2', 5);
    case 'small':
      return `<ellipse cx="101" cy="144" rx="7" ry="8" fill="#8c1230" stroke="${INK}" stroke-width="4.5"/>`;
    case 'frown':
      return stroke('M82 149 C92 139 110 139 120 148', 5);
  }
}

export interface GrooveLook {
  eye: Eye;
  lens: Lens;
  mouth: Mouth;
  /** braço levantado, fazendo o sinal do rock: esquerda, direita */
  arms: [boolean, boolean];
  hoodie?: string;
  streak?: string;
  blush?: boolean;
  look?: [number, number];
  /** animação: compasso (0 a 1), giro dos discos (graus) e balanço de cada braço (graus) */
  beat?: number;
  spin?: number;
  wave?: [number, number];
  front?: string;
}

const eighth = (x: number, y: number, s: number, fill: string) =>
  `<g transform="translate(${x} ${y}) scale(${s})"><path d="M-4 12 a7 5.5 -20 1 1 -2 -5 L-2 -18 C6 -14 12 -10 10 0 C7 -6 3 -8 1 -8 L-1 10 Z" fill="${fill}" stroke="${INK}" stroke-width="3" stroke-linejoin="round" paint-order="stroke"/></g>`;

export const GROOVE_LOOKS = {
  /** tocando */
  'groove-toca': { eye: 'open', lens: 'bars', mouth: 'grin', arms: [true, false], blush: true, front: eighth(192, 20, 1.1, '#ffe14a') },
  /** entrou na fila, deu certo */
  'groove-danca': { eye: 'happy', lens: 'bars', mouth: 'laugh', arms: [true, true], blush: true, front: eighth(192, 14, 1, '#ffe14a') + eighth(4, 26, 0.85, '#b8f23a') },
  /** pausado, saiu da chamada */
  'groove-dorme': {
    eye: 'sleep',
    lens: 'pause',
    mouth: 'small',
    arms: [false, false],
    front: `<g fill="#ffffff" stroke="${INK}" stroke-width="3.6" stroke-linejoin="round"><path d="M178 16 h20 l-11 16 h11 v6 h-22 l11 -16 h-9 Z"/><path d="M198 -14 h14 l-8 11 h8 v5 h-16 l8 -11 h-6 Z"/></g>`,
  },
  /** procurando */
  'groove-busca': { eye: 'open', lens: 'search', mouth: 'smirk', arms: [false, true], look: [7, 1] },
  /** repetindo, embaralhando */
  'groove-gira': { eye: 'spiral', lens: 'loop', mouth: 'wavy', arms: [true, true] },
  /** não deu */
  'groove-erro': {
    eye: 'shock',
    lens: 'error',
    mouth: 'wavy',
    arms: [true, true],
    front: `<path d="M188 34 C200 52 203 66 188 70 C173 66 176 52 188 34 Z" fill="#5cc8ff" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>${stroke('M183 60 C183 55 185 51 187 48', 3, '#ffffff')}`,
  },
  /** autoplay, entrou na chamada */
  'groove-amor': {
    eye: 'heart',
    lens: 'heart',
    mouth: 'laugh',
    arms: [true, false],
    blush: true,
    front: `<path d="${HEART}" transform="translate(194 34) scale(1.1)" fill="#ff2d5f" stroke="${INK}" stroke-width="3"/>`,
  },
  /** pular, voltar, volume: no comando */
  'groove-dj': { eye: 'half', lens: 'play', mouth: 'smirk', arms: [false, true] },
  /** fila vazia */
  'groove-vazio': {
    eye: 'sad',
    lens: 'flat',
    mouth: 'frown',
    arms: [false, false],
    front: `<path d="M56 132 C49 143 48 151 56 153 C64 151 63 143 56 132 Z" fill="#5cc8ff" stroke="${INK}" stroke-width="3.4" stroke-linejoin="round"/>`,
  },
  /** ajuda */
  'groove-mestre': { eye: 'star', lens: 'bars', mouth: 'grin', arms: [false, true], blush: true },
} satisfies Record<string, GrooveLook>;

export type GroovePose = keyof typeof GROOVE_LOOKS;

/** O recorte de `grooveAnime` que cabe tudo (para o viewBox). */
export const GROOVE_BOX = '-16 -30 232 222';

/** O Groove como um <g> (a cabeça tem o centro em 100, 90). `id` separa os recortes no mesmo desenho. */
export function grooveAnime(id: string, look: GrooveLook): string {
  const hoodie = look.hoodie ?? '#ffcf2e';
  const streak = look.streak ?? '#b8f23a';
  const spin = look.spin ?? 0;
  const [waveL, waveR] = look.wave ?? [0, 0];
  const band = 'M22 96 C14 34 56 -4 100 -4 C144 -4 186 34 178 96';
  const arm = (side: 0 | 1) => {
    if (!look.arms[side]) return ['', ''];
    const t = side ? `transform="translate(200 0) scale(-1 1) rotate(${waveR} 60 176)"` : `transform="rotate(${waveL} 60 176)"`;
    return [
      `<g ${t}><path d="${SLEEVE_UP}"/><path d="${HAND_UP}"/></g>`,
      `<g ${t} stroke="${INK}" stroke-width="5" stroke-linejoin="round"><path d="${HAND_UP}" fill="${SKIN}"/>${stroke('M10 137 C16 141 22 140 27 137 M9 145 C14 148 19 148 24 146', 3)}<path d="${SLEEVE_UP}" fill="${hoodie}"/><path d="M24 152 L2 163 L5 172 L31 160 Z" fill="${ORANGE}"/></g>`,
    ];
  };
  const [leftBack, left] = arm(0);
  const [rightBack, right] = arm(1);
  const cup = (x: number) => `<g transform="translate(${x} 106) scale(0.74 1)">
    <circle r="31" fill="${ORANGE}" stroke="${INK}" stroke-width="5.5"/>
    ${vinyl(0, 0, 24, streak, spin)}
  </g>`;
  return `<g>
  <defs><clipPath id="${id}f"><path d="${FACE}"/></clipPath><clipPath id="${id}b"><path d="${HOODIE}"/></clipPath></defs>
  <g fill="#ffffff" stroke="#ffffff" stroke-width="15" stroke-linejoin="round">
    <path d="${HOODIE}"/><path d="${HOOD}"/><path d="${BACK_HAIR}"/><path d="${band}" stroke-width="30" fill="none"/>
    <ellipse cx="20" cy="106" rx="23" ry="31"/><ellipse cx="180" cy="106" rx="23" ry="31"/>${leftBack}${rightBack}
  </g>
  <g stroke="${INK}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round">
    <path d="${BACK_HAIR}" fill="${HAIR}"/>
    <path d="M3 146 C12 134 15 122 16 108 L32 137 C26 143 17 147 3 146 Z M197 146 C188 134 185 122 184 108 L168 137 C174 143 183 147 197 146 Z" fill="${streak}"/>
    <path d="${HOODIE}" fill="${hoodie}"/>
    <g clip-path="url(#${id}b)" stroke="none"><path d="M124 150 C122 176 126 196 112 218 L170 218 L160 150 Z" fill="${INK}" fill-opacity="0.16"/></g>
    <path d="${BOLT}" transform="translate(100 214) scale(1.15)" fill="${INK}" stroke="none"/>
    <path d="${HOOD}" fill="${ORANGE}"/>
    <path d="${FACE}" fill="${SKIN}"/>
  </g>
  <g clip-path="url(#${id}f)">
    <path d="M40 60 H160 V92 C140 84 120 92 100 90 C80 98 60 92 40 100 Z" fill="${SKIN_SHADE}"/>
    <path d="M158 90 C152 128 134 148 104 162 L170 162 L170 90 Z" fill="${SKIN_SHADE}"/>
  </g>
  <path d="${FACE}" fill="none" stroke="${INK}" stroke-width="5"/>
  ${look.blush ? stroke('M50 134 l4 -7 M57 136 l4 -7 M143 134 l4 -7 M150 131 l3 -6', 3, '#ff5f6d') : ''}
  ${mouth(look.mouth)}
  <g transform="translate(0 -5)">${eye(look.eye, look.look ?? [0, 0])}</g>
  <path d="${BANGS}" transform="translate(0 -6)" fill="${HAIR}" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>
  <path d="${STREAK}" transform="translate(0 -6)" fill="${streak}" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>
  <path d="${HAIR_LIGHT}" fill="${HAIR_SHINE}"/>
  <g transform="translate(0 -5)">${lens(look.lens, look.beat ?? 0.2)}</g>
  ${stroke(band, 19)}${stroke(band, 10, ORANGE)}${stroke('M31 54 C43 22 70 0 98 -3', 3.4, '#ffb08a')}
  ${cup(20)}${cup(180)}
  ${left}${right}
  ${look.front ?? ''}
</g>`;
}
