/**
 * Partículas dos efeitos de perfil, desenhadas num <canvas> só. Antes cada partícula era um elemento
 * animado por CSS, e dezenas de camadas pesavam em computador fraco. O cenário (galho, nuvens, fogo)
 * continua em profileFx.css.
 *
 * O desenho é uma função do tempo, sem estado: a mesma hora dá sempre a mesma cena, então a versão
 * parada (menos movimento e miniaturas do editor) é só um quadro.
 */
const FILES = import.meta.glob<string>('./assets/perfil/efeitos/*.webp', { eager: true, query: '?url', import: 'default' });

const images = new Map<string, HTMLImageElement>();
function sprite(name: string): HTMLImageElement {
  let img = images.get(name);
  if (!img) {
    img = new Image();
    img.decoding = 'async';
    img.src = FILES[`./assets/perfil/efeitos/${name}.webp`];
    images.set(name, img);
  }
  return img;
}

/** Número "aleatório" fixo por posição: as partículas não pulam a cada nova renderização. */
const seeded = (i: number, k: number) => {
  const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

interface Particle {
  i: number;
  /** posição, 0 a 1 */
  x: number;
  y: number;
  /** ritmo (s), fase (0 a 1), tamanho (0,6 a 1,5), matiz e lado */
  d: number;
  o: number;
  s: number;
  h: number;
  side: 1 | -1;
}

interface Scene {
  g: CanvasRenderingContext2D;
  w: number;
  h: number;
  /** escala: 1 no cartão, menor na miniatura */
  k: number;
  t: number;
}

const TAU = Math.PI * 2;
/** Fase de 0 a 1 de um ciclo de `dur` segundos. */
const cycle = (c: Scene, p: Particle, dur: number) => {
  const v = (c.t / dur + p.o) % 1;
  return v < 0 ? v + 1 : v;
};

function put(c: Scene, name: string, x: number, y: number, size: number, rot = 0, sx = 1, sy = 1, alpha = 1) {
  const img = sprite(name);
  if (alpha <= 0.01 || !img.complete || !img.naturalWidth) return;
  const half = (size * c.k) / 2;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  c.g.globalAlpha = Math.min(1, alpha);
  c.g.setTransform(cos * sx, sin * sx, -sin * sy, cos * sy, x, y);
  c.g.drawImage(img, -half, -half, half * 2, half * 2);
}

const MARGIN = 30;
const fallY = (c: Scene, p: Particle, dur: number) => cycle(c, p, dur) * (c.h + MARGIN * 2) - MARGIN;
const swayX = (c: Scene, p: Particle, amp: number, dur: number) => p.x * c.w + amp * c.k * p.side * Math.sin((c.t / dur + p.o) * TAU);
/** Achata a figura como se ela virasse no ar. */
const flip = (c: Scene, p: Particle, dur: number) => {
  const v = Math.cos((c.t / dur + p.o) * TAU);
  return Math.abs(v) < 0.16 ? 0.16 : v;
};
const spin = (c: Scene, p: Particle, dur: number) => (c.t / dur + p.o) * TAU * p.side;

function twinkle(c: Scene, p: Particle, name: string, size: number, dur: number) {
  const v = Math.sin(cycle(c, p, dur) * Math.PI) ** 2;
  put(c, name, p.x * c.w, p.y * c.h, size * p.s * (0.35 + 0.65 * v), v * 0.6, 1, 1, v);
}

/** CS2: hora e lugar do tiro `i` no ciclo; a mira usa a mesma conta para chegar antes. */
const SHOTS = 7;
const SHOT_CYCLE = 9;
const shotTime = (i: number) => 1 + i * 0.8;
const shotAt = (c: Scene, i: number): [number, number] => [(0.36 + seeded(i, 1) * 0.56) * c.w, (0.1 + seeded(i, 2) * 0.62) * c.h];

const EFFECTS: Record<string, { n: number; draw: (c: Scene, p: Particle) => void }> = {
  estrelas: {
    n: 26,
    draw: (c, p) => {
      const [name, size] = p.i % 3 === 0 ? ['brilho-azul', 30] : ['brilho', p.i % 4 === 0 ? 11 : 22];
      twinkle(c, p, name as string, size as number, p.d * 0.8);
    },
  },
  brilho: { n: 10, draw: (c, p) => twinkle(c, p, p.i % 2 ? 'brilho' : 'brilho-ouro', p.i % 2 ? 20 : 34, p.d * 0.7) },
  boreal: { n: 12, draw: (c, p) => twinkle(c, p, 'brilho', 13, p.d * 0.8) },
  galaxia: { n: 20, draw: (c, p) => twinkle(c, p, p.i % 3 ? 'brilho' : 'brilho-azul', p.i % 3 ? 15 : 24, p.d * 0.8) },
  neve: {
    n: 32,
    draw: (c, p) => {
      const x = swayX(c, p, 14 * p.s, p.d * 1.1 + 2);
      const y = fallY(c, p, p.d + (1.7 - p.s) * 5);
      if (p.i % 2) {
        c.g.setTransform(1, 0, 0, 1, x, y);
        c.g.globalAlpha = 0.35 + p.s * 0.4;
        c.g.fillStyle = '#fff';
        c.g.beginPath();
        c.g.arc(0, 0, 2.3 * p.s * c.k, 0, TAU);
        c.g.fill();
      } else {
        const big = p.i % 3 === 0;
        put(c, big ? 'floco2' : 'floco1', x, y, (big ? 21 : 15) * p.s, spin(c, p, p.d * 2), 1, 1, 0.35 + p.s * 0.42);
      }
    },
  },
  bolhas: {
    n: 16,
    draw: (c, p) => {
      const size = p.i % 5 === 0 ? 44 : p.i % 3 === 0 ? 13 : 30;
      const v = 0.05 * Math.sin((c.t / (p.d * 0.5)) * TAU);
      put(c, 'bolha', swayX(c, p, 13, p.d + 2), c.h - fallY(c, p, p.d * 1.3 + 3), size * p.s, v * 3, 1 + v, 1 - v);
    },
  },
  vagalumes: {
    n: 14,
    draw: (c, p) => {
      const a = (c.t / (p.d * 2.4) + p.o) * TAU;
      const x = p.x * c.w + 34 * c.k * p.side * Math.sin(a) + 10 * c.k * Math.sin(a * 3);
      const y = p.y * c.h + 26 * c.k * Math.cos(a * 2);
      put(c, 'vagalume', x, y, 26 * p.s, 0, 1, 1, 0.1 + 0.9 * Math.max(0, Math.sin((c.t / (p.d * 0.6) + p.o) * TAU)));
    },
  },
  confete: {
    n: 36,
    draw: (c, p) => {
      const kind = p.i % 4 === 0 ? 2 : p.i % 3 === 0 ? 1 : 0;
      const [w, h] = [[8, 13], [9, 9], [4, 24]][kind];
      const turn = flip(c, p, p.d * 0.28 + 0.5);
      const rot = p.o * TAU + c.t * p.side * 0.9;
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      c.g.globalAlpha = 1;
      c.g.setTransform(cos, sin, -sin * turn, cos * turn, swayX(c, p, 16, p.d * 0.8 + 1.2), fallY(c, p, p.d * 0.8 + 2));
      // O verso do papel é mais escuro
      c.g.fillStyle = `hsl(${p.h} 92% ${turn > 0 ? 64 : 48}%)`;
      const ww = w * p.s * c.k;
      const hh = h * p.s * c.k;
      if (kind === 1) {
        c.g.beginPath();
        c.g.arc(0, 0, ww / 2, 0, TAU);
        c.g.fill();
      } else c.g.fillRect(-ww / 2, -hh / 2, ww, hh);
    },
  },
  petalas: {
    n: 16,
    draw: (c, p) =>
      put(c, p.i % 2 ? 'petala2' : 'petala1', swayX(c, p, 24, p.d + 2), fallY(c, p, p.d * 1.2 + 3), (p.i % 2 ? 13 : 17) * p.s, spin(c, p, p.d * 1.4), 1, flip(c, p, p.d * 0.6 + 1)),
  },
  folhas: {
    n: 14,
    draw: (c, p) =>
      put(c, p.i % 2 ? 'folha2' : 'folha1', swayX(c, p, 32, p.d * 0.84 + 1.6), fallY(c, p, p.d * 1.1 + 2.6), (p.i % 2 ? 27 : 23) * p.s, spin(c, p, p.d * 1.4), 1, 0.7 + 0.3 * flip(c, p, p.d * 0.7 + 1.4)),
  },
  faiscas: {
    n: 24,
    draw: (c, p) => {
      const v = cycle(c, p, p.d * 0.7 + 1.4);
      const left = Math.min(1, (1 - v) * 2);
      put(c, 'brasa', swayX(c, p, 12, p.d * 0.5 + 1.2), c.h + 10 - v * (c.h + 20), (p.i % 3 ? 13 : 21) * p.s * (0.4 + 0.6 * left), 0, 1, 1, left);
    },
  },
  coracoes: {
    n: 16,
    draw: (c, p) => {
      const beat = 1 + 0.16 * Math.max(0, Math.sin((c.t + p.o) * TAU)) ** 3;
      const tilt = 0.25 * Math.sin((c.t / 3 + p.o) * TAU);
      put(c, p.i % 2 ? 'coracao2' : 'coracao1', swayX(c, p, 14, p.d * 0.8 + 1.6), c.h - fallY(c, p, p.d + 3), (p.i % 2 ? 15 : 21) * p.s * beat, tilt);
    },
  },
  chuva: {
    n: 40,
    draw: (c, p) => {
      const y = fallY(c, p, 0.55 + (1.6 - p.s) * 0.45);
      c.g.setTransform(1, 0, 0, 1, p.x * (c.w + 60) - y * 0.1, y);
      c.g.globalAlpha = 0.5 * p.s;
      c.g.strokeStyle = '#c3ddff';
      c.g.lineWidth = 1.2 * p.s;
      c.g.beginPath();
      c.g.moveTo(0, 0);
      c.g.lineTo(2.6 * p.s * c.k, -26 * p.s * c.k);
      c.g.stroke();
    },
  },
  jardim: {
    n: 7,
    draw: (c, p) => {
      const a = (c.t / (p.d * 2.4) + p.o) * TAU;
      const x = p.x * c.w + 58 * c.k * p.side * Math.sin(a);
      const y = p.y * c.h * 0.82 + 34 * c.k * Math.sin(a * 2 + 1) + 4 * c.k * Math.sin(c.t * 9 + p.i);
      const wing = 0.28 + 0.72 * Math.abs(Math.cos(c.t * (8 + p.s * 3) + p.o * TAU));
      put(c, `borboleta${(p.i % 3) + 1}`, x, y, 25 * p.s, 0.5 * p.side * Math.cos(a) + 0.2, wing, 1);
    },
  },
  fogos: {
    n: 8,
    draw: (c, p) => {
      const v = cycle(c, p, p.d * 0.7 + 1);
      const grow = 1 - (1 - Math.min(1, v / 0.5)) ** 3;
      const alpha = v < 0.45 ? Math.min(1, v * 14) : Math.max(0, 1 - (v - 0.45) / 0.35);
      // Mais para a direita, para não cobrir a foto e o nome
      put(c, `fogos${(p.i % 3) + 1}`, (0.34 + p.x * 0.62) * c.w, (p.y * 0.62 + v * 0.03) * c.h, 118 * p.s * (0.06 + 0.94 * grow), 0, 1, 1, alpha);
    },
  },
  olhos: {
    n: 11,
    draw: (c, p) => {
      const v = cycle(c, p, p.d * 0.9 + 2.5);
      let open = Math.min(1, Math.max(0, (v - 0.04) / 0.06)) * Math.min(1, Math.max(0, (0.8 - v) / 0.06));
      if (Math.abs(v - 0.45) < 0.03) open *= Math.abs(v - 0.45) / 0.03;
      if (open <= 0.02) return;
      // Em cima, à direita e embaixo: o lado esquerdo tem o texto
      const at = p.i % 3 === 0 ? [p.x * c.w, c.h - 8 * c.k] : p.i % 2 ? [(0.22 + p.x * 0.75) * c.w, 9 * c.k] : [c.w - 10 * c.k, p.y * c.h];
      put(c, p.i % 2 ? 'olho1' : 'olho2', at[0], at[1], 27 * p.s, 0, 1, open * 0.625);
    },
  },
  lol: {
    n: 22,
    draw: (c, p) => {
      const v = cycle(c, p, p.d * 1.1 + 2);
      const alpha = Math.min(1, v * 6, (1 - v) * 2.2);
      const x = swayX(c, p, 12, p.d * 0.7 + 1.5);
      const y = c.h - v * (c.h + 20);
      if (p.i % 4) {
        put(c, 'brilho-azul', x, y, (p.i % 3 ? 11 : 20) * p.s, 0, 1, 1, alpha);
        return;
      }
      // Lascas de cristal, com um lado claro e outro escuro
      const turn = flip(c, p, p.d * 0.5 + 1);
      const r = 5.5 * p.s * c.k;
      c.g.setTransform(turn, 0, 0, 1, x, y);
      c.g.globalAlpha = alpha;
      for (const side of [-1, 1]) {
        c.g.fillStyle = side * turn > 0 ? '#9ffaf0' : '#12899a';
        c.g.beginPath();
        c.g.moveTo(0, -r * 1.7);
        c.g.lineTo(r * side, 0);
        c.g.lineTo(0, r * 1.7);
        c.g.fill();
      }
    },
  },
  valorant: {
    n: 20,
    draw: (c, p) => {
      // Lascas que cruzam o cartão na diagonal, rápidas no começo
      const v = cycle(c, p, p.d * 0.6 + 1.6);
      const run = 1 - (1 - v) ** 2;
      const x = (p.x * 1.2 - 0.35) * c.w + run * 0.55 * c.w;
      const y = (0.25 + p.y) * c.h - run * 0.5 * c.h;
      const size = (p.i % 4 ? 7 : 13) * p.s * c.k;
      const rot = p.o * TAU + c.t * p.side * 0.8;
      c.g.setTransform(Math.cos(rot), Math.sin(rot), -Math.sin(rot), Math.cos(rot), x, y);
      c.g.globalAlpha = Math.min(1, v * 8, (1 - v) * 1.8);
      c.g.beginPath();
      c.g.moveTo(-size, size * 0.55);
      c.g.lineTo(size * 1.1, 0);
      c.g.lineTo(-size * 0.5, -size * 0.6);
      c.g.closePath();
      if (p.i % 5 === 0) {
        c.g.lineWidth = 1.4 * c.k;
        c.g.strokeStyle = '#ece8e1';
        c.g.stroke();
      } else {
        c.g.fillStyle = p.i % 3 ? '#ff4655' : '#ece8e1';
        c.g.fill();
      }
    },
  },
  cs2: {
    n: SHOTS + 6,
    draw: (c, p) => {
      const t = c.t % SHOT_CYCLE;
      if (p.i < SHOTS) {
        const age = t - shotTime(p.i);
        if (age < 0) return;
        const [x, y] = shotAt(c, p.i);
        put(c, p.i % 2 ? 'furo1' : 'furo2', x, y, 38, p.o * TAU, 1, 1, Math.min(1, (SHOT_CYCLE - t) / 1.2));
        if (age < 0.16) put(c, 'clarao', x, y, 90, p.o * 2, 1, 1, 1 - age / 0.16);
      } else if (p.i < SHOTS + 5) {
        const v = cycle(c, p, p.d * 2 + 7);
        put(c, p.i % 2 ? 'fumaca1' : 'fumaca2', (v * 1.5 - 0.25) * c.w, c.h - 4 * c.k, 170 * p.s, c.t * 0.12 * p.side, 1, 1, 0.36 * Math.sin(v * Math.PI));
      } else {
        // A mira vai até o próximo tiro, abre com ele e fecha
        const next = Math.max(0, Math.min(SHOTS - 1, Math.ceil((t - shotTime(0)) / 0.8)));
        const [bx, by] = shotAt(c, next);
        const [ax, ay] = shotAt(c, next ? next - 1 : SHOTS - 1);
        const from = next ? shotTime(next - 1) : 0;
        const go = Math.max(0, Math.min(1, (t - from - 0.15) / 0.45));
        const ease = go * go * (3 - 2 * go);
        const kick = next || t > shotTime(0) ? Math.max(0, 1 - (t - from) / 0.3) : 0;
        c.g.setTransform(1, 0, 0, 1, ax + (bx - ax) * ease, ay + (by - ay) * ease);
        c.g.globalAlpha = 0.95;
        const gap = (4 + 9 * kick) * c.k;
        const len = 9 * c.k;
        const w = 2 * c.k;
        for (const [style, grow] of [['rgba(0,0,0,0.65)', c.k], ['#4dff7c', 0]] as const) {
          c.g.fillStyle = style;
          for (const s of [-1, 1]) {
            c.g.fillRect(s > 0 ? gap - grow : -gap - len - grow, -w / 2 - grow, len + grow * 2, w + grow * 2);
            c.g.fillRect(-w / 2 - grow, s > 0 ? gap - grow : -gap - len - grow, w + grow * 2, len + grow * 2);
          }
        }
      }
    },
  },
  deadlock: {
    n: 13,
    draw: (c, p) => {
      const v = cycle(c, p, p.d * 1.3 + 4);
      const a = (c.t / (p.d * 0.6 + 1.4) + p.o) * TAU;
      put(c, 'alma', p.x * c.w + 17 * c.k * p.side * Math.sin(a), c.h * 0.95 - v * c.h, 44 * p.s, 0.35 * p.side * Math.cos(a), 1, 1, Math.min(1, v * 5, (1 - v) * 2.4) * 0.95);
    },
  },
  blocos: {
    n: 19,
    draw: (c, p) => {
      c.g.imageSmoothingEnabled = false;
      // Tudo anda em passos, como em jogo de blocos
      const step = Math.floor(c.t * 12) / 12;
      if (p.i === 0) {
        // A raposinha vai e volta por cima da grama
        const v = (step / 26) % 1;
        const back = v > 0.5;
        const run = back ? 2 - v * 2 : v * 2;
        put(c, Math.floor(step * 5) % 2 ? 'bl-raposa1' : 'bl-raposa2', (run * 1.2 - 0.1) * c.w, c.h - 40 * c.k, 40, 0, back ? -1 : 1);
      } else if (p.i < 8) {
        const items = ['bl-diamante', 'bl-picareta', 'bl-maca', 'bl-esmeralda', 'bl-ouro'];
        const v = cycle({ ...c, t: step }, p, p.d * 1.2 + 5);
        put(c, items[p.i % 5], (0.3 + p.x * 0.66) * c.w, v * (c.h + 20) - 20, 24 * (0.8 + p.s * 0.3), 0, flip(c, p, 2.6), 1, Math.min(1, (1 - v) * 5));
      } else {
        const v = cycle({ ...c, t: step }, p, p.d + 2);
        put(c, 'bl-faisca', swayX({ ...c, t: step }, p, 9, p.d * 0.6 + 1.4), c.h - 30 * c.k - v * c.h, 15 * p.s, 0, 1, 1, Math.min(1, v * 6, (1 - v) * 2.5));
      }
    },
  },
};

export const hasParticles = (effect: string) => effect in EFFECTS;

const particlesOf = (n: number): Particle[] =>
  Array.from({ length: n }, (_, i) => ({
    i,
    x: seeded(i, 1),
    y: seeded(i, 2),
    d: 3 + seeded(i, 3) * 5,
    o: seeded(i, 4),
    s: 0.6 + seeded(i, 5) * 0.9,
    h: Math.round(seeded(i, 6) * 360),
    side: seeded(i, 7) > 0.5 ? 1 : -1,
  }));

/** Hora do quadro parado: uma em que todos os efeitos têm bastante coisa na tela. */
const STILL_AT = 21.3;

/** Desenha o efeito no canvas até a função devolvida ser chamada. `moving` falso: um quadro só. */
export function runParticles(canvas: HTMLCanvasElement, effect: string, moving: boolean): () => void {
  const def = EFFECTS[effect];
  const g = canvas.getContext('2d');
  if (!def || !g) return () => undefined;
  const parts = particlesOf(def.n);
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  const scene: Scene = { g, w: 0, h: 0, k: 1, t: STILL_AT };
  const paint = () => {
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);
    for (const p of parts) def.draw(scene, p);
  };
  const resize = () => {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
    scene.w = canvas.width;
    scene.h = canvas.height;
    scene.k = ratio * (w < 120 ? 0.42 : w < 240 ? 0.6 : 1);
    paint();
  };
  const watcher = new ResizeObserver(resize);
  watcher.observe(canvas);
  resize();
  let frame = 0;
  let waiting: number | undefined;
  if (moving) {
    const start = performance.now();
    const tick = (now: number) => {
      scene.t = STILL_AT + (now - start) / 1000;
      if (scene.w) paint();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  } else {
    // As imagens podem chegar depois do primeiro desenho.
    let tries = 0;
    waiting = window.setInterval(() => {
      paint();
      if (++tries > 12) window.clearInterval(waiting);
    }, 250);
  }
  return () => {
    cancelAnimationFrame(frame);
    window.clearInterval(waiting);
    watcher.disconnect();
  };
}
