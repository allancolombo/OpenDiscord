/**
 * Cenário pronto do Sombras do Deserto: um cânion em Teracek, com paredões, uma nave da Era Antiga meio
 * enterrada e veios de Asa de Deus. Os paredões seguem as paredes que o servidor usa (DUNE_WALLS em
 * server/src/tableRules.ts): mudou lá, muda aqui.
 */
type P = [number, number];
type Ctx = CanvasRenderingContext2D;
const TAU = Math.PI * 2;
const PX = 64;
const W = 26;
const H = 17;

/** beira do paredão, e os cantos do mapa que fecham a rocha */
const CLIFFS: { edge: P[]; close: P[] }[] = [
  { edge: [[10, 0], [9.2, 1.8], [7.6, 2.6], [6.8, 4.4], [4.6, 5.2], [3.2, 4.6], [0, 5.4]], close: [[0, 0]] },
  { edge: [[13, 17], [13.8, 15], [15.6, 14.2], [16.6, 12.6], [19, 12.2], [20.4, 10.8], [23, 11.2], [26, 9.6]], close: [[26, 17]] },
  { edge: [[17.5, 0], [18.4, 1.6], [20.2, 2.2], [21.6, 1.8], [23.4, 3], [26, 2.6]], close: [[26, 0]] },
  { edge: [[11.4, 7.6], [12.6, 7], [13.8, 7.7], [14, 8.9], [12.9, 9.8], [11.5, 9.3], [11.4, 7.6]], close: [] },
];

/** Veios de Asa de Deus: x, y e tamanho. */
const VEINS: [number, number, number][] = [[8.2, 3.4, 1], [15.2, 13.6, 1.1], [20.9, 2.4, 0.9], [13.3, 8.2, 0.8]];
export const DUNE_LIGHTS: [number, number, number, string, boolean][] = [
  ...VEINS.map(([x, y, k]) => [x, y, 2 * k + 0.6, '70,205,255', false] as [number, number, number, string, boolean]),
  [21.4, 7.1, 1.5, '255,120,60', true],
];

export function paintDunes(): HTMLCanvasElement {
  let seed = 23;
  const R = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const rr = (a: number, b: number) => a + R() * (b - a);
  const c = document.createElement('canvas');
  c.width = W * PX;
  c.height = H * PX;
  const x = c.getContext('2d')!;
  const [w, h] = [c.width, c.height];

  const base = x.createLinearGradient(0, 0, w, h);
  base.addColorStop(0, '#d98d4b');
  base.addColorStop(0.5, '#c9713a');
  base.addColorStop(1, '#a34f2e');
  x.fillStyle = base;
  x.fillRect(0, 0, w, h);
  const stains = (n: number, colors: string[], alpha: number, s0: number, s1: number) => {
    for (let i = 0; i < n; i++) {
      x.globalAlpha = alpha * R();
      x.fillStyle = colors[(R() * colors.length) | 0]!;
      x.beginPath();
      x.ellipse(R() * w, R() * h, rr(s0, s1), rr(s0, s1) * 0.4, rr(0.1, 0.6), 0, TAU);
      x.fill();
    }
    x.globalAlpha = 1;
  };
  stains(320, ['#efb070', '#9d4a2b', '#e09a57', '#b8602f'], 0.28, 50, 220);
  stains(1100, ['#f2bd7c', '#8d3f25', '#d98a4a'], 0.24, 4, 34);

  // Dunas: cada crista tem um lado claro e a sombra do outro.
  x.lineCap = 'round';
  for (let i = 0; i < 26; i++) {
    const [a, b, l] = [rr(-2, W) * PX, rr(0, H) * PX, rr(180, 460)];
    const lift = rr(26, 60);
    const crest = new Path2D();
    crest.moveTo(a, b);
    crest.bezierCurveTo(a + l * 0.3, b - lift, a + l * 0.65, b + lift * 0.5, a + l, b - lift * 0.2);
    for (const [dy, width, color] of [[16, 34, 'rgba(96,34,20,.13)'], [7, 14, 'rgba(96,34,20,.16)'], [0, 4, 'rgba(255,214,150,.4)']] as const) {
      x.save();
      x.translate(0, dy);
      x.strokeStyle = color;
      x.lineWidth = width;
      x.stroke(crest);
      x.restore();
    }
  }
  for (let i = 0; i < 520; i++) {
    const [a, b, l] = [R() * w, R() * h, rr(24, 110)];
    x.globalAlpha = rr(0.08, 0.26);
    x.strokeStyle = R() < 0.55 ? '#ffd9a0' : '#7a3420';
    x.lineWidth = rr(1, 3);
    x.beginPath();
    x.moveTo(a, b);
    x.quadraticCurveTo(a + l / 2, b - rr(4, 14), a + l, b + rr(-4, 6));
    x.stroke();
  }
  x.globalAlpha = 1;

  // Marcas da caravana, do passo de cima até a saída da esquerda.
  for (const off of [-15, 15]) {
    x.strokeStyle = 'rgba(88,34,22,.36)';
    x.lineWidth = 9;
    x.setLineDash([22, 9]);
    x.beginPath();
    x.moveTo(13.6 * PX + off, 0);
    x.bezierCurveTo(13.2 * PX + off, 4 * PX, 10.2 * PX + off, 5 * PX, 8.6 * PX + off, 8 * PX);
    x.bezierCurveTo(7 * PX + off, 11 * PX, 4 * PX, 11 * PX + off, 0, 12.6 * PX + off);
    x.stroke();
  }
  x.setLineDash([]);

  // O planeta olha de volta: um olho desenhado pelo vento na areia.
  x.save();
  x.translate(5 * PX, 14.3 * PX);
  x.rotate(-0.1);
  for (let i = 0; i < 9; i++) {
    const k = 1 - i * 0.085;
    x.strokeStyle = i % 2 ? 'rgba(255,217,160,.42)' : 'rgba(92,34,22,.42)';
    x.lineWidth = 5 - i * 0.35;
    x.beginPath();
    x.moveTo(-190 * k, 0);
    x.quadraticCurveTo(0, -128 * k, 190 * k, 0);
    x.quadraticCurveTo(0, 128 * k, -190 * k, 0);
    x.stroke();
  }
  for (const [r, color] of [[36, 'rgba(92,34,22,.5)'], [25, 'rgba(255,217,160,.35)'], [13, 'rgba(60,18,14,.7)']] as const) {
    x.fillStyle = color;
    x.beginPath();
    x.arc(0, 0, r, 0, TAU);
    x.fill();
  }
  x.restore();

  ship(x, rr);
  for (const cliff of CLIFFS) rock(x, cliff.edge, cliff.close, rr);
  for (const [a, b, k] of VEINS) vein(x, a, b, k, rr);

  // Pedras soltas no pé dos paredões.
  for (const { edge } of CLIFFS) {
    for (const [a, b] of edge) {
      for (let i = 0; i < 4; i++) pebble(x, a * PX + rr(-46, 46), b * PX + rr(10, 62), rr(4, 15));
    }
  }
  for (let i = 0; i < 46; i++) pebble(x, rr(0, w), rr(6, 11.5) * PX, rr(3, 9));

  const shade = x.createRadialGradient(w * 0.45, h * 0.5, h * 0.35, w / 2, h / 2, w * 0.62);
  shade.addColorStop(0, 'rgba(30,8,20,0)');
  shade.addColorStop(1, 'rgba(30,8,24,.6)');
  x.fillStyle = shade;
  x.fillRect(0, 0, w, h);
  return c;
}

