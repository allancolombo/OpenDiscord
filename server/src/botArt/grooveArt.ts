/**
 * O visual do Groove, desenhado aqui mesmo em SVG e em estilo anime, como os cartões dele: cores chapadas,
 * contorno grosso e dentes de serra. A foto é animada (GIF): ele curte o som, com os discos do fone
 * girando e o equalizador na lente. O banner é a banda dele com o letreiro; o fundo do cartão é um pôster
 * de show. O servidor transforma em imagem ao subir (botProfile.ts); para trocar, mude aqui e aumente a
 * versão em groove.ts. Sem <text>: o servidor não tem fontes instaladas.
 */
import { GROOVE_LOOKS, INK, grooveAnime, vinyl, type GrooveLook, type GroovePose } from './grooveAnime.js';
import { halftone, logo } from './logo.js';

const MINT = '#a6f2bf';
const ORANGE = '#ff5a2a';

/** Quadros da foto: dois compassos, e o último encaixa no primeiro. */
const FRAMES = 30;
export const GROOVE_FRAME_MS = 80;

/** Foto: `i` de 0 a FRAMES - 1. */
function avatarFrame(i: number): string {
  const t = i / FRAMES;
  const hop = Math.abs(Math.sin(4 * Math.PI * t)); // quatro batidas por volta
  const tilt = 5 * Math.sin(4 * Math.PI * t);
  const wave = 9 * Math.sin(8 * Math.PI * t);
  const motion = { beat: (t * 4) % 1, spin: t * 360, wave: [wave, -wave] as [number, number] };
  // Duas cenas: o sorrisão, olhando de um lado para o outro, e a dança de olho fechado.
  const glance: [number, number] = i < 5 ? [0, 0] : i < 11 ? [6, 1] : i < 15 ? [-6, 0] : [0, 0];
  const look: GrooveLook = i < 18 ? { ...GROOVE_LOOKS['groove-toca'], look: glance, ...motion, front: '' } : { ...GROOVE_LOOKS['groove-danca'], ...motion, front: '' };
  // Ondas de som saindo dele: a de fora some enquanto a próxima nasce.
  const waves = [0, 1, 2]
    .map((k) => {
      const p = (t * 2 + k / 3) % 1;
      return `<circle cx="256" cy="262" r="${(150 + 220 * p).toFixed(0)}" fill="none" stroke="#4fd98a" stroke-width="${(26 * (1 - p)).toFixed(1)}"/>`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <rect width="512" height="512" fill="${MINT}"/>
  ${waves}
  <g transform="translate(256 ${(546 - 13 * hop).toFixed(1)}) rotate(${tilt.toFixed(1)}) scale(2.5 ${(2.5 * (0.97 + 0.03 * hop)).toFixed(3)}) translate(-100 -204)">
    ${grooveAnime('a', look)}
  </g>
</svg>`;
}

/** Todos os quadros da foto animada. */
export const grooveAvatarFrames = () => Array.from({ length: FRAMES }, (_, i) => avatarFrame(i));

/** Barras de equalizador de contorno grosso, subindo de `bottom`. */
function equalizer(x: number, bottom: number, w: number, heights: number[], colors: string[]): string {
  return heights
    .map((h, i) => `<rect x="${x + i * w * 1.28}" y="${bottom - h}" width="${w}" height="${h + 20}" fill="${colors[i % colors.length]}" stroke="${INK}" stroke-width="5"/>`)
    .join('');
}

/** Fileira de dentes de serra pendurada na linha que vai de (0, y1) a (w, y2). */
function teeth(w: number, y1: number, y2: number, size: number): string {
  let d = `M-40 ${y1 - 6}`;
  const n = Math.ceil(w / size) + 1;
  for (let i = 0; i <= n; i++) {
    const x = i * size - size / 2;
    const y = y1 + ((y2 - y1) * x) / w;
    d += ` L${x.toFixed(0)} ${y.toFixed(0)} L${(x + size / 2).toFixed(0)} ${(y + size * 0.62).toFixed(0)}`;
  }
  return `<path d="${d} L${w + 60} ${y2 - 6} Z" fill="#ffffff" stroke="${INK}" stroke-width="7" stroke-linejoin="round"/>
    <path d="M-40 ${y1} L${w + 40} ${y2}" stroke="${INK}" stroke-width="20"/>`;
}

/**
 * Banner (1014×315): a banda. No cartão, a foto cobre a esquerda embaixo e os botões ficam em cima à
 * direita, então o letreiro fica embaixo à direita e a banda aparece atrás dele.
 */
export function grooveBanner(): string {
  const W = 1014;
  const H = 315;
  const band: [GroovePose, number, number, string, string][] = [
    ['groove-dorme', 90, 0.8, '#7cc7ff', '#ff8ac8'],
    ['groove-dj', 258, 0.88, '#ff8ac8', '#ffe14a'],
    ['groove-toca', 436, 0.98, '#ffcf2e', '#b8f23a'],
    ['groove-danca', 612, 0.94, '#b8f23a', '#ff7a3a'],
    ['groove-amor', 780, 0.9, '#c9a2ff', '#7de8ff'],
    ['groove-erro', 940, 0.84, '#ffffff', '#ff5a6a'],
  ];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <defs>${halftone('dots', 13, 3, INK, 0.16)}</defs>
  <rect width="${W}" height="${H}" fill="${MINT}"/>
  <path d="M560 0 L1014 0 L1014 315 L430 315 Z" fill="${ORANGE}"/>
  <path d="M530 0 L560 0 L430 315 L400 315 Z" fill="${INK}"/>
  ${equalizer(6, H, 34, [150, 232, 190, 270, 120, 214, 168, 250, 140, 206, 260, 176, 236, 130, 220, 180, 262, 150, 210, 240, 160, 226, 190, 250], ['#5fe39b', '#ffcf2e', '#5fe39b', '#ff8a5a'])}
  <rect width="${W}" height="${H}" fill="url(#dots)"/>
  ${band.map(([pose, x, s, hoodie, streak], i) => `<g transform="translate(${x} 112) scale(${s}) translate(-100 -92)">${grooveAnime(`c${i}`, { ...GROOVE_LOOKS[pose], hoodie, streak, front: '' } as GrooveLook)}</g>`).join('')}
  ${logo('GROOVE', 380, 200, 0.82, INK, ['#fff27a', '#ffc21f', ORANGE], vinyl(0, 0, 47, '#b8f23a', 30))}
</svg>`;
}

/** Os quadros do pôster, de cima para baixo: expressão, onde começa, altura, cor e centro do Groove. */
const PANELS: { pose: GroovePose; y: number; h: number; color: string; at: [number, number]; scale: number }[] = [
  { pose: 'groove-mestre', y: 0, h: 800, color: '#6fe6a0', at: [765, 545], scale: 1.85 },
  { pose: 'groove-toca', y: 800, h: 560, color: '#ff7a3a', at: [765, 1070], scale: 1.95 },
  { pose: 'groove-dj', y: 1360, h: 340, color: '#8a6cf0', at: [740, 1590], scale: 1.7 },
  { pose: 'groove-danca', y: 1700, h: 400, color: '#ffcf2e', at: [780, 1930], scale: 1.7 },
];

/**
 * Fundo do cartão (1020×2100): o pôster. O texto do cartão fica à esquerda, então o Groove fica à
 * direita. O cartão mostra o meio da imagem: no baixinho (o que quase todo mundo vê) aparece o segundo
 * quadro; no alto (com os botões de quem cuida do servidor), também o primeiro.
 */
export function grooveBackground(): string {
  const W = 1020;
  const H = 2100;
  const cut = (i: number) => (i === 0 || i === PANELS.length ? 0 : i % 2 ? 40 : -40); // as bordas alternam a inclinação
  const panel = (p: (typeof PANELS)[number], i: number) => {
    const shape = `M0 ${p.y + cut(i)} L${W} ${p.y - cut(i)} L${W} ${p.y + p.h - cut(i + 1)} L0 ${p.y + p.h + cut(i + 1)} Z`;
    const [x, y] = p.at;
    // Sulcos de vinil em volta dele, como ondas de som.
    const rings = Array.from({ length: 12 }, (_, k) => `<circle cx="${x}" cy="${y}" r="${230 + k * 64}"/>`).join('');
    return `<defs><clipPath id="k${i}"><path d="${shape}"/></clipPath></defs>
    <g clip-path="url(#k${i})">
      <path d="${shape}" fill="${p.color}"/>
      <g fill="none" stroke="${INK}" stroke-opacity="0.16" stroke-width="20">${rings}</g>
      <path d="${shape}" fill="url(#dots)"/>
      <g transform="translate(${x} ${y}) rotate(${i % 2 ? -5 : 5}) scale(${p.scale}) translate(-100 -92)">${grooveAnime(`s${i}`, GROOVE_LOOKS[p.pose])}</g>
    </g>`;
  };
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <defs>
    <linearGradient id="dim" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0.6" stop-color="#04201a" stop-opacity="0"/><stop offset="0.8" stop-color="#04201a" stop-opacity="0.6"/>
      <stop offset="1" stop-color="#04201a" stop-opacity="0.85"/>
    </linearGradient>
    <linearGradient id="side" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#04201a" stop-opacity="0.8"/><stop offset="0.45" stop-color="#04201a" stop-opacity="0.58"/>
      <stop offset="0.68" stop-color="#04201a" stop-opacity="0"/>
    </linearGradient>
    ${halftone('dots', 26, 6, INK, 0.16)}
  </defs>
  ${PANELS.map(panel).join('')}
  ${PANELS.map((p, i) => (i ? teeth(W, p.y + cut(i), p.y - cut(i), 85) : '')).join('')}
  <rect width="${W}" height="${H}" fill="url(#side)"/>
  <rect width="${W}" height="${H}" fill="url(#dim)"/>
</svg>`;
}
