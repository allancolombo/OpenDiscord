/**
 * O visual do Lorito, desenhado aqui mesmo em SVG. A foto é um periquito gordinho animado (GIF): fala,
 * pisca, balança e muda de rosa para azul. O banner é um pôr do sol retrô com o Lorito de óculos
 * escuros; o fundo do cartão é um monte de papagaios de várias cores. O servidor transforma em imagem
 * ao subir (botProfile.ts); para trocar, mude aqui e aumente a versão em lorito.ts.
 */
import { sparkle } from './pixel.js';

const INK = '#2a1838';

/** Mistura duas cores #rrggbb (t = 0 → a, 1 → b). */
function mix(a: string, b: string, t: number): string {
  const ch = (c: string, i: number) => parseInt(c.slice(1 + i * 2, 3 + i * 2), 16);
  const out = [0, 1, 2].map((i) => Math.round(ch(a, i) + (ch(b, i) - ch(a, i)) * t));
  return `#${out.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/** Quadros da foto animada. */
export const LORITO_FRAMES = 24;
/** Tempo de cada quadro (ms): a volta inteira leva ~1,7 s. */
export const LORITO_FRAME_MS = 70;

const PINK = { body: '#f9b8de', shade: '#ee8cc9', deep: '#c75ca6', belly: '#ffe0f1' };
const BLUE = { body: '#a6eff3', shade: '#5fd2e2', deep: '#2ba5c0', belly: '#e2fbfd' };

/** Um quadro da foto: `i` de 0 a LORITO_FRAMES - 1. */
export function loritoAvatarFrame(i: number): string {
  const t = i / LORITO_FRAMES;
  const m = (1 - Math.cos(2 * Math.PI * t)) / 2; // 0 → 1 → 0: rosa, azul, rosa
  const c = {
    body: mix(PINK.body, BLUE.body, m),
    shade: mix(PINK.shade, BLUE.shade, m),
    deep: mix(PINK.deep, BLUE.deep, m),
    belly: mix(PINK.belly, BLUE.belly, m),
  };
  const bob = 7 * Math.sin(4 * Math.PI * t); // dois pulinhos por volta
  const tilt = 4 * Math.sin(2 * Math.PI * t);
  const talk = Math.max(0, Math.sin(6 * Math.PI * t)); // três falas por volta
  const blink = i === 9 || i === 10;
  const beakOpen = 22 * talk;
  const twinkle = (k: number) => (0.35 + 0.65 * Math.abs(Math.sin(2 * Math.PI * t + k))).toFixed(2);
  const eye = blink
    ? `<path d="M220 222 Q248 238 276 222" stroke="${INK}" stroke-width="8" fill="none" stroke-linecap="round"/>`
    : `<circle cx="248" cy="220" r="40" fill="#ffffff" stroke="${INK}" stroke-width="6"/>
       <circle cx="240" cy="222" r="27" fill="${INK}"/>
       <circle cx="231" cy="211" r="9" fill="#ffffff"/>
       <circle cx="250" cy="234" r="4" fill="#ffffff" opacity="0.8"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs>
    <radialGradient id="bg" cx="50%" cy="46%" r="70%">
      <stop offset="0" stop-color="#2a2350"/><stop offset="1" stop-color="#0a0818"/>
    </radialGradient>
    <radialGradient id="glow" cx="50%" cy="50%" r="50%">
      <stop offset="0" stop-color="${c.shade}" stop-opacity="0.55"/><stop offset="1" stop-color="${c.shade}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="512" height="512" fill="url(#bg)"/>
  <circle cx="256" cy="290" r="230" fill="url(#glow)"/>
  ${sparkle(82, 96, 20, '#ffffff', Number(twinkle(0)))}
  ${sparkle(440, 120, 14, '#ffffff', Number(twinkle(1.7)))}
  ${sparkle(456, 400, 18, '#ffffff', Number(twinkle(3.1)))}
  ${sparkle(62, 380, 12, '#ffffff', Number(twinkle(4.4)))}
  <g transform="translate(0 ${bob.toFixed(1)}) rotate(${tilt.toFixed(1)} 256 420)">
    <path d="M352 372 L436 430 L420 446 L398 436 L404 452 L338 404 Z" fill="${c.deep}" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/>
    <path d="M236 448 l-8 22 M236 448 l6 22 M290 448 l-6 22 M290 448 l8 22" stroke="#ff9aa8" stroke-width="9" stroke-linecap="round"/>
    <path d="M256 128 C352 128 398 214 398 300 C398 396 334 456 256 456 C170 456 112 396 112 304 C112 206 162 128 256 128 Z" fill="${c.body}" stroke="${INK}" stroke-width="7"/>
    <ellipse cx="238" cy="352" rx="98" ry="92" fill="${c.belly}" opacity="0.75"/>
    <path d="M140 230 C150 180 200 160 214 200 C226 236 210 296 170 306 C140 300 132 262 140 230 Z" fill="${c.shade}" opacity="0.9"/>
    <path d="M312 238 C376 250 392 330 368 392 C344 410 312 392 300 360 C290 320 292 270 312 238 Z" fill="${c.shade}" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/>
    <path d="M318 290 C340 300 350 330 346 356" stroke="${c.deep}" stroke-width="6" fill="none" stroke-linecap="round"/>
    ${eye}
    <g transform="rotate(${(-beakOpen).toFixed(1)} 202 268)">
      <path d="M202 266 C186 266 170 272 166 288 C178 298 194 292 206 280 Z" fill="#e2d2bb" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/>
    </g>
    ${talk > 0.2 ? `<path d="M198 268 C184 272 174 282 176 290 C188 290 198 282 204 272 Z" fill="#ff6f8e"/>` : ''}
    <path d="M208 234 C180 228 150 244 148 272 C148 290 160 296 166 288 C168 272 182 264 208 268 Z" fill="#f4ead9" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/>
    <ellipse cx="196" cy="300" rx="16" ry="10" fill="#ff8fb0" opacity="0.7"/>
  </g>
</svg>`;
}

/** Todos os quadros da foto animada. */
export function loritoAvatarFrames(): string[] {
  return Array.from({ length: LORITO_FRAMES }, (_, i) => loritoAvatarFrame(i));
}

/** Banner (1014×315): pôr do sol retrô e o Lorito de óculos escuros rindo, à direita. */
export function loritoBanner(): string {
  const W = 1014;
  const H = 315;
  const grid: string[] = [];
  for (let i = -14; i <= 14; i++) grid.push(`<line x1="${470 + i * 24}" y1="236" x2="${470 + i * 140}" y2="${H}"/>`);
  for (const y of [244, 256, 272, 292, 315]) grid.push(`<line x1="0" y1="${y}" x2="${W}" y2="${y}"/>`);
  const stripes = [190, 206, 220, 232].map((y, k) => `<rect x="300" y="${y}" width="340" height="${4 + k * 2}" fill="#000000"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#1c0b47"/><stop offset="0.45" stop-color="#6a1f8f"/>
      <stop offset="0.72" stop-color="#ff4f9a"/><stop offset="0.9" stop-color="#ffb34d"/>
    </linearGradient>
    <linearGradient id="sun" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fff27a"/><stop offset="0.6" stop-color="#ff9a4d"/><stop offset="1" stop-color="#ff4f9a"/>
    </linearGradient>
    <linearGradient id="lens" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#5b2a9e"/><stop offset="0.45" stop-color="#ff5fa2"/><stop offset="0.8" stop-color="#ffb34d"/><stop offset="1" stop-color="#fff27a"/>
    </linearGradient>
    <linearGradient id="head" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fff6c4"/><stop offset="1" stop-color="#ffd85a"/>
    </linearGradient>
    <mask id="sunCut">
      <rect width="${W}" height="${H}" fill="#ffffff"/>${stripes}
    </mask>
    <clipPath id="lensL"><path d="M612 118 L748 118 C752 170 728 200 680 200 C640 200 614 170 612 118 Z"/></clipPath>
    <clipPath id="lensR"><path d="M792 118 L924 118 C926 168 904 198 862 198 C822 198 796 170 792 118 Z"/></clipPath>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#sky)"/>
  ${sparkle(120, 40, 12, '#ffffff', 0.9)}
  ${sparkle(360, 70, 9, '#ffffff', 0.7)}
  ${sparkle(560, 30, 14, '#ffffff', 0.9)}
  ${sparkle(250, 120, 7, '#ffffff', 0.6)}
  <circle cx="470" cy="236" r="150" fill="url(#sun)" mask="url(#sunCut)"/>
  <rect y="236" width="${W}" height="${H - 236}" fill="#1c0838"/>
  <g stroke="#ff5fa2" stroke-opacity="0.7" stroke-width="2">${grid.join('')}</g>
  <!-- o Lorito de óculos: crista, cabeça, bochecha, óculos espelhados e bico rindo. Mais para baixo
       que o centro: no cartão, os botões ficam em cima à direita. -->
  <g transform="translate(-30 52)">
    <path d="M770 70 C790 10 860 -10 930 6 C880 16 840 40 820 76 Z" fill="#ffe680" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/>
    <path d="M796 64 C830 16 900 20 960 50 C900 48 860 62 836 86 Z" fill="#ffd24a" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/>
    <path d="M740 74 C750 30 790 4 840 2 C800 22 780 48 776 82 Z" fill="#fff1a8" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/>
    <path d="M600 330 C590 230 610 120 700 76 C790 36 900 60 940 150 C966 210 960 280 940 330 Z" fill="url(#head)" stroke="${INK}" stroke-width="7"/>
    <circle cx="866" cy="246" r="44" fill="#ff8a3d" opacity="0.9"/>
    <path d="M664 256 C632 254 606 270 602 296 C618 312 648 304 670 282 Z" fill="#e9c3b4" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/>
    <path d="M656 256 C634 260 618 272 612 288 C628 296 648 290 664 270 Z" fill="#ff6f8e"/>
    <path d="M668 204 C618 194 578 224 576 264 C576 284 588 290 594 282 C598 260 620 246 668 252 Z" fill="#f2d6c9" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/>
    <path d="M576 122 L946 122" stroke="${INK}" stroke-width="16" stroke-linecap="round"/>
    <path d="M612 118 L748 118 C752 170 728 200 680 200 C640 200 614 170 612 118 Z" fill="url(#lens)" stroke="${INK}" stroke-width="12" stroke-linejoin="round"/>
    <path d="M792 118 L924 118 C926 168 904 198 862 198 C822 198 796 170 792 118 Z" fill="url(#lens)" stroke="${INK}" stroke-width="12" stroke-linejoin="round"/>
    <g clip-path="url(#lensL)"><path d="M640 120 L664 120 L620 200 L596 200 Z M690 120 L704 120 L660 200 L646 200 Z" fill="#ffffff" opacity="0.75"/></g>
    <g clip-path="url(#lensR)"><path d="M820 120 L844 120 L800 200 L776 200 Z M870 120 L884 120 L840 200 L826 200 Z" fill="#ffffff" opacity="0.75"/></g>
  </g>
</svg>`;
}

interface Parrot {
  body: string;
  belly: string;
  wing: string;
  beak: string;
  cheek?: string;
  crest?: string;
}

const PARROTS: Parrot[] = [
  { body: '#6cc04a', belly: '#a8e27c', wing: '#3d8c2c', beak: '#3a3a3a' },
  { body: '#ffd84a', belly: '#fff09a', wing: '#e0a420', beak: '#f2b8a8', cheek: '#ff8a3d' },
  { body: '#7cc7f2', belly: '#c6edff', wing: '#3d8fd1', beak: '#f3d27a' },
  { body: '#e8423f', belly: '#ff8a6a', wing: '#2f6fd1', beak: '#f5efe6' },
  { body: '#f59bb8', belly: '#ffd3e0', wing: '#a6a6b8', beak: '#f1e6d8' },
  { body: '#f2f2f2', belly: '#ffffff', wing: '#c4c4c4', beak: '#9a9a9a', cheek: '#ff9a3d', crest: '#ffe066' },
  { body: '#ffa53a', belly: '#ffd34a', wing: '#3fae5a', beak: '#3a3a3a' },
  { body: '#3b5bdb', belly: '#7b94ff', wing: '#1f3aa6', beak: '#e0e0e0' },
  { body: '#9aa1aa', belly: '#c8ced6', wing: '#6e747c', beak: '#2b2b2b' },
  { body: '#2fbf9a', belly: '#8ef0d2', wing: '#178a6c', beak: '#ff8a3d' },
];

/** Um papagaio gordinho de adesivo, olhando para a esquerda, em (cx, cy). */
function parrot(cx: number, cy: number, p: Parrot, rot: number): string {
  const crest = p.crest
    ? `<path d="M${cx - 6} ${cy - 62} C${cx - 4} ${cy - 96} ${cx + 18} ${cy - 108} ${cx + 30} ${cy - 104} C${cx + 14} ${cy - 92} ${cx + 10} ${cy - 76} ${cx + 12} ${cy - 60} Z" fill="${p.crest}" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>`
    : '';
  return `<g transform="rotate(${rot} ${cx} ${cy})">
    ${crest}
    <path d="M${cx + 30} ${cy + 50} L${cx + 52} ${cy + 92} L${cx + 26} ${cy + 74} Z" fill="${p.wing}" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>
    <ellipse cx="${cx}" cy="${cy}" rx="54" ry="68" fill="${p.body}" stroke="${INK}" stroke-width="5"/>
    <ellipse cx="${cx - 8}" cy="${cy + 18}" rx="34" ry="40" fill="${p.belly}" opacity="0.85"/>
    <ellipse cx="${cx + 24}" cy="${cy + 14}" rx="22" ry="40" transform="rotate(-12 ${cx + 24} ${cy + 14})" fill="${p.wing}" stroke="${INK}" stroke-width="4"/>
    ${p.cheek ? `<circle cx="${cx - 20}" cy="${cy - 12}" r="11" fill="${p.cheek}"/>` : ''}
    <circle cx="${cx - 12}" cy="${cy - 32}" r="8" fill="${INK}"/>
    <circle cx="${cx - 15}" cy="${cy - 35}" r="2.6" fill="#ffffff"/>
    <path d="M${cx - 34} ${cy - 34} C${cx - 58} ${cy - 34} ${cx - 64} ${cy - 12} ${cx - 54} ${cy - 2} C${cx - 50} ${cy - 12} ${cx - 42} ${cy - 16} ${cx - 32} ${cy - 14} Z" fill="${p.beak}" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>
  </g>`;
}

/** Fundo do cartão (1020×2100): papagaios de todas as cores, em fileiras tortas. */
export function loritoBackground(): string {
  const W = 1020;
  const H = 2100;
  const birds: string[] = [];
  let n = 0;
  // sobra dos lados: inclinado, o padrão precisa cobrir os cantos
  for (let row = -2; row * 150 < H + 300; row++) {
    for (let col = -3; col * 140 < W + 300; col++) {
      const cx = col * 140 + (row % 2 === 0 ? 0 : 70) + 40;
      const cy = row * 150 + 60;
      const p = PARROTS[(row * 3 + col * 7 + 100) % PARROTS.length]!;
      birds.push(parrot(cx, cy, p, ((n * 37) % 21) - 10));
      n++;
    }
  }
  // Escurece de cima para baixo: os papagaios aparecem bem perto da foto, e o texto do cartão (mais
  // embaixo) fica legível.
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <defs>
    <linearGradient id="dim" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#1b1446" stop-opacity="0"/><stop offset="0.16" stop-color="#1b1446" stop-opacity="0.1"/>
      <stop offset="0.3" stop-color="#1b1446" stop-opacity="0.55"/><stop offset="0.6" stop-color="#1b1446" stop-opacity="0.78"/>
      <stop offset="1" stop-color="#1b1446" stop-opacity="0.9"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="#ffe9c7"/>
  <g transform="rotate(-12 ${W / 2} ${H / 2})">${birds.join('')}</g>
  <rect width="${W}" height="${H}" fill="url(#dim)"/>
</svg>`;
}
