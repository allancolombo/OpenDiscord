/** Letreiro gordo e inclinado para os banners dos bots, desenhado à mão: o servidor não tem fontes. */

/** Cada letra num quadro de 120 de altura: [desenho, largura]. */
const LETTERS: Record<string, [string, number]> = {
  E: ['M0 0 H88 V34 H40 V43 H80 V76 H40 V86 H88 V120 H0 Z', 88],
  G: [
    'M106 40 H66 C63 35 59 33 53 33 C43 33 39 42 39 60 C39 78 43 88 55 88 C61 88 65 86 68 83 V78 H52 V52 H106 V120 H84 L79 110 C73 117 62 121 50 121 C17 121 0 98 0 60 C0 22 18 -1 55 -1 C85 -1 103 14 106 40 Z',
    106,
  ],
  I: ['M0 0 H40 V120 H0 Z', 40],
  L: ['M0 0 H40 V82 H88 V120 H0 Z', 88],
  O: ['M60 0 C96 0 120 24 120 60 C120 96 96 120 60 120 C24 120 0 96 0 60 C0 24 24 0 60 0 Z', 120],
  R: ['M0 0 H58 C86 0 100 14 100 38 C100 54 92 66 79 71 L104 120 H62 L44 80 H40 V120 H0 Z M40 30 V52 H54 C61 52 63 47 63 41 C63 34 61 30 54 30 Z', 104],
  T: ['M0 0 H102 V37 H71 V120 H31 V37 H0 Z', 102],
  V: ['M0 0 H42 L55 70 L68 0 H110 L77 120 H33 Z', 110],
};

/**
 * O letreiro a partir de (x, y): contorno duplo, sombra dura e o degradê `fill` (cores de cima a baixo).
 * `hole` desenha o miolo de cada "O", com o centro em (0, 0) e raio de até 60.
 */
export function logo(text: string, x: number, y: number, scale: number, ink: string, fill: string[], hole: string): string {
  let at = 0;
  const holes: string[] = [];
  const all = [...text]
    .map((ch, i) => {
      const [d, w] = LETTERS[ch]!;
      const dy = i % 2 ? -7 : 5;
      if (ch === 'O') holes.push(`<g transform="translate(${at + 60} ${60 + dy})">${hole}</g>`);
      const g = `<path d="${d}" transform="translate(${at} ${dy})"/>`;
      at += w + 9;
      return g;
    })
    .join('');
  return `<defs>
    <linearGradient id="logo" x1="0" y1="0" x2="0" y2="1">${fill.map((c, i) => `<stop offset="${i / (fill.length - 1)}" stop-color="${c}"/>`).join('')}</linearGradient>
    <clipPath id="logoTop"><path d="M-20 -30 H${at + 20} V38 C${at * 0.7} 60 ${at * 0.3} 20 -20 50 Z"/></clipPath>
  </defs>
  <g transform="translate(${x} ${y}) scale(${scale}) rotate(-4) skewX(-11)" stroke-linejoin="round" fill-rule="evenodd">
    <g transform="translate(9 12)" fill="${ink}" stroke="${ink}" stroke-width="34">${all}</g>
    <g fill="${ink}" stroke="${ink}" stroke-width="34">${all}</g>
    <g fill="#ffffff" stroke="#ffffff" stroke-width="20">${all}</g>
    <g fill="url(#logo)" stroke="${ink}" stroke-width="6">${all}</g>
    <g fill="#ffffff" fill-opacity="0.45" clip-path="url(#logoTop)">${all}</g>
    ${holes.join('')}
  </g>`;
}

/** Retícula de mangá (pontinhos), para usar com fill="url(#id)". */
export const halftone = (id: string, size: number, r: number, color: string, opacity: number) =>
  `<pattern id="${id}" width="${size}" height="${size}" patternUnits="userSpaceOnUse" patternTransform="rotate(30)"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="${color}" fill-opacity="${opacity}"/></pattern>`;
