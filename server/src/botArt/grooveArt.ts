/**
 * O visual do Groove, desenhado aqui mesmo em SVG: gibi e videogame antigo em fundo verde. O disco
 * de vinil de fone e óculos é a foto; o banner diz PRESS PLAY com um equalizador; o fundo do cartão
 * é um degradê verde com adesivos dos comandos. O servidor transforma em imagem ao subir
 * (botProfile.ts); para trocar, mude aqui e aumente a versão em groove.ts.
 */
import { bolt, burst, invader, pixelText, pixelWidth, sparkle } from './pixel.js';

const INK = '#151515';

/** O disco de vinil com fone vermelho e preto, óculos redondos, piscando e de língua de fora. */
function mascot(): string {
  return `
  <circle cx="256" cy="300" r="162" fill="#ffffff" stroke="${INK}" stroke-width="7"/>
  <path d="M118 300 C118 82 394 82 394 300" stroke="${INK}" stroke-width="38" fill="none" stroke-linecap="round"/>
  <path d="M118 300 C118 82 394 82 394 300" stroke="#ff3b3b" stroke-width="9" fill="none" stroke-linecap="round"/>
  <circle cx="256" cy="300" r="148" fill="url(#disc)" stroke="${INK}" stroke-width="5"/>
  <g fill="none" stroke="#ffffff" stroke-opacity="0.1" stroke-width="3">
    <circle cx="256" cy="300" r="132"/><circle cx="256" cy="300" r="116"/><circle cx="256" cy="300" r="100"/><circle cx="256" cy="300" r="86"/>
  </g>
  <path d="M150 236 A124 124 0 0 1 238 178" stroke="#ffffff" stroke-opacity="0.32" stroke-width="12" fill="none" stroke-linecap="round"/>
  <circle cx="256" cy="304" r="74" fill="url(#label)" stroke="${INK}" stroke-width="6"/>
  <ellipse cx="214" cy="326" rx="12" ry="7" fill="#ff7a9c" opacity="0.75"/>
  <ellipse cx="300" cy="326" rx="12" ry="7" fill="#ff7a9c" opacity="0.75"/>
  <path d="M206 300 Q226 284 246 300" stroke="${INK}" stroke-width="7" fill="none" stroke-linecap="round"/>
  <ellipse cx="287" cy="298" rx="10" ry="13" fill="${INK}"/>
  <circle cx="291" cy="292" r="4" fill="#ffffff"/>
  <circle cx="226" cy="298" r="27" fill="#ffffff" fill-opacity="0.16" stroke="${INK}" stroke-width="6"/>
  <circle cx="288" cy="298" r="27" fill="#ffffff" fill-opacity="0.16" stroke="${INK}" stroke-width="6"/>
  <path d="M253 294 Q257 288 261 294" stroke="${INK}" stroke-width="6" fill="none" stroke-linecap="round"/>
  <path d="M298 284 L306 276" stroke="#ffffff" stroke-width="4" stroke-linecap="round" opacity="0.8"/>
  <path d="M234 334 Q257 356 282 334" stroke="${INK}" stroke-width="7" fill="none" stroke-linecap="round"/>
  <path d="M256 344 Q258 368 270 366 Q280 362 276 342 Z" fill="#ff5d7e" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>
  <rect x="80" y="240" width="70" height="124" rx="30" fill="#1d1d1d" stroke="${INK}" stroke-width="6"/>
  <rect x="362" y="240" width="70" height="124" rx="30" fill="#1d1d1d" stroke="${INK}" stroke-width="6"/>
  <rect x="93" y="254" width="44" height="96" rx="20" fill="none" stroke="#ff3b3b" stroke-width="7"/>
  <rect x="375" y="254" width="44" height="96" rx="20" fill="none" stroke="#ff3b3b" stroke-width="7"/>
  <rect x="100" y="266" width="9" height="40" rx="4.5" fill="#ffffff" opacity="0.4"/>
  <rect x="382" y="266" width="9" height="40" rx="4.5" fill="#ffffff" opacity="0.4"/>`;
}

