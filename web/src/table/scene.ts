/**
 * Cena da mesa de RPG: desenha o mapa visto de cima, a grade e as fichinhas, e cuida do mouse, do toque e
 * da câmera. Não sabe nada de rede nem de React: o TableView diz o que há na mesa e recebe os pedidos.
 */
import { drawFace, loadImage, presetMap, PX, PRESET_LIGHTS } from './art';
import { drawWeather, fillClouds, fogSize, readFog } from './sky';
import type { TableState, Token } from './store';

const TAU = Math.PI * 2;
/** 'arrive': o próximo clique diz onde o grupo chega na cena nova. */
export type Tool = 'move' | 'ruler' | 'ping' | 'fog' | 'arrive';
/** Como a ferramenta de névoa pinta (só o mestre). */
export interface FogBrush {
  show: boolean;
  shape: 'brush' | 'area';
  /** lado do pincel, em quadrados */
  size: number;
}
const HEALTH_COLORS = ['#f0545c', '#f0545c', '#f5b83d', '#3ecf8e', '#3ecf8e'];

export interface SceneHooks {
  canMove(t: Token): boolean;
  onSelect(id: string | null): void;
  /** soltou a fichinha; a posição final quem decide é o servidor */
  onDrop(id: string, x: number, y: number): Promise<unknown>;
  onDrag(id: string, x: number, y: number): void;
  onPing(x: number, y: number): void;
  onArrive(x: number, y: number): void;
  onZoom(z: number): void;
  /** quadrados pintados na névoa: x, y, x, y… */
  onPaint(cells: number[], show: boolean): Promise<unknown>;
  onArea(x: number, y: number, w: number, h: number, show: boolean): void;
  onDoor(index: number, open: boolean): void;
  /** a fichinha de quem está olhando, para abrir a cena nela quando há névoa */
  home(state: TableState): Token | undefined;
}

