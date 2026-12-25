/**
 * O visual do Lorito, desenhado aqui mesmo em SVG e em estilo anime, como os cartões dele. A foto é
 * animada (GIF): ele acena rindo, dá uma piscada e fica com os olhos brilhando. O banner é a abertura
 * do "anime", com o elenco de expressões e o letreiro; o fundo do cartão é uma página de mangá. O
 * servidor transforma em imagem ao subir (botProfile.ts); para trocar, mude aqui e aumente a versão em
 * lorito.ts. Sem <text>: o servidor não tem fontes instaladas.
 */
import { INK, LOOKS, loritoAnime, speedLines, star, yellowStar, type Look } from './loritoAnime.js';
import { halftone, logo } from './logo.js';

/** Quadros da foto animada. */
export const LORITO_FRAMES = 30;
/** Tempo de cada quadro (ms): a volta inteira leva ~2,4 s. */
export const LORITO_FRAME_MS = 80;

/** Um quadro da foto: `i` de 0 a LORITO_FRAMES - 1. */
export function loritoAvatarFrame(i: number): string {
  const t = i / LORITO_FRAMES;
  const hop = Math.abs(Math.sin(3 * Math.PI * t)); // três pulinhos por volta
  const squash = 1 + 0.035 * (1 - hop);
  const tilt = 4 * Math.sin(2 * Math.PI * t);
  const wave = 16 * Math.sin(8 * Math.PI * t);
  const crest = 7 * Math.sin(6 * Math.PI * t + 0.6);
  const talk = i % 4 < 2 ? 'open' : 'closed';
  // Três cenas: rindo e acenando, a piscada com a estrela, os olhos brilhando.
  const pop = (from: number) => Math.min(1, (i - from + 1) / 3);
  const look: Look =
    i < 12
      ? { ...LOOKS.feliz, mouth: talk, wave: [wave, -wave], crest }
      : i < 21
        ? { eyes: i === 12 ? 'half' : 'wink', mouth: i < 14 ? 'open' : 'closed', wings: ['down', 'up'], wave: [0, wave], crest, blush: true, front: i > 12 ? yellowStar(174, 62, 20 * pop(13)) : '' }
        : { eyes: i === 21 || i === 29 ? 'half' : 'shine', mouth: talk, wings: ['up', 'up'], wave: [wave / 2, wave / 2], crest, blush: true };
  const twinkle = (k: number) => (0.35 + 0.65 * Math.abs(Math.sin(2 * Math.PI * t + k))).toFixed(2);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#ff4fa3"/><stop offset="0.5" stop-color="#a14dff"/><stop offset="1" stop-color="#4a2bd0"/>
    </linearGradient>
    ${halftone('dots', 22, 5, INK, 0.22)}
  </defs>
  <rect width="512" height="512" fill="url(#bg)"/>
  <rect width="512" height="512" fill="url(#dots)"/>
  <!-- as linhas andam de dois em dois quadros, como em anime (e o GIF fica menor) -->
  <path d="${speedLines(256, 290, 460, 48, Math.floor(i / 2) / (LORITO_FRAMES / 2))}" fill="#ffffff" fill-opacity="0.42"/>
  <path d="${star(66, 78, 30)}" fill="#ffffff" opacity="${twinkle(0)}"/>
  <path d="${star(452, 118, 22)}" fill="#ffffff" opacity="${twinkle(1.8)}"/>
  <path d="${star(42, 402, 18)}" fill="#ffffff" opacity="${twinkle(3.4)}"/>
  <g transform="translate(256 ${(540 - 14 * hop).toFixed(1)}) rotate(${tilt.toFixed(1)}) scale(${(2.6 * squash).toFixed(3)} ${(2.6 / squash).toFixed(3)}) translate(-100 -186)">
    ${loritoAnime('a', look)}
  </g>
</svg>`;
}

/** Todos os quadros da foto animada. */
export function loritoAvatarFrames(): string[] {
  return Array.from({ length: LORITO_FRAMES }, (_, i) => loritoAvatarFrame(i));
}

/** Pétalas de cerejeira espalhadas: [x, y, giro, tamanho]. */
const petals = (list: [number, number, number, number][]) =>
  list.map(([x, y, r, s]) => `<path d="M0 -12 C10 -8 11 6 0 13 C-11 6 -10 -8 0 -12 Z" transform="translate(${x} ${y}) rotate(${r}) scale(${s})" fill="#ffe3f1"/>`).join('');

/**
 * Banner (1014×315): a abertura do anime. No cartão, a foto cobre a esquerda embaixo e os botões ficam
 * em cima à direita, então o letreiro fica embaixo à direita e o elenco aparece atrás dele.
 */
export function loritoBanner(): string {
  const W = 1014;
  const H = 315;
  const cast: [keyof typeof LOOKS, number, number][] = [
    ['choro', 92, 0.86],
    ['mistico', 258, 0.94],
    ['campeao', 432, 1],
    ['brilho', 596, 1.06],
    ['amor', 764, 1],
    ['feliz', 930, 0.94],
  ];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="1" y2="0.5">
      <stop offset="0" stop-color="#4a2bd0"/><stop offset="0.5" stop-color="#d93fae"/><stop offset="1" stop-color="#ff8a4d"/>
    </linearGradient>
    ${halftone('dots', 13, 3, INK, 0.24)}
  </defs>
  <rect width="${W}" height="${H}" fill="url(#sky)"/>
  <path d="${speedLines(560, 190, 1100, 72)}" fill="#ffffff" fill-opacity="0.34"/>
  <rect width="${W}" height="${H}" fill="url(#dots)"/>
  ${cast.map(([pose, x, s], i) => `<g transform="translate(${x} 116) scale(${s}) translate(-100 -88)">${loritoAnime(`c${i}`, LOOKS[pose])}</g>`).join('')}
  ${petals([[30, 40, 20, 1], [180, 26, 100, 0.8], [345, 60, -30, 1], [512, 28, 60, 0.8], [682, 34, 10, 1], [850, 30, -50, 0.9], [990, 210, 40, 1], [350, 250, 80, 0.9]])}
  ${logo('LORITO', 398, 194, 0.85, INK, ['#fff27a', '#ffb52e', '#ff3d8f'], `<path d="${star(0, 0, 40)}" fill="#ffffff" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/>`)}
</svg>`;
}

