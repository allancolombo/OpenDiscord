/**
 * Regras da mesa de RPG, sem rede nem banco (tests/table.mjs): o formato de uma cena, a ordem dos turnos,
 * a névoa e, principalmente, o que cada pessoa pode ver. O resto fica em table.ts.
 */
import { rollDice, type Roll } from './dice.js';

export const TABLE_PRESETS = ['ruinas', 'pergaminho'] as const;
export const TOKEN_ARTS = ['nomade', 'mago', 'robo', 'olhos', 'besouro'] as const;
export const SCENE_LIGHTS = ['dia', 'entardecer', 'noite'] as const;
export const SCENE_WEATHERS = ['limpo', 'chuva', 'neve', 'neblina', 'areia', 'brasas'] as const;
export type Preset = (typeof TABLE_PRESETS)[number];

/** Uma linha da ficha. `roll`: os dados que ela rola, onde "valor" e "mod" viram números; vazio = só anotação. */
export interface SheetField {
  name: string;
  value: number;
  roll: string;
}
export interface Sheet {
  fields: SheetField[];
  text: string;
}

export interface TableToken {
  id: string;
  name: string;
  info: string;
  art: (typeof TOKEN_ARTS)[number];
  color: string;
  size: number;
  /** jogador dono da fichinha; null = do mestre (inimigos e figurantes) */
  ownerId: string | null;
  hp: number;
  /** 0 = fichinha sem vida (uma porta, um baú) */
  maxHp: number;
  /** soma no d20 da iniciativa */
  bonus: number;
  hidden: boolean;
  x: number;
  y: number;
  /** foto enviada pelo mestre (id em media); passa na frente do desenho */
  imageId: string | null;
  init: number | null;
  sheet?: Sheet | null;
}

export interface Door {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  open: boolean;
}

export interface Scene {
  id: string;
  name: string;
  map: { preset: Preset; imageId: string | null; w: number; h: number };
  grid: { opacity: number; snap: boolean; meters: number };
  tokens: TableToken[];
  /** null = fora de combate */
  turn: { round: number; tokenId: string } | null;
  /** cells: um bit por quadrado já revelado (base64); radius: quanto as fichinhas dos jogadores revelam ao andar */
  fog: { on: boolean; radius: number; cells: string };
  /** paredes do mapa importado, em sequência: x1, y1, x2, y2, … (em quadrados) */
  walls: number[];
  doors: Door[];
  /** luzes do mapa importado: x, y, alcance e cor "r,g,b" */
  lamps: [number, number, number, string][];
  light: (typeof SCENE_LIGHTS)[number];
  weather: (typeof SCENE_WEATHERS)[number];
  music: { videoId: string; start: number } | null;
}

/** Paredes das ruínas prontas: as mesmas que web/src/table/art.ts desenha. */
const RUIN_WALLS = [
  7, 3, 13, 3, 15, 3, 19, 3, 19, 3, 19, 6, 19, 6, 24, 6, 24, 6, 24, 10, 24, 10, 19, 10, 19, 10, 19, 13, 19, 13, 11, 13, 9, 13, 7, 13, 7, 13, 7,
  10, 7, 10, 3, 10, 3, 7, 7, 7, 7, 7, 7, 3,
];

export const defaultScene = (id: string, name: string, preset: Preset): Scene => ({
  id,
  name,
  map: { preset, imageId: null, w: 26, h: 17 },
  grid: { opacity: 0.26, snap: true, meters: 1.5 },
  tokens: [],
  turn: null,
  fog: { on: false, radius: 5, cells: '' },
  walls: [],
  doors: [],
  lamps: [],
  light: 'dia',
  weather: 'limpo',
  music: null,
});

/** Cena lida do banco: as gravadas antes de uma novidade ganham os valores padrão dela. */
export const loadScene = (id: string, data: Partial<Scene>): Scene => ({ ...defaultScene(id, 'Cena 1', 'ruinas'), ...data, id });

// --- Vida e turnos ---------------------------------------------------------------

