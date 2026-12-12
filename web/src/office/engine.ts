/**
 * Motor do escritório virtual: projeção isométrica 2:1, desenho em pixel art (cada pixel lógico vira
 * 2x2 no canvas), ordem de profundidade e caminho dos bonecos. Não sabe nada de rede nem de React:
 * o OfficeView diz quem está onde e ele desenha.
 *
 * Coordenadas: o quadradinho (i, j) do mapa; no desenho, a cresce com i e b com j, z para cima.
 */
import { CELL_W, HIP_ROW, type AvatarSprite, type Pose } from './avatar';
import { FLOORS, ITEMS, shade, type BoxOpts, type Face } from './catalog';
import type { OfficeItem, OfficeMap, OfficeZone } from './types';

const TW = 16;
const TH = 8;
const WALL = 64;
const OUT = '#1b1726';
/** cada pixel lógico vira 2x2 no canvas */
const K = 2;

type Pt = [number, number];
type Proj = (a: number, b: number, z?: number) => Pt;

interface Shape {
  pts?: Pt[];
  disc?: [number, number, number];
  fill: string;
  stroke?: string | null;
}
interface Box {
  a0: number;
  a1: number;
  b0: number;
  b1: number;
  z0: number;
  h: number;
  color: string;
  top?: string;
  left?: string;
  right?: string;
  stroke?: string | null;
}
interface Foliage {
  foliage: true;
  a: number;
  b: number;
  z: number;
  tall: boolean;
}
interface DepthNode {
  a0: number;
  a1: number;
  b0: number;
  b1: number;
  z0: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  before: DepthNode[];
  extra?: DepthNode[] | null;
  actor?: boolean;
}
interface Prop extends DepthNode {
  shapes: Shape[];
  img?: HTMLCanvasElement;
}
interface ActorNode extends DepthNode {
  av: Avatar;
}
export interface Seat {
  i: number;
  j: number;
  z: number;
  dir: Dir;
}
export type Dir = 'SE' | 'SW' | 'NE' | 'NW';

export interface Avatar {
  userId: string;
  name: string;
  isMe: boolean;
  /** posição atual (anda entre os quadradinhos) */
  a: number;
  b: number;
  /** próximos quadradinhos do caminho */
  path: { a: number; b: number }[];
  dir: Dir;
  sit: boolean;
  seatZ: number;
  phase: number;
  /** o desenho (avatar.ts: montado pelas opções ou a skin enviada) */
  sprite: AvatarSprite;
}

export interface AvatarInfo {
  name: string;
  sprite: AvatarSprite;
  isMe: boolean;
}

interface Bubble {
  userId: string;
  text: string;
  born: number;
  slot: number;
  cur?: number;
}

// --- desenho ------------------------------------------------------------------------
// As formas (paredes, piso, móveis) saem como polígonos de verdade, com borda suavizada; a cena
// é desenhada na resolução da tela (OfficeScene.setResolution), então não serrilha no zoom.
// Os bonecos continuam em pixel art. As funções em pixels de antes ficam para o modo nítido.

/** true: polígonos suavizados; false: pixel art (cada pixel lógico vira K×K). */
let SMOOTH = true;

function fillPoly(c: CanvasRenderingContext2D, pts: Pt[], color: string, dx: number, dy: number, k = K) {
  c.fillStyle = color;
  if (SMOOTH) {
    c.beginPath();
    pts.forEach((p, n) => (n ? c.lineTo((p[0] + dx) * k, (p[1] + dy) * k) : c.moveTo((p[0] + dx) * k, (p[1] + dy) * k)));
    c.closePath();
    c.fill();
    // Um fio da mesma cor fecha a fresta clara entre dois polígonos vizinhos.
    c.strokeStyle = color;
    c.lineWidth = k * 0.35;
    c.lineJoin = 'round';
    c.stroke();
    return;
  }
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const p of pts) {
    if (p[1] < y0) y0 = p[1];
    if (p[1] > y1) y1 = p[1];
  }
  for (let y = Math.round(y0); y < Math.round(y1); y++) {
    const sy = y + 0.5;
    const xs: number[] = [];
    for (let n = 0; n < pts.length; n++) {
      const p = pts[n];
      const q = pts[(n + 1) % pts.length];
      if ((p[1] <= sy && q[1] > sy) || (q[1] <= sy && p[1] > sy)) xs.push(p[0] + ((sy - p[1]) * (q[0] - p[0])) / (q[1] - p[1]));
    }
    xs.sort((m, n) => m - n);
    for (let n = 0; n + 1 < xs.length; n += 2) {
      const xa = Math.round(xs[n]);
      const xb = Math.round(xs[n + 1]);
      if (xb > xa) c.fillRect((xa + dx) * k, (y + dy) * k, (xb - xa) * k, k);
    }
  }
}

function line(c: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, color: string, dx: number, dy: number, k = K) {
  if (SMOOTH) {
    c.beginPath();
    c.moveTo((x0 + dx) * k, (y0 + dy) * k);
    c.lineTo((x1 + dx) * k, (y1 + dy) * k);
    c.strokeStyle = color;
    c.lineWidth = k;
    c.lineCap = 'round';
    c.stroke();
    return;
  }
  c.fillStyle = color;
  x0 = Math.round(x0);
  y0 = Math.round(y0);
  x1 = Math.round(x1);
  y1 = Math.round(y1);
  const ax = Math.abs(x1 - x0);
  const ay = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = ax + ay;
  for (let n = 0; n < 4000; n++) {
    c.fillRect((x0 + dx) * k, (y0 + dy) * k, k, k);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= ay) {
      err += ay;
      x0 += sx;
    }
    if (e2 <= ax) {
      err += ax;
      y0 += sy;
    }
  }
}

function strokePoly(c: CanvasRenderingContext2D, pts: Pt[], color: string, dx: number, dy: number, k = K) {
  if (SMOOTH) {
    c.beginPath();
    pts.forEach((p, n) => (n ? c.lineTo((p[0] + dx) * k, (p[1] + dy) * k) : c.moveTo((p[0] + dx) * k, (p[1] + dy) * k)));
    c.closePath();
    c.strokeStyle = color;
    c.lineWidth = k;
    c.lineJoin = 'round';
    c.stroke();
    return;
  }
  for (let n = 0; n < pts.length; n++) {
    const p = pts[n];
    const q = pts[(n + 1) % pts.length];
    line(c, p[0], p[1], q[0], q[1], color, dx, dy, k);
  }
}

