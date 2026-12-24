/** Traços comuns às fichinhas desenhadas por código (art.ts e bestiary.ts): contorno de nanquim e olhos. */
export type Ctx = CanvasRenderingContext2D;
export const TAU = Math.PI * 2;
export const INK = '#16100f';

export function forma(x: Ctx, p: string, f: string, l = 5) {
  const q = new Path2D(p);
  x.lineWidth = l * 2;
  x.strokeStyle = INK;
  x.lineJoin = 'round';
  x.stroke(q);
  x.fillStyle = f;
  x.fill(q);
}
export const bola = (a: number, b: number, r: number, s = r) => `M${a - r} ${b}a${r} ${s} 0 1 0 ${2 * r} 0a${r} ${s} 0 1 0 ${-2 * r} 0Z`;
export function olho(x: Ctx, a: number, b: number, r: number, i = '#ffd04a') {
  forma(x, bola(a, b, r, r * 0.8), '#f3e8d2', 3);
  x.fillStyle = i;
  x.beginPath();
  x.arc(a, b, r * 0.55, 0, TAU);
  x.fill();
  x.fillStyle = '#120a0a';
  x.beginPath();
  x.ellipse(a, b, r * 0.18, r * 0.5, 0, 0, TAU);
  x.fill();
}
/** Risco solto, sem contorno. */
export function risco(x: Ctx, p: string, cor: string, l = 4) {
  x.strokeStyle = cor;
  x.lineWidth = l;
  x.lineCap = 'round';
  x.stroke(new Path2D(p));
}