/** Situação de um inimigo para os jogadores, que não veem o número: 0 caído … 4 inteiro. */
export function healthOf(hp: number, maxHp: number): number {
  if (hp <= 0) return 0;
  const p = hp / maxHp;
  return p <= 0.25 ? 1 : p <= 0.6 ? 2 : p < 1 ? 3 : 4;
}

/** Ordem dos turnos: maior iniciativa primeiro; no empate, quem foi criado antes. */
export const turnOrder = (tokens: TableToken[]) => tokens.filter((t) => t.init !== null).sort((a, b) => b.init! - a.init!);

/** Próximo da ordem que ainda está de pé. Dar a volta soma uma rodada. */
export function nextTurn(scene: Pick<Scene, 'tokens' | 'turn'>): Scene['turn'] {
  const order = turnOrder(scene.tokens);
  if (!order.length) return null;
  let at = order.findIndex((t) => t.id === scene.turn?.tokenId);
  let round = scene.turn?.round ?? 1;
  if (at < 0) return { round, tokenId: order[0]!.id };
  for (let n = 0; n < order.length; n++) {
    at++;
    if (at >= order.length) {
      at = 0;
      round++;
    }
    const t = order[at]!;
    if (t.maxHp === 0 || t.hp > 0) break;
  }
  return { round, tokenId: order[at]!.id };
}

// --- Posição ---------------------------------------------------------------------

export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Deixa a fichinha dentro do mapa e, com a grade ligada, num quadrado inteiro. */
export function place(scene: Pick<Scene, 'map' | 'grid'>, size: number, x: number, y: number): { x: number; y: number } {
  const maxX = Math.max(0, scene.map.w - size);
  const maxY = Math.max(0, scene.map.h - size);
  if (!scene.grid.snap) return { x: clamp(x, 0, maxX), y: clamp(y, 0, maxY) };
  return { x: clamp(Math.round(x), 0, Math.floor(maxX)), y: clamp(Math.round(y), 0, Math.floor(maxY)) };
}

const overlap = (a: { x: number; y: number; size: number }, b: { x: number; y: number; size: number }) =>
  a.x < b.x + b.size && b.x < a.x + a.size && a.y < b.y + b.size && b.y < a.y + a.size;

/** Coloca o grupo que chega em volta de um ponto: cada um no quadrado livre mais perto, sem atravessar parede. */
export function arrive(scene: Scene, group: TableToken[], x: number, y: number) {
  const near = new Set(sight(scene, { x: Math.floor(x), y: Math.floor(y), size: 1 }, 7).map(String));
  for (const token of group) {
    const spots: { x: number; y: number; d: number }[] = [];
    for (let dy = -6; dy <= 6; dy++) {
      for (let dx = -6; dx <= 6; dx++) {
        const at = place(scene, token.size, Math.floor(x) + dx, Math.floor(y) + dy);
        const open = [...rect(at.x, at.y, token.size, token.size)].every((c) => near.has(String(c)));
        spots.push({ ...at, d: dx * dx + dy * dy + (open ? 0 : 1000) });
      }
    }
    spots.sort((a, b) => a.d - b.d);
    const free = spots.find((s) => !scene.tokens.some((t) => overlap({ ...s, size: token.size }, t))) ?? spots[0]!;
    scene.tokens.push({ ...token, x: free.x, y: free.y, init: null });
  }
}

// --- Névoa -----------------------------------------------------------------------

export const fogSize = (map: { w: number; h: number }) => ({ cols: Math.ceil(map.w), rows: Math.ceil(map.h) });

function fogBits(scene: Pick<Scene, 'map' | 'fog'>): Uint8Array {
  const { cols, rows } = fogSize(scene.map);
  const bits = new Uint8Array(Math.ceil((cols * rows) / 8));
  bits.set(Buffer.from(scene.fog.cells, 'base64').subarray(0, bits.length));
  return bits;
}
const packFog = (bits: Uint8Array) => (bits.some((b) => b) ? Buffer.from(bits).toString('base64') : '');
const bitAt = (bits: Uint8Array, i: number) => (bits[i >> 3]! >> (i & 7)) & 1;

