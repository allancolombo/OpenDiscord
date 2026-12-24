/**
 * Arte da mesa, toda desenhada por código: o cenário das ruínas, o pergaminho em branco e as fichinhas
 * prontas. Não depende de React nem de rede.
 */
import type { TablePreset, TokenArt } from './store';

type Ctx = CanvasRenderingContext2D;
const TAU = Math.PI * 2;
/** pixels de um quadrado na arte e no mundo da cena */
export const PX = 64;
const W = 26;
const H = 17;

function paintRuins(): HTMLCanvasElement {
  let sd = 7;
  const R = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
  const rr = (a: number, b: number) => a + R() * (b - a);
  const c = document.createElement('canvas');
  c.width = W * PX;
  c.height = H * PX;
  const x = c.getContext('2d')!,
    w = c.width,
    h = c.height;
  x.fillStyle = '#b98549';
  x.fillRect(0, 0, w, h);
  const man = (n: number, cs: string[], a: number, s0: number, s1: number) => {
    for (let i = 0; i < n; i++) {
      x.globalAlpha = a * R();
      x.fillStyle = cs[(R() * cs.length) | 0]!;
      x.beginPath();
      x.ellipse(R() * w, R() * h, rr(s0, s1), rr(s0, s1) * 0.45, rr(-0.35, 0.1), 0, TAU);
      x.fill();
    }
    x.globalAlpha = 1;
  };
  man(420, ['#d9a663', '#8d5a30', '#c78f50', '#a36a3a'], 0.3, 40, 190);
  man(1500, ['#e2b574', '#7d4d2a', '#c98c4e'], 0.28, 5, 40);
  x.lineCap = 'round';
  for (let i = 0; i < 230; i++) {
    const a = R() * w,
      b = R() * h,
      l = rr(60, 240);
    x.globalAlpha = rr(0.06, 0.22);
    x.strokeStyle = R() < 0.5 ? '#f0c98a' : '#6f4022';
    x.lineWidth = rr(1.5, 5);
    x.beginPath();
    x.moveTo(a, b);
    x.bezierCurveTo(a + l * 0.3, b - rr(8, 26), a + l * 0.6, b + rr(4, 18), a + l, b - rr(0, 14));
    x.stroke();
  }
  x.globalAlpha = 1;
  const piso = (X: number, Y: number, A: number, B: number) => {
    x.save();
    x.shadowColor = 'rgba(40,15,5,.7)';
    x.shadowBlur = 30;
    x.fillStyle = '#5f5148';
    x.fillRect(X * PX, Y * PX, A * PX, B * PX);
    x.restore();
    for (let j = 0; j < B * 2; j++)
      for (let i = -1; i < A * 1.4; i++) {
        let a = X * PX + i * 46 + (j % 2) * 23,
          b = Y * PX + j * 32,
          aw = 44,
          l = Math.max(a, X * PX),
          r = Math.min(a + aw, (X + A) * PX);
        if (r - l < 6 || R() < 0.05) continue;
        const k = rr(-14, 16);
        x.fillStyle = `rgb(${128 + k},${109 + k},${91 + k})`;
        x.beginPath();
        x.roundRect(l + 1.5 + R() * 2, b + 1.5 + R() * 2, r - l - 4, 27, 5);
        x.fill();
        if (R() < 0.3) {
          x.strokeStyle = 'rgba(40,25,18,.45)';
          x.lineWidth = 1.4;
          x.beginPath();
          x.moveTo(l + rr(4, 20), b + 3);
          x.lineTo(l + rr(8, 30), b + 14);
          x.lineTo(l + rr(4, 30), b + 27);
          x.stroke();
        }
      }
    for (let i = 0; i < A * B * 0.9; i++) {
      x.globalAlpha = rr(0.05, 0.4);
      x.fillStyle = '#c08c50';
      x.beginPath();
      x.ellipse(rr(X, X + A) * PX, rr(Y, Y + B) * PX, rr(12, 70), rr(6, 24), rr(-0.5, 0.5), 0, TAU);
      x.fill();
    }
    x.globalAlpha = 1;
  };
  piso(7, 3, 12, 10);
  piso(19, 6, 5, 4);
  piso(3, 7, 4, 3);
  const muro = (a: number, b: number, c2: number, d: number) => {
    const n = Math.max(1, Math.round(Math.hypot(c2 - a, d - b) * 2));
    for (let i = 0; i <= n; i++) {
      if (R() < 0.07) continue;
      const X = (a + ((c2 - a) * i) / n) * PX,
        Y = (b + ((d - b) * i) / n) * PX,
        s = rr(30, 37);
      x.save();
      x.translate(X + rr(-2, 2), Y + rr(-2, 2));
      x.rotate(rr(-0.09, 0.09));
      x.shadowColor = 'rgba(20,8,2,.8)';
      x.shadowBlur = 14;
      x.shadowOffsetX = 8;
      x.shadowOffsetY = 10;
      x.fillStyle = '#352a26';
      x.beginPath();
      x.roundRect(-s / 2 - 2, -s / 2 - 2, s + 4, s + 4, 7);
      x.fill();
      x.shadowColor = 'transparent';
      const k = rr(-14, 14);
      x.fillStyle = `rgb(${163 + k},${137 + k},${110 + k})`;
      x.beginPath();
      x.roundRect(-s / 2, -s / 2, s, s, 6);
      x.fill();
      x.fillStyle = 'rgba(255,231,190,.33)';
      x.fillRect(-s / 2 + 4, -s / 2 + 3, s - 9, 5);
      x.fillStyle = 'rgba(50,25,15,.25)';
      x.fillRect(-s / 2 + 3, s / 2 - 9, s - 6, 7);
      x.restore();
    }
  };
  (
    [
      [7, 3, 13, 3],
      [15, 3, 19, 3],
      [19, 3, 19, 6],
      [19, 6, 24, 6],
      [24, 6, 24, 10],
      [24, 10, 19, 10],
      [19, 10, 19, 13],
      [19, 13, 11, 13],
      [9, 13, 7, 13],
      [7, 13, 7, 10],
      [7, 10, 3, 10],
      [3, 7, 7, 7],
      [7, 7, 7, 3],
    ] as [number, number, number, number][]
  ).forEach((m) => muro(...m));
  const pilar = (X: number, Y: number, q = false) => {
    x.save();
    x.translate(X * PX, Y * PX);
    x.shadowColor = 'rgba(15,5,2,.85)';
    x.shadowBlur = 16;
    x.shadowOffsetX = 14;
    x.shadowOffsetY = 16;
    x.fillStyle = '#332823';
    x.beginPath();
    x.arc(0, 0, 33, 0, TAU);
    x.fill();
    x.shadowColor = 'transparent';
    x.fillStyle = '#a58d73';
    x.beginPath();
    x.arc(0, 0, 29, 0, TAU);
    x.fill();
    x.fillStyle = '#c9b08f';
    x.beginPath();
    x.arc(-4, -5, 21, 0, TAU);
    x.fill();
    if (q) {
      x.fillStyle = '#3a2d27';
      x.beginPath();
      x.moveTo(4, -4);
      x.lineTo(32, -18);
      x.lineTo(28, 16);
      x.lineTo(9, 12);
      x.fill();
    }
    x.strokeStyle = 'rgba(50,28,18,.6)';
    x.lineWidth = 2;
    x.beginPath();
    x.moveTo(-18, -8);
    x.lineTo(-4, 2);
    x.lineTo(-8, 17);
    x.stroke();
    x.restore();
  };
  pilar(9.5, 5.5);
  pilar(16.5, 5.5, true);
  pilar(9.5, 10.5, true);
  pilar(16.5, 10.5);
  // poço
  x.save();
  x.translate(13 * PX, 8 * PX);
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * TAU;
    x.save();
    x.rotate(a);
    x.fillStyle = '#30241f';
    x.fillRect(116, -20, 40, 40);
    const k = rr(-12, 12);
    x.fillStyle = `rgb(${148 + k},${124 + k},${101 + k})`;
    x.beginPath();
    x.roundRect(119, -17, 33, 34, 6);
    x.fill();
    x.restore();
  }
  const p = x.createRadialGradient(0, 0, 8, 0, 0, 118);
  p.addColorStop(0, '#59e6ff');
  p.addColorStop(0.28, '#137bb0');
  p.addColorStop(0.65, '#0a2742');
  p.addColorStop(1, '#07090f');
  x.fillStyle = p;
  x.beginPath();
  x.arc(0, 0, 117, 0, TAU);
  x.fill();
  x.restore();
  const cris = (X: number, Y: number, n: number) => {
    for (let i = 0; i < n; i++) {
      const a = rr(-1.1, 1.1),
        l = rr(24, 62),
        b = rr(6, 13);
      x.save();
      x.translate(X * PX + rr(-26, 26), Y * PX + rr(-10, 14));
      x.rotate(a);
      x.fillStyle = '#06203a';
      x.beginPath();
      x.moveTo(-b - 2, 4);
      x.lineTo(-b, -l * 0.7);
      x.lineTo(0, -l - 3);
      x.lineTo(b + 2, -l * 0.7);
      x.lineTo(b + 2, 4);
      x.fill();
      x.fillStyle = '#1f9fd8';
      x.beginPath();
      x.moveTo(-b, 2);
      x.lineTo(-b + 1, -l * 0.7);
      x.lineTo(0, -l);
      x.lineTo(0, 2);
      x.fill();
      x.fillStyle = '#8df1ff';
      x.beginPath();
      x.moveTo(0, 2);
      x.lineTo(0, -l);
      x.lineTo(b, -l * 0.7);
      x.lineTo(b, 2);
      x.fill();
      x.restore();
    }
  };
  cris(22.4, 7.4, 7);
  cris(4, 8.8, 5);
  cris(17.8, 12.2, 4);
  // ossada e pedras na areia
  x.save();
  x.translate(3.6 * PX, 13.6 * PX);
  x.rotate(-0.25);
  x.strokeStyle = '#4b3424';
  x.lineWidth = 15;
  const oss = () => {
    x.beginPath();
    x.moveTo(0, 0);
    x.quadraticCurveTo(130, -34, 270, 8);
    x.stroke();
    for (let i = 0; i < 7; i++) {
      x.beginPath();
      x.moveTo(34 + i * 33, -10);
      x.quadraticCurveTo(20 + i * 33, -66 + i * 3, 54 + i * 33, -88 + i * 7);
      x.moveTo(34 + i * 33, -10);
      x.quadraticCurveTo(20 + i * 33, 48 - i * 2, 56 + i * 33, 72 - i * 6);
      x.stroke();
    }
  };
  oss();
  x.strokeStyle = '#ead9b8';
  x.lineWidth = 9;
  oss();
  x.fillStyle = '#4b3424';
  x.beginPath();
  x.ellipse(-34, 0, 52, 36, 0.1, 0, TAU);
  x.fill();
  x.fillStyle = '#ead9b8';
  x.beginPath();
  x.ellipse(-34, 0, 46, 30, 0.1, 0, TAU);
  x.fill();
  x.fillStyle = '#2a1a12';
  for (const [a, b, s] of [
    [-52, -9, 8],
    [-34, -14, 6],
    [-48, 10, 7],
    [-26, 10, 5],
  ] as [number, number, number][]) {
    x.beginPath();
    x.arc(a, b, s, 0, TAU);
    x.fill();
  }
  x.restore();
  for (let i = 0; i < 80; i++) {
    const X = R() * W,
      Y = R() * H;
    if ((X > 6.4 && X < 19.6 && Y > 2.4 && Y < 13.6) || (X > 2.4 && X < 24.6 && Y > 5.4 && Y < 10.6)) continue;
    const s = rr(5, 27);
    x.fillStyle = 'rgba(50,20,8,.45)';
    x.beginPath();
    x.ellipse(X * PX + s * 0.4, Y * PX + s * 0.45, s * 1.1, s * 0.8, 0, 0, TAU);
    x.fill();
    x.fillStyle = '#775037';
    x.beginPath();
    x.ellipse(X * PX, Y * PX, s, s * 0.78, R(), 0, TAU);
    x.fill();
    x.fillStyle = '#b8875b';
    x.beginPath();
    x.ellipse(X * PX - s * 0.2, Y * PX - s * 0.22, s * 0.62, s * 0.42, 0, 0, TAU);
    x.fill();
  }
  const v = x.createRadialGradient(w / 2, h / 2, h * 0.35, w / 2, h / 2, w * 0.62);
  v.addColorStop(0, 'rgba(20,5,20,0)');
  v.addColorStop(1, 'rgba(24,8,26,.62)');
  x.fillStyle = v;
  x.fillRect(0, 0, w, h);
  return c;
}