function disc(c: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string, dx: number, dy: number, k = K) {
  c.fillStyle = color;
  if (SMOOTH) {
    c.beginPath();
    c.arc((Math.round(cx) + 0.5 + dx) * k, (Math.round(cy) + 0.5 + dy) * k, (r + 0.5) * k, 0, Math.PI * 2);
    c.fill();
    return;
  }
  cx = Math.round(cx);
  cy = Math.round(cy);
  for (let y = -r; y <= r; y++) {
    const h = Math.floor(Math.sqrt(r * r - y * y) + 0.5);
    c.fillRect((cx - h + dx) * k, (cy + y + dy) * k, (2 * h + 1) * k, k);
  }
}

function paintShapes(c: CanvasRenderingContext2D, shapes: Shape[], dx: number, dy: number, k = K) {
  for (const s of shapes) {
    if (s.disc) disc(c, s.disc[0], s.disc[1], s.disc[2], s.fill, dx, dy, k);
    else if (s.pts) {
      fillPoly(c, s.pts, s.fill, dx, dy, k);
      if (s.stroke) strokePoly(c, s.pts, s.stroke, dx, dy, k);
    }
  }
}

// --- móveis ----------------------------------------------------------------------

/** Girar um móvel: as caixas vivem num retângulo local (u ao longo da largura, v da profundidade). */
function rotRect(u0: number, v0: number, wu: number, wv: number, fw: number, fd: number, rot: number): [number, number, number, number] {
  const u1 = u0 + wu;
  const v1 = v0 + wv;
  if (rot === 1) return [fd - v1, u0, wv, wu];
  if (rot === 2) return [fw - u1, fd - v1, wu, wv];
  if (rot === 3) return [v0, fw - u1, wv, wu];
  return [u0, v0, wu, wv];
}
type WorldDir = '+a' | '-a' | '+b' | '-b';
const DIRMAP: Record<'+u' | '+v', WorldDir>[] = [
  { '+u': '+a', '+v': '+b' },
  { '+u': '+b', '+v': '-a' },
  { '+u': '-a', '+v': '-b' },
  { '+u': '-b', '+v': '+a' },
];
const NEG: Record<WorldDir, WorldDir> = { '+a': '-a', '-a': '+a', '+b': '-b', '-b': '+b' };
const worldDir = (d: Face, rot: number): WorldDir =>
  d[0] === '+' ? DIRMAP[rot][d as '+u' | '+v'] : NEG[DIRMAP[rot][('+' + d[1]) as '+u' | '+v']];
const AV_DIR: Record<WorldDir, Dir> = { '+a': 'SE', '+b': 'SW', '-a': 'NW', '-b': 'NE' };
const FOLIAGE = {
  tall: [[0, -6, 6], [-5, 0, 5], [5, 0, 5], [0, 3, 5], [-3, -10, 4], [3, -11, 4]],
  short: [[0, 0, 5], [-4, 2, 4], [4, 2, 4], [0, -4, 4]],
};

export function itemGeom(it: Pick<OfficeItem, 'type' | 'i' | 'j' | 'rot' | 'color'>) {
  const d = ITEMS[it.type];
  const rot = it.rot || 0;
  const W = rot % 2 ? d.d : d.w;
  const D = rot % 2 ? d.w : d.d;
  const boxes: (Box | Foliage)[] = [];
  const seats: Seat[] = [];
  const tiles: [number, number][] = [];
  const B = (u0: number, v0: number, wu: number, wv: number, z0: number, h: number, color: string, o?: BoxOpts) => {
    const r = rotRect(u0, v0, wu, wv, d.w, d.d, rot);
    const bx: Box = { a0: it.i + r[0], a1: it.i + r[0] + r[2], b0: it.j + r[1], b1: it.j + r[1] + r[3], z0, h, color };
    if (o) {
      if (o.top) bx.top = o.top;
      if (o.left) bx.left = o.left;
      if (o.right) bx.right = o.right;
      if (o.stroke !== undefined) bx.stroke = o.stroke;
      if (o.face) {
        const w = worldDir(o.face, rot);
        if (w === '+b') bx.left = o.faceColor;
        if (w === '+a') bx.right = o.faceColor;
      }
    }
    boxes.push(bx);
  };
  const F = (u: number, v: number, z: number, tall: boolean) => {
    const r = rotRect(u, v, 0, 0, d.w, d.d, rot);
    boxes.push({ foliage: true, a: it.i + r[0], b: it.j + r[1], z, tall });
  };
  const seat = (tu: number, tv: number, z: number, dir: Face) => {
    const r = rotRect(tu, tv, 1, 1, d.w, d.d, rot);
    seats.push({ i: it.i + r[0], j: it.j + r[1], z, dir: AV_DIR[worldDir(dir, rot)] });
  };
  d.build(B, it.color || d.colors[0], F, seat);
  for (let x = 0; x < W; x++) for (let y = 0; y < D; y++) tiles.push([it.i + x, it.j + y]);
  return { boxes, seats, tiles, W, D };
}

function boxShapes(bx: Box, P: Proj): Shape[] {
  const { a0, a1, b0, b1, z0 } = bx;
  const z1 = bx.z0 + bx.h;
  const st = bx.stroke === undefined ? OUT : bx.stroke;
  return [
    { pts: [P(a0, b1, z1), P(a1, b1, z1), P(a1, b1, z0), P(a0, b1, z0)], fill: bx.left ?? shade(bx.color, 0.8), stroke: st },
    { pts: [P(a1, b0, z1), P(a1, b1, z1), P(a1, b1, z0), P(a1, b0, z0)], fill: bx.right ?? shade(bx.color, 0.64), stroke: st },
    { pts: [P(a0, b0, z1), P(a1, b0, z1), P(a1, b1, z1), P(a0, b1, z1)], fill: bx.top ?? bx.color, stroke: st },
  ];
}

function withBounds(p: Omit<Prop, 'x0' | 'y0' | 'x1' | 'y1' | 'before'>): Prop {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const s of p.shapes) {
    const pts: Pt[] = s.disc ? [[s.disc[0] - s.disc[2], s.disc[1] - s.disc[2]], [s.disc[0] + s.disc[2], s.disc[1] + s.disc[2]]] : s.pts ?? [];
    for (const r of pts) {
      x0 = Math.min(x0, r[0]);
      y0 = Math.min(y0, r[1]);
      x1 = Math.max(x1, r[0]);
      y1 = Math.max(y1, r[1]);
    }
  }
  return { ...p, x0: Math.floor(x0) - 2, y0: Math.floor(y0) - 2, x1: Math.ceil(x1) + 2, y1: Math.ceil(y1) + 2, before: [] };
}