/** Paredão visto de cima, em degraus: a beira é a mais escura e a pedra vai clareando para dentro. */
function rock(x: Ctx, edge: P[], close: P[], rr: (a: number, b: number) => number) {
  const line = new Path2D();
  const all = new Path2D();
  edge.forEach(([a, b], i) => {
    line[i ? 'lineTo' : 'moveTo'](a * PX, b * PX);
    all[i ? 'lineTo' : 'moveTo'](a * PX, b * PX);
  });
  for (const [a, b] of close) all.lineTo(a * PX, b * PX);
  all.closePath();
  x.save();
  x.shadowColor = 'rgba(30,8,8,.85)';
  x.shadowBlur = 26;
  x.shadowOffsetX = 14;
  x.shadowOffsetY = 20;
  x.fillStyle = '#3a1a18';
  x.fill(all);
  x.restore();
  x.save();
  x.clip(all);
  x.lineJoin = 'round';
  x.fillStyle = '#c98a5c';
  x.fill(all);
  for (const [width, color] of [
    [250, '#b57450'], [206, '#8d4d38'], [198, '#a9654a'], [150, '#74382d'], [140, '#8f4f3c'], [92, '#5a2723'], [80, '#743c31'], [40, '#40191a'], [26, '#5b2a26'], [9, '#21100f'],
  ] as const) {
    x.strokeStyle = color;
    x.lineWidth = width;
    x.stroke(line);
  }
  for (let i = 0; i < 90; i++) {
    const [a, b] = edge[(rr(0, edge.length)) | 0]!;
    const [px, py] = [a * PX + rr(-190, 190), b * PX + rr(-190, 190)];
    x.strokeStyle = i % 3 ? 'rgba(33,12,12,.4)' : 'rgba(255,205,150,.28)';
    x.lineWidth = rr(1, 3);
    x.beginPath();
    x.moveTo(px, py);
    x.lineTo(px + rr(-18, 18), py + rr(6, 26));
    x.lineTo(px + rr(-26, 26), py + rr(24, 48));
    x.stroke();
  }
  x.restore();
  x.strokeStyle = '#160a0a';
  x.lineWidth = 6;
  x.lineJoin = 'round';
  x.stroke(line);
  x.save();
  x.translate(-3, -4);
  x.strokeStyle = 'rgba(255,205,150,.4)';
  x.lineWidth = 2;
  x.stroke(line);
  x.restore();
}

