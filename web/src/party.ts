/**
 * Confete, neve, fogos e balões por cima da tela. Uma camada só, desenhada em canvas, que aparece quando
 * há festa e some sozinha quando a última peça cai. Não recebe clique e não existe com menos movimento.
 */
import { calm } from './motion';

const COLORS = ['#ff3d7f', '#c6ff2e', '#5ff0cf', '#ffd34d', '#8a6cff', '#ffffff'];
/** Teto de peças na tela, para vários avisos seguidos não pesarem. */
const MAX = 320;

type Kind = 'paper' | 'snow' | 'spark' | 'balloon';
interface Bit {
  kind: Kind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  turn: number;
  spin: number;
  /** segundos até aparecer e, depois, de vida */
  wait: number;
  life: number;
  age: number;
}
interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

let layer: HTMLCanvasElement | null = null;
let bits: Bit[] = [];
let last = 0;

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)]!;

function stop() {
  layer?.remove();
  layer = null;
  bits = [];
}

function add(list: Bit[]) {
  if (calm()) return;
  bits.push(...list.slice(0, MAX - bits.length));
  if (layer || !bits.length) return;
  layer = document.createElement('canvas');
  layer.className = 'party';
  layer.ariaHidden = 'true';
  document.body.append(layer);
  last = performance.now();
  requestAnimationFrame(frame);
}

const bit = (kind: Kind, b: Partial<Bit>): Bit => ({ kind, x: 0, y: 0, vx: 0, vy: 0, size: 8, color: pick(COLORS), turn: rand(0, 6.3), spin: rand(-9, 9), wait: 0, life: 3, age: 0, ...b });

function step(b: Bit, dt: number) {
  b.age += dt;
  b.turn += b.spin * dt;
  if (b.kind === 'snow') b.x += (b.vx + Math.sin(b.turn) * 22) * dt;
  else if (b.kind === 'balloon') b.x += Math.sin(b.age * 2 + b.turn) * 18 * dt;
  else {
    // O ar segura o papel e a faísca; a gravidade puxa os dois.
    const drag = Math.exp(-(b.kind === 'paper' ? 2.1 : 2.6) * dt);
    b.vx *= drag;
    b.vy = b.vy * drag + (b.kind === 'paper' ? 620 : 150) * dt;
    b.x += b.vx * dt;
  }
  b.y += b.vy * dt;
}

function draw(c: CanvasRenderingContext2D, b: Bit) {
  c.globalAlpha = Math.max(0, Math.min(1, (b.life - b.age) / 0.5, b.kind === 'snow' ? b.age / 0.4 : 1));
  c.fillStyle = b.color;
  if (b.kind === 'paper') {
    // A tira vira no ar: a largura abre e fecha.
    c.translate(b.x, b.y);
    c.rotate(b.turn * 0.35);
    c.scale(1, Math.cos(b.turn));
    c.fillRect(-b.size / 2, -b.size / 3.4, b.size, b.size / 1.7);
  } else if (b.kind === 'balloon') {
    const r = b.size;
    c.beginPath();
    c.ellipse(b.x, b.y, r * 0.82, r, 0, 0, 6.3);
    c.fill();
    c.beginPath();
    c.moveTo(b.x - r * 0.16, b.y + r * 1.14);
    c.lineTo(b.x + r * 0.16, b.y + r * 1.14);
    c.lineTo(b.x, b.y + r * 0.94);
    c.fill();
    c.strokeStyle = 'rgba(160, 170, 190, 0.7)';
    c.beginPath();
    c.moveTo(b.x, b.y + r * 1.14);
    c.quadraticCurveTo(b.x + Math.sin(b.age * 3) * r * 0.4, b.y + r * 1.8, b.x, b.y + r * 2.5);
    c.stroke();
    c.fillStyle = 'rgba(255, 255, 255, 0.4)';
    c.beginPath();
    c.ellipse(b.x - r * 0.3, b.y - r * 0.4, r * 0.14, r * 0.26, 0.5, 0, 6.3);
    c.fill();
  } else {
    c.beginPath();
    c.arc(b.x, b.y, b.size, 0, 6.3);
    c.fill();
  }
}