function toProp(bx: Box | Foliage, P: Proj): Prop {
  if ('foliage' in bx) {
    const q = P(bx.a, bx.b, bx.z);
    const blobs = bx.tall ? FOLIAGE.tall : FOLIAGE.short;
    const shapes: Shape[] = [];
    for (const [x, y, r] of blobs) shapes.push({ disc: [q[0] + x, q[1] + y, r + 1], fill: OUT });
    blobs.forEach(([x, y, r], n) => shapes.push({ disc: [q[0] + x, q[1] + y, r], fill: n % 2 ? '#3f9b4f' : '#4fb85f' }));
    for (const [x, y, r] of blobs) shapes.push({ disc: [q[0] + x - 1, q[1] + y - 2, Math.max(1, r - 3)], fill: '#7ad98a' });
    return withBounds({ a0: bx.a - 0.2, a1: bx.a + 0.2, b0: bx.b - 0.2, b1: bx.b + 0.2, z0: 10, shapes });
  }
  return withBounds({ a0: bx.a0, a1: bx.a1, b0: bx.b0, b1: bx.b1, z0: bx.z0, shapes: boxShapes(bx, P) });
}

/** O desenho de um móvel, pronto para colar; res: pixels de tela por pixel do canvas. */
function makeSprite(p: Prop, res = 1): Prop {
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.ceil((p.x1 - p.x0) * K * res));
  cv.height = Math.max(1, Math.ceil((p.y1 - p.y0) * K * res));
  const c = cv.getContext('2d')!;
  c.scale(res, res);
  paintShapes(c, p.shapes, -p.x0, -p.y0);
  p.img = cv;
  return p;
}

// --- profundidade ------------------------------------------------------------------

const overlaps = (A: DepthNode, B: DepthNode) => A.x0 < B.x1 && B.x0 < A.x1 && A.y0 < B.y1 && B.y0 < A.y1;
/** A fica atrás de B? */
function behind(A: DepthNode, B: DepthNode) {
  const e = 1e-3;
  if (A.a1 <= B.a0 + e || A.b1 <= B.b0 + e) return true;
  if (B.a1 <= A.a0 + e || B.b1 <= A.b0 + e) return false;
  if (A.z0 !== B.z0) return A.z0 < B.z0;
  return !A.actor && !!B.actor;
}
function linkOrder(ps: DepthNode[]) {
  for (const p of ps) p.before = [];
  for (let m = 0; m < ps.length; m++) {
    for (let n = m + 1; n < ps.length; n++) {
      const A = ps[m];
      const B = ps[n];
      if (overlaps(A, B)) {
        if (behind(A, B)) B.before.push(A);
        else A.before.push(B);
      }
    }
  }
}
function topoOrder<T extends DepthNode>(nodes: T[]): T[] {
  const all = nodes.slice().sort((m, n) => m.a0 + m.a1 + m.b0 + m.b1 - (n.a0 + n.a1 + n.b0 + n.b1));
  const done = new Set<DepthNode>();
  const out: T[] = [];
  const visit = (n: DepthNode) => {
    if (done.has(n)) return;
    done.add(n);
    for (const m of n.before) visit(m);
    if (n.extra) for (const m of n.extra) visit(m);
    out.push(n as T);
  };
  for (const n of all) visit(n);
  return out;
}

// --- bonecos -----------------------------------------------------------------------

function dirOf(dx: number, dy: number): Dir | null {
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return null;
  const sx = dx - dy;
  const sy = dx + dy;
  if (sy >= 0) return sx >= 0 ? 'SE' : 'SW';
  return sx >= 0 ? 'NE' : 'NW';
}

const WALK_SPEED = 3.4; // quadradinhos por segundo
const DIRS: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

/** O que o editor do mapa (OfficeEditor) pede para desenhar por cima do escritório. */
export interface EditOverlay {
  /** quadradinhos marcados: o móvel escolhido, a sala sendo pintada… */
  marks: { tiles: [number, number][]; fill: string; stroke?: string }[];
  /** os móveis que seguem o mouse (vermelhos quando não cabem): um sendo posto, ou a seleção sendo levada */
  ghost?: { items: OfficeItem[]; ok: boolean } | null;
  /** a entrada (onde quem chega aparece) */
  spawn?: { i: number; j: number } | null;
}

/** Miniatura de um móvel (para o catálogo do editor). */
const thumbs = new Map<string, string>();
export function itemThumb(type: string, color: string): string {
  const key = `${type}:${color}`;
  const hit = thumbs.get(key);
  if (hit) return hit;
  const P: Proj = (a, b, z = 0) => [(a - b) * TW, (a + b) * TH - z];
  const g = itemGeom({ type, i: 0, j: 0, rot: 0, color });
  const props = g.boxes.map((bx) => toProp(bx, P));
  linkOrder(props);
  const x0 = Math.min(...props.map((p) => p.x0));
  const y0 = Math.min(...props.map((p) => p.y0));
  const x1 = Math.max(...props.map((p) => p.x1));
  const y1 = Math.max(...props.map((p) => p.y1));
  const cv = document.createElement('canvas');
  const k = 3;
  cv.width = Math.max(1, (x1 - x0) * k);
  cv.height = Math.max(1, (y1 - y0) * k);
  const c = cv.getContext('2d')!;
  for (const p of topoOrder(props)) paintShapes(c, p.shapes, -x0, -y0, k);
  const url = cv.toDataURL();
  thumbs.set(key, url);
  return url;
}

// --- cena ----------------------------------------------------------------------------

export class OfficeScene {
  map!: OfficeMap;
  /** tamanho do desenho em pixels lógicos (o canvas tem o dobro) */
  LW = 0;
  LH = 0;
  P!: Proj;
  zoneAt = new Map<string, OfficeZone>();
  blocked = new Set<string>();
  seats = new Map<string, Seat>();
  props: Prop[] = [];
  private decals: Box[] = [];
  private staticCv: HTMLCanvasElement | null = null;
  /** pixels de tela por pixel do canvas lógico (zoom × densidade da tela) */
  private res = 1;
  /** o editor do mapa aberto: marcas e móvel fantasma */
  private edit: EditOverlay | null = null;
  avatars = new Map<string, Avatar>();
  bubbles: Bubble[] = [];
  hover: { i: number; j: number } | null = null;
  /** quem pode entrar em cada área (o OfficeView sabe do dono, da lista e de quem abriu a porta) */
  canEnter: (zone: OfficeZone) => boolean = () => true;
  /** cada quadradinho em que o meu boneco chega */
  onStep: (i: number, j: number) => void = () => {};
  private now = 0;
  private last = 0;
  private dirty = true;
  /** logo do escritório (o ícone do servidor), pendurada na parede */
  private logo: HTMLImageElement | HTMLCanvasElement | null = null;
  /** quem está falando agora na voz do escritório (contorno verde no nome) */
  private speaking = new Set<string>();