const DEFS = `
    <radialGradient id="disc" cx="38%" cy="30%" r="80%">
      <stop offset="0" stop-color="#3b3b3b"/><stop offset="1" stop-color="#0c0c0c"/>
    </radialGradient>
    <linearGradient id="label" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#ffc21e"/><stop offset="1" stop-color="#ff5a1f"/>
    </linearGradient>
    <linearGradient id="hot" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fff04a"/><stop offset="0.5" stop-color="#ff9a1f"/><stop offset="1" stop-color="#ff3b2f"/>
    </linearGradient>
    <pattern id="dots" width="18" height="18" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <circle cx="9" cy="9" r="3.6" fill="#0a6a4c"/>
    </pattern>
    <pattern id="checks" width="36" height="36" patternUnits="userSpaceOnUse">
      <rect width="18" height="18" fill="#ffffff" opacity="0.08"/><rect x="18" y="18" width="18" height="18" fill="#ffffff" opacity="0.08"/>
    </pattern>`;

/** Foto: o disco mascote numa explosão de gibi, em verde-limão com retícula. */
export function grooveAvatar(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs>${DEFS}
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#d6f531"/><stop offset="0.55" stop-color="#5fe36a"/><stop offset="1" stop-color="#14cdb4"/>
    </linearGradient>
    <radialGradient id="fade" cx="88%" cy="90%" r="62%">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.55"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
    <mask id="corner"><rect width="512" height="512" fill="url(#fade)"/></mask>
  </defs>
  <rect width="512" height="512" fill="url(#bg)"/>
  <rect width="512" height="512" fill="url(#dots)" mask="url(#corner)"/>
  ${burst(256, 268, 250, 16, 'url(#hot)', INK, 8)}
  ${invader(40, 44, 7, '#0d5a40')}
  ${invader(412, 448, 6, '#0d5a40', 1)}
  ${sparkle(452, 120, 24, '#ffffff')}
  ${sparkle(58, 340, 15, '#ffffff')}
  ${bolt(392, 372, 96, 18)}
  ${mascot()}
</svg>`;
}

/** Equalizador de quadradinhos: colunas de alturas fixas, verde embaixo e vermelho no topo. */
function equalizer(x: number, bottom: number, cell: number, heights: number[]): string {
  let out = '';
  heights.forEach((h, i) => {
    for (let k = 0; k < h; k++) {
      const color = k >= 7 ? '#ff3b2f' : k >= 5 ? '#ffd23f' : '#b9ff4a';
      out += `<rect x="${x + i * (cell + 6)}" y="${bottom - (k + 1) * (cell * 0.62 + 5)}" width="${cell}" height="${cell * 0.62}" fill="${color}" stroke="${INK}" stroke-width="3"/>`;
    }
  });
  return out;
}

/**
 * Banner (1014×315, o do cartão em 3×): PRESS PLAY de videogame, equalizador e grade retrô. No
 * cartão, os botões ficam em cima à direita (até ~150 de altura) e a foto embaixo à esquerda (de
 * x 48 a 312, a partir de y 171): o letreiro fica no meio, abaixo dos botões.
 */
export function grooveBanner(): string {
  const W = 1014;
  const H = 315;
  const px = 10;
  const ty = 150;
  const grid: string[] = [];
  // grade em perspectiva (chão de fliperama), da linha do horizonte para baixo
  for (let i = -12; i <= 12; i++) grid.push(`<line x1="${640 + i * 22}" y1="226" x2="${640 + i * 150}" y2="${H}" />`);
  for (const y of [236, 250, 268, 290, 315]) grid.push(`<line x1="0" y1="${y}" x2="${W}" y2="${y}" />`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <defs>${DEFS}
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#0e9f48"/><stop offset="0.55" stop-color="#22c55e"/><stop offset="1" stop-color="#10b38a"/>
    </linearGradient>
    <linearGradient id="floor" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#063f2a" stop-opacity="0"/><stop offset="1" stop-color="#063f2a" stop-opacity="0.6"/>
    </linearGradient>
    <radialGradient id="fade" cx="100%" cy="0%" r="70%">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.5"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
    <mask id="corner"><rect width="${W}" height="${H}" fill="url(#fade)"/></mask>
    <linearGradient id="txt" gradientUnits="userSpaceOnUse" x1="0" y1="${ty}" x2="0" y2="${ty + 7 * px}">
      <stop offset="0" stop-color="#fff04a"/><stop offset="0.5" stop-color="#ff9a1f"/><stop offset="1" stop-color="#ff3b2f"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/>
  <rect width="${W}" height="${H}" fill="url(#checks)"/>
  <rect width="${W}" height="${H}" fill="url(#dots)" mask="url(#corner)"/>
  <rect y="226" width="${W}" height="${H - 226}" fill="url(#floor)"/>
  <g stroke="#b9ff4a" stroke-opacity="0.45" stroke-width="2">${grid.join('')}</g>
  ${burst(150, 88, 84, 14, 'url(#hot)', INK, 6)}
  <path d="M130 54 L186 88 L130 122 Z" fill="${INK}"/>
  <path d="M138 70 L168 88 L138 106 Z" fill="#ffffff"/>
  <g transform="rotate(-4 600 185)">
    ${pixelText('PRESS PLAY', 330, ty, px, 'url(#txt)', { outline: INK, outlineWidth: 4, shadow: '#073d24', shadowOffset: 8 })}
  </g>
  ${equalizer(898, 306, 20, [4, 7, 5, 8])}
  ${invader(330, 44, 7, '#0a4f36')}
  ${invader(560, 90, 5, '#0a4f36', 1)}
  ${sparkle(470, 40, 16, '#ffffff')}
  ${sparkle(640, 120, 11, '#ffffff', 0.85)}
  ${sparkle(270, 140, 9, '#ffffff', 0.8)}
  ${bolt(250, 16, 64, -14)}
  ${bolt(700, 20, 70, 12)}
</svg>`;
}