/** Revela ou cobre quadrados: pares x, y em sequência. O que cai fora do mapa é ignorado. */
export function paintFog(scene: Scene, cells: Iterable<[number, number]>, show: boolean) {
  const { cols, rows } = fogSize(scene.map);
  const bits = fogBits(scene);
  for (const [x, y] of cells) {
    if (x < 0 || y < 0 || x >= cols || y >= rows) continue;
    const i = y * cols + x;
    if (show) bits[i >> 3]! |= 1 << (i & 7);
    else bits[i >> 3]! &= ~(1 << (i & 7));
  }
  scene.fog.cells = packFog(bits);
}

export function* rect(x: number, y: number, w: number, h: number): Generator<[number, number]> {
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) yield [i, j];
}

export const wallsOf = (scene: Pick<Scene, 'map' | 'walls'>) => (scene.map.preset === 'ruinas' && !scene.map.imageId ? RUIN_WALLS : scene.walls);

/** O segmento a→b cruza a parede c→d? Encostar na ponta da parede conta, para não vazar nos cantos. */
function crosses(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number) {
  const rx = bx - ax;
  const ry = by - ay;
  const sx = dx - cx;
  const sy = dy - cy;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-9) return false;
  const t = ((cx - ax) * sy - (cy - ay) * sx) / den;
  const u = ((cx - ax) * ry - (cy - ay) * rx) / den;
  return t > 1e-6 && t < 1 && u >= -1e-6 && u <= 1 + 1e-6;
}

/** Quadrados que a fichinha enxerga: até `radius` de distância, sem parede nem porta fechada no meio. */
export function sight(scene: Scene, token: Pick<TableToken, 'x' | 'y' | 'size'>, radius: number): [number, number][] {
  const ox = token.x + token.size / 2;
  const oy = token.y + token.size / 2;
  const reach = radius + token.size / 2;
  const near = (x1: number, y1: number, x2: number, y2: number) =>
    Math.min(x1, x2) <= ox + reach && Math.max(x1, x2) >= ox - reach && Math.min(y1, y2) <= oy + reach && Math.max(y1, y2) >= oy - reach;
  const blocks: [number, number, number, number][] = [];
  const all = wallsOf(scene);
  for (let i = 0; i + 3 < all.length; i += 4) {
    const w: [number, number, number, number] = [all[i]!, all[i + 1]!, all[i + 2]!, all[i + 3]!];
    if (near(...w)) blocks.push(w);
  }
  for (const d of scene.doors) if (!d.open && near(d.x1, d.y1, d.x2, d.y2)) blocks.push([d.x1, d.y1, d.x2, d.y2]);
  const out: [number, number][] = [];
  for (let y = Math.floor(oy - reach); y <= oy + reach; y++) {
    for (let x = Math.floor(ox - reach); x <= ox + reach; x++) {
      // Os quadrados embaixo da própria fichinha aparecem sempre.
      const own = x + 1 > token.x && x < token.x + token.size && y + 1 > token.y && y < token.y + token.size;
      if (!own && (Math.hypot(x + 0.5 - ox, y + 0.5 - oy) > reach || blocks.some((b) => crosses(ox, oy, x + 0.5, y + 0.5, ...b)))) continue;
      out.push([x, y]);
    }
  }
  return out;
}

/** As fichinhas dos jogadores (ou só uma) revelam o que enxergam. */
export function explore(scene: Scene, only?: TableToken) {
  if (!scene.fog.on || !scene.fog.radius) return;
  for (const t of only ? [only] : scene.tokens) if (t.ownerId) paintFog(scene, sight(scene, t, scene.fog.radius), true);
}

