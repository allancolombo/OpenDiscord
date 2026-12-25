/**
 * O Lorito em estilo anime, em SVG (texto). Cada expressão muda os olhos, o bico, as asas, a cor das
 * penas e o que ele usa. É usado aqui no perfil dele (loritoArt.ts) e no app, nos cartões do chat (web:
 * components/BotAnime.tsx). Sem <text>: o servidor não tem fontes instaladas.
 */
export const INK = '#24103a';

export interface Feathers {
  body: string;
  shade: string;
  hair: string;
  face: string;
  /** a parte clara da íris */
  iris: string;
  scarf: string;
}

export const PINK: Feathers = { body: '#ffb3dc', shade: '#f27fc0', hair: '#e0479f', face: '#fff0f8', iris: '#ff5fc4', scarf: '#19cfc6' };
const BLUE: Feathers = { body: '#a9e4ff', shade: '#69b8f0', hair: '#3a7fd6', face: '#eff9ff', iris: '#4aa8ff', scarf: '#ff7bb0' };
const VIOLET: Feathers = { body: '#d9bcff', shade: '#a987ec', hair: '#7446cf', face: '#f8f1ff', iris: '#c06bff', scarf: '#ffc83d' };
const GOLD: Feathers = { body: '#ffe08a', shade: '#ffb53d', hair: '#ff7a1a', face: '#fffaea', iris: '#ff9d1f', scarf: '#f0304f' };

const HEAD = 'M100 26 C140 26 168 54 168 91 C168 126 139 146 100 146 C61 146 32 126 32 91 C32 54 60 26 100 26 Z';
const BODY = 'M66 130 C54 160 58 196 72 210 L130 210 C144 196 148 160 134 130 Z';
const CREST = 'M96 36 C82 30 74 16 78 -2 C88 4 95 9 99 16 C101 2 110 -9 124 -13 C123 0 123 8 120 16 C130 9 141 9 150 14 C140 20 132 32 118 40 Z';
const BANGS =
  'M44 74 C46 46 70 24 104 25 C136 26 156 44 159 74 C150 64 142 58 134 55 C136 62 135 69 131 76 C122 68 115 61 110 52 C105 62 96 70 84 74 C87 67 87 61 85 55 C71 58 56 63 44 74 Z';
const HAIR_SHINE =
  'M54 54 L64 43 L70 50 L80 38 L88 45 L100 35 L110 43 L122 37 L130 47 L146 47 L142 57 L126 52 L116 48 L104 46 L92 54 L82 49 L72 59 L62 56 Z';
const WING_UP = 'M66 162 C42 160 20 140 12 108 C23 115 30 115 35 110 C37 121 43 126 51 125 C53 133 60 139 70 141 Z';
const WING_DOWN = 'M68 146 C50 152 40 170 42 192 C50 187 55 188 59 193 C68 186 74 174 76 158 Z';
const HEART = 'M0 7 C-3 -1 -15 -3 -15 -12 C-15 -21 -4 -22 0 -14 C4 -22 15 -21 15 -12 C15 -3 3 -1 0 7 Z';

/** Estrela de quatro pontas, o brilho de anime. */
export const star = (x: number, y: number, r: number) => {
  const k = r * 0.14;
  return `M${x} ${y - r} Q${x + k} ${y - k} ${x + r} ${y} Q${x + k} ${y + k} ${x} ${y + r} Q${x - k} ${y + k} ${x - r} ${y} Q${x - k} ${y - k} ${x} ${y - r} Z`;
};
export const yellowStar = (x: number, y: number, r: number) =>
  `<path d="${star(x, y, r)}" fill="#fff27a" stroke="${INK}" stroke-width="3.4" stroke-linejoin="round"/>`;