/** Etiqueta de comando (preta, torta, com o símbolo do botão), centro (cx, cy). */
function tag(label: string, cx: number, cy: number, rot: number, symbol: 'play' | 'skip' | 'loop' | 'queue'): string {
  const px = 9;
  const w = pixelWidth(label) * px + 120;
  const h = 7 * px + 44;
  const x0 = cx - w / 2;
  const y0 = cy - h / 2;
  const sx = x0 + 52;
  const sy = cy;
  const icon = {
    play: `<path d="M${sx - 12} ${sy - 16} L${sx + 16} ${sy} L${sx - 12} ${sy + 16} Z" fill="${INK}"/>`,
    skip: `<path d="M${sx - 16} ${sy - 14} L${sx + 2} ${sy} L${sx - 16} ${sy + 14} Z M${sx} ${sy - 14} L${sx + 18} ${sy} L${sx} ${sy + 14} Z" fill="${INK}"/>`,
    loop: `<path d="M${sx - 14} ${sy + 4} A15 15 0 1 1 ${sx + 4} ${sy + 15}" stroke="${INK}" stroke-width="6" fill="none"/><path d="M${sx - 24} ${sy - 2} L${sx - 14} ${sy + 12} L${sx - 4} ${sy - 2} Z" fill="${INK}"/>`,
    queue: `<rect x="${sx - 16}" y="${sy - 13}" width="32" height="6" fill="${INK}"/><rect x="${sx - 16}" y="${sy - 3}" width="32" height="6" fill="${INK}"/><rect x="${sx - 16}" y="${sy + 7}" width="22" height="6" fill="${INK}"/>`,
  }[symbol];
  return `<g transform="rotate(${rot} ${cx} ${cy})">
    <path d="M${x0 + 14} ${y0} L${x0 + w} ${y0 + 6} L${x0 + w - 12} ${y0 + h} L${x0} ${y0 + h - 8} Z" fill="${INK}" stroke="#ffffff" stroke-width="6" stroke-linejoin="round"/>
    <circle cx="${sx}" cy="${sy}" r="30" fill="#ffffff"/>
    ${icon}
    ${pixelText(label, x0 + 98, cy - (7 * px) / 2, px, '#ffffff')}
  </g>`;
}

