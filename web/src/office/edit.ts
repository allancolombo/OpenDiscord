/**
 * Regras do editor do escritório (OfficeEditor): onde um móvel cabe, pintar salas, mudar o tamanho
 * do mapa e salvar. Tudo trabalha numa cópia do mapa; o servidor confere de novo ao salvar
 * (officeMapSchema em server/src/office.ts).
 */
import { api } from '../api';
import { ITEMS } from './catalog';
import { itemGeom } from './engine';
import type { OfficeItem, OfficeMap, OfficeZone, ZoneType } from './types';

/** Os mesmos limites do servidor (MAP_LIMITS). */
export const LIMITS = { minWidth: 8, maxWidth: 50, minDepth: 8, maxDepth: 40, maxZones: 80, maxItems: 2000 };

export const ZONE_COLORS = ['#666abb', '#b07a4f', '#c8703d', '#98a1b2', '#2f8f8a', '#b85c8a', '#5aa469', '#d96b8f'];

export const ZONE_TYPES: { id: ZoneType; name: string; hint: string }[] = [
  { id: 'open', name: 'Aberta', hint: 'Parte do corredor: ouve quem está perto.' },
  { id: 'room', name: 'Sala', hint: 'Quem está dentro só ouve quem está na sala.' },
  { id: 'private', name: 'Privada', hint: 'Sala com porta: quem não está na lista bate para entrar.' },
];

export const newId = (prefix: string) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const tileKey = (i: number, j: number) => `${i},${j}`;

/** Quadradinhos que um móvel ocupa. */
export const itemTiles = (it: OfficeItem): [number, number][] => (ITEMS[it.type] ? itemGeom(it).tiles : []);

/** Móvel que ocupa um quadradinho: o de cima (um tapete só se não tiver outro). */
export function itemAt(map: OfficeMap, i: number, j: number): OfficeItem | null {
  let decal: OfficeItem | null = null;
  for (let n = map.items.length - 1; n >= 0; n--) {
    const it = map.items[n];
    if (!itemTiles(it).some(([a, b]) => a === i && b === j)) continue;
    if (!ITEMS[it.type]?.decal) return it;
    decal ??= it;
  }
  return decal;
}

/**
 * O móvel cabe aí? Dentro do mapa, sem ficar em cima de outro móvel (tapete fica embaixo de tudo)
 * e sem tampar a entrada. ignore: o próprio móvel, quando ele está sendo arrastado.
 */
export function canPlace(map: OfficeMap, it: OfficeItem, ignore?: string): boolean {
  const def = ITEMS[it.type];
  if (!def) return false;
  const tiles = itemTiles(it);
  if (tiles.some(([i, j]) => i < 0 || j < 0 || i >= map.width || j >= map.depth)) return false;
  if (def.decal) return true;
  if (!def.walk && tiles.some(([i, j]) => i === map.spawn.i && j === map.spawn.j)) return false;
  const taken = new Set<string>();
  for (const o of map.items) {
    if (o.id === ignore || ITEMS[o.type]?.decal) continue;
    for (const [i, j] of itemTiles(o)) taken.add(tileKey(i, j));
  }
  return !tiles.some(([i, j]) => taken.has(tileKey(i, j)));
}

/** Pinta (ou apaga) quadradinhos de uma sala. Um quadradinho é de uma sala só. */
export function paintZone(map: OfficeMap, zoneId: string, tiles: [number, number][], erase: boolean): OfficeMap {
  const set = new Set(tiles.map(([i, j]) => tileKey(i, j)));
  const zones = map.zones.map((z) => {
    if (z.id === zoneId) {
      const keep = z.tiles.filter(([i, j]) => !set.has(tileKey(i, j)));
      if (erase) return { ...z, tiles: keep };
      return { ...z, tiles: [...keep, ...tiles.filter(([i, j]) => i < map.width && j < map.depth)] };
    }
    if (erase) return z;
    return { ...z, tiles: z.tiles.filter(([i, j]) => !set.has(tileKey(i, j))) };
  });
  return { ...map, zones };
}

/** Sala nova, ainda sem quadradinhos. */
export function newZone(map: OfficeMap): OfficeZone {
  const n = map.zones.length + 1;
  const used = new Set(map.zones.map((z) => z.color));
  return {
    id: newId('z'),
    name: `Sala ${n}`,
    type: 'room',
    color: ZONE_COLORS.find((c) => !used.has(c)) ?? ZONE_COLORS[n % ZONE_COLORS.length],
    tiles: [],
    capacity: 8,
  };
}