const line = (d: string, width = 6) => `<path d="${d}" stroke="${INK}" stroke-width="${width}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
const heart = (x: number, y: number, s: number, fill = '#ff3d7f') =>
  `<path d="${HEART}" transform="translate(${x} ${y}) scale(${s})" fill="${fill}" stroke="${INK}" stroke-width="${3 / s}" stroke-linejoin="round"/>`;

type EyeFn = (x: number, iris: string) => string;

/** Olho aberto. `lid`: quanto a pálpebra desce (0 a 1); `shine`: com estrela dentro. */
const open =
  (lid = 0, shine = false): EyeFn =>
  (x, iris) => {
    const out = x < 100 ? -1 : 1;
    const top = 74 + 14 * lid;
    return `<path d="M${x - 16} ${top + 9} Q${x} ${top - 9} ${x + 16} ${top + 9} C${x + 18} 106 ${x + 9} 116 ${x} 116 C${x - 9} 116 ${x - 18} 106 ${x - 16} ${top + 9} Z" fill="#ffffff"/>
    <path d="M${x - 13} ${top + 6} Q${x} ${top - 6} ${x + 13} ${top + 6} C${x + 15} 104 ${x + 8} 114 ${x} 114 C${x - 8} 114 ${x - 15} 104 ${x - 13} ${top + 6} Z" fill="${INK}"/>
    <path d="M${x - 11} 97 C${x - 10} 108 ${x - 5} 112 ${x} 112 C${x + 5} 112 ${x + 10} 108 ${x + 11} 97 Q${x} 104 ${x - 11} 97 Z" fill="${iris}"/>
    <path d="M${x - 7} 104 Q${x} 111 ${x + 7} 104 Q${x} 114 ${x - 7} 104 Z" fill="#ffffff" opacity="0.65"/>
    ${
      shine
        ? `<path d="${star(x - 3, 90, 11)}" fill="#ffffff"/><circle cx="${x + 7}" cy="102" r="3" fill="#ffffff"/>`
        : `<ellipse cx="${x - 5}" cy="${top + 13}" rx="5" ry="6.5" fill="#ffffff"/><circle cx="${x + 6}" cy="102" r="2.6" fill="#ffffff"/>`
    }
    ${line(`M${x - 17} ${top + 11} Q${x} ${top - 12} ${x + 17} ${top + 11}`)}
    ${line(`M${x + out * 16} ${top + 9} L${x + out * 23} ${top + 3}`, 4.5)}`;
  };
const happy: EyeFn = (x) => line(`M${x - 15} 101 Q${x} 78 ${x + 15} 101`, 7);
const sleepy: EyeFn = (x) => line(`M${x - 15} 94 Q${x} 108 ${x + 15} 94 M${x - 13} 98 l-5 5 M${x + 13} 98 l5 5`);
const shock: EyeFn = (x) => `<circle cx="${x}" cy="94" r="19" fill="#ffffff" stroke="${INK}" stroke-width="5"/><circle cx="${x}" cy="94" r="4.5" fill="${INK}"/>`;
/** Olho bem apertado: > < */
const tight: EyeFn = (x) => (x < 100 ? line(`M${x - 13} 84 L${x + 10} 95 L${x - 13} 106`, 7) : line(`M${x + 13} 84 L${x - 10} 95 L${x + 13} 106`, 7));
const hearts: EyeFn = (x) => `<g transform="translate(${x} 101) scale(1.25)">
  <path d="${HEART}" fill="#ff2d6f" stroke="${INK}" stroke-width="3.4" stroke-linejoin="round"/>
  <ellipse cx="-7" cy="-13" rx="3" ry="4" fill="#ffffff" transform="rotate(-30 -7 -13)"/>