function vein(x: Ctx, X: number, Y: number, k: number, rr: (a: number, b: number) => number) {
  for (let i = 0; i < 6; i++) {
    const [l, b] = [rr(26, 58) * k, rr(6, 12) * k];
    x.save();
    x.translate(X * PX + rr(-28, 28) * k, Y * PX + rr(-10, 12) * k);
    x.rotate(rr(-1, 1));
    for (const [fill, points] of [
      ['#06182c', [[-b - 3, 4], [-b, -l * 0.7], [0, -l - 4], [b + 2, -l * 0.7], [b + 3, 4]]],
      ['#1f9fd8', [[-b, 2], [-b + 1, -l * 0.7], [0, -l], [0, 2]]],
      ['#a5f5ff', [[0, 2], [0, -l], [b, -l * 0.7], [b, 2]]],
    ] as [string, P[]][]) {
      x.fillStyle = fill;
      x.beginPath();
      points.forEach(([a, c], n) => x[n ? 'lineTo' : 'moveTo'](a, c));
      x.fill();
    }
    x.restore();
  }
}

function pebble(x: Ctx, X: number, Y: number, s: number) {
  for (const [dx, dy, k, color] of [[0.4, 0.45, 1.1, 'rgba(50,14,10,.45)'], [0, 0, 1, '#6d3428'], [-0.2, -0.22, 0.6, '#b8714a']] as const) {
    x.fillStyle = color;
    x.beginPath();
    x.ellipse(X + s * dx, Y + s * dy, s * k, s * k * 0.74, 0.2, 0, TAU);
    x.fill();
  }
}

/** Casco da Era Antiga: a areia já engoliu metade. */
function ship(x: Ctx, rr: (a: number, b: number) => number) {
  x.save();
  x.translate(20.6 * PX, 6.9 * PX);
  x.rotate(-0.32);
  x.shadowColor = 'rgba(30,8,8,.8)';
  x.shadowBlur = 24;
  x.shadowOffsetX = 12;
  x.shadowOffsetY = 18;
  const hull = new Path2D('M-190 -14C-150 -64 -40 -84 70 -70L172 -40 196 0 168 38C80 74 -60 74 -150 42Z');
  x.fillStyle = '#2c2a30';
  x.fill(hull);
  x.shadowColor = 'transparent';
  x.save();
  x.clip(hull);
  const metal = x.createLinearGradient(0, -80, 0, 70);
  metal.addColorStop(0, '#a8a294');
  metal.addColorStop(0.45, '#6d6a68');
  metal.addColorStop(1, '#34313a');
  x.fillStyle = metal;
  x.fillRect(-200, -90, 400, 180);
  for (let i = 0; i < 34; i++) {
    x.fillStyle = ['rgba(150,74,40,.5)', 'rgba(40,34,40,.4)', 'rgba(210,200,180,.25)'][i % 3]!;
    x.fillRect(rr(-190, 180), rr(-80, 66), rr(8, 46), rr(5, 20));
  }
  x.strokeStyle = 'rgba(20,16,20,.75)';
  x.lineWidth = 3;
  for (const a of [-120, -60, 4, 66, 124]) {
    x.beginPath();
    x.moveTo(a, -90);
    x.quadraticCurveTo(a + 16, 0, a - 4, 90);
    x.stroke();
  }
  // O rasgo no casco, ainda quente por dentro.
  x.fillStyle = '#120a0e';
  x.beginPath();
  for (const [i, [a, b]] of ([[14, -26], [40, -38], [62, -18], [92, -20], [84, 8], [98, 24], [60, 22], [38, 34], [28, 10], [4, 6]] as P[]).entries()) x[i ? 'lineTo' : 'moveTo'](a, b);
  x.fill();
  x.restore();
  x.strokeStyle = '#16100f';
  x.lineWidth = 6;
  x.stroke(hull);
  for (const a of [-104, -82, -60]) {
    x.fillStyle = '#16100f';
    x.beginPath();
    x.arc(a, -16, 9, 0, TAU);
    x.fill();
    x.fillStyle = '#ffb35c';
    x.beginPath();
    x.arc(a - 1, -17, 5, 0, TAU);
    x.fill();
  }
  for (let i = 0; i < 26; i++) {
    x.globalAlpha = rr(0.4, 0.9);
    x.fillStyle = ['#d18a4c', '#b8653a', '#e0a060'][i % 3]!;
    x.beginPath();
    x.ellipse(rr(-200, -70) + i * 2, rr(12, 66), rr(18, 60), rr(8, 18), rr(-0.2, 0.3), 0, TAU);
    x.fill();
  }
  x.restore();
}