/** Muda o tamanho do mapa em quadrados, levando junto a névoa, as paredes e as fichinhas. */
export function resizeMap(scene: Scene, w: number, h: number) {
  const kx = w / scene.map.w;
  const ky = h / scene.map.h;
  const before = fogBits(scene);
  const old = fogSize(scene.map);
  scene.map.w = w;
  scene.map.h = h;
  if (scene.fog.cells) {
    const { cols, rows } = fogSize(scene.map);
    scene.fog.cells = '';
    const seen: [number, number][] = [];
    for (const [x, y] of rect(0, 0, cols, rows)) {
      const ox = Math.min(old.cols - 1, Math.floor((x + 0.5) / kx));
      const oy = Math.min(old.rows - 1, Math.floor((y + 0.5) / ky));
      if (bitAt(before, oy * old.cols + ox)) seen.push([x, y]);
    }
    paintFog(scene, seen, true);
  }
  scene.walls = scene.walls.map((v, i) => v * (i % 2 ? ky : kx));
  for (const d of scene.doors) Object.assign(d, { x1: d.x1 * kx, x2: d.x2 * kx, y1: d.y1 * ky, y2: d.y2 * ky });
  scene.lamps = scene.lamps.map(([x, y, r, c]) => [x * kx, y * ky, r * kx, c]);
  refit(scene);
}

export function refit(scene: Scene) {
  for (const t of scene.tokens) Object.assign(t, place(scene, t.size, t.x, t.y));
}

// --- O que cada pessoa vê ------------------------------------------------------------

/** Um jogador enxerga esta fichinha (ou esta posição dela)? As dos jogadores aparecem sempre. */
export function seenByPlayers(scene: Scene, t: TableToken, x = t.x, y = t.y): boolean {
  if (t.hidden) return false;
  if (!scene.fog.on || t.ownerId) return true;
  const { cols, rows } = fogSize(scene.map);
  const bits = fogBits(scene);
  // Uma beirada encostando no quadrado vizinho não conta.
  for (let j = Math.floor(y + 0.1); j < y + t.size - 0.1; j++) {
    for (let i = Math.floor(x + 0.1); i < x + t.size - 0.1; i++) {
      if (i >= 0 && j >= 0 && i < cols && j < rows && bitAt(bits, j * cols + i)) return true;
    }
  }
  return false;
}

export interface Viewer {
  userId: string;
  gm: boolean;
}

/** A cena como a pessoa pode ver. `media`: id da imagem -> endereço. */
export function viewFor(scene: Scene, who: Viewer, media: (id: string | null) => string | null) {
  const { gm } = who;
  const tokens = scene.tokens
    .filter((t) => gm || seenByPlayers(scene, t))
    .map(({ imageId, bonus, hp, maxHp, sheet, ...t }) => {
      const open = gm || t.ownerId !== null;
      return {
        ...t,
        imageUrl: media(imageId),
        hp: open ? hp : null,
        maxHp: open ? maxHp : null,
        health: maxHp > 0 ? healthOf(hp, maxHp) : null,
        ...(gm ? { bonus } : {}),
        // A ficha é do dono e do mestre.
        ...(gm || t.ownerId === who.userId ? { sheet: sheet ?? null } : {}),
      };
    });
  // É a vez de alguém escondido: o jogador só sabe que não é a vez de quem ele vê.
  const turn = scene.turn && {
    round: scene.turn.round,
    tokenId: tokens.some((t) => t.id === scene.turn!.tokenId) ? scene.turn.tokenId : null,
  };
  const { imageId, ...map } = scene.map;
  const { id, grid, lamps, light, weather, music } = scene;
  return {
    id,
    // O nome da cena pode entregar a história: só o mestre recebe.
    name: gm ? scene.name : null,
    map: { ...map, imageUrl: media(imageId) },
    grid,
    tokens,
    turn,
    fog: { on: scene.fog.on, radius: scene.fog.radius, cells: scene.fog.on || gm ? scene.fog.cells : '' },
    lamps,
    light,
    weather,
    music,
    ...(gm ? { doors: scene.doors, hasWalls: wallsOf(scene).length > 0 } : {}),
  };
}

// --- Ficha -----------------------------------------------------------------------

/** "1d20+mod" com valor 16 → "1d20+3". `mod` é o modificador de D&D: (valor − 10) ÷ 2, para baixo. */
export const sheetFormula = (f: Pick<SheetField, 'value' | 'roll'>) =>
  f.roll
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/valor/g, String(f.value))
    .replace(/mod/g, String(Math.floor((f.value - 10) / 2)))
    .replace(/\+-|-\+/g, '-')
    .replace(/--/g, '+');

export function rollField(f: SheetField, roll?: (faces: number) => number): Roll | null {
  return rollDice(sheetFormula(f), roll);
}