function frame(now: number) {
  if (!layer) return;
  if (calm()) return stop();
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  // Nitidez até 1,5: acima disso o custo cresce e ninguém nota em papel caindo.
  const scale = Math.min(1.5, window.devicePixelRatio || 1);
  const [w, h] = [Math.round(window.innerWidth * scale), Math.round(window.innerHeight * scale)];
  if (layer.width !== w || layer.height !== h) Object.assign(layer, { width: w, height: h });
  const c = layer.getContext('2d');
  if (!c) return stop();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, w, h);
  for (const b of bits) {
    if (b.wait > 0) {
      b.wait -= dt;
      continue;
    }
    step(b, dt);
    c.setTransform(scale, 0, 0, scale, 0, 0);
    draw(c, b);
  }
  bits = bits.filter((b) => b.age < b.life && b.y < window.innerHeight + 60 && b.y > -160);
  if (bits.length) requestAnimationFrame(frame);
  else stop();
}

/** Um punhado de confete a partir de um ponto. `aim` em graus (-90 = para cima). */
export function confetti(x: number, y: number, { count = 60, aim = -90, spread = 80, force = 760, wait = 0 } = {}) {
  add(
    Array.from({ length: count }, () => {
      const a = ((aim + rand(-spread / 2, spread / 2)) * Math.PI) / 180;
      const v = force * rand(0.45, 1);
      return bit('paper', { x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, size: rand(7, 12), wait, life: rand(2, 3.4) });
    }),
  );
}

/** Dois canhões, um em cada canto de baixo da área. */
export function cannons(box: Box) {
  const y = box.top + box.height * 0.86;
  const force = Math.min(1500, 700 + box.height);
  for (const wait of [0, 0.28]) {
    confetti(box.left + 10, y, { count: 45, aim: -62, spread: 38, force, wait });
    confetti(box.left + box.width - 10, y, { count: 45, aim: -118, spread: 38, force, wait });
  }
}

export function snowfall(box: Box) {
  // No tema claro, neve branca some no fundo.
  const color = document.documentElement.dataset.theme === 'light' ? '#8fb8dc' : '#ffffff';
  add(
    Array.from({ length: Math.min(170, Math.round(box.width / 6)) }, () => {
      const size = rand(1.4, 4.6);
      const vy = 60 + size * 34;
      return bit('snow', { x: rand(box.left, box.left + box.width), y: box.top - 8, vx: rand(-14, 14), vy, size, color, spin: rand(0.8, 2), wait: rand(0, 3.4), life: Math.min(6, (box.height * 0.96) / vy) });
    }),
  );
}

export function fireworks(box: Box) {
  const list: Bit[] = [];
  for (let i = 0; i < 6; i++) {
    const [x, y, wait, color] = [box.left + box.width * rand(0.15, 0.85), box.top + box.height * rand(0.12, 0.5), i * 0.42 + rand(0, 0.2), pick(COLORS)];
    for (let k = 0; k < 44; k++) {
      const a = (k / 44) * 6.283;
      const v = (k % 2 ? 420 : 270) * rand(0.88, 1.08);
      list.push(bit('spark', { x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, size: rand(1.6, 2.8), color: k % 5 ? color : '#ffffff', wait, life: rand(0.9, 1.5) }));
    }
  }
  add(list);
}

export function balloons(box: Box) {
  add(
    Array.from({ length: 14 }, () =>
      bit('balloon', { x: rand(box.left + 30, box.left + box.width - 30), y: box.top + box.height + 40, vy: -rand(130, 230), size: rand(17, 27), color: pick(COLORS.slice(0, 5)), wait: rand(0, 1.6), life: 7 }),
    ),
  );
}
