/** Névoa e clima da mesa: o que cobre o mapa. Só desenho, sem React nem rede. */
import type { SceneWeather } from './store';

type Ctx = CanvasRenderingContext2D;
const TAU = Math.PI * 2;

export const fogSize = (map: { w: number; h: number }) => ({ cols: Math.ceil(map.w), rows: Math.ceil(map.h) });

/** Um bit por quadrado revelado (base64) → 1 = coberto. Igual a server/src/tableRules.ts. */
export function readFog(cells: string, count: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(count).fill(1);
  const bytes = atob(cells);
  for (let i = 0; i < count; i++) if (((bytes.charCodeAt(i >> 3) || 0) >> (i & 7)) & 1) out[i] = 0;
  return out;
}

/** Fração que parece sorteada, mas é sempre a mesma para o mesmo número. */
const noise = (n: number) => {
  const v = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
};

const TILE = 512;
/** Manchas suaves que se repetem sem emenda, de 0 a 1: três tamanhos de ruído somados. */
let cloudShape: Float32Array | null = null;
function clouds(): Float32Array {
  if (cloudShape) return cloudShape;
  const out = (cloudShape = new Float32Array(TILE * TILE));
  const ease = (t: number) => t * t * (3 - 2 * t);
  for (const [cols, rows, power, seed] of [
    [3, 5, 0.55, 1],
    [6, 10, 0.3, 500],
    [13, 20, 0.15, 900],
  ] as const) {
    const at = (i: number, j: number) => noise(seed + (i % cols) + (j % rows) * cols);
    for (let y = 0; y < TILE; y++) {
      const v = (y / TILE) * rows;
      const j = Math.floor(v);
      const fy = ease(v - j);
      for (let x = 0; x < TILE; x++) {
        const u = (x / TILE) * cols;
        const i = Math.floor(u);
        const fx = ease(u - i);
        const top = at(i, j) * (1 - fx) + at(i + 1, j) * fx;
        const low = at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx;
        out[y * TILE + x]! += power * (top * (1 - fy) + low * fy);
      }
    }
  }
  return out;
}

const tiles = new Map<string, HTMLCanvasElement>();
function cloudTile(color: string): HTMLCanvasElement {
  let c = tiles.get(color);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = c.height = TILE;
  const x = c.getContext('2d')!;
  const px = x.createImageData(TILE, TILE);
  const rgb = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  clouds().forEach((v, i) => {
    const a = Math.max(0, Math.min(1, (v - 0.4) / 0.4));
    px.data.set(rgb, i * 4);
    // O meio ponto sorteado evita as faixas que apareceriam no degradê.
    px.data[i * 4 + 3] = a * a * (3 - 2 * a) * 235 + noise(i * 1.37);
  });
  x.putImageData(px, 0, 0);
  tiles.set(color, c);
  return c;
}

/** Cobre um retângulo com nuvens: `size` é o lado do desenho que se repete, `ox, oy` o quanto ele já andou. */
export function fillClouds(g: Ctx, color: string, box: [x: number, y: number, w: number, h: number], size: number, ox: number, oy: number, alpha: number) {
  const pattern = g.createPattern(cloudTile(color), 'repeat')!;
  pattern.setTransform(new DOMMatrix().translate(ox % size, oy % size).scale(size / TILE));
  g.globalAlpha = alpha;
  g.fillStyle = pattern;
  g.fillRect(...box);
  g.globalAlpha = 1;
}

const wrap = (v: number, size: number) => ((v % size) + size) % size;

