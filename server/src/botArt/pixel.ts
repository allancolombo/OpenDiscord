/**
 * Letras de videogame antigo (5×7 quadradinhos) para os desenhos dos bots. Viram retângulos no SVG,
 * sem depender de fonte: a imagem do servidor (Docker) não tem fontes instaladas.
 */
const GLYPHS: Record<string, string[]> = {
  A: [' ### ', '#   #', '#   #', '#####', '#   #', '#   #', '#   #'],
  C: [' ####', '#    ', '#    ', '#    ', '#    ', '#    ', ' ####'],
  D: ['#### ', '#   #', '#   #', '#   #', '#   #', '#   #', '#### '],
  E: ['#####', '#    ', '#    ', '#### ', '#    ', '#    ', '#####'],
  G: [' ####', '#    ', '#    ', '# ###', '#   #', '#   #', ' ### '],
  H: ['#   #', '#   #', '#   #', '#####', '#   #', '#   #', '#   #'],
  I: [' ### ', '  #  ', '  #  ', '  #  ', '  #  ', '  #  ', ' ### '],
  K: ['#   #', '#  # ', '# #  ', '##   ', '# #  ', '#  # ', '#   #'],
  L: ['#    ', '#    ', '#    ', '#    ', '#    ', '#    ', '#####'],
  M: ['#   #', '## ##', '# # #', '#   #', '#   #', '#   #', '#   #'],
  N: ['#   #', '##  #', '# # #', '#  ##', '#   #', '#   #', '#   #'],
  O: [' ### ', '#   #', '#   #', '#   #', '#   #', '#   #', ' ### '],
  P: ['#### ', '#   #', '#   #', '#### ', '#    ', '#    ', '#    '],
  Q: [' ### ', '#   #', '#   #', '#   #', '# # #', '#  # ', ' ## #'],
  R: ['#### ', '#   #', '#   #', '#### ', '# #  ', '#  # ', '#   #'],
  S: [' ####', '#    ', '#    ', ' ### ', '    #', '    #', '#### '],
  T: ['#####', '  #  ', '  #  ', '  #  ', '  #  ', '  #  ', '  #  '],
  U: ['#   #', '#   #', '#   #', '#   #', '#   #', '#   #', ' ### '],
  V: ['#   #', '#   #', '#   #', '#   #', '#   #', ' # # ', '  #  '],
  Y: ['#   #', '#   #', ' # # ', '  #  ', '  #  ', '  #  ', '  #  '],
  '!': ['  #  ', '  #  ', '  #  ', '  #  ', '  #  ', '     ', '  #  '],
};

/** Largura do texto em quadradinhos (5 por letra, 1 entre letras, 3 no espaço). */
export function pixelWidth(text: string): number {
  let w = 0;
  for (const ch of text) w += ch === ' ' ? 3 : 6;
  return Math.max(0, w - 1);
}

/** Caminho (d do <path>) dos quadradinhos do texto; `grow` aumenta cada um (contorno). */
export function pixelPath(text: string, x: number, y: number, px: number, grow = 0): string {
  let d = '';
  let cx = x;
  for (const ch of text.toUpperCase()) {
    if (ch === ' ') {
      cx += 3 * px;
      continue;
    }
    const rows = GLYPHS[ch];
    if (!rows) throw new Error(`letra sem desenho: ${ch}`);
    rows.forEach((row, r) => {
      for (let c = 0; c < 5; c++) {
        if (row[c] !== '#') continue;
        const s = px + grow * 2;
        d += `M${cx + c * px - grow} ${y + r * px - grow}h${s}v${s}h${-s}Z`;
      }
    });
    cx += 6 * px;
  }
  return d;
}

/**
 * Texto em quadradinhos com sombra e contorno: `fill` pode ser uma cor ou `url(#id)`.
 * Fica em (x, y) = canto de cima à esquerda.
 */
export function pixelText(
  text: string,
  x: number,
  y: number,
  px: number,
  fill: string,
  opts: { outline?: string; outlineWidth?: number; shadow?: string; shadowOffset?: number } = {},
): string {
  const ow = opts.outlineWidth ?? Math.max(2, Math.round(px * 0.35));
  const so = opts.shadowOffset ?? Math.round(px * 0.6);
  let out = '';
  if (opts.shadow) out += `<path d="${pixelPath(text, x + so, y + so, px, ow)}" fill="${opts.shadow}"/>`;
  if (opts.outline) out += `<path d="${pixelPath(text, x, y, px, ow)}" fill="${opts.outline}"/>`;
  out += `<path d="${pixelPath(text, x, y, px)}" fill="${fill}"/>`;
  return out;
}

/** Bichinho de videogame em quadradinhos (8×6), em (x, y), cor `fill`. */
export function invader(x: number, y: number, px: number, fill: string, frame = 0): string {
  const rows =
    frame === 0
      ? ['  #  #  ', '########', '## ## ##', '########', ' #    # ', '#      #']
      : ['  #  #  ', '########', '## ## ##', '########', '  #  #  ', ' #    # '];
  let d = '';
  rows.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) if (row[c] === '#') d += `M${x + c * px} ${y + r * px}h${px}v${px}h${-px}Z`;
  });
  return `<path d="${d}" fill="${fill}"/>`;
}

/** Estrelinha de quatro pontas (brilho), centro (cx, cy), raio r. */
export function sparkle(cx: number, cy: number, r: number, fill: string, opacity = 1): string {
  const k = r * 0.22;
  return `<path d="M${cx} ${cy - r}Q${cx + k} ${cy - k} ${cx + r} ${cy}Q${cx + k} ${cy + k} ${cx} ${cy + r}Q${cx - k} ${cy + k} ${cx - r} ${cy}Q${cx - k} ${cy - k} ${cx} ${cy - r}Z" fill="${fill}" opacity="${opacity}"/>`;
}

/** Explosão de gibi (estrela de pontas irregulares), centro (cx, cy). */
export function burst(cx: number, cy: number, r: number, spikes: number, fill: string, stroke: string, strokeWidth: number): string {
  const pts: string[] = [];
  for (let i = 0; i < spikes * 2; i++) {
    const a = (Math.PI * i) / spikes - Math.PI / 2;
    // pontas de tamanhos diferentes, sempre iguais (sem aleatório)
    const rr = i % 2 === 0 ? r * (0.86 + 0.14 * Math.sin(i * 2.3)) : r * 0.58;
    pts.push(`${(cx + Math.cos(a) * rr).toFixed(1)},${(cy + Math.sin(a) * rr).toFixed(1)}`);
  }
  return `<polygon points="${pts.join(' ')}" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linejoin="round"/>`;
}

/** Raio de desenho animado (amarelo com contorno), em (x, y), altura h, inclinado `rot` graus. */
export function bolt(x: number, y: number, h: number, rot: number, fill = '#ffe24a', stroke = '#151515'): string {
  const s = h / 100;
  // o contorno fica com ~6 px na imagem final, qualquer que seja o tamanho do raio
  return `<path transform="translate(${x} ${y}) rotate(${rot}) scale(${s})" d="M30 0 L62 0 L44 38 L66 38 L20 100 L32 52 L10 52 Z" fill="${fill}" stroke="${stroke}" stroke-width="${(6 / s).toFixed(1)}" stroke-linejoin="round"/>`;
}