/** Mudar o tipo de uma sala: privada ganha dono (quem mudou) e as regras da porta. */
export function setZoneType(z: OfficeZone, type: ZoneType, meId: string | null): OfficeZone {
  if (type === 'private') {
    return { ...z, type, ownerId: z.ownerId ?? meId, allowed: z.allowed ?? [], outsiders: z.outsiders ?? 'knock', away: z.away ?? 'lock', capacity: z.capacity || 4 };
  }
  const { ownerId: _o, allowed: _a, outsiders: _x, away: _w, ...rest } = z;
  return { ...rest, type, capacity: type === 'open' ? 0 : z.capacity || 8 };
}

/** Mudar o tamanho: o que sair do mapa vai embora (móveis inteiros, pedaços de sala). */
export function resizeMap(map: OfficeMap, width: number, depth: number): OfficeMap {
  const w = Math.max(LIMITS.minWidth, Math.min(LIMITS.maxWidth, width));
  const d = Math.max(LIMITS.minDepth, Math.min(LIMITS.maxDepth, depth));
  const inside = (i: number, j: number) => i < w && j < d;
  return {
    ...map,
    width: w,
    depth: d,
    spawn: { i: Math.min(map.spawn.i, w - 1), j: Math.min(map.spawn.j, d - 1) },
    items: map.items.filter((it) => itemTiles(it).every(([i, j]) => inside(i, j))),
    zones: map.zones.map((z) => ({ ...z, tiles: z.tiles.filter(([i, j]) => inside(i, j)) })),
  };
}

/** Quantas coisas sairiam do mapa com o tamanho novo (para avisar antes). */
export function lostByResize(map: OfficeMap, width: number, depth: number): number {
  const inside = (i: number, j: number) => i < width && j < depth;
  return map.items.filter((it) => !itemTiles(it).every(([i, j]) => inside(i, j))).length;
}

/** Salva no servidor. Salas sem nenhum quadradinho não vão. */
export async function saveMap(serverId: string, map: OfficeMap): Promise<{ map: OfficeMap; version: number }> {
  const clean: OfficeMap = { ...map, zones: map.zones.filter((z) => z.tiles.length > 0) };
  return api<{ map: OfficeMap; version: number }>(`/servers/${serverId}/office`, { method: 'PUT', body: { map: clean } });
}

// ---------------------------------------------------------------------------------------------
// Seleção (vários móveis e um pedaço de sala de uma vez), copiar e colar.

/** O que está selecionado: móveis e, quando veio de um retângulo, os quadradinhos dele (para levar as salas junto). */
export interface Selection {
  ids: string[];
  area: [number, number][];
}
export const EMPTY_SEL: Selection = { ids: [], area: [] };

/** Quadradinhos do retângulo entre dois cantos. */
export function rectTiles(a: { i: number; j: number }, b: { i: number; j: number }): [number, number][] {
  const out: [number, number][] = [];
  for (let i = Math.min(a.i, b.i); i <= Math.max(a.i, b.i); i++) for (let j = Math.min(a.j, b.j); j <= Math.max(a.j, b.j); j++) out.push([i, j]);
  return out;
}

/** Seleção de um retângulo: os móveis que encostam nele e os quadradinhos dele. */
export function selectRect(map: OfficeMap, tiles: [number, number][]): Selection {
  const keys = new Set(tiles.map(([i, j]) => tileKey(i, j)));
  return { ids: map.items.filter((it) => itemTiles(it).some(([i, j]) => keys.has(tileKey(i, j)))).map((it) => it.id), area: tiles };
}

/** Quadradinhos de sala que estão dentro da área selecionada. */
export function zoneTilesIn(map: OfficeMap, area: [number, number][]): number {
  const keys = new Set(area.map(([i, j]) => tileKey(i, j)));
  return map.zones.reduce((n, z) => n + z.tiles.filter(([i, j]) => keys.has(tileKey(i, j))).length, 0);
}

/** Os móveis cabem todos juntos (sem bater em móvel de fora da seleção, na parede ou na entrada)? */
export function canPlaceGroup(map: OfficeMap, items: OfficeItem[], ignore: Set<string> = new Set()): boolean {
  const taken = new Set<string>();
  for (const o of map.items) {
    if (ignore.has(o.id) || ITEMS[o.type]?.decal) continue;
    for (const [i, j] of itemTiles(o)) taken.add(tileKey(i, j));
  }
  for (const it of items) {
    const def = ITEMS[it.type];
    if (!def) return false;
    const tiles = itemTiles(it);
    if (tiles.some(([i, j]) => i < 0 || j < 0 || i >= map.width || j >= map.depth)) return false;
    if (def.decal) continue;
    if (!def.walk && tiles.some(([i, j]) => i === map.spawn.i && j === map.spawn.j)) return false;
    for (const [i, j] of tiles) {
      const k = tileKey(i, j);
      if (taken.has(k)) return false;
      taken.add(k);
    }
  }
  return true;
}