/** Clima por cima da cena, no tamanho da tela. Com menos movimento, só o que fica bem parado. */
export function drawWeather(g: Ctx, weather: SceneWeather, w: number, h: number, s: number, calm: boolean, cam: { x: number; y: number }, dark: boolean) {
  const many = Math.min(1.6, (w * h) / 600_000);
  // As nuvens ficam presas ao mapa quando a câmera anda. À noite elas não brilham.
  const layers = (color: string, list: [size: number, speed: number, alpha: number][]) => {
    for (const [size, speed, alpha] of list) fillClouds(g, color, [0, 0, w, h], size, cam.x + s * speed, cam.y + Math.sin(s * 0.13) * 40, alpha);
  };
  g.save();
  if (weather === 'neblina') {
    layers(dark ? '#66748c' : '#c9d3dc', [
      [820, 14, 0.62],
      [1300, -8, 0.5],
    ]);
  } else if (weather === 'areia') {
    g.fillStyle = dark ? 'rgba(92,62,48,.16)' : 'rgba(196,132,62,.16)';
    g.fillRect(0, 0, w, h);
    layers(dark ? '#7d6250' : '#dba865', [
      [760, 210, 0.36],
      [1200, 120, 0.3],
    ]);
    if (!calm) {
      g.lineCap = 'round';
      for (let i = 0; i < 90 * many; i++) {
        const speed = 500 + noise(i) * 700;
        const len = 14 + noise(i + 9) * 40;
        const x = wrap(noise(i + 50) * w + s * speed, w + 120) - 60;
        const y = wrap(noise(i + 70) * h + Math.sin(s * 1.5 + i) * 14 + s * 30, h);
        g.strokeStyle = `rgba(255,226,170,${(0.16 + noise(i + 3) * 0.3) * (dark ? 0.6 : 1)})`;
        g.lineWidth = 1 + noise(i + 5) * 1.4;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x - len, y - 2);
        g.stroke();
      }
    }
  } else if (weather === 'chuva') {
    g.fillStyle = 'rgba(28,42,66,.3)';
    g.fillRect(0, 0, w, h);
    if (!calm) {
      g.lineCap = 'round';
      for (let i = 0; i < 230 * many; i++) {
        const near = noise(i);
        const speed = 750 + near * 650;
        const len = 12 + near * 22;
        const y = wrap(noise(i + 40) * h + s * speed, h + 60) - 30;
        const x = wrap(noise(i + 80) * w - s * speed * 0.18, w + 40) - 20;
        g.strokeStyle = `rgba(190,215,245,${0.14 + near * 0.32})`;
        g.lineWidth = 0.8 + near * 1.1;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + len * 0.18, y - len);
        g.stroke();
      }
      // Respingos no chão: cada um nasce, abre e some no lugar.
      for (let i = 0; i < 46 * many; i++) {
        const life = s * 1.7 + noise(i + 7);
        const k = life % 1;
        const turn = Math.floor(life) * 13 + i;
        g.strokeStyle = `rgba(205,225,250,${0.45 * (1 - k)})`;
        g.lineWidth = 1;
        g.beginPath();
        g.ellipse(noise(turn + 500) * w, noise(turn + 900) * h, 2 + k * 8, 1 + k * 4, 0, 0, TAU);
        g.stroke();
      }
    }
  } else if (weather === 'neve') {
    g.fillStyle = 'rgba(214,228,245,.12)';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 150 * many; i++) {
      const near = noise(i);
      const y = wrap(noise(i + 40) * h + s * (26 + near * 52), h + 20) - 10;
      const x = wrap(noise(i + 80) * w + Math.sin(s * 0.8 + i) * 18 + s * 10, w + 20) - 10;
      g.fillStyle = `rgba(255,255,255,${0.35 + near * 0.55})`;
      g.beginPath();
      g.arc(x, y, 1 + near * 2.4, 0, TAU);
      g.fill();
    }
  } else if (weather === 'brasas') {
    g.fillStyle = 'rgba(150,40,10,.14)';
    g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 80 * many; i++) {
      const near = noise(i);
      const y = h - (wrap(noise(i + 40) * h + s * (30 + near * 70), h + 20) - 10);
      const x = wrap(noise(i + 80) * w + Math.sin(s * 1.1 + i * 2) * 26, w);
      const r = 1.2 + near * 2;
      const glow = g.createRadialGradient(x, y, 0, x, y, r * 4);
      const a = 0.5 + 0.4 * Math.sin(s * 6 + i * 3);
      glow.addColorStop(0, `rgba(255,190,90,${a})`);
      glow.addColorStop(0.3, `rgba(255,110,30,${a * 0.5})`);
      glow.addColorStop(1, 'rgba(255,60,0,0)');
      g.fillStyle = glow;
      g.fillRect(x - r * 4, y - r * 4, r * 8, r * 8);
    }
  }
  g.restore();
}