/** Papel envelhecido, para mapa de cabeça ou reunião de taverna. */
function paintParchment(): HTMLCanvasElement {
  let sd = 11;
  const R = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
  const c = document.createElement('canvas');
  c.width = W * PX;
  c.height = H * PX;
  const x = c.getContext('2d')!;
  x.fillStyle = '#d9c096';
  x.fillRect(0, 0, c.width, c.height);
  for (let i = 0; i < 700; i++) {
    x.globalAlpha = R() * 0.13;
    x.fillStyle = R() < 0.5 ? '#8f6a3c' : '#f3e2bd';
    x.beginPath();
    x.ellipse(R() * c.width, R() * c.height, 10 + R() * 120, 6 + R() * 50, R() * 3, 0, TAU);
    x.fill();
  }
  x.globalAlpha = 1;
  const v = x.createRadialGradient(c.width / 2, c.height / 2, c.height * 0.4, c.width / 2, c.height / 2, c.width * 0.62);
  v.addColorStop(0, 'rgba(70,35,10,0)');
  v.addColorStop(1, 'rgba(70,35,10,.6)');
  x.fillStyle = v;
  x.fillRect(0, 0, c.width, c.height);
  return c;
}

const maps = new Map<TablePreset, HTMLCanvasElement>();
/** O cenário pronto (pintado uma vez só). */
export function presetMap(preset: TablePreset): HTMLCanvasElement {
  let c = maps.get(preset);
  if (!c) maps.set(preset, (c = preset === 'ruinas' ? paintRuins() : paintParchment()));
  return c;
}