</g>`;

/** Olhos prontos: [esquerdo, direito]. */
export const EYES = {
  open: [open(), open()],
  half: [open(0.6), open(0.6)],
  shine: [open(0, true), open(0, true)],
  happy: [happy, happy],
  wink: [open(), happy],
  tight: [tight, tight],
  hearts: [hearts, hearts],
  proud: [open(0.55), open(0.55)],
  calm: [open(0.75), open(0.75)],
  fierce: [open(0.25), open(0.25)],
  sleepy: [sleepy, sleepy],
  shock: [shock, shock],
} satisfies Record<string, [EyeFn, EyeFn]>;

type Mouth = 'closed' | 'open' | 'wavy' | 'small';

function beak(mouth: Mouth): string {
  return `<g stroke-linejoin="round" stroke-linecap="round">
    ${
      mouth === 'open'
        ? `<path d="M87 111 C88 134 112 134 113 111 Z" fill="#a3143f" stroke="${INK}" stroke-width="4"/><path d="M92 125 C96 118 104 118 108 125 C104 131 96 131 92 125 Z" fill="#ff7fa0"/>`
        : ''
    }
    ${mouth === 'small' ? `<ellipse cx="100" cy="122" rx="6" ry="7" fill="#a3143f" stroke="${INK}" stroke-width="4"/>` : ''}
    <path d="M84 109 C86 98 114 98 116 109 C114 117 106 121 100 121 C94 121 86 117 84 109 Z" fill="#ffd45e" stroke="${INK}" stroke-width="4"/>
    <path d="M90 107 C93 103 101 102 105 103" stroke="#ffffff" stroke-width="3" fill="none"/>
    ${mouth === 'closed' ? line('M88 111 Q100 118 112 111', 2.6) : ''}
    ${mouth === 'wavy' ? line('M86 129 q5 -6 9 0 t9 0 t9 0', 4) : ''}
  </g>`;
}

export interface Look {
  feathers?: Feathers;
  eyes: keyof typeof EYES;
  mouth: Mouth;
  /** asa da esquerda e da direita */
  wings: ['up' | 'down', 'up' | 'down'];
  /** quanto cada asa gira (graus): acenar */
  wave?: [number, number];
  /** quanto o topete balança (graus) */
  crest?: number;
  brows?: string;
  blush?: boolean;
  /** atrás dele, em cima do rosto e na frente de tudo */
  behind?: string;
  face?: string;
  front?: string;
}

export const LOOKS = {
  feliz: { eyes: 'happy', mouth: 'open', wings: ['up', 'up'], blush: true },
  brilho: { eyes: 'shine', mouth: 'open', wings: ['up', 'down'], blush: true, front: yellowStar(180, 44, 15) },
  pisca: { eyes: 'wink', mouth: 'closed', wings: ['down', 'up'], blush: true, front: yellowStar(172, 60, 13) },
  sono: {
    feathers: BLUE,
    eyes: 'sleepy',
    mouth: 'small',
    wings: ['down', 'down'],
    blush: true,
    front: `<circle cx="127" cy="130" r="17" fill="#d8f4ff" fill-opacity="0.85" stroke="${INK}" stroke-width="3.4"/>
    <path d="M118 126 C119 121 123 118 128 118" stroke="#ffffff" stroke-width="4" fill="none" stroke-linecap="round"/>
    <g fill="#ffffff" stroke="${INK}" stroke-width="4" stroke-linejoin="round" paint-order="stroke">
      <path d="M160 36 h18 l-10 14 h10 v5 h-19 l10 -14 h-9 Z"/><path d="M180 8 h13 l-7 10 h7 v4 h-14 l7 -10 h-6 Z"/>
    </g>`,
  },
  susto: {
    feathers: BLUE,
    eyes: 'shock',
    mouth: 'wavy',
    wings: ['up', 'up'],
    front: `<path d="M58 56 v18 M68 50 v20 M78 47 v18 M122 47 v18 M132 50 v20 M142 56 v18" stroke="#2b4fa8" stroke-width="3.6" stroke-linecap="round" opacity="0.8"/>
    <path d="M176 38 C187 54 189 66 176 70 C163 66 165 54 176 38 Z" fill="#5cc8ff" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>
    <path d="M171 60 C171 55 173 51 175 48" stroke="#ffffff" stroke-width="3" fill="none" stroke-linecap="round"/>`,
  },
  poder: {
    feathers: GOLD,
    eyes: 'fierce',
    brows: 'M52 66 L90 82 M148 66 L110 82',
    mouth: 'open',
    wings: ['up', 'up'],
    behind: `<path d="M100 -44 C108 -22 122 -20 136 -32 C134 -12 146 -4 166 -10 C156 8 166 22 188 24 C172 38 176 58 196 72 C178 78 176 96 192 114 C172 116 166 134 178 156 C158 152 148 176 154 206 L46 206 C52 176 42 152 22 156 C34 134 28 116 8 114 C24 96 22 78 4 72 C24 58 28 38 12 24 C34 22 44 8 34 -10 C54 -4 66 -12 64 -32 C78 -20 92 -22 100 -44 Z" fill="#ffe14a" stroke="#ff8a1f" stroke-width="5" stroke-linejoin="round"/>
    <path d="M100 -14 C116 4 150 12 166 50 C184 100 164 160 146 206 L54 206 C36 160 16 100 34 50 C50 12 84 4 100 -14 Z" fill="#fffbe0" opacity="0.9"/>`,
  },
  choro: {
    feathers: BLUE,
    eyes: 'tight',
    mouth: 'wavy',
    wings: ['down', 'down'],
    face: `<g fill="#5cc8ff" stroke="${INK}" stroke-width="3.4" stroke-linejoin="round">
      <path d="M60 104 C52 122 46 138 46 160 C52 166 60 166 65 160 C64 140 70 122 78 106 Z"/>
      <path d="M140 104 C148 122 154 138 154 160 C148 166 140 166 135 160 C136 140 130 122 122 106 Z"/>
      <path d="M59 124 C56 134 54 142 54 154 M141 124 C144 134 146 142 146 154" stroke="#ffffff" fill="none" stroke-linecap="round"/>
    </g>`,
  },
  amor: { eyes: 'hearts', mouth: 'open', wings: ['up', 'up'], blush: true, front: heart(178, 52, 0.95) + heart(24, 36, 0.7, '#ff8fc0') },
  mistico: {
    feathers: VIOLET,
    eyes: 'calm',
    mouth: 'closed',
    wings: ['up', 'up'],
    front: `<g stroke="${INK}" stroke-width="4.5" stroke-linejoin="round">
      <path d="M54 44 C62 16 88 -8 142 -36 C134 -18 136 6 148 44 Z" fill="#4a2494"/>
      <path d="M55 40 C80 54 122 54 146 38 L149 50 C122 66 78 66 51 52 Z" fill="#ffc83d"/>
      <path d="M22 60 C40 42 160 40 180 56 C150 74 52 76 22 60 Z" fill="#5d30b5"/>
    </g>
    <path d="${star(108, 14, 13)}" fill="#fff27a"/>
    <path d="M52 56 C80 50 120 49 150 54" stroke="#a987ec" stroke-width="3.4" fill="none" stroke-linecap="round"/>
    <circle cx="100" cy="172" r="29" fill="#7de8ff" stroke="${INK}" stroke-width="4.5"/>
    <path d="M73 178 C80 164 92 186 104 172 C112 164 120 170 127 166 C130 186 116 200 100 200 C86 200 75 192 73 178 Z" fill="#b06bff" opacity="0.85"/>
    <path d="${star(108, 164, 11)}" fill="#ffffff"/>
    <path d="M80 164 C82 156 88 151 95 149" stroke="#ffffff" stroke-width="5" fill="none" stroke-linecap="round"/>`,
  },
  campeao: {
    feathers: GOLD,
    eyes: 'proud',
    brows: 'M56 74 L86 80 M144 74 L114 80',
    mouth: 'closed',
    wings: ['down', 'up'],
    front: `<g transform="rotate(-9 100 20)">
      <path d="M66 34 L58 -6 L82 12 L100 -20 L118 12 L142 -6 L134 34 C114 41 86 41 66 34 Z" fill="#ffd21f" stroke="${INK}" stroke-width="4.5" stroke-linejoin="round"/>
      <path d="M68 25 C88 32 112 32 132 25 L134 34 C114 41 86 41 66 34 Z" fill="#ff9d1f"/>
      <circle cx="100" cy="17" r="6.5" fill="#ff2d6f" stroke="${INK}" stroke-width="3"/>
      <path d="M70 6 L75 22" stroke="#ffffff" stroke-width="4" stroke-linecap="round"/>
    </g>`,
  },
} satisfies Record<string, Look>;

export type LoritoPose = keyof typeof LOOKS;

/** O recorte que cabe tudo nos cartões (para o viewBox): o corpo some embaixo. */
export const LORITO_BOX = '-6 -50 212 240';

/**
 * O Lorito como um <g> de cerca de 200×240 (a cabeça tem o centro em 100, 88). `id` separa os recortes
 * quando há mais de um no mesmo desenho.
 */
export function loritoAnime(id: string, look: Look): string {
  const f = look.feathers ?? PINK;
  const [waveL, waveR] = look.wave ?? [0, 0];
  const wing = (side: 0 | 1) => (look.wings[side] === 'up' ? WING_UP : WING_DOWN);
  const left = `transform="rotate(${waveL} 68 152)"`;
  const right = `transform="translate(200 0) scale(-1 1) rotate(${waveR} 68 152)"`;
  const crest = `transform="rotate(${look.crest ?? 0} 106 36)"`;
  const [eyeL, eyeR] = EYES[look.eyes];
  return `<g>
  <defs>
    <clipPath id="${id}h"><path d="${HEAD}"/></clipPath>
    <clipPath id="${id}b"><path d="${BODY}"/></clipPath>
    <clipPath id="${id}g"><path d="${BANGS}"/></clipPath>
  </defs>
  ${look.behind ?? ''}
  <g fill="#ffffff" stroke="#ffffff" stroke-width="15" stroke-linejoin="round">
    <path d="${BODY}"/><path d="${wing(0)}" ${left}/><path d="${wing(1)}" ${right}/><path d="${CREST}" ${crest}/><path d="${HEAD}"/>
  </g>
  <g stroke="${INK}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round">
    <path d="${BODY}" fill="${f.body}"/>
    <g clip-path="url(#${id}b)" stroke="none">
      <ellipse cx="94" cy="182" rx="28" ry="34" fill="${f.face}"/>
      <path d="M126 130 C122 160 126 190 112 212 L160 212 L156 130 Z" fill="${f.shade}"/>
    </g>
    <path d="${BODY}" fill="none"/>
    <path d="${wing(0)}" fill="${f.shade}" ${left}/>
    <path d="${wing(1)}" fill="${f.shade}" ${right}/>
    <path d="M132 152 C154 142 168 152 194 140 C189 153 193 160 202 167 C182 175 158 173 134 166 Z" fill="${f.scarf}"/>
    <path d="M56 136 C78 154 122 154 144 136 L148 152 C124 172 76 172 52 152 Z" fill="${f.scarf}"/>
    <path d="M66 154 C88 164 112 164 134 154" stroke="#ffffff" stroke-opacity="0.65" stroke-width="3.4" fill="none"/>
    <path d="${CREST}" fill="${f.hair}" ${crest}/>
    <path d="${HEAD}" fill="${f.body}"/>
  </g>
  <g clip-path="url(#${id}h)">
    <path d="M150 34 C164 78 158 124 96 150 L186 156 L186 30 Z" fill="${f.shade}"/>
    <ellipse cx="98" cy="106" rx="52" ry="36" fill="${f.face}"/>
  </g>
  <path d="${BANGS}" fill="${f.hair}" stroke="${INK}" stroke-width="4.5" stroke-linejoin="round"/>
  <path clip-path="url(#${id}g)" d="${HAIR_SHINE}" fill="#ffffff" opacity="0.62"/>
  <path d="${HEAD}" fill="none" stroke="${INK}" stroke-width="5"/>
  ${
    look.blush
      ? `<ellipse cx="51" cy="116" rx="12" ry="7" fill="#ff5f95" opacity="0.55"/><ellipse cx="149" cy="116" rx="12" ry="7" fill="#ff5f95" opacity="0.55"/>
  <path d="M46 119 l4 -7 M52 120 l4 -7 M144 119 l4 -7 M150 120 l4 -7" stroke="#e02667" stroke-width="2.4" stroke-linecap="round"/>`
      : ''
  }
  ${eyeL(73, f.iris)}${eyeR(127, f.iris)}
  ${look.brows ? line(look.brows, 7) : ''}
  ${look.face ?? ''}
  ${beak(look.mouth)}
  ${look.front ?? ''}
</g>`;
}

/**
 * Linhas de ação saindo de (cx, cy) até `r`. `turn` (0 a 1) gira uma volta de padrão: 0 e 1 são iguais,
 * então a animação emenda.
 */
export function speedLines(cx: number, cy: number, r: number, count: number, turn = 0): string {
  const groups = Math.max(1, Math.round(count / 4));
  const step = (2 * Math.PI) / groups;
  let d = '';
  for (let g = 0; g < groups; g++) {
    // quatro linhas de larguras diferentes por grupo, para não ficar certinho
    for (const [at, half] of [[0, 0.1], [0.3, 0.035], [0.52, 0.07], [0.8, 0.028]] as const) {
      const a = (g + turn + at) * step;
      const w = half * step;
      d += `M${cx} ${cy}L${(cx + r * Math.cos(a - w)).toFixed(1)} ${(cy + r * Math.sin(a - w)).toFixed(1)}L${(cx + r * Math.cos(a + w)).toFixed(1)} ${(cy + r * Math.sin(a + w)).toFixed(1)}Z`;
    }
  }
  return d;
}