interface Look {
  vx: number;
  vy: number;
  /** posição mostrada enquanto não vale a do servidor (arrastando aqui, em outra tela ou esperando resposta) */
  hold: { x: number; y: number; until: number } | null;
}
interface Ping {
  x: number;
  y: number;
  at: number;
  name: string;
  color: string;
}
type Action =
  | { kind: 'pan'; dx: number; dy: number }
  | { kind: 'token'; id: string; dx: number; dy: number; x: number; y: number; ox: number; oy: number; moved: boolean }
  | { kind: 'ruler'; from: [number, number]; to: [number, number] }
  | { kind: 'paint'; last: [number, number] }
  | { kind: 'area'; from: [number, number]; to: [number, number] }
  | { kind: 'pinch'; dist: number; cx: number; cy: number };

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export class TableScene {
  tool: Tool = 'move';
  selected: string | null = null;
  calm = false;
  brush: FogBrush = { show: true, shape: 'brush', size: 3 };
  gm = false;
  /** quem está falando na chamada, e até onde vai a voz de uma fichinha */
  private speaking = new Set<string>();
  private reach: { id: string; r: number } | null = null;
  private g: CanvasRenderingContext2D;
  private state: TableState | null = null;
  private looks = new Map<string, Look>();
  private faces = new Map<string, HTMLCanvasElement>();
  private map: CanvasImageSource | null = null;
  private mapKey = '';
  private cam = { x: 0, y: 0, z: 1 };
  private w = 0;
  private h = 0;
  private fitted = false;
  private raf = 0;
  private last = 0;
  private dirty = true;
  private action: Action | null = null;
  private fingers = new Map<number, [number, number]>();
  private pings: Ping[] = [];
  private hover: [number, number] | null = null;
  /** névoa: 1 = coberto. `fogNow` persegue `fogGoal` para ela abrir aos poucos, sem nunca clarear o que segue coberto */
  private fogGoal = new Uint8Array(0);
  private fogNow = new Float32Array(0);
  private fogMask = document.createElement('canvas');
  /** pinceladas que o servidor ainda não confirmou */
  private strokes: { cells: number[]; show: boolean }[] = [];
  private pending: number[] = [];
  private lastPaint = 0;
  private layer = document.createElement('canvas');
  private lastDrag = 0;
  private off: (() => void)[] = [];
  private dust = Array.from({ length: 60 }, () => [Math.random(), Math.random(), 0.2 + Math.random() * 0.6, 1 + Math.random() * 2.4] as const);

  constructor(
    private canvas: HTMLCanvasElement,
    private hooks: SceneHooks,
  ) {
    this.g = canvas.getContext('2d')!;
    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      canvas.addEventListener(type, fn, opts);
      this.off.push(() => canvas.removeEventListener(type, fn, opts));
    };
    on('pointerdown', this.down);
    on('pointermove', this.move);
    on('pointerup', this.up);
    on('pointercancel', this.up);
    on('contextmenu', (e) => e.preventDefault());
    on('dblclick', (e) => {
      const [x, y] = this.world(e);
      if (this.tool === 'move' && !this.hit(x, y)) hooks.onPing(x, y);
    });
    on(
      'wheel',
      (e) => {
        e.preventDefault();
        const r = canvas.getBoundingClientRect();
        this.zoom(Math.exp(-e.deltaY * 0.0013), e.clientX - r.left, e.clientY - r.top);
      },
      { passive: false },
    );
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(canvas);
    this.off.push(() => ro.disconnect());
    this.raf = requestAnimationFrame(this.frame);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.off.forEach((fn) => fn());
  }

  /** O que há na mesa agora. */
  set(state: TableState) {
    const moved = this.state?.id !== state.id;
    const sizeChanged = this.state && (this.state.map.w !== state.map.w || this.state.map.h !== state.map.h);
    this.state = state;
    if (moved) {
      // Outra cena: nada desliza da anterior para esta.
      this.looks.clear();
      this.strokes = [];
      this.pending = [];
      this.pings = [];
      this.action = null;
      this.fitted = false;
    }
    this.setFog(moved || !!sizeChanged);
    const ids = new Set(state.tokens.map((t) => t.id));
    for (const id of [...this.looks.keys()]) if (!ids.has(id)) this.looks.delete(id);
    for (const t of state.tokens) {
      if (!this.looks.has(t.id)) this.looks.set(t.id, { vx: t.x, vy: t.y, hold: null });
      this.face(t);
    }
    // A fichinha sumiu (ou foi escondida) enquanto eu arrastava.
    if (this.action?.kind === 'token' && !ids.has(this.action.id)) this.action = null;
    const { imageUrl, preset } = state.map;
    const key = imageUrl ?? preset;
    if (key !== this.mapKey) {
      this.mapKey = key;
      if (!imageUrl) this.map = presetMap(preset);
      else {
        this.map = null;
        void loadImage(imageUrl).then((img) => {
          if (this.mapKey !== key) return;
          this.map = img;
          this.dirty = true;
        });
      }
      this.fitted = false;
    }
    if (sizeChanged) this.fitted = false;
    if (!this.fitted) this.fit();
    this.dirty = true;
  }

  private setFog(jump: boolean) {
    const { map, fog } = this.state!;
    const { cols, rows } = fogSize(map);
    if (!fog.on) this.fogGoal = new Uint8Array(cols * rows);
    else {
      this.fogGoal = readFog(fog.cells, cols * rows);
      for (const s of this.strokes) this.stroke(s.cells, s.show);
      this.stroke(this.pending, this.brush.show);
    }
    if (jump || this.fogNow.length !== this.fogGoal.length) this.fogNow = Float32Array.from(this.fogGoal);
    this.dirty = true;
  }
  private stroke(cells: number[], show: boolean) {
    const { cols } = fogSize(this.state!.map);
    for (let i = 0; i < cells.length; i += 2) this.fogGoal[cells[i + 1]! * cols + cells[i]!] = show ? 0 : 1;
  }
  /** Passa o pincel no quadrado e guarda o que mudou para mandar ao servidor. */
  private paintAt(x: number, y: number) {
    const { cols, rows } = fogSize(this.state!.map);
    const { size, show } = this.brush;
    const ox = Math.floor(x - (size - 1) / 2);
    const oy = Math.floor(y - (size - 1) / 2);
    const fresh: number[] = [];
    for (let j = oy; j < oy + size; j++) {
      for (let i = ox; i < ox + size; i++) if (i >= 0 && j >= 0 && i < cols && j < rows && this.fogGoal[j * cols + i] !== (show ? 0 : 1)) fresh.push(i, j);
    }
    this.stroke(fresh, show);
    this.pending.push(...fresh);
  }
  private flushPaint() {
    while (this.pending.length) {
      const stroke = { cells: this.pending.splice(0, 4000), show: this.brush.show };
      this.strokes.push(stroke);
      const done = () => {
        this.strokes = this.strokes.filter((s) => s !== stroke);
        if (this.state) this.setFog(false);
      };
      void this.hooks.onPaint(stroke.cells, stroke.show).then(done, done);
    }
  }

  /** Rosto pronto da fichinha (também usado na lista de turnos). */
  face(t: Pick<Token, 'imageUrl' | 'art' | 'color'>): HTMLCanvasElement {
    const key = `${t.imageUrl ?? t.art}|${t.color}`;
    let c = this.faces.get(key);
    if (!c) {
      c = document.createElement('canvas');
      this.faces.set(key, c);
      drawFace(c, t.art, t.color, null);
      if (t.imageUrl) {
        const face = c;
        void loadImage(t.imageUrl).then((img) => {
          if (img) drawFace(face, t.art, t.color, img);
          else this.faces.delete(key);
          this.dirty = true;
        });
      }
    }
    return c;
  }

  /** Outra pessoa está arrastando esta fichinha. */
  dragged(id: string, x: number, y: number) {
    const look = this.looks.get(id);
    if (!look || (this.action?.kind === 'token' && this.action.id === id)) return;
    look.hold = { x, y, until: performance.now() + 1200 };
    this.dirty = true;
  }

  ping(x: number, y: number, name: string, color: string) {
    this.pings.push({ x, y, at: performance.now(), name, color });
    this.dirty = true;
  }

  voices(speaking: Set<string>, reach: { id: string; r: number } | null) {
    this.speaking = speaking;
    this.reach = reach;
    this.dirty = true;
  }

  select(id: string | null) {
    this.selected = id;
    this.dirty = true;
  }

  refresh() {
    this.dirty = true;
  }

  /** Centro da tela, em quadrados: onde nasce uma fichinha nova. */
  center(): [number, number] {
    return [(this.w / 2 - this.cam.x) / this.cam.z / PX, (this.h / 2 - this.cam.y) / this.cam.z / PX];
  }

  focus(id: string) {
    const t = this.state?.tokens.find((x) => x.id === id);
    if (!t) return;
    this.cam.x = this.w / 2 - (t.x + t.size / 2) * PX * this.cam.z;
    this.cam.y = this.h / 2 - (t.y + t.size / 2) * PX * this.cam.z;
    this.dirty = true;
  }

  zoom(f: number, x = this.w / 2, y = this.h / 2) {
    const z = clamp(this.cam.z * f, 0.1, 3);
    this.cam.x = x - ((x - this.cam.x) * z) / this.cam.z;
    this.cam.y = y - ((y - this.cam.y) * z) / this.cam.z;
    this.cam.z = z;
    this.hooks.onZoom(z);
    this.dirty = true;
  }

  fit() {
    const map = this.state?.map;
    if (!map || !this.w || !this.h) return;
    // As ruínas abrem no salão, onde está a cena; os outros mapas, inteiros.
    const hall = map.preset === 'ruinas' && !map.imageUrl;
    const [cx, cy, cols, rows] = hall ? [13, 7.7, 15.5, 11.5] : [map.w / 2, map.h / 2, map.w * 1.05, map.h * 1.05];
    this.cam.z = clamp(Math.min(this.w / (cols * PX), this.h / (rows * PX)), 0.1, 3);
    this.cam.x = this.w / 2 - cx * PX * this.cam.z;
    this.cam.y = this.h / 2 - cy * PX * this.cam.z;
    // Com névoa, o mapa inteiro seria quase só escuridão: abre em volta de quem está olhando.
    const home = this.state!.fog.on ? this.hooks.home(this.state!) : undefined;
    if (home) {
      this.cam.z = clamp(Math.min(this.w, this.h) / (11 * PX), 0.3, 1.2);
      this.focus(home.id);
    }
    this.fitted = true;
    this.hooks.onZoom(this.cam.z);
    this.dirty = true;
  }

  // --- mouse e toque ---

  private world(e: { clientX: number; clientY: number }): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [(e.clientX - r.left - this.cam.x) / this.cam.z / PX, (e.clientY - r.top - this.cam.y) / this.cam.z / PX];
  }
  private hit(x: number, y: number): Token | null {
    const list = this.state?.tokens ?? [];
    for (let i = list.length - 1; i >= 0; i--) {
      const t = list[i]!;
      if (Math.hypot(x - t.x - t.size / 2, y - t.y - t.size / 2) <= t.size / 2) return t;
    }
    return null;
  }
  /** Porta do mapa importado embaixo do cursor (só o mestre recebe as portas). */
  private doorAt(x: number, y: number): number {
    const reach = Math.max(0.4, 14 / this.cam.z / PX);
    return (this.state?.doors ?? []).findIndex((d) => Math.hypot(x - (d.x1 + d.x2) / 2, y - (d.y1 + d.y2) / 2) < reach);
  }
  /** Onde a fichinha cai, com a mesma conta do servidor (server/src/tableRules.ts, place). */
  private place(size: number, x: number, y: number): [number, number] {
    const { map, grid } = this.state!;
    const mx = Math.max(0, map.w - size);
    const my = Math.max(0, map.h - size);
    return grid.snap ? [clamp(Math.round(x), 0, Math.floor(mx)), clamp(Math.round(y), 0, Math.floor(my))] : [clamp(x, 0, mx), clamp(y, 0, my)];
  }
  private pinchInfo() {
    const r = this.canvas.getBoundingClientRect();
    const [a, b] = [...this.fingers.values()] as [[number, number], [number, number]];
    return { dist: Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1])), cx: (a[0] + b[0]) / 2 - r.left, cy: (a[1] + b[1]) / 2 - r.top };
  }

  private down = (e: PointerEvent) => {
    if (!this.state) return;
    this.canvas.setPointerCapture(e.pointerId);
    this.canvas.focus({ preventScroll: true });
    this.fingers.set(e.pointerId, [e.clientX, e.clientY]);
    // Dois dedos: aproxima e arrasta o mapa (e a fichinha volta para onde estava).
    if (this.fingers.size === 2) {
      this.flushPaint();
      this.cancelToken();
      this.action = { kind: 'pinch', ...this.pinchInfo() };
      return;
    }
    const pan: Action = { kind: 'pan', dx: e.clientX - this.cam.x, dy: e.clientY - this.cam.y };
    if (e.button !== 0) {
      this.action = pan;
      return;
    }
    const [x, y] = this.world(e);
    if (this.tool === 'ruler') this.action = { kind: 'ruler', from: [x, y], to: [x, y] };
    else if (this.tool === 'ping') this.hooks.onPing(x, y);
    else if (this.tool === 'arrive') this.hooks.onArrive(x, y);
    else if (this.tool === 'fog') {
      if (!this.state.fog.on) return;
      if (this.brush.shape === 'area') this.action = { kind: 'area', from: [x, y], to: [x, y] };
      else {
        this.action = { kind: 'paint', last: [x, y] };
        this.paintAt(x, y);
      }
    } else {
      const t = this.hit(x, y);
      const door = t ? -1 : this.doorAt(x, y);
      if (door >= 0) return this.hooks.onDoor(door, !this.state.doors![door]!.open);
      this.hooks.onSelect(t?.id ?? null);
      if (!t) this.action = pan;
      else if (this.hooks.canMove(t)) this.action = { kind: 'token', id: t.id, dx: x - t.x, dy: y - t.y, x: t.x, y: t.y, ox: t.x, oy: t.y, moved: false };
    }
    this.dirty = true;
  };

  private move = (e: PointerEvent) => {
    if (this.fingers.has(e.pointerId)) this.fingers.set(e.pointerId, [e.clientX, e.clientY]);
    const a = this.action;
    this.hover = e.pointerType === 'mouse' ? this.world(e) : null;
    if (this.tool === 'fog') this.dirty = true;
    if (!a) {
      const [x, y] = this.world(e);
      const t = this.tool === 'move' ? this.hit(x, y) : null;
      const hand = t ? (this.hooks.canMove(t) ? 'grab' : 'pointer') : this.doorAt(x, y) >= 0 ? 'pointer' : 'default';
      this.canvas.style.cursor = this.tool !== 'move' ? 'crosshair' : hand;
      return;
    }
    if (a.kind === 'pinch') {
      if (this.fingers.size < 2) return;
      const p = this.pinchInfo();
      this.cam.x += p.cx - a.cx;
      this.cam.y += p.cy - a.cy;
      this.zoom(p.dist / a.dist, p.cx, p.cy);
      Object.assign(a, p);
    } else if (a.kind === 'pan') {
      this.cam.x = e.clientX - a.dx;
      this.cam.y = e.clientY - a.dy;
    } else if (a.kind === 'ruler' || a.kind === 'area') a.to = this.world(e);
    else if (a.kind === 'paint') {
      const [x, y] = this.world(e);
      // Mouse rápido pula quadrados: preenche o caminho.
      const steps = Math.min(200, Math.ceil(Math.hypot(x - a.last[0], y - a.last[1]) * 2));
      for (let i = 1; i <= steps; i++) this.paintAt(a.last[0] + ((x - a.last[0]) * i) / steps, a.last[1] + ((y - a.last[1]) * i) / steps);
      a.last = [x, y];
      if (e.timeStamp - this.lastPaint > 250) {
        this.lastPaint = e.timeStamp;
        this.flushPaint();
      }
    }
    else {
      const [x, y] = this.world(e);
      a.x = x - a.dx;
      a.y = y - a.dy;
      a.moved ||= Math.hypot(a.x - a.ox, a.y - a.oy) * PX * this.cam.z > 4;
      if (a.moved && e.timeStamp - this.lastDrag > 60) {
        this.lastDrag = e.timeStamp;
        this.hooks.onDrag(a.id, a.x, a.y);
      }
    }
    this.dirty = true;
  };

  private cancelToken() {
    if (this.action?.kind === 'token' && this.action.moved) this.hooks.onDrag(this.action.id, this.action.ox, this.action.oy);
    this.action = null;
  }

  private up = (e: PointerEvent) => {
    this.fingers.delete(e.pointerId);
    const a = this.action;
    this.flushPaint();
    if (e.type === 'pointercancel') this.cancelToken();
    else if (a?.kind === 'area') {
      const { cols, rows } = fogSize(this.state!.map);
      const { x, y, w, h } = this.areaOf(a.from, a.to);
      const x0 = clamp(x, 0, cols);
      const y0 = clamp(y, 0, rows);
      const right = clamp(x + w, 0, cols);
      const bottom = clamp(y + h, 0, rows);
      if (right > x0 && bottom > y0) this.hooks.onArea(x0, y0, right - x0, bottom - y0, this.brush.show);
    }
    else if (a?.kind === 'token' && a.moved) {
      const t = this.state?.tokens.find((x) => x.id === a.id);
      const look = this.looks.get(a.id);
      if (t && look) {
        const [x, y] = this.place(t.size, a.x, a.y);
        // Fica no lugar novo até o servidor responder; se ele recusar, volta.
        const hold = { x, y, until: performance.now() + 10_000 };
        look.hold = hold;
        const release = () => {
          if (look.hold === hold) look.hold = null;
          this.dirty = true;
        };
        void this.hooks.onDrop(a.id, x, y).then(release, release);
      }
    }
    // Soltou um dos dois dedos: o que ficou não arrasta nada até levantar também.
    this.action = null;
    this.dirty = true;
  };

  private areaOf(a: [number, number], b: [number, number]) {
    const x = Math.floor(Math.min(a[0], b[0]));
    const y = Math.floor(Math.min(a[1], b[1]));
    return { x, y, w: Math.floor(Math.max(a[0], b[0])) + 1 - x, h: Math.floor(Math.max(a[1], b[1])) + 1 - y };
  }

  // --- desenho ---

  private resize() {
    const d = window.devicePixelRatio || 1;
    this.w = this.canvas.clientWidth;
    this.h = this.canvas.clientHeight;
    this.canvas.width = Math.round(this.w * d);
    this.canvas.height = Math.round(this.h * d);
    if (!this.fitted) this.fit();
    this.dirty = true;
  }

  private label(text: string, x: number, y: number) {
    const { g } = this;
    const k = 1 / this.cam.z;
    g.font = `600 ${14 * k}px system-ui, sans-serif`;
    const w = g.measureText(text).width;
    g.fillStyle = 'rgba(12,14,19,.92)';
    g.beginPath();
    g.roundRect(x - w / 2 - 8 * k, y - 12 * k, w + 16 * k, 24 * k, 7 * k);
    g.fill();
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, x, y);
  }
  private path(ax: number, ay: number, bx: number, by: number) {
    const { g } = this;
    g.setLineDash([10 / this.cam.z, 7 / this.cam.z]);
    g.lineWidth = 4 / this.cam.z;
    g.strokeStyle = '#10d6cf';
    g.beginPath();
    g.moveTo(ax * PX, ay * PX);
    g.lineTo(bx * PX, by * PX);
    g.stroke();
    g.setLineDash([]);
  }
  private distance(ax: number, ay: number, bx: number, by: number) {
    const n = Math.max(Math.abs(bx - ax), Math.abs(by - ay)) * this.state!.grid.meters;
    return `${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} m`;
  }

  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const { state, g, cam, action } = this;
    if (!state || !this.w) return;
    let moving = !!action || this.pings.length > 0;
    for (const t of state.tokens) {
      const look = this.looks.get(t.id)!;
      if (look.hold && now > look.hold.until) look.hold = null;
      const mine = action?.kind === 'token' && action.id === t.id ? action : null;
      const [x, y] = mine ? [mine.x, mine.y] : look.hold ? [look.hold.x, look.hold.y] : [t.x, t.y];
      const far = Math.abs(x - look.vx) + Math.abs(y - look.vy) > 0.004;
      const k = mine || this.calm || !far ? 1 : 0.25;
      look.vx += (x - look.vx) * k;
      look.vy += (y - look.vy) * k;
      moving ||= far;
    }
    let fogMoving = false;
    for (let i = 0; i < this.fogNow.length; i++) {
      const gap = this.fogGoal[i]! - this.fogNow[i]!;
      if (!gap) continue;
      this.fogNow[i] = this.calm || Math.abs(gap) < 0.02 ? this.fogGoal[i]! : this.fogNow[i]! + gap * 0.12;
      fogMoving = true;
    }
    moving ||= fogMoving;
    // Parada, a cena só redesenha as luzes, a poeira, a névoa e o clima, de 20 a 30 vezes por segundo.
    const weather = state.weather !== 'limpo';
    const lit = !state.map.imageUrl && PRESET_LIGHTS[state.map.preset].length > 0;
    const ambient = !this.calm && (lit || weather || state.fog.on || state.light !== 'dia' || !!state.turn?.tokenId || !!state.sides || this.speaking.size > 0);
    if (!this.dirty && !moving && (!ambient || now - this.last < (weather ? 32 : 48))) return;
    this.last = now;
    this.dirty = false;

    const d = window.devicePixelRatio || 1;
    const s = this.calm ? 0 : now / 1000;
    const { w: W, h: H } = state.map;
    g.setTransform(d, 0, 0, d, 0, 0);
    g.fillStyle = '#0b0d12';
    g.fillRect(0, 0, this.w, this.h);
    g.translate(cam.x, cam.y);
    g.scale(cam.z, cam.z);
    if (this.map) g.drawImage(this.map, 0, 0, W * PX, H * PX);
    else {
      g.fillStyle = '#1f2430';
      g.fillRect(0, 0, W * PX, H * PX);
    }
    if (lit) this.lights(s, W, H);
    if (state.light !== 'dia') this.lamps(s);

    if (state.grid.opacity > 0) {
      g.strokeStyle = `rgba(15,8,5,${state.grid.opacity})`;
      g.lineWidth = Math.max(1.3, 0.7 / cam.z);
      g.beginPath();
      for (let i = 0; i <= W; i++) {
        g.moveTo(i * PX, 0);
        g.lineTo(i * PX, H * PX);
      }
      for (let j = 0; j <= H; j++) {
        g.moveTo(0, j * PX);
        g.lineTo(W * PX, j * PX);
      }
      g.stroke();
    }

    const held = action?.kind === 'token' && action.moved ? action : null;
    const heldToken = held && state.tokens.find((t) => t.id === held.id);
    if (held && heldToken) {
      const [x, y] = this.place(heldToken.size, held.x, held.y);
      const o = heldToken.size / 2;
      g.fillStyle = 'rgba(16,214,207,.2)';
      g.fillRect(x * PX, y * PX, heldToken.size * PX, heldToken.size * PX);
      this.path(held.ox + o, held.oy + o, held.x + o, held.y + o);
    }
    const heard = this.reach && state.tokens.find((t) => t.id === this.reach!.id);
    if (heard) {
      const look = this.looks.get(heard.id)!;
      g.save();
      g.beginPath();
      g.rect(0, 0, W * PX, H * PX);
      g.clip();
      g.strokeStyle = 'rgba(86,214,140,.55)';
      g.fillStyle = 'rgba(86,214,140,.05)';
      g.lineWidth = Math.max(2, 1.5 / cam.z);
      g.setLineDash([4, 12]);
      g.lineCap = 'round';
      g.beginPath();
      // O servidor mede entre as beiradas das fichinhas (voiceGain, em tableRules.ts).
      g.arc((look.vx + heard.size / 2) * PX, (look.vy + heard.size / 2) * PX, (this.reach!.r + heard.size / 2 - 0.5) * PX, 0, TAU);
      g.fill();
      g.stroke();
      g.restore();
    }
    // Quem é do mestre fica embaixo da névoa; as fichinhas dos jogadores aparecem sempre.
    for (const t of state.tokens) if (t !== heldToken && !t.ownerId) this.token(t, s, false);
    this.night(s, W, H);
    this.doors();
    this.fog(s, W, H);
    for (const t of state.tokens) if (t !== heldToken && t.ownerId) this.token(t, s, false);
    if (weather) {
      g.save();
      g.beginPath();
      g.rect(0, 0, W * PX, H * PX);
      g.clip();
      g.setTransform(d, 0, 0, d, 0, 0);
      drawWeather(g, state.weather, this.w, this.h, s, this.calm, cam, state.light === 'noite');
      g.restore();
    }
    if (held && heldToken) {
      this.token(heldToken, s, true);
      this.label(this.distance(held.ox, held.oy, ...this.place(heldToken.size, held.x, held.y)), (held.x + heldToken.size / 2) * PX, held.y * PX - 20);
    }
    this.brushMark();
    if (action?.kind === 'ruler') {
      this.path(...action.from, ...action.to);
      this.label(this.distance(...action.from, ...action.to), action.to[0] * PX, action.to[1] * PX - 24 / cam.z);
    }

    this.pings = this.pings.filter((p) => now - p.at < 1900);
    for (const p of this.pings) {
      const k = Math.max(0, (now - p.at) / 1900);
      g.strokeStyle = p.color;
      g.lineWidth = 6;
      for (const late of [0, 0.15, 0.3]) {
        const r = k - late;
        if (r < 0) continue;
        g.globalAlpha = 1 - k;
        g.beginPath();
        g.arc(p.x * PX, p.y * PX, r * 100, 0, TAU);
        g.stroke();
      }
      g.globalAlpha = 1;
      if (k < 0.85) this.label(p.name, p.x * PX, p.y * PX - 30 / cam.z);
    }
    // Um último quadro limpo depois que tudo parou.
    if (moving) this.dirty = true;
  };

  /** Prepara a camada auxiliar com a mesma câmera do mapa. */
  private startLayer(): CanvasRenderingContext2D {
    const d = window.devicePixelRatio || 1;
    const { layer, canvas, cam } = this;
    if (layer.width !== canvas.width || layer.height !== canvas.height) {
      layer.width = canvas.width;
      layer.height = canvas.height;
    }
    const x = layer.getContext('2d')!;
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.globalCompositeOperation = 'source-over';
    x.globalAlpha = 1;
    x.clearRect(0, 0, layer.width, layer.height);
    x.setTransform(d * cam.z, 0, 0, d * cam.z, d * cam.x, d * cam.y);
    return x;
  }
  private stampLayer(op: GlobalCompositeOperation, alpha: number) {
    const { g } = this;
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = op;
    g.globalAlpha = alpha;
    g.drawImage(this.layer, 0, 0);
    g.restore();
  }

  /** A névoa: fumaça escura que se mexe devagar. O mestre enxerga através dela. */
  private fog(s: number, W: number, H: number) {
    if (!this.state!.fog.on) return;
    const { cols, rows } = fogSize(this.state!.map);
    const { fogMask } = this;
    if (fogMask.width !== cols || fogMask.height !== rows) {
      fogMask.width = cols;
      fogMask.height = rows;
    }
    const m = fogMask.getContext('2d')!;
    const px = m.createImageData(cols, rows);
    for (let i = 0; i < this.fogNow.length; i++) px.data[i * 4 + 3] = this.fogNow[i]! * 255;
    m.putImageData(px, 0, 0);
    const x = this.startLayer();
    x.save();
    x.beginPath();
    x.rect(0, 0, W * PX, H * PX);
    x.clip();
    x.imageSmoothingEnabled = true;
    x.drawImage(fogMask, 0, 0, cols * PX, rows * PX);
    x.globalCompositeOperation = 'source-atop';
    x.fillStyle = '#0d1018';
    x.fillRect(0, 0, W * PX, H * PX);
    const box: [number, number, number, number] = [0, 0, W * PX, H * PX];
    fillClouds(x, '#39415a', box, 900, s * 9, s * -3, 0.6);
    fillClouds(x, '#39415a', box, 1500, s * -5, s * 2, 0.45);
    x.restore();
    this.stampLayer('source-over', this.gm ? 0.62 : 1);
  }

  /** Entardecer e noite: escurece tudo, menos em volta das luzes e das fichinhas dos jogadores. */
  private night(s: number, W: number, H: number) {
    const { light, lamps, map, tokens } = this.state!;
    if (light === 'dia') return;
    const x = this.startLayer();
    x.save();
    x.beginPath();
    x.rect(0, 0, W * PX, H * PX);
    x.clip();
    x.fillStyle = light === 'noite' ? '#2a3568' : '#e8a27c';
    x.fillRect(0, 0, W * PX, H * PX);
    if (light === 'noite') {
      x.globalCompositeOperation = 'lighter';
      const glow = (cx: number, cy: number, r: number, rgb: string, power: number) => {
        const c = x.createRadialGradient(cx * PX, cy * PX, 0, cx * PX, cy * PX, r * PX);
        c.addColorStop(0, `rgba(${rgb},${power})`);
        c.addColorStop(0.5, `rgba(${rgb},${power * 0.55})`);
        c.addColorStop(1, `rgba(${rgb},0)`);
        x.fillStyle = c;
        x.fillRect((cx - r) * PX, (cy - r) * PX, r * 2 * PX, r * 2 * PX);
      };
      const own = map.imageUrl ? [] : PRESET_LIGHTS[map.preset];
      const lit = own.length ? own.map(([a, b, r, rgb]) => [a, b, r * 1.8, rgb] as const) : lamps.map(([a, b, r, rgb]) => [a, b, r * 1.15, rgb] as const);
      for (const [i, [a, b, r, rgb]] of lit.entries()) glow(a, b, r, rgb, (own.length ? 0.8 : 0.7) + 0.06 * Math.sin(s * 7 + i * 2));
      for (const t of tokens) {
        const look = this.looks.get(t.id)!;
        if (t.ownerId) glow(look.vx + t.size / 2, look.vy + t.size / 2, 4 + t.size / 2, '255,205,140', 0.75);
      }
    }
    x.restore();
    this.stampLayer('multiply', 1);
  }

  /** Luzes que vieram no mapa importado: acendem no entardecer e à noite (de dia, a imagem já vem iluminada). */
  private lamps(s: number) {
    const { g } = this;
    const { map, lamps } = this.state!;
    g.save();
    g.beginPath();
    g.rect(0, 0, map.w * PX, map.h * PX);
    g.clip();
    g.globalCompositeOperation = 'screen';
    for (const [i, [x, y, r, rgb]] of lamps.entries()) {
      const glow = g.createRadialGradient(x * PX, y * PX, 0, x * PX, y * PX, r * PX);
      glow.addColorStop(0, `rgba(${rgb},${0.34 + 0.05 * Math.sin(s * 5 + i * 1.7)})`);
      glow.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = glow;
      g.fillRect((x - r) * PX, (y - r) * PX, r * 2 * PX, r * 2 * PX);
    }
    g.restore();
  }

  /** As portas, para o mestre abrir e fechar com um clique. */
  private doors() {
    const { g, cam } = this;
    for (const d of this.state!.doors ?? []) {
      const [mx, my] = [((d.x1 + d.x2) / 2) * PX, ((d.y1 + d.y2) / 2) * PX];
      g.lineCap = 'round';
      g.setLineDash(d.open ? [2, 12] : []);
      for (const [color, width] of [
        ['#16100f', 13],
        [d.open ? '#3ecf8e' : '#e0913f', 7],
      ] as const) {
        g.strokeStyle = color;
        g.lineWidth = width;
        g.beginPath();
        g.moveTo(d.x1 * PX, d.y1 * PX);
        g.lineTo(d.x2 * PX, d.y2 * PX);
        g.stroke();
      }
      g.setLineDash([]);
      g.lineCap = 'butt';
      const r = Math.max(9, 7 / cam.z);
      g.fillStyle = d.open ? '#3ecf8e' : '#e0913f';
      g.strokeStyle = '#16100f';
      g.lineWidth = r / 3;
      g.beginPath();
      g.arc(mx, my, r, 0, TAU);
      g.fill();
      g.stroke();
    }
  }

  /** Contorno do pincel ou da área da névoa. */
  private brushMark() {
    if (this.tool !== 'fog') return;
    const { g, action, brush, hover } = this;
    const box =
      action?.kind === 'area'
        ? this.areaOf(action.from, action.to)
        : hover && brush.shape === 'brush'
          ? { x: Math.floor(hover[0] - (brush.size - 1) / 2), y: Math.floor(hover[1] - (brush.size - 1) / 2), w: brush.size, h: brush.size }
          : null;
    if (!box) return;
    const color = brush.show ? '#ffd34d' : '#8fa3ff';
    g.strokeStyle = color;
    g.fillStyle = `${color}33`;
    g.lineWidth = 2 / this.cam.z;
    g.fillRect(box.x * PX, box.y * PX, box.w * PX, box.h * PX);
    g.strokeRect(box.x * PX, box.y * PX, box.w * PX, box.h * PX);
  }

  private lights(s: number, W: number, H: number) {
    const { g } = this;
    g.globalCompositeOperation = 'screen';
    for (const [i, [x, y, radius, rgb, torch]] of PRESET_LIGHTS[this.state!.map.preset].entries()) {
      const a = torch ? 0.34 + 0.08 * Math.sin(s * 9 + i) + 0.05 * Math.sin(s * 23 + i * 2) : 0.36 + 0.12 * Math.sin(s * 1.3 + i);
      const r = radius * PX;
      const glow = g.createRadialGradient(x * PX, y * PX, 0, x * PX, y * PX, r);
      glow.addColorStop(0, `rgba(${rgb},${a})`);
      glow.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = glow;
      g.fillRect(x * PX - r, y * PX - r, 2 * r, 2 * r);
      if (torch) {
        g.fillStyle = 'rgba(255,215,130,.9)';
        g.beginPath();
        g.ellipse(x * PX, y * PX - 3, 5, 9 + 3 * Math.sin(s * 11 + i), 0, 0, TAU);
        g.fill();
      }
    }
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = 'rgba(255,226,170,.5)';
    for (const [px, py, speed, size] of this.dust) {
      const x = (px * W + s * speed) % W;
      const y = py * H + Math.sin(s * 0.7 + px * W) * 0.25;
      g.beginPath();
      g.ellipse(x * PX, y * PX, size * 2, size * 0.7, -0.1, 0, TAU);
      g.fill();
    }
  }

  private token(t: Token, s: number, held: boolean) {
    const { g } = this;
    const look = this.looks.get(t.id)!;
    const r = (t.size * PX) / 2;
    const x = look.vx * PX + r;
    const y = look.vy * PX + r;
    const down = t.health === 0;
    const { turn, sides } = this.state!;
    const acted = !!sides?.acted.includes(t.id);
    if (this.speaking.has(t.id)) {
      const beat = this.calm ? 0.5 : 0.5 + 0.5 * Math.sin(s * 9);
      g.strokeStyle = '#56d68c';
      g.lineWidth = 6;
      g.globalAlpha = 0.55 + 0.45 * beat;
      g.beginPath();
      g.arc(x, y, r + 9 + beat * 5, 0, TAU);
      g.stroke();
      g.globalAlpha = 1;
    }
    if (turn?.tokenId === t.id || (sides && !acted && t.health !== null && (t.ownerId || !down) && (sides.side === 'jogadores') === !!t.ownerId)) {
      g.strokeStyle = '#ffd34d';
      g.lineWidth = 5;
      g.setLineDash([14, 9]);
      g.lineDashOffset = -s * 22;
      g.beginPath();
      g.arc(x, y, r + 4, 0, TAU);
      g.stroke();
      g.setLineDash([]);
    }
    g.globalAlpha = t.hidden ? 0.5 : down ? 0.55 : 1;
    g.fillStyle = 'rgba(20,6,4,.5)';
    g.beginPath();
    g.ellipse(x + (held ? 12 : 5), y + (held ? 20 : 8), r * 0.94, r * 0.9, 0, 0, TAU);
    g.fill();
    const f = r * 0.94 * (held ? 1.1 : 1);
    g.drawImage(this.face(t), x - f, y - f, f * 2, f * 2);
    if (this.selected === t.id) {
      g.strokeStyle = '#fff';
      g.lineWidth = 3;
      g.beginPath();
      g.arc(x, y, r * 0.97, 0, TAU);
      g.stroke();
    }
    if (down) {
      const k = r * 0.5;
      g.strokeStyle = '#e2413f';
      g.lineWidth = 8;
      g.beginPath();
      g.moveTo(x - k, y - k);
      g.lineTo(x + k, y + k);
      g.moveTo(x + k, y - k);
      g.lineTo(x - k, y + k);
      g.stroke();
    }
    if (t.hp !== null && t.maxHp) {
      g.fillStyle = '#120c0c';
      g.beginPath();
      g.roundRect(x - r * 0.8, y + r * 0.78, r * 1.6, 10, 5);
      g.fill();
      if (t.hp > 0) {
        g.fillStyle = HEALTH_COLORS[t.health ?? 4]!;
        g.beginPath();
        g.roundRect(x - r * 0.8 + 2, y + r * 0.78 + 2, Math.max(6, ((r * 1.6 - 4) * t.hp) / t.maxHp), 6, 3);
        g.fill();
      }
    }
    if (t.layers?.maxBreath && t.hp !== null) {
      g.fillStyle = '#120c0c';
      g.beginPath();
      g.roundRect(x - r * 0.8, y + r * 0.78 - 9, r * 1.6, 9, 4);
      g.fill();
      if (t.layers.breath > 0) {
        g.fillStyle = '#58b8ff';
        g.beginPath();
        g.roundRect(x - r * 0.8 + 2, y + r * 0.78 - 7, Math.max(5, ((r * 1.6 - 4) * t.layers.breath) / t.layers.maxBreath), 5, 2.5);
        g.fill();
      }
    }
    g.globalAlpha = 1;
    if (t.layers?.armor) this.badge(x - r * 0.72, y - r * 0.72, '#c9d2dc', String(t.layers.armor));
    if (acted) this.badge(x + r * 0.72, y - r * 0.72, '#8a93a5', '✓');
    if (this.selected === t.id || this.cam.z > 0.75) this.label(t.name + (t.hidden ? ' (escondida)' : ''), x, y + r + 12 + 12 / this.cam.z);
  }

  /** Selo redondo na beira da fichinha: pontos de Armadura, ou que ela já agiu. */
  private badge(x: number, y: number, color: string, text: string) {
    const { g } = this;
    g.fillStyle = color;
    g.strokeStyle = '#120c0c';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(x, y, 11, 0, TAU);
    g.fill();
    g.stroke();
    g.fillStyle = '#120c0c';
    g.font = '800 14px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, x, y + 1);
  }
}