/** Os quadrinhos do fundo, de cima para baixo: expressão, onde começa, altura, cores e centro do Lorito. */
const PANELS: { pose: keyof typeof LOOKS; y: number; h: number; from: string; to: string; at: [number, number]; scale: number }[] = [
  { pose: 'brilho', y: 0, h: 800, from: '#ff4fa3', to: '#7c3bff', at: [775, 540], scale: 2 },
  { pose: 'feliz', y: 800, h: 560, from: '#ff8a4d', to: '#ff3d8f', at: [770, 1070], scale: 2.1 },
  { pose: 'mistico', y: 1360, h: 340, from: '#9a4dff', to: '#2a0f66', at: [720, 1590], scale: 1.8 },
  { pose: 'campeao', y: 1700, h: 400, from: '#ffa01f', to: '#f0304f', at: [800, 1930], scale: 1.8 },
];

/**
 * Fundo do cartão (1020×2100): uma página de mangá. O texto do cartão fica à esquerda, então o Lorito
 * fica à direita. O cartão mostra o meio da imagem: no baixinho (o que quase todo mundo vê) aparece o
 * segundo quadrinho; no alto (com os botões de quem cuida do servidor), também o primeiro.
 */
export function loritoBackground(): string {
  const W = 1020;
  const H = 2100;
  const cut = (i: number) => (i === 0 || i === PANELS.length ? 0 : i % 2 ? 40 : -40); // as bordas alternam a inclinação
  const panel = (p: (typeof PANELS)[number], i: number) => {
    const shape = `M0 ${p.y + cut(i)} L${W} ${p.y - cut(i)} L${W} ${p.y + p.h - cut(i + 1)} L0 ${p.y + p.h + cut(i + 1)} Z`;
    const [x, y] = p.at;
    return `<defs>
      <linearGradient id="p${i}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${p.from}"/><stop offset="1" stop-color="${p.to}"/></linearGradient>
      <clipPath id="k${i}"><path d="${shape}"/></clipPath>
    </defs>
    <g clip-path="url(#k${i})">
      <path d="${shape}" fill="url(#p${i})"/>
      <path d="${speedLines(x, y, 1300, 72)}" fill="#ffffff" fill-opacity="0.34"/>
      <path d="${shape}" fill="url(#dots)"/>
      <g transform="translate(${x} ${y}) rotate(${i % 2 ? -4 : 5}) scale(${p.scale}) translate(-100 -88)">${loritoAnime(`s${i}`, LOOKS[p.pose])}</g>
    </g>`;
  };
  const edge = (i: number) => {
    const y = PANELS[i]!.y;
    const line = (dy: number) => `M-20 ${y + cut(i) + dy} L${W + 20} ${y - cut(i) + dy}`;
    return `<path d="${line(0)}" stroke="#ffffff" stroke-width="22"/><path d="${line(-13)} ${line(13)}" stroke="${INK}" stroke-width="7"/>`;
  };
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <defs>
    <linearGradient id="dim" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0.6" stop-color="#1b0b3a" stop-opacity="0"/><stop offset="0.8" stop-color="#1b0b3a" stop-opacity="0.6"/>
      <stop offset="1" stop-color="#1b0b3a" stop-opacity="0.85"/>
    </linearGradient>
    <linearGradient id="side" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#1b0b3a" stop-opacity="0.78"/><stop offset="0.45" stop-color="#1b0b3a" stop-opacity="0.55"/>
      <stop offset="0.68" stop-color="#1b0b3a" stop-opacity="0"/>
    </linearGradient>
    ${halftone('dots', 26, 6, INK, 0.2)}
  </defs>
  ${PANELS.map(panel).join('')}
  ${PANELS.map((_, i) => (i ? edge(i) : '')).join('')}
  ${petals([[560, 400, 20, 2], [970, 420, 110, 1.7], [520, 690, -30, 1.8], [540, 900, 60, 2], [975, 880, 80, 1.6], [500, 1220, 40, 1.7], [985, 1250, 10, 1.6]])}
  <rect width="${W}" height="${H}" fill="url(#side)"/>
  <rect width="${W}" height="${H}" fill="url(#dim)"/>
</svg>`;
}