/** Luzes que pulsam nas ruínas: x, y, raio (em quadrados), cor e se é tocha. */
export const RUIN_LIGHTS: [number, number, number, string, boolean][] = [
  [13, 8, 3.2, '70,215,255', false],
  [22.4, 7, 1.9, '70,200,255', false],
  [4, 8.4, 1.6, '70,200,255', false],
  [17.8, 11.8, 1.3, '70,200,255', false],
  [7.9, 3.9, 2, '255,150,50', true],
  [18.1, 3.9, 2, '255,150,50', true],
  [7.9, 12.1, 2, '255,150,50', true],
];

const O = '#16100f';
function forma(x: Ctx, p: string, f: string, l = 5) {
  const q = new Path2D(p);
  x.lineWidth = l * 2;
  x.strokeStyle = O;
  x.lineJoin = 'round';
  x.stroke(q);
  x.fillStyle = f;
  x.fill(q);
}
const bola = (a: number, b: number, r: number, s = r) => `M${a - r} ${b}a${r} ${s} 0 1 0 ${2 * r} 0a${r} ${s} 0 1 0 ${-2 * r} 0Z`;
function olho(x: Ctx, a: number, b: number, r: number, i = '#ffd04a') {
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
const ARTS: Record<TokenArt, (x: Ctx) => void> = {
  nomade(x) {
    forma(x, 'M40 206C42 150 74 132 100 132S158 150 160 206Z', '#2d5d86');
    forma(x, 'M100 30C54 34 44 84 50 122 64 146 136 146 150 122 156 84 146 34 100 30Z', '#3f83b8');
    forma(x, 'M100 58C74 60 66 88 70 112 82 130 118 130 130 112 134 88 126 60 100 58Z', '#9b6240', 3);
    forma(x, 'M68 102Q100 118 132 102L130 124Q100 142 70 124Z', '#e0c089', 3);
    x.fillStyle = '#fff3df';
    for (const a of [86, 114]) {
      x.beginPath();
      x.ellipse(a, 92, 8, 6, 0, 0, TAU);
      x.fill();
    }
    x.fillStyle = '#0d5a80';
    for (const a of [87, 115]) {
      x.beginPath();
      x.arc(a, 92, 4, 0, TAU);
      x.fill();
    }
    x.strokeStyle = '#6db1df';
    x.lineWidth = 5;
    x.beginPath();
    x.moveTo(62, 66);
    x.quadraticCurveTo(76, 42, 104, 42);
    x.stroke();
  },
  mago(x) {
    forma(x, 'M38 206C42 156 70 138 100 138S158 156 162 206Z', '#53307e');
    forma(x, 'M100 64C72 64 66 90 70 112 78 136 122 136 130 112 134 90 128 64 100 64Z', '#c98f68');
    forma(x, 'M70 104Q82 122 100 114 118 122 130 104 134 146 100 176 66 146 70 104Z', '#efe4d0', 4);
    forma(x, 'M28 78Q100 50 172 78 150 92 100 88 50 92 28 78Z', '#6d3fa8');
    forma(x, 'M62 72Q78 26 126 12 116 34 138 72 100 62 62 72Z', '#7d4bc0');
    x.fillStyle = '#ffd65c';
    x.font = 'bold 24px serif';
    x.fillText('ᛟ', 90, 58);
    x.fillStyle = '#2a1710';
    for (const a of [86, 114]) {
      x.beginPath();
      x.arc(a, 98, 4.5, 0, TAU);
      x.fill();
    }
  },
  robo(x) {
    forma(x, 'M44 206V160Q48 138 74 138H126Q152 138 156 160V206Z', '#9c6420');
    forma(x, 'M56 60Q56 46 70 46H130Q144 46 144 60V122Q144 136 130 136H70Q56 136 56 122Z', '#d9963a');
    forma(x, 'M66 72H134V104H66Z', '#231a1c', 3);
    x.fillStyle = '#5ff2d2';
    x.beginPath();
    x.arc(86, 88, 9, 0, TAU);
    x.fill();
    x.fillRect(106, 84, 18, 8);
    forma(x, 'M96 46V26H104V46Z', '#7a5a3a', 3);
    forma(x, bola(100, 20, 9), '#ff5148', 3);
    x.strokeStyle = '#5c3a12';
    x.lineWidth = 4;
    x.beginPath();
    x.moveTo(74, 120);
    x.lineTo(126, 120);
    x.moveTo(86, 114);
    x.lineTo(86, 126);
    x.moveTo(100, 114);
    x.lineTo(100, 126);
    x.moveTo(114, 114);
    x.lineTo(114, 126);
    x.stroke();
    x.beginPath();
    x.moveTo(136, 50);
    x.lineTo(122, 64);
    x.lineTo(130, 70);
    x.stroke();
  },
  olhos(x) {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + 0.2,
        X = 100 + Math.cos(a) * 88,
        Y = 104 + Math.sin(a) * 84,
        c = a + 0.8;
      x.lineCap = 'round';
      for (const [w, s] of [
        [26, O],
        [17, '#5d1526'],
      ] as [number, string][]) {
        x.strokeStyle = s;
        x.lineWidth = w;
        x.beginPath();
        x.moveTo(100, 104);
        x.quadraticCurveTo(100 + Math.cos(c) * 66, 104 + Math.sin(c) * 66, X, Y);
        x.stroke();
      }
    }
    forma(x, 'M100 36C54 34 32 72 36 108 38 150 70 172 102 170 144 170 168 138 164 100 162 62 138 36 100 36Z', '#8e2036');
    x.fillStyle = '#b43750';
    x.beginPath();
    x.ellipse(82, 66, 30, 17, -0.4, 0, TAU);
    x.fill();
    olho(x, 100, 100, 33, '#ff9d2e');
    for (const [a, b, r] of [
      [60, 84, 11],
      [140, 76, 13],
      [142, 124, 10],
      [66, 132, 13],
      [108, 146, 9],
      [100, 52, 9],
    ] as [number, number, number][])
      olho(x, a, b, r);
  },
  besouro(x) {
    x.lineCap = 'round';
    for (const s of [-1, 1])
      for (let i = 0; i < 3; i++)
        for (const [w, c] of [
          [14, O],
          [7, '#6a3b20'],
        ] as [number, string][]) {
          x.strokeStyle = c;
          x.lineWidth = w;
          x.beginPath();
          x.moveTo(100 + s * 30, 84 + i * 30);
          x.lineTo(100 + s * 72, 66 + i * 36);
          x.lineTo(100 + s * 86, 88 + i * 38);
          x.stroke();
        }
    forma(x, 'M100 52C62 54 50 96 56 132 64 172 136 172 144 132 150 96 138 54 100 52Z', '#2f7466');
    x.strokeStyle = O;
    x.lineWidth = 5;
    x.beginPath();
    x.moveTo(100, 62);
    x.lineTo(100, 162);
    x.stroke();
    x.fillStyle = 'rgba(150,240,205,.55)';
    x.beginPath();
    x.ellipse(76, 94, 9, 26, 0.25, 0, TAU);
    x.fill();
    forma(x, 'M66 58Q70 28 100 28T134 58Q100 74 66 58Z', '#4a241b');
    forma(x, 'M76 32Q62 14 80 4 78 18 90 28Z', '#c9a27a', 3);
    forma(x, 'M124 32Q138 14 120 4 122 18 110 28Z', '#c9a27a', 3);
    olho(x, 82, 48, 8);
    olho(x, 118, 48, 8);
    olho(x, 100, 42, 6);
  },
};