/**
 * Leva a seleção di, dj quadradinhos: os móveis e os pedaços de sala da área (que tomam o lugar do
 * que estava embaixo). ok: falso quando algo bate ou sai do mapa (aí o mapa volta igual).
 */
export function moveSelection(map: OfficeMap, sel: Selection, di: number, dj: number): { map: OfficeMap; sel: Selection; ok: boolean } {
  const ids = new Set(sel.ids);
  const moved = map.items.filter((it) => ids.has(it.id)).map((it) => ({ ...it, i: it.i + di, j: it.j + dj }));
  const area = sel.area.map(([i, j]) => [i + di, j + dj] as [number, number]);
  const inside = area.every(([i, j]) => i >= 0 && j >= 0 && i < map.width && j < map.depth);
  if (!inside || !canPlaceGroup(map, moved, ids)) return { map, sel, ok: false };
  let zones = map.zones;
  if (sel.area.length) {
    const from = new Set(sel.area.map(([i, j]) => tileKey(i, j)));
    const to = new Set(area.map(([i, j]) => tileKey(i, j)));
    // de quem era cada quadradinho da área, já no lugar novo
    const carried = new Map<string, [number, number][]>();
    for (const z of map.zones) for (const [i, j] of z.tiles) if (from.has(tileKey(i, j))) (carried.get(z.id) ?? carried.set(z.id, []).get(z.id)!).push([i + di, j + dj]);
    zones = map.zones.map((z) => ({
      ...z,
      tiles: [...z.tiles.filter(([i, j]) => !from.has(tileKey(i, j)) && !to.has(tileKey(i, j))), ...(carried.get(z.id) ?? [])],
    }));
  }
  const byId = new Map(moved.map((it) => [it.id, it]));
  return { map: { ...map, zones, items: map.items.map((it) => byId.get(it.id) ?? it) }, sel: { ids: sel.ids, area }, ok: true };
}

/** Apaga a seleção: os móveis e os pedaços de sala da área. */
export function deleteSelection(map: OfficeMap, sel: Selection): OfficeMap {
  const ids = new Set(sel.ids);
  const area = new Set(sel.area.map(([i, j]) => tileKey(i, j)));
  return {
    ...map,
    items: map.items.filter((it) => !ids.has(it.id)),
    zones: area.size ? map.zones.map((z) => ({ ...z, tiles: z.tiles.filter(([i, j]) => !area.has(tileKey(i, j))) })) : map.zones,
  };
}

/** Cópia dos móveis selecionados, com as posições contadas a partir do canto de cima. */
export function copyItems(map: OfficeMap, sel: Selection): OfficeItem[] {
  const ids = new Set(sel.ids);
  const its = map.items.filter((it) => ids.has(it.id));
  if (!its.length) return [];
  const i0 = Math.min(...its.map((it) => it.i));
  const j0 = Math.min(...its.map((it) => it.j));
  return its.map((it) => ({ ...it, i: it.i - i0, j: it.j - j0 }));
}

/** A cópia posta com o canto em (i, j), com ids novos. */
export function placeCopy(copy: OfficeItem[], i: number, j: number): OfficeItem[] {
  return copy.map((it) => ({ ...it, id: newId('m'), i: it.i + i, j: it.j + j }));
}

// ---------------------------------------------------------------------------------------------
// Rascunho do estúdio: guardado neste navegador até aplicar, para montar com calma.

export interface StudioDraft {
  map: OfficeMap;
  /** versão do escritório quando o rascunho começou (para avisar se alguém mudou depois) */
  base: number;
  at: number;
}
const draftKey = (serverId: string) => `concord.office.studio.${serverId}`;

export function loadStudioDraft(serverId: string): StudioDraft | null {
  try {
    const raw = localStorage.getItem(draftKey(serverId));
    const d = raw ? (JSON.parse(raw) as StudioDraft) : null;
    return d && d.map && Array.isArray(d.map.items) && Array.isArray(d.map.zones) ? d : null;
  } catch {
    return null;
  }
}

export function saveStudioDraft(serverId: string, d: StudioDraft) {
  try {
    localStorage.setItem(draftKey(serverId), JSON.stringify(d));
  } catch {
    /* sem espaço: o rascunho só não fica guardado */
  }
}

export function clearStudioDraft(serverId: string) {
  try {
    localStorage.removeItem(draftKey(serverId));
  } catch {
    /* nada */
  }
}

export const hasStudioDraft = (serverId: string) => loadStudioDraft(serverId) !== null;