/** Vinil pequeno de adesivo. */
function record(cx: number, cy: number, r: number): string {
  return `<g>
    <circle cx="${cx}" cy="${cy}" r="${r + 8}" fill="#ffffff" stroke="${INK}" stroke-width="5"/>
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#disc)"/>
    <circle cx="${cx}" cy="${cy}" r="${r * 0.72}" fill="none" stroke="#ffffff" stroke-opacity="0.1" stroke-width="3"/>
    <circle cx="${cx}" cy="${cy}" r="${r * 0.36}" fill="url(#label)"/>
    <circle cx="${cx}" cy="${cy}" r="${r * 0.08}" fill="${INK}"/>
  </g>`;
}

/** Fundo do cartão (1020×2100): degradê limão→verde-água→verde escuro, com os adesivos em cima. */
export function grooveBackground(): string {
  const W = 1020;
  const H = 2100;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <defs>${DEFS}
    <linearGradient id="bg" x1="0" y1="0" x2="0.35" y2="1">
      <stop offset="0" stop-color="#d4f42e"/><stop offset="0.28" stop-color="#4fdf72"/>
      <stop offset="0.55" stop-color="#14c3a8"/><stop offset="1" stop-color="#0a4a3c"/>
    </linearGradient>
    <radialGradient id="fadeA" cx="100%" cy="22%" r="45%">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.55"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="fadeB" cx="0%" cy="58%" r="40%">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.45"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
    <mask id="mA"><rect width="${W}" height="${H}" fill="url(#fadeA)"/></mask>
    <mask id="mB"><rect width="${W}" height="${H}" fill="url(#fadeB)"/></mask>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/>
  <rect width="${W}" height="${H}" fill="url(#dots)" mask="url(#mA)"/>
  <rect width="${W}" height="${H}" fill="url(#dots)" mask="url(#mB)"/>
  <!-- O banner cobre os primeiros 315 px e a foto fica à esquerda, até ~435; o texto do cartão fica
       à esquerda: os adesivos vão na coluna da direita. -->
  <g opacity="0.9">
  ${tag('PLAY', 800, 660, 8, 'play')}
  ${tag('SKIP', 830, 870, -6, 'skip')}
  ${tag('LOOP', 780, 1070, 7, 'loop')}
  ${tag('QUEUE', 800, 1280, -8, 'queue')}
  </g>
  ${bolt(560, 360, 80, -12)}
  ${bolt(640, 420, 56, 10)}
  <g transform="translate(900 440) rotate(14) scale(0.7)">
    <path d="M-70 -46 C-70 -98 0 -98 0 -50 C0 -98 70 -98 70 -46 C70 0 20 30 0 64 C-20 30 -70 0 -70 -46 Z" fill="#7ff0a4" stroke="#e6332a" stroke-width="12" stroke-linejoin="round"/>
    <path d="M30 50 L80 96 L44 40 Z" fill="#e6332a"/>
  </g>
  ${bolt(560, 1100, 90, 20)}
  ${bolt(600, 470, 70, -10)}
  ${record(880, 1470, 64)}
  ${invader(470, 760, 8, '#0b5a40')}
  ${invader(900, 1700, 9, '#0b5a40', 1)}
  ${invader(120, 1820, 8, '#0b5a40')}
  ${sparkle(980, 360, 22, '#ffffff')}
  ${sparkle(560, 930, 18, '#ffffff', 0.85)}
  ${sparkle(640, 1520, 24, '#ffffff', 0.7)}
  ${sparkle(150, 1560, 18, '#ffffff', 0.6)}
</svg>`;
}