export const TOKEN_ARTS: { id: TokenArt; label: string }[] = [
  { id: 'nomade', label: 'Nômade' },
  { id: 'mago', label: 'Mago' },
  { id: 'robo', label: 'Robô' },
  { id: 'olhos', label: 'Criatura de olhos' },
  { id: 'besouro', label: 'Besouro' },
];

/** Desenha a fichinha redonda (200 × 200): a foto enviada ou um dos desenhos, com a borda na cor dela. */
export function drawFace(c: HTMLCanvasElement, art: TokenArt, color: string, photo: CanvasImageSource | null) {
  c.width = c.height = 200;
  const x = c.getContext('2d')!;
  x.save();
  x.beginPath();
  x.arc(100, 100, 96, 0, TAU);
  x.clip();
  if (photo) x.drawImage(photo, 0, 0, 200, 200);
  else {
    const b = x.createRadialGradient(80, 60, 10, 100, 100, 110);
    b.addColorStop(0, '#e5c08a');
    b.addColorStop(1, '#6d4327');
    x.fillStyle = b;
    x.fillRect(0, 0, 200, 200);
    if (art === 'olhos' || art === 'besouro') {
      x.translate(100, 100);
      x.scale(0.85, 0.85);
      x.translate(-100, art === 'olhos' ? -104 : -94);
    }
    ARTS[art](x);
  }
  x.restore();
  x.lineWidth = 16;
  x.strokeStyle = O;
  x.beginPath();
  x.arc(100, 100, 91, 0, TAU);
  x.stroke();
  x.lineWidth = 10;
  x.strokeStyle = color;
  x.beginPath();
  x.arc(100, 100, 91, 0, TAU);
  x.stroke();
}

const images = new Map<string, Promise<HTMLImageElement | null>>();
/** Baixa uma imagem uma vez só; null se não abriu (e tenta de novo na próxima). */
export function loadImage(url: string): Promise<HTMLImageElement | null> {
  let p = images.get(url);
  if (!p) {
    const img = new Image();
    img.src = url;
    p = img.decode().then(
      () => img,
      () => {
        images.delete(url);
        return null;
      },
    );
    images.set(url, p);
  }
  return p;
}