  constructor(map: OfficeMap) {
    this.setMap(map);
  }

  setLogo(img: HTMLImageElement | HTMLCanvasElement | null) {
    if (img === this.logo) return;
    this.logo = img;
    this.staticCv = null;
    this.dirty = true;
  }

  /**
   * Resolução do desenho: pixels de tela por pixel do canvas (zoom × devicePixelRatio). Mudou:
   * o piso, as paredes e os móveis são desenhados de novo nesse tamanho.
   */
  setResolution(res: number) {
    if (Math.abs(res - this.res) < 1e-3) return;
    this.res = res;
    for (const p of this.props) makeSprite(p, res);
    this.staticCv = null;
    this.dirty = true;
  }

  /** Editor do mapa: o que desenhar por cima (null: editor fechado). */
  setEditOverlay(o: EditOverlay | null) {
    this.edit = o;
    this.dirty = true;
  }

  /** Algo mudou fora da cena (uma skin terminou de carregar): desenha de novo. */
  invalidate() {
    this.dirty = true;
  }

  /** Quem está falando na voz do escritório (ids de usuário). */
  setSpeaking(ids: Set<string>) {
    if (ids.size === this.speaking.size && [...ids].every((id) => this.speaking.has(id))) return;
    this.speaking = ids;
    this.dirty = true;
  }

  setMap(map: OfficeMap) {
    this.map = map;
    this.zoneAt = new Map();
    for (const z of map.zones) for (const [i, j] of z.tiles) this.zoneAt.set(`${i},${j}`, z);
    this.LW = (map.width + map.depth) * TW + 18;
    this.LH = (map.width + map.depth) * TH + WALL + 44;
    const ox = map.depth * TW + 9;
    const oy = WALL + 26;
    this.P = (a, b, z = 0) => [ox + (a - b) * TW, oy + (a + b) * TH - z];
    this.blocked = new Set();
    this.seats = new Map();
    this.decals = [];
    const props: Prop[] = [];
    for (const it of map.items) {
      const d = ITEMS[it.type];
      if (!d) continue;
      const g = itemGeom(it);
      if (d.decal) {
        for (const bx of g.boxes) if (!('foliage' in bx)) this.decals.push(bx);
        continue;
      }
      for (const [i, j] of g.tiles) if (!d.walk) this.blocked.add(`${i},${j}`);
      for (const s of g.seats) this.seats.set(`${s.i},${s.j}`, s);
      for (const bx of g.boxes) props.push(makeSprite(toProp(bx, this.P), this.res));
    }
    linkOrder(props);
    this.props = props;
    this.staticCv = null;
    // Quem ficou em cima de um móvel novo ou fora do mapa vai para o lugar livre mais perto.
    for (const av of this.avatars.values()) {
      const i = Math.round(av.a);
      const j = Math.round(av.b);
      if (!this.walkable(i, j)) {
        const [fi, fj] = this.freeSpot(i, j);
        av.a = fi;
        av.b = fj;
        av.path = [];
        if (av.isMe) this.onStep(fi, fj);
      }
    }
    this.dirty = true;
  }

  zoneOf(i: number, j: number): OfficeZone | null {
    return this.zoneAt.get(`${Math.round(i)},${Math.round(j)}`) ?? null;
  }

  walkable(i: number, j: number) {
    const m = this.map;
    return i >= 0 && j >= 0 && i < m.width && j < m.depth && !this.blocked.has(`${i},${j}`);
  }

  /** Dá para pisar ali andando a partir de `from` (sem entrar em sala fechada para mim). */
  private canStand(i: number, j: number, fromZone: OfficeZone | null) {
    if (!this.walkable(i, j)) return false;
    const z = this.zoneAt.get(`${i},${j}`);
    return !z || z === fromZone || this.canEnter(z);
  }

  private bfs(si: number, sj: number, stop?: (i: number, j: number) => boolean) {
    const fromZone = this.zoneAt.get(`${si},${sj}`) ?? null;
    const key = (i: number, j: number) => i * 100 + j;
    const prev = new Map<number, number>([[key(si, sj), -1]]);
    const queue: [number, number][] = [[si, sj]];
    const seen: [number, number][] = [];
    const ok = (i: number, j: number) => this.canStand(i, j, fromZone);
    for (let head = 0; head < queue.length; head++) {
      const [i, j] = queue[head];
      seen.push([i, j]);
      if (stop?.(i, j)) break;
      for (const [di, dj] of DIRS) {
        const k = key(i + di, j + dj);
        if (prev.has(k) || !ok(i + di, j + dj)) continue;
        // Na diagonal, sem cortar o canto de um móvel.
        if (di && dj && !(ok(i + di, j) && ok(i, j + dj))) continue;
        prev.set(k, key(i, j));
        queue.push([i + di, j + dj]);
      }
    }
    return { prev, seen, key };
  }

  findPath(si: number, sj: number, ti: number, tj: number): { a: number; b: number }[] | null {
    const r = this.bfs(si, sj, (i, j) => i === ti && j === tj);
    const goal = r.key(ti, tj);
    const start = r.key(si, sj);
    if (!r.prev.has(goal)) return null;
    const path: { a: number; b: number }[] = [];
    for (let k = goal; k !== start; k = r.prev.get(k)!) path.push({ a: Math.floor(k / 100), b: k % 100 });
    return path.reverse();
  }

  /** O quadradinho alcançável mais perto do alvo, do lado de fora de uma área (a porta da sala). */
  nearestOutside(av: Avatar, zone: OfficeZone, ti: number, tj: number): [number, number] | null {
    const r = this.bfs(Math.round(av.a), Math.round(av.b));
    let best: [number, number] | null = null;
    let bd = Infinity;
    for (const [x, y] of r.seen) {
      if (this.zoneAt.get(`${x},${y}`) === zone) continue;
      const touches = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => this.zoneAt.get(`${x + dx},${y + dy}`) === zone);
      const d = Math.hypot(x - ti, y - tj);
      if (touches && d < bd) {
        bd = d;
        best = [x, y];
      }
    }
    return best;
  }

  freeSpot(i: number, j: number): [number, number] {
    const m = this.map;
    const ci = Math.max(0, Math.min(m.width - 1, i));
    const cj = Math.max(0, Math.min(m.depth - 1, j));
    if (this.walkable(ci, cj)) return [ci, cj];
    let best: [number, number] = [0, 0];
    let bd = Infinity;
    for (let x = 0; x < m.width; x++) {
      for (let y = 0; y < m.depth; y++) {
        if (!this.walkable(x, y)) continue;
        const d = Math.hypot(x - ci, y - cj);
        if (d < bd) {
          bd = d;
          best = [x, y];
        }
      }
    }
    return best;
  }

  // --- bonecos ---

  /** Põe ou atualiza alguém no mapa. `snap`: aparece direto no lugar, sem andar até lá. */
  place(userId: string, i: number, j: number, info: AvatarInfo, snap: boolean) {
    let av = this.avatars.get(userId);
    if (!av) {
      av = { userId, name: info.name, isMe: info.isMe, a: i, b: j, path: [], dir: 'SE', sit: false, seatZ: 0, phase: 0, sprite: info.sprite };
      this.avatars.set(userId, av);
      this.arrive(av);
    } else {
      av.name = info.name;
      av.sprite = info.sprite;
      if (snap) {
        av.a = i;
        av.b = j;
        av.path = [];
        this.arrive(av);
      } else {
        const last = av.path[av.path.length - 1] ?? { a: Math.round(av.a), b: Math.round(av.b) };
        if (last.a !== i || last.b !== j) {
          // Atrasou muito (aba em segundo plano): pula para perto.
          if (av.path.length > 4) av.path = av.path.slice(-1);
          av.path.push({ a: i, b: j });
          this.standUp(av);
        }
      }
    }
    this.dirty = true;
  }

  remove(userId: string) {
    this.avatars.delete(userId);
    this.dirty = true;
  }

  /** Meu boneco anda até (i, j). false: não tem caminho. */
  walkMe(meId: string, i: number, j: number): boolean {
    const av = this.avatars.get(meId);
    if (!av) return false;
    const from = av.path[0] ?? { a: Math.round(av.a), b: Math.round(av.b) };
    // Já andando: o caminho novo sai do próximo quadradinho.
    const path = this.findPath(from.a, from.b, i, j);
    if (!path) return false;
    av.path = av.path.length ? [av.path[0], ...path] : path;
    this.standUp(av);
    if (!av.path.length) this.arrive(av);
    this.dirty = true;
    return true;
  }

  private standUp(av: Avatar) {
    if (av.sit) {
      av.sit = false;
      av.seatZ = 0;
    }
  }

  private arrive(av: Avatar) {
    const st = this.seats.get(`${Math.round(av.a)},${Math.round(av.b)}`);
    if (st) {
      av.sit = true;
      av.seatZ = st.z;
      av.dir = st.dir;
    }
  }

  say(userId: string, text: string) {
    for (const b of this.bubbles) b.slot++;
    this.bubbles.push({ userId, text, born: this.now, slot: 0 });
    this.dirty = true;
  }

  private moveAv(av: Avatar, dt: number) {
    if (!av.path.length) return false;
    const n = av.path[0];
    const dx = n.a - av.a;
    const dy = n.b - av.b;
    const d = Math.hypot(dx, dy);
    // Os outros andam um pouco mais rápido quando ficam para trás.
    const sp = WALK_SPEED * dt * (av.isMe ? 1 : 1 + Math.max(0, av.path.length - 2) * 0.5);
    av.dir = dirOf(dx, dy) ?? av.dir;
    av.phase += dt * 7;
    if (d <= sp) {
      av.a = n.a;
      av.b = n.b;
      av.path.shift();
      if (av.isMe) this.onStep(n.a, n.b);
      if (!av.path.length) this.arrive(av);
    } else {
      av.a += (dx / d) * sp;
      av.b += (dy / d) * sp;
    }
    return true;
  }

  /** Avança a animação. Devolve true se precisa desenhar de novo. */
  step(now: number): boolean {
    const dt = this.last ? Math.min(0.05, Math.max(0, (now - this.last) / 1000)) : 0;
    this.last = now;
    this.now = now;
    let moved = false;
    for (const av of this.avatars.values()) if (this.moveAv(av, dt)) moved = true;
    const before = this.bubbles.length;
    this.bubbles = this.bubbles.filter((b) => now - b.born < 8000 && b.slot < 4);
    const dirty = this.dirty || moved || this.bubbles.length > 0 || before !== this.bubbles.length;
    this.dirty = false;
    return dirty;
  }

  setHover(t: { i: number; j: number } | null) {
    if (t?.i === this.hover?.i && t?.j === this.hover?.j) return;
    this.hover = t;
    this.dirty = true;
  }

  /** Quadradinho embaixo de um ponto da tela. */
  tileAt(clientX: number, clientY: number, rect: DOMRect): { i: number; j: number } | null {
    if (!rect.width) return null;
    const x = ((clientX - rect.left) / rect.width) * this.LW;
    const y = ((clientY - rect.top) / rect.height) * this.LH;
    const o = this.P(0, 0, 0);
    const u = (x - o[0]) / TW;
    const v = (y - o[1]) / TH;
    const i = Math.floor((u + v) / 2);
    const j = Math.floor((v - u) / 2);
    return i >= 0 && j >= 0 && i < this.map.width && j < this.map.depth ? { i, j } : null;
  }

  // --- desenho ---

  private tileQ(i: number, j: number): Pt[] {
    const P = this.P;
    return [P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)];
  }

  private buildStatic() {
    const m = this.map;
    const P = this.P;
    const fl = FLOORS[m.floor] ?? FLOORS.creme;
    const cv = document.createElement('canvas');
    cv.width = Math.ceil(this.LW * K * this.res);
    cv.height = Math.ceil(this.LH * K * this.res);
    const c = cv.getContext('2d')!;
    c.scale(this.res, this.res);
    const q = (pts: Pt[], fill: string, stroke?: string) => {
      fillPoly(c, pts, fill, 0, 0);
      if (stroke) strokePoly(c, pts, stroke, 0, 0);
    };
    const seg = (p: Pt, r: Pt, color: string) => line(c, p[0], p[1], r[0], r[1], color, 0, 0);
    const F = (a0: number, b0: number, a1: number, b1: number): Pt[] => [P(a0, b0), P(a1, b0), P(a1, b1), P(a0, b1)];
    const L = (b0: number, b1: number, z0: number, z1: number): Pt[] => [P(0, b0, z0), P(0, b1, z0), P(0, b1, z1), P(0, b0, z1)];
    const R = (a0: number, a1: number, z0: number, z1: number): Pt[] => [P(a0, 0, z0), P(a1, 0, z0), P(a1, 0, z1), P(a0, 0, z1)];
    const W = m.width;
    const H = m.depth;
    const wr = m.wall;
    const wl = shade(wr, 0.82);
    // Borda do piso.
    q([P(0, H, 0), P(W, H, 0), P(W, H, -6), P(0, H, -6)], shade(fl.a, 0.62), OUT);
    q([P(W, 0, 0), P(W, H, 0), P(W, H, -6), P(W, 0, -6)], shade(fl.a, 0.5), OUT);
    // Piso (com a cor das áreas).
    for (let i = 0; i < W; i++) {
      for (let j = 0; j < H; j++) {
        const z = this.zoneAt.get(`${i},${j}`);
        const odd = (i + j) % 2;
        q(F(i, j, i + 1, j + 1), z ? (odd ? shade(z.color, 0.92) : z.color) : odd ? fl.b : fl.a);
        if (fl.plank && !z) {
          seg(P(i + 0.33, j), P(i + 0.33, j + 1), shade(fl.a, 0.82));
          seg(P(i + 0.66, j), P(i + 0.66, j + 1), shade(fl.a, 0.82));
        }
      }
    }
    for (const bx of this.decals) {
      const s = boxShapes(bx, P)[2];
      q(s.pts!, s.fill, s.stroke ?? undefined);
    }
    // Contorno das áreas (a privada em amarelo).
    for (const z of m.zones) {
      const col = z.type === 'private' ? '#f5b83d' : shade(z.color, 0.6);
      const same = (a: number, b: number) => this.zoneAt.get(`${a},${b}`) === z;
      for (const [i, j] of z.tiles) {
        if (!same(i - 1, j)) seg(P(i, j), P(i, j + 1), col);
        if (!same(i + 1, j)) seg(P(i + 1, j), P(i + 1, j + 1), col);
        if (!same(i, j - 1)) seg(P(i, j), P(i + 1, j), col);
        if (!same(i, j + 1)) seg(P(i, j + 1), P(i + 1, j + 1), col);
      }
    }
    // Capacho da porta.
    q(F(0.1, H - 1.9, 0.9, H - 1.1), '#6b4a33', OUT);
    // Paredes.
    q([P(0, 0, 0), P(0, H, 0), P(0, H, WALL), P(0, 0, WALL)], wl, OUT);
    q([P(0, 0, 0), P(W, 0, 0), P(W, 0, WALL), P(0, 0, WALL)], wr, OUT);
    for (let b = 1; b < H; b++) seg(P(0, b, 6), P(0, b, WALL - 1), shade(wr, 0.76));
    for (let a = 1; a < W; a++) seg(P(a, 0, 6), P(a, 0, WALL - 1), shade(wr, 0.9));
    q(L(0, H, 0, 5), shade(wr, 0.55));
    q(R(0, W, 0, 5), shade(wr, 0.65));
    q([P(-0.3, H, -6), P(0, H, -6), P(0, H, WALL), P(-0.3, H, WALL)], shade(wr, 0.6), OUT);
    q([P(W, -0.3, -6), P(W, 0, -6), P(W, 0, WALL), P(W, -0.3, WALL)], shade(wr, 0.55), OUT);
    const cap = shade(wr, 1.55);
    q([P(-0.3, -0.3, WALL), P(0, -0.3, WALL), P(0, H, WALL), P(-0.3, H, WALL)], cap);
    q([P(-0.3, -0.3, WALL), P(W, -0.3, WALL), P(W, 0, WALL), P(-0.3, 0, WALL)], cap);
    seg(P(-0.3, H, WALL), P(-0.3, -0.3, WALL), OUT);
    seg(P(-0.3, -0.3, WALL), P(W, -0.3, WALL), OUT);
    seg(P(0, H, WALL), P(0, 0, WALL), OUT);
    seg(P(0, 0, WALL), P(W, 0, WALL), OUT);
    seg(P(-0.3, H, WALL), P(0, H, WALL), OUT);
    seg(P(W, -0.3, WALL), P(W, 0, WALL), OUT);
    // Janelas.
    for (let a0 = 1.5; a0 + 2 <= W - 0.3; a0 += 5) {
      const a1 = a0 + 2;
      q(R(a0, a1, 20, 54), '#e9eef5', OUT);
      q(R(a0 + 0.12, a1 - 0.12, 22, 52), '#8fd0ee');
      q(R(a0 + 0.12, a1 - 0.12, 38, 52), '#b5e2f5');
      seg(P(a0 + 1, 0, 22), P(a0 + 1, 0, 52), '#e9eef5');
      seg(P(a0 + 0.12, 0, 37), P(a1 - 0.12, 0, 37), '#e9eef5');
      seg(P(a0 + 0.3, 0, 46), P(a0 + 0.6, 0, 50), '#ffffff');
      q(R(a0 - 0.1, a1 + 0.1, 18, 20), '#d7dee8', OUT);
    }
    // Porta e quadro na parede da esquerda (a logo, se tiver, fica no lugar do quadro ou na parede do fundo).
    q(L(H - 1.95, H - 1.05, 0, 42), '#6b4a33', OUT);
    q(L(H - 1.85, H - 1.15, 0, 39), '#141219');
    const logo = this.logo && this.logo.width > 0 ? this.logoSpot() : null;
    if (H > 7 && logo?.wall !== 'left') {
      q(L(H - 4.6, H - 3.4, 24, 48), '#f2ede4', OUT);
      q(L(H - 4.4, H - 3.6, 28, 44), '#10b4af');
      q(L(H - 4.1, H - 3.9, 33, 39), '#f2ede4');
    }
    if (logo && this.logo) {
      const { wall, s0, s1, z0, z1 } = logo;
      // Placa clara atrás (logo escura também aparece) e a logo inclinada junto com a parede.
      q(wall === 'right' ? R(s0 - 0.15, s1 + 0.15, z0 - 3, z1 + 3) : L(s0 - 0.15, s1 + 0.15, z0 - 3, z1 + 3), '#f2ede4', OUT);
      const img = this.logo;
      const iw = img.width;
      const ih = img.height;
      const boxW = (s1 - s0) * TW;
      const boxH = z1 - z0;
      const fit = Math.min(boxW / iw, boxH / ih);
      const dw = iw * fit;
      const dh = ih * fit;
      const du = (boxW - dw) / 2 / TW;
      const dz = (boxH - dh) / 2;
      const o = wall === 'right' ? P(s0 + du, 0, z1 - dz) : P(0, s1 - du, z1 - dz);
      const slope = wall === 'right' ? 0.5 : -0.5;
      c.save();
      c.transform((K * dw) / iw, (K * dw * slope) / iw, 0, (K * dh) / ih, o[0] * K, o[1] * K);
      c.imageSmoothingEnabled = true;
      c.imageSmoothingQuality = 'high';
      c.drawImage(img, 0, 0, iw, ih);
      c.restore();
    }
    this.staticCv = cv;
  }

  /**
   * Onde pendurar a logo: no primeiro vão entre janelas da parede do fundo sem móvel alto na frente;
   * se não tiver, no lugar do quadro, perto da porta. s0–s1: trecho da parede (em quadradinhos).
   */
  private logoSpot(): { wall: 'right' | 'left'; s0: number; s1: number; z0: number; z1: number } {
    const m = this.map;
    const z0 = 16;
    const z1 = 50;
    // Copa de planta conta como uma caixa de 1 quadradinho em volta do galho.
    const boxes = m.items
      .filter((it) => ITEMS[it.type] && !ITEMS[it.type].decal)
      .flatMap((it) => itemGeom(it).boxes)
      .map((bx): Pick<Box, 'a0' | 'a1' | 'b0' | 'b1' | 'z0' | 'h'> =>
        'foliage' in bx ? { a0: bx.a - 0.5, a1: bx.a + 0.5, b0: bx.b - 0.5, b1: bx.b + 0.5, z0: bx.z, h: 14 } : bx,
      );
    const covered = (wall: 'right' | 'left', s0: number, s1: number) =>
      boxes.some((bx) => {
        const near = wall === 'right' ? bx.b0 < 0.7 : bx.a0 < 0.7;
        const [lo, hi] = wall === 'right' ? [bx.a0, bx.a1] : [bx.b0, bx.b1];
        return near && hi > s0 - 0.2 && lo < s1 + 0.2 && bx.z0 + bx.h > z0;
      });
    // Janelas em 1.5, 6.5, 11.5…: os vãos ficam entre 3.5 e 6.5, 8.5 e 11.5…
    for (let s0 = 4; s0 + 2 <= m.width - 0.5; s0 += 5) if (!covered('right', s0, s0 + 2)) return { wall: 'right', s0, s1: s0 + 2, z0, z1 };
    const H = m.depth;
    return { wall: 'left', s0: Math.max(0.3, H - 5.2), s1: Math.max(1.6, H - 3.2), z0: 18, z1: 50 };
  }

  draw(c: CanvasRenderingContext2D, meId: string | null) {
    if (!this.staticCv) this.buildStatic();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, c.canvas.width, c.canvas.height);
    // Tudo daqui para baixo em pixels do canvas lógico; a escala leva para a resolução da tela.
    c.setTransform(this.res, 0, 0, this.res, 0, 0);
    c.imageSmoothingEnabled = true;
    c.drawImage(this.staticCv!, 0, 0, this.LW * K, this.LH * K);
    const me = meId ? this.avatars.get(meId) : undefined;
    const h = this.hover;
    if (me) {
      const z = this.zoneOf(me.a, me.b);
      if (z && z.type !== 'open') {
        for (const [i, j] of z.tiles) strokePoly(c, this.tileQ(i, j), 'rgba(95,214,210,0.35)', 0, 0);
      } else {
        // Roda de quem está perto (raio de 3 quadradinhos).
        c.fillStyle = 'rgba(95,214,210,0.85)';
        for (let n = 0; n < 72; n += 2) {
          const an = (n / 72) * Math.PI * 2;
          const ra = me.a + 0.5 + 3 * Math.cos(an);
          const rb = me.b + 0.5 + 3 * Math.sin(an);
          if (ra < 0 || rb < 0 || ra > this.map.width || rb > this.map.depth) continue;
          const r = this.P(ra, rb);
          c.fillRect(Math.round(r[0]) * K, Math.round(r[1]) * K, K, K);
        }
      }
      if (me.path.length) {
        const d = me.path[me.path.length - 1];
        strokePoly(c, this.tileQ(d.a, d.b), '#f5b83d', 0, 0);
      }
    }
    if (h) strokePoly(c, this.tileQ(h.i, h.j), 'rgba(255,255,255,0.9)', 0, 0);
    const ed = this.edit;
    if (ed) {
      for (const m of ed.marks) {
        for (const [i, j] of m.tiles) {
          fillPoly(c, this.tileQ(i, j), m.fill, 0, 0);
          if (m.stroke) strokePoly(c, this.tileQ(i, j), m.stroke, 0, 0);
        }
      }
      if (ed.spawn) {
        const { i, j } = ed.spawn;
        const P = this.P;
        fillPoly(c, [P(i + 0.5, j + 0.1), P(i + 0.9, j + 0.5), P(i + 0.5, j + 0.9), P(i + 0.1, j + 0.5)], '#f5b83d', 0, 0);
        strokePoly(c, [P(i + 0.5, j + 0.1), P(i + 0.9, j + 0.5), P(i + 0.5, j + 0.9), P(i + 0.1, j + 0.5)], OUT, 0, 0);
      }
    }
    const props = this.props;
    for (const p of props) p.extra = null;
    const avs: ActorNode[] = [...this.avatars.values()].map((av) => this.node(av));
    for (const v of avs) {
      for (const p of props) {
        if (!overlaps(v, p)) continue;
        if (behind(p, v)) v.before.push(p);
        else (p.extra ??= []).push(v);
      }
      for (const w of avs) if (w !== v && overlaps(v, w) && behind(w, v)) v.before.push(w);
    }
    for (const n of topoOrder<DepthNode>([...props, ...avs])) {
      if ('av' in n) this.drawAvatar(c, (n as ActorNode).av);
      else if ((n as Prop).img) {
        const img = (n as Prop).img!;
        c.imageSmoothingEnabled = true;
        c.drawImage(img, n.x0 * K, n.y0 * K, img.width / this.res, img.height / this.res);
      }
    }
    if (ed?.ghost?.items.length) {
      const tint = ed.ghost.ok ? 'rgba(47,191,113,0.45)' : 'rgba(232,93,117,0.6)';
      const ps: Prop[] = [];
      for (const it of ed.ghost.items) {
        if (!ITEMS[it.type]) continue;
        const g = itemGeom(it);
        for (const [i, j] of g.tiles) fillPoly(c, this.tileQ(i, j), tint, 0, 0);
        for (const bx of g.boxes) ps.push(toProp(bx, this.P));
      }
      linkOrder(ps);
      c.globalAlpha = ed.ghost.ok ? 0.8 : 0.5;
      for (const p of topoOrder(ps)) paintShapes(c, p.shapes, 0, 0);
      c.globalAlpha = 1;
    }
    // Placas das áreas por cima dos móveis (embaixo ficavam escondidas), mas abaixo dos nomes.
    this.drawZoneLabels(c);
    for (const av of this.avatars.values()) this.drawName(c, av);
    for (const b of this.bubbles) this.drawBubble(c, b);
  }

  private node(av: Avatar): ActorNode {
    const ca = av.a + 0.5;
    const cb = av.b + 0.5;
    const q = this.P(ca, cb, 0);
    const z = av.sit ? av.seatZ : 0;
    // O molde todo, do chapéu ao pé (e 1 pixel do contorno): o quadril fica a 9 pixels do chão, ou no assento.
    const hip = av.sit ? z : 9;
    return { av, actor: true, a0: ca - 0.2, a1: ca + 0.2, b0: cb - 0.2, b1: cb + 0.2, z0: z, x0: q[0] - 11, x1: q[0] + 11, y0: q[1] - hip - HIP_ROW - 1, y1: q[1] + 3, before: [] };
  }

  private drawZoneLabels(c: CanvasRenderingContext2D) {
    c.font = '700 12px system-ui, -apple-system, "Segoe UI", sans-serif';
    c.textBaseline = 'middle';
    for (const z of this.map.zones) {
      if (!z.tiles.length) continue;
      let sa = 0;
      let sb = 0;
      for (const [i, j] of z.tiles) {
        sa += i;
        sb += j;
      }
      const n = z.tiles.length;
      const q = this.P(sa / n + 0.5, sb / n + 0.5, 0);
      const priv = z.type === 'private';
      const w = Math.round(c.measureText(z.name).width + (priv ? 28 : 14));
      const hh = 20;
      const x = Math.round(q[0] * K - w / 2);
      const y = Math.round(q[1] * K - hh / 2);
      c.globalAlpha = 0.85;
      c.fillStyle = OUT;
      c.fillRect(x, y - 2, w, hh + 4);
      c.fillRect(x - 2, y, w + 4, hh);
      c.fillStyle = priv ? '#f5b83d' : shade(z.color, 0.5);
      c.fillRect(x, y, w, hh);
      if (priv) {
        // Cadeado.
        c.fillStyle = OUT;
        c.fillRect(x + 8, y + 3, 6, 2);
        c.fillRect(x + 7, y + 4, 2, 5);
        c.fillRect(x + 13, y + 4, 2, 5);
        c.fillRect(x + 6, y + 9, 10, 8);
      }
      c.fillStyle = priv ? OUT : '#ffffff';
      c.fillText(z.name, x + (priv ? 21 : 7), y + hh / 2 + 1);
      c.globalAlpha = 1;
    }
  }

  private drawAvatar(c: CanvasRenderingContext2D, av: Avatar) {
    const q = this.P(av.a + 0.5, av.b + 0.5, 0);
    const x = Math.round(q[0]);
    const y = Math.round(q[1]);
    const back = av.dir[0] === 'N';
    const flip = av.dir[1] === 'W';
    if (!av.sit || av.seatZ < 6) {
      c.fillStyle = 'rgba(0,0,0,0.25)';
      c.fillRect((x - 5) * K, (y - 1) * K, 10 * K, K);
      c.fillRect((x - 6) * K, y * K, 12 * K, K);
      c.fillRect((x - 5) * K, (y + 1) * K, 10 * K, K);
    }
    // A linha de cima do molde: em pé, o quadril fica 9 pixels acima do chão; sentado, na altura do assento.
    let pose: Pose;
    let top: number;
    if (av.sit) {
      pose = `sit${Math.max(1, av.seatZ - 2)}`;
      top = y - av.seatZ - HIP_ROW;
    } else {
      const s = av.path.length > 0 ? Math.floor(av.phase) % 2 : -1;
      pose = s === 0 ? 'stepL' : s === 1 ? 'stepR' : 'stand';
      top = y - 9 - HIP_ROW;
    }
    const fr = av.sprite.frame(back, flip, pose);
    c.imageSmoothingEnabled = false;
    c.drawImage(fr, (x - CELL_W / 2 - 1) * K, (top - 1) * K, fr.width * K, fr.height * K);
  }

  private drawName(c: CanvasRenderingContext2D, av: Avatar) {
    const q = this.P(av.a + 0.5, av.b + 0.5, 0);
    c.font = '600 11px system-ui, -apple-system, "Segoe UI", sans-serif';
    c.textBaseline = 'middle';
    const w = Math.round(c.measureText(av.name).width + 10);
    const x = Math.round(q[0] * K - w / 2);
    const y = Math.round(q[1] * K + 6);
    if (this.speaking.has(av.userId)) {
      // Falando: contorno verde em volta do nome, como o anel da chamada.
      c.fillStyle = '#2fbf71';
      c.fillRect(x - 2, y - 2, w + 4, 19);
    }
    c.fillStyle = av.isMe ? '#0c8480' : 'rgba(11,13,18,0.78)';
    c.fillRect(x, y, w, 15);
    c.fillStyle = '#ffffff';
    c.fillText(av.name, x + 5, y + 8);
  }

  private drawBubble(c: CanvasRenderingContext2D, b: Bubble) {
    const av = this.avatars.get(b.userId);
    if (!av) return;
    const q = this.P(av.a + 0.5, av.b + 0.5, 0);
    const head = av.sit ? q[1] - av.seatZ - 22 : q[1] - 31;
    c.font = '600 13px system-ui, -apple-system, "Segoe UI", sans-serif';
    c.textBaseline = 'middle';
    const w = Math.round(c.measureText(b.text).width + 16);
    const hh = 22;
    const target = head * K - 32 - b.slot * 26;
    b.cur = b.cur === undefined ? target : b.cur + (target - b.cur) * 0.2;
    const bx0 = q[0] * K;
    const x = Math.max(4, Math.min(this.LW * K - w - 4, Math.round(bx0 - w / 2)));
    const y = Math.round(b.cur);
    c.fillStyle = OUT;
    c.fillRect(x + 2, y, w - 4, hh);
    c.fillRect(x, y + 2, w, hh - 4);
    c.fillStyle = '#ffffff';
    c.fillRect(x + 2, y + 2, w - 4, hh - 4);
    if (b.slot === 0) {
      const tx = Math.max(x + 8, Math.min(x + w - 8, Math.round(bx0)));
      c.fillStyle = OUT;
      c.fillRect(tx - 4, y + hh - 2, 8, 4);
      c.fillRect(tx - 2, y + hh + 2, 4, 2);
      c.fillStyle = '#ffffff';
      c.fillRect(tx - 2, y + hh - 2, 4, 2);
    }
    c.fillStyle = OUT;
    c.fillText(b.text, x + 8, y + hh / 2 + 1);
  }
}
