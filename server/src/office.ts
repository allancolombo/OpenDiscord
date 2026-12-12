import { randomUUID } from 'node:crypto';
import type { Socket } from 'socket.io';
import { z } from 'zod';
import { q, tx, type Queries } from './db.js';
import { HttpError } from './http.js';
import { deleteMedia, detectImage, storeImage } from './media.js';
import { emitToServer, emitToUser, syncChannels } from './realtime.js';
import { mediaUrl } from './repo.js';

/**
 * Escritório virtual: um servidor do tipo 'office' tem um mapa em pixel art (tabela office_maps)
 * onde cada pessoa anda com um boneco. Este módulo guarda o formato do mapa, os modelos prontos da
 * criação, quem pode entrar em cada área e a posição de cada pessoa (só em memória, como a voz).
 *
 * O desenho e o catálogo completo dos móveis ficam no app (web/src/office). Aqui só o que o servidor
 * precisa para conferir: o tamanho de cada móvel e as regras das áreas.
 */

// --- Formato do mapa ---------------------------------------------------------

/** open: qualquer pessoa entra; room: sala com chamada própria; private: só entra quem o dono deixar. */
export type ZoneType = 'open' | 'room' | 'private';

export interface OfficeZone {
  id: string;
  name: string;
  type: ZoneType;
  color: string;
  /** quadradinhos [i, j] da área */
  tiles: [number, number][];
  /** private: dono da sala (id da pessoa) */
  ownerId?: string | null;
  /** private: quem sempre entra: id de uma pessoa ou 'role:<id do cargo>' */
  allowed?: string[];
  /** private: quem não está na lista bate na porta ('knock') ou não entra ('deny') */
  outsiders?: 'knock' | 'deny';
  /** private: com o dono fora do escritório, a sala tranca ('lock') ou quem está na lista abre ('list') */
  away?: 'lock' | 'list';
  /** lotação da área (0 = sem limite) */
  capacity?: number;
}

export interface OfficeItem {
  id: string;
  /** id do móvel no catálogo (CATALOG) */
  type: string;
  i: number;
  j: number;
  /** giro em passos de 90 graus */
  rot: 0 | 1 | 2 | 3;
  color: string;
}

export interface OfficeMap {
  width: number;
  depth: number;
  floor: 'creme' | 'madeira' | 'cinza' | 'noite';
  wall: string;
  /** onde a pessoa aparece ao entrar (na frente da porta) */
  spawn: { i: number; j: number };
  zones: OfficeZone[];
  items: OfficeItem[];
}

export const MAP_LIMITS = { minWidth: 8, maxWidth: 50, minDepth: 8, maxDepth: 40, maxZones: 80, maxItems: 2000 };

/** Tamanho de cada móvel no chão (largura x profundidade, antes de girar). */
export const CATALOG: Record<string, { w: number; d: number }> = {
  mesa: { w: 2, d: 1 },
  cadeira: { w: 1, d: 1 },
  estante: { w: 1, d: 1 },
  lousa: { w: 2, d: 1 },
  bebedouro: { w: 1, d: 1 },
  mesaReuniao: { w: 3, d: 2 },
  poltrona: { w: 1, d: 1 },
  tv: { w: 2, d: 1 },
  sofa: { w: 3, d: 1 },
  mesinha: { w: 1, d: 1 },
  banquinho: { w: 1, d: 1 },
  balcao: { w: 3, d: 1 },
  cafeteira: { w: 1, d: 1 },
  planta: { w: 1, d: 1 },
  plantaGrande: { w: 1, d: 1 },
  tapete: { w: 2, d: 2 },
  luminaria: { w: 1, d: 1 },
  fliperama: { w: 1, d: 1 },
  jukebox: { w: 1, d: 1 },
  sinuca: { w: 2, d: 1 },
  divisoria: { w: 1, d: 1 },
  divisoriaVidro: { w: 1, d: 1 },
  divisoriaCanto: { w: 1, d: 1 },
  divisoriaPorta: { w: 1, d: 1 },
};

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Cor inválida');
const coord = z.number().int().min(0).max(60);

/** Validação do mapa que chega do editor (PUT /servers/:id/office). */
export const officeMapSchema = z
  .object({
    width: z.number().int().min(MAP_LIMITS.minWidth).max(MAP_LIMITS.maxWidth),
    depth: z.number().int().min(MAP_LIMITS.minDepth).max(MAP_LIMITS.maxDepth),
    floor: z.enum(['creme', 'madeira', 'cinza', 'noite']),
    wall: hex,
    spawn: z.object({ i: coord, j: coord }),
    zones: z
      .array(
        z.object({
          id: z.string().min(1).max(40),
          name: z.string().trim().min(1, 'Dê um nome para cada área').max(40, 'O nome da área pode ter no máximo 40 caracteres'),
          type: z.enum(['open', 'room', 'private']),
          color: hex,
          tiles: z.array(z.tuple([coord, coord])).max(MAP_LIMITS.maxWidth * MAP_LIMITS.maxDepth),
          ownerId: z.string().max(64).nullable().optional(),
          allowed: z.array(z.string().max(80)).max(100).optional(),
          outsiders: z.enum(['knock', 'deny']).optional(),
          away: z.enum(['lock', 'list']).optional(),
          capacity: z.number().int().min(0).max(500).optional(),
        }),
      )
      .max(MAP_LIMITS.maxZones, `O mapa pode ter no máximo ${MAP_LIMITS.maxZones} áreas`),
    items: z
      .array(
        z.object({
          id: z.string().min(1).max(40),
          type: z.string().refine((t) => t in CATALOG, 'Móvel desconhecido'),
          i: coord,
          j: coord,
          rot: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
          color: hex,
        }),
      )
      .max(MAP_LIMITS.maxItems, `O mapa pode ter no máximo ${MAP_LIMITS.maxItems} móveis`),
  })
  .superRefine((m, ctx) => {
    const inside = (i: number, j: number) => i < m.width && j < m.depth;
    if (!inside(m.spawn.i, m.spawn.j)) ctx.addIssue({ code: 'custom', message: 'A entrada ficou fora do mapa.' });
    for (const it of m.items) {
      const c = CATALOG[it.type];
      if (!c) continue;
      const [w, d] = it.rot % 2 ? [c.d, c.w] : [c.w, c.d];
      if (!inside(it.i + w - 1, it.j + d - 1)) {
        ctx.addIssue({ code: 'custom', message: 'Tem um móvel fora do mapa.' });
        return;
      }
    }
    const ids = new Set<string>();
    for (const zone of m.zones) {
      if (ids.has(zone.id)) ctx.addIssue({ code: 'custom', message: 'Duas áreas com o mesmo id.' });
      ids.add(zone.id);
      if (zone.tiles.some(([i, j]) => !inside(i, j))) ctx.addIssue({ code: 'custom', message: `A área "${zone.name}" saiu do mapa.` });
    }
  });

// --- Modelos prontos ---------------------------------------------------------

export const OFFICE_TEMPLATES = ['escritorio', 'escola', 'lounge'] as const;
export type OfficeTemplate = (typeof OFFICE_TEMPLATES)[number];
export const OFFICE_SIZES = { p: { w: 14, h: 12 }, m: { w: 20, h: 16 }, g: { w: 28, h: 20 } } as const;
export type OfficeSize = keyof typeof OFFICE_SIZES;

const ZONE_COLORS = ['#666abb', '#b07a4f', '#c8703d', '#98a1b2', '#2f8f8a', '#b85c8a'];

/** Monta o mapa inicial de um escritório novo. A sala privada é de quem criou o servidor. */
export function defaultOfficeMap(template: OfficeTemplate, size: OfficeSize, ownerId: string): OfficeMap {
  const { w: W, h: H } = OFFICE_SIZES[size];
  let n = 0;
  let zn = 0;
  const items: OfficeItem[] = [];
  const zones: OfficeZone[] = [];
  const I = (type: string, i: number, j: number, rot: 0 | 1 | 2 | 3 = 0, color?: string) => {
    items.push({ id: `m${++n}`, type, i, j, rot, color: color ?? DEFAULT_COLOR[type] ?? '#e8ebf0' });
  };
  const Z = (name: string, type: ZoneType, color: string, i0: number, i1: number, j0: number, j1: number, extra: Partial<OfficeZone> = {}) => {
    const tiles: [number, number][] = [];
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) tiles.push([i, j]);
    const zone: OfficeZone = { id: `z${++zn}`, name, type, color, tiles, capacity: type === 'open' ? 0 : 8 };
    if (type === 'private') Object.assign(zone, { ownerId, allowed: [], outsiders: 'knock', away: 'lock', capacity: 4 });
    zones.push(Object.assign(zone, extra));
  };
  const spawn = { i: 0, j: H - 2 };

  if (template === 'escola') {
    // Sala de aula em cima, sala dos professores (privada) e biblioteca à direita, pátio embaixo.
    const right = W - 5;
    Z('Sala de aula', 'room', ZONE_COLORS[0], 0, right - 2, 0, H - 6, { capacity: 40 });
    I('lousa', 2, 0, 0, '#2f4f3a');
    if (right - 2 >= 8) I('lousa', 5, 0, 0, '#2f4f3a');
    I('mesa', right - 4, 1, 0, '#d4a06a');
    I('cadeira', right - 4, 0, 2, '#4b5a78');
    for (let j = 3; j + 1 <= H - 6; j += 2) {
      for (let i = 1; i + 1 <= right - 3; i += 3) {
        I('mesa', i, j, 0, '#d4a06a');
        I('cadeira', i, j + 1, 0, '#10807c');
        I('cadeira', i + 1, j + 1, 0, '#10807c');
      }
    }
    Z('Sala dos professores', 'private', ZONE_COLORS[1], right, W - 1, 0, 4);
    I('estante', right, 0);
    I('mesa', right + 2, 1, 0, '#d4a06a');
    I('cadeira', right + 2, 2, 0, '#e8873a');
    I('cafeteira', W - 1, 0);
    I('planta', right, 4);
    if (H >= 16) {
      Z('Biblioteca', 'room', ZONE_COLORS[4], right, W - 1, 6, H - 6, { capacity: 12 });
      for (let j = 6; j <= H - 6; j++) I('estante', W - 1, j, 3, '#8a5a3b');
      I('poltrona', right + 1, 7, 1, '#7c5cff');
      I('tapete', right + 2, 8, 0, '#f5b83d');
    }
    Z('Pátio', 'open', ZONE_COLORS[3], 1, W - 1, H - 4, H - 1);
    for (let i = 3; i + 2 < W; i += 5) {
      I('plantaGrande', i, H - 1);
      I('banquinho', i + 1, H - 3, 0, '#e85d75');
      I('banquinho', i + 2, H - 3, 0, '#10b4af');
    }
    I('bebedouro', W - 1, H - 1);
    return { width: W, depth: H, floor: 'madeira', wall: '#bd7a5e', spawn, zones, items };
  }

  if (template === 'lounge') {
    // Palco, fliperamas, sofás no meio, bar e um camarim privado.
    Z('Palco', 'room', '#b85c8a', 0, 5, 0, 4, { capacity: 30 });
    I('tapete', 1, 1, 0, '#e85d75');
    I('tapete', 3, 1, 0, '#7c5cff');
    I('luminaria', 0, 0, 0, '#f5e27a');
    I('luminaria', 5, 0, 0, '#f5e27a');
    I('jukebox', 3, 0, 0, '#7c5cff');
    I('tv', 1, 0, 0, '#20232b');
    Z('Fliperamas', 'open', ZONE_COLORS[0], W - 6, W - 1, 0, 4);
    for (let i = W - 6; i < W; i++) I('fliperama', i, 0, 0, i % 2 ? '#5a3f7a' : '#2b6cb0');
    I('sinuca', W - 4, 2, 0, '#6b4a33');
    Z('Camarim', 'private', ZONE_COLORS[1], W - 5, W - 1, H - 5, H - 1);
    I('poltrona', W - 1, H - 4, 3, '#e8873a');
    I('mesinha', W - 2, H - 3);
    I('plantaGrande', W - 1, H - 1);
    I('luminaria', W - 5, H - 1, 0, '#e85d75');
    // Sofás: grupos de mesinha com poltrona ao lado e o sofá virado para ela, no meio do salão.
    for (let row = 0, j = 6; j + 1 <= H - 2; j += 3, row++) {
      for (let i = 1; i + 4 <= W - 7; i += 5) {
        I('mesinha', i + 1, j, 0, '#e85d75');
        I('poltrona', i + 3, j, 3, '#10807c');
        I('sofa', i, j + 1, 0, row % 2 ? '#7c5cff' : '#e8873a');
      }
    }
    // Bar encostado na parede da direita, acima do camarim.
    I('balcao', W - 7, 6, 1, '#b77b4a');
    I('cafeteira', W - 7, 9 <= H - 6 ? 9 : 5, 0, '#c0392b');
    I('banquinho', W - 8, 6, 0, '#f5b83d');
    I('banquinho', W - 8, 7, 0, '#f5b83d');
    I('planta', 0, 6);
    return { width: W, depth: H, floor: 'noite', wall: '#73559a', spawn, zones, items };
  }

  // Escritório: sala de reunião, sala privada, mesas, café (e mais salas nos mapas maiores).
  const right = W - 5;
  Z('Sala de reunião', 'room', ZONE_COLORS[0], 0, 4, 0, 4);
  const meeting = (i0: number) => {
    I('mesaReuniao', i0 + 1, 1);
    for (const di of [1, 2, 3]) {
      I('cadeira', i0 + di, 0, 2, '#4b5a78');
      I('cadeira', i0 + di, 3, 0, '#4b5a78');
    }
    I('luminaria', i0 + 4, 0);
    I('planta', i0 + 4, 4);
  };
  meeting(0);
  I('plantaGrande', 0, 0);
  I('lousa', 0, 1, 3);
  let corridor = 5;
  if (W >= 20) {
    Z('Sala de reunião 2', 'room', ZONE_COLORS[4], 6, 10, 0, 4);
    meeting(6);
    corridor = 11;
  }
  Z('Sala privada', 'private', ZONE_COLORS[1], right, W - 1, 0, 4);
  I('estante', right, 0);
  I('estante', right + 1, 0);
  I('mesa', right + 2, 1, 0, '#d4a06a');
  I('cadeira', right + 2, 2, 0, '#e8873a');
  I('plantaGrande', W - 1, 0);
  I('tapete', right + 1, 3, 0, '#10b4af');
  I('poltrona', W - 1, 3, 3);
  I('planta', right, 4);
  I('plantaGrande', corridor, 0);
  I('bebedouro', corridor + 2, 0);
  I('planta', right - 1, 0);
  // Mesas: duplas de mesa com duas cadeiras, em fileiras.
  const cols: number[] = [];
  for (let i = 3; i + 1 <= W - 7; i += 3) cols.push(i);
  const rows: number[] = [];
  for (let j = 7; j + 1 <= H - 1; j += 3) rows.push(j);
  Z('Mesas', 'open', ZONE_COLORS[3], 2, cols[cols.length - 1] + 1, 7, H - 1);
  I('estante', 2, 7);
  for (const j of rows) {
    for (const i of cols) {
      I('mesa', i, j);
      I('cadeira', i, j + 1, 0, '#10807c');
      I('cadeira', i + 1, j + 1, 0, '#10807c');
    }
  }
  Z('Café', 'room', ZONE_COLORS[2], right, W - 1, 7, 11, { capacity: 10 });
  I('cafeteira', W - 1, 7);
  I('balcao', W - 1, 8, 1);
  I('sofa', right, 8, 1);
  I('mesinha', right + 2, 9);
  I('banquinho', right + 2, 8, 2);
  I('banquinho', right + 3, 9, 3);
  I('fliperama', right + 2, 11);
  I('jukebox', right + 3, 11);
  I('plantaGrande', right, 11);
  I('planta', W - 1, 11);
  if (H >= 16) {
    Z('Jogos', 'open', ZONE_COLORS[5], right, W - 1, 13, H - 1);
    I('sinuca', right + 1, 14);
    I('fliperama', W - 1, 13);
    I('fliperama', W - 1, H - 1, 0, '#2b6cb0');
    I('poltrona', right, H - 1, 1, '#7c5cff');
  }
  I('planta', 0, 6);
  I('poltrona', 0, 7, 1);
  return { width: W, depth: H, floor: 'creme', wall: '#528db3', spawn, zones, items };
}

/** Cor padrão de cada móvel (a primeira da paleta do catálogo). */
const DEFAULT_COLOR: Record<string, string> = {
  mesa: '#e8ebf0',
  cadeira: '#10807c',
  estante: '#8a5a3b',
  lousa: '#cfd6e0',
  bebedouro: '#dfe6ee',
  mesaReuniao: '#d4a06a',
  poltrona: '#7c5cff',
  tv: '#20232b',
  sofa: '#e8873a',
  mesinha: '#d4a06a',
  banquinho: '#e85d75',
  balcao: '#b77b4a',
  cafeteira: '#c0392b',
  planta: '#c8693a',
  plantaGrande: '#c8693a',
  tapete: '#10b4af',
  luminaria: '#f5e27a',
  fliperama: '#5a3f7a',
  jukebox: '#c0392b',
  sinuca: '#6b4a33',
};

// --- Banco ---------------------------------------------------------------------

interface CachedMap {
  map: OfficeMap;
  version: number;
  updatedAt: number;
  /** 'i,j' -> área */
  zoneAt: Map<string, OfficeZone>;
}
const maps = new Map<string, CachedMap>();

function index(map: OfficeMap, version: number, updatedAt: number): CachedMap {
  const zoneAt = new Map<string, OfficeZone>();
  for (const zone of map.zones) for (const [i, j] of zone.tiles) zoneAt.set(`${i},${j}`, zone);
  return { map, version, updatedAt, zoneAt };
}

export async function insertOfficeMap(t: Queries, serverId: string, map: OfficeMap, userId: string, now: number) {
  await t.run(
    'INSERT INTO office_maps (server_id, data, version, updated_at, updated_by) VALUES ($1, $2::jsonb, 1, $3, $4)',
    serverId,
    JSON.stringify(map),
    now,
    userId,
  );
}

export async function getOfficeMap(serverId: string): Promise<CachedMap | null> {
  const cached = maps.get(serverId);
  if (cached) return cached;
  const row = await q.one<{ data: OfficeMap; version: number; updated_at: number }>(
    'SELECT data, version, updated_at FROM office_maps WHERE server_id = $1',
    serverId,
  );
  if (!row) return null;
  const entry = index(row.data, row.version, row.updated_at);
  maps.set(serverId, entry);
  return entry;
}

/** Grava o mapa editado e avisa quem está no servidor. Devolve a versão nova. */
export async function saveOfficeMap(serverId: string, map: OfficeMap, userId: string): Promise<number> {
  const now = Date.now();
  const row = await q.one<{ version: number }>(
    `INSERT INTO office_maps (server_id, data, version, updated_at, updated_by) VALUES ($1, $2::jsonb, 1, $3, $4)
     ON CONFLICT (server_id) DO UPDATE SET data = EXCLUDED.data, version = office_maps.version + 1,
       updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by
     RETURNING version`,
    serverId,
    JSON.stringify(map),
    now,
    userId,
  );
  const version = row?.version ?? 1;
  maps.set(serverId, index(map, version, now));
  // Quem estava num lugar que virou parede ou móvel continua lá; o app tira a pessoa de dentro.
  emitToServer(serverId, 'office:map', { serverId, map, version });
  return version;
}

// --- Voz no mapa -----------------------------------------------------------------
//
// A voz do escritório é uma chamada comum (voice:join, LiveKit) num canal de voz escondido do
// servidor, criado na primeira vez que alguém abre o escritório. Quem ouve quem sai das posições:
// o app de cada pessoa só libera o próprio microfone (no LiveKit) para quem está ao alcance, e as
// posições quem garante é o servidor (ninguém entra numa sala privada sem poder).

/** servidor -> canal de voz do escritório */
const voiceChannels = new Map<string, string>();

/** Canal de voz do escritório (cria se ainda não tem). */
export async function officeVoiceChannel(serverId: string): Promise<string> {
  const cached = voiceChannels.get(serverId);
  if (cached) return cached;
  let created = false;
  const id = await tx(async (t) => {
    // Trava a linha do mapa: duas pessoas abrindo ao mesmo tempo não criam dois canais.
    const row = await t.one<{ voice_channel_id: string | null }>(
      'SELECT voice_channel_id FROM office_maps WHERE server_id = $1 FOR UPDATE',
      serverId,
    );
    if (!row) throw new HttpError(404, 'Este servidor não tem escritório.');
    if (row.voice_channel_id) return row.voice_channel_id;
    const stats = await t.one<{ p: number | null }>('SELECT MAX(position) AS p FROM channels WHERE server_id = $1', serverId);
    const channelId = randomUUID();
    await t.run(
      'INSERT INTO channels (id, server_id, name, type, position, parent_id, created_at) VALUES ($1, $2, $3, $4, $5, NULL, $6)',
      channelId,
      serverId,
      'Escritório',
      'voice',
      (stats?.p ?? -1) + 1,
      Date.now(),
    );
    await t.run('UPDATE office_maps SET voice_channel_id = $2 WHERE server_id = $1', serverId, channelId);
    created = true;
    return channelId;
  });
  voiceChannels.set(serverId, id);
  if (created) await syncChannels(serverId);
  return id;
}

/** O canal é a voz de um escritório? Devolve o servidor do escritório. */
export async function officeOfVoiceChannel(channelId: string): Promise<string | null> {
  for (const [serverId, id] of voiceChannels) if (id === channelId) return serverId;
  const row = await q.one<{ server_id: string }>('SELECT server_id FROM office_maps WHERE voice_channel_id = $1', channelId);
  if (row) voiceChannels.set(row.server_id, channelId);
  return row?.server_id ?? null;
}

/** A aba (socket) está com este escritório aberto? */
export const inOffice = (socketId: string, serverId: string) => socketOffice.get(socketId) === serverId;

const leaveHooks: ((socketId: string, serverId: string) => void)[] = [];
/** Avisa quando uma aba sai do escritório (realtime.ts tira ela da voz do escritório). */
export function onOfficeLeave(fn: (socketId: string, serverId: string) => void) {
  leaveHooks.push(fn);
}

/** Canal de voz do escritório já conhecido (sem ir ao banco). */
export const cachedOfficeVoiceChannel = (serverId: string) => voiceChannels.get(serverId) ?? null;

// --- Quem pode entrar ----------------------------------------------------------

/** Pela regra da sala (dono e lista), sem contar quem foi liberado na hora. */
async function onList(serverId: string, zone: OfficeZone, userId: string): Promise<boolean> {
  if (zone.type !== 'private') return true;
  if (zone.ownerId === userId) return true;
  const allowed = zone.allowed ?? [];
  if (allowed.includes(userId)) return true;
  const roleIds = allowed.filter((a) => a.startsWith('role:')).map((a) => a.slice(5));
  if (!roleIds.length) return false;
  const row = await q.one(
    'SELECT 1 FROM member_roles WHERE server_id = $1 AND user_id = $2 AND role_id = ANY($3)',
    serverId,
    userId,
    roleIds,
  );
  return !!row;
}

async function canEnter(serverId: string, zone: OfficeZone, userId: string): Promise<boolean> {
  if (zone.type !== 'private') return true;
  if (grants.get(serverId)?.has(`${zone.id}:${userId}`)) return true;
  return onList(serverId, zone, userId);
}

// --- Boneco de cada pessoa ---------------------------------------------------------

export const HAIR_STYLES = ['curto', 'comprido', 'cacheado', 'coque', 'moicano', 'careca'] as const;
const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Cor inválida');

/** As opções do boneco (o app monta o desenho com elas: web/src/office/avatar.ts). */
export const avatarLookSchema = z.object({
  hair: z.enum(HAIR_STYLES),
  hairColor: hexColor,
  eyes: hexColor,
  skin: hexColor,
  sleeves: z.enum(['curta', 'longa']),
  shirt: hexColor,
  bottom: z.enum(['calca', 'bermuda', 'saia']),
  bottomColor: hexColor,
  shoes: hexColor,
});
export type AvatarLook = z.infer<typeof avatarLookSchema>;

/** Molde da skin: a frente e as costas lado a lado, 20 × 36 pixels cada. */
export const SKIN_W = 40;
export const SKIN_H = 36;
const MAX_SKIN_BYTES = 64 * 1024;

/** Como a pessoa aparece: as opções (null = o app sorteia pelo id) e a skin enviada, se tiver. */
export interface OfficeLook {
  look: AvatarLook | null;
  /** endereço da skin (/api/media/…); passa na frente das opções */
  skin: string | null;
}

export async function getOfficeLook(userId: string): Promise<OfficeLook> {
  const row = await q.one<{ look: unknown; skin_id: string | null }>('SELECT look, skin_id FROM office_looks WHERE user_id = $1', userId);
  const parsed = avatarLookSchema.safeParse(row?.look);
  return { look: parsed.success ? parsed.data : null, skin: mediaUrl(row?.skin_id ?? null) };
}

/** Salva as opções. `dropSkin`: a pessoa largou a skin enviada e voltou para o boneco montado. */
export async function saveOfficeLook(userId: string, look: AvatarLook, dropSkin: boolean): Promise<OfficeLook> {
  await tx(async (t) => {
    const old = await t.one<{ skin_id: string | null }>('SELECT skin_id FROM office_looks WHERE user_id = $1 FOR UPDATE', userId);
    await t.run(
      `INSERT INTO office_looks (user_id, look, skin_id, updated_at) VALUES ($1, $2::jsonb, NULL, $3)
       ON CONFLICT (user_id) DO UPDATE SET look = EXCLUDED.look, updated_at = EXCLUDED.updated_at`,
      userId,
      JSON.stringify(look),
      Date.now(),
    );
    if (dropSkin && old?.skin_id) {
      await t.run('UPDATE office_looks SET skin_id = NULL WHERE user_id = $1', userId);
      await deleteMedia(t, old.skin_id);
    }
  });
  return announceLook(userId);
}

/** Largura e altura de um PNG (cabeçalho IHDR). */
function pngSize(buf: Buffer): { w: number; h: number } | null {
  if (buf.length < 24 || detectImage(buf) !== 'image/png' || buf.subarray(12, 16).toString('latin1') !== 'IHDR') return null;
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

/** Skin enviada pela pessoa: PNG exatamente no tamanho do molde. */
export async function saveOfficeSkin(userId: string, body: unknown): Promise<OfficeLook> {
  if (!Buffer.isBuffer(body) || body.length === 0) throw new HttpError(400, 'Envie a skin em PNG.');
  const size = pngSize(body);
  if (!size) throw new HttpError(400, 'A skin precisa ser um arquivo PNG.');
  if (size.w !== SKIN_W || size.h !== SKIN_H) {
    throw new HttpError(400, `A skin precisa ter ${SKIN_W} × ${SKIN_H} pixels (veio com ${size.w} × ${size.h}).`);
  }
  if (body.length > MAX_SKIN_BYTES) throw new HttpError(400, 'Arquivo grande demais para uma skin de 40 × 36.');
  await tx(async (t) => {
    const old = await t.one<{ skin_id: string | null }>('SELECT skin_id FROM office_looks WHERE user_id = $1 FOR UPDATE', userId);
    const mediaId = await storeImage(t, body, userId);
    await t.run(
      `INSERT INTO office_looks (user_id, look, skin_id, updated_at) VALUES ($1, NULL, $2, $3)
       ON CONFLICT (user_id) DO UPDATE SET skin_id = EXCLUDED.skin_id, updated_at = EXCLUDED.updated_at`,
      userId,
      mediaId,
      Date.now(),
    );
    await deleteMedia(t, old?.skin_id ?? null);
  });
  return announceLook(userId);
}

export async function removeOfficeSkin(userId: string): Promise<OfficeLook> {
  await tx(async (t) => {
    const old = await t.one<{ skin_id: string | null }>('SELECT skin_id FROM office_looks WHERE user_id = $1 FOR UPDATE', userId);
    if (!old?.skin_id) return;
    await t.run('UPDATE office_looks SET skin_id = NULL, updated_at = $2 WHERE user_id = $1', userId, Date.now());
    await deleteMedia(t, old.skin_id);
  });
  return announceLook(userId);
}

/** Quem está em algum escritório agora vê o boneco novo na hora. */
async function announceLook(userId: string): Promise<OfficeLook> {
  const look = await getOfficeLook(userId);
  for (const [serverId, office] of offices) {
    const spot = office.get(userId);
    if (!spot) continue;
    spot.look = look;
    emitToServer(serverId, 'office:look', { serverId, userId, ...look });
  }
  return look;
}

// --- Presença --------------------------------------------------------------------

interface Spot {
  userId: string;
  socketId: string;
  i: number;
  j: number;
  lastMove: number;
  /** movimentos em ordem, mesmo quando um deles espera o banco */
  queue: Promise<void>;
  look: OfficeLook;
}
/** servidor -> pessoa -> onde está */
const offices = new Map<string, Map<string, Spot>>();
/** socket -> servidor do escritório aberto nele */
const socketOffice = new Map<string, string>();
/** servidor -> 'área:pessoa' liberadas pelo dono (valem até a pessoa sair do escritório) */
const grants = new Map<string, Set<string>>();
/** 'servidor:área:pessoa' -> pedido de entrada esperando resposta */
const knocks = new Map<string, { at: number; approvers: string[] }>();
const KNOCK_TTL_MS = 2 * 60_000;
const KNOCK_COOLDOWN_MS = 6000;

export interface OfficePerson extends OfficeLook {
  userId: string;
  i: number;
  j: number;
}

export function officePeople(serverId: string): OfficePerson[] {
  return [...(offices.get(serverId)?.values() ?? [])].map(({ userId, i, j, look }) => ({ userId, i, j, ...look }));
}

function leaveOffice(socketId: string) {
  const serverId = socketOffice.get(socketId);
  if (!serverId) return;
  socketOffice.delete(socketId);
  for (const hook of leaveHooks) hook(socketId, serverId);
  const office = offices.get(serverId);
  if (!office) return;
  for (const spot of office.values()) {
    if (spot.socketId !== socketId) continue;
    office.delete(spot.userId);
    // Saiu do escritório: perde as liberações e os pedidos de entrada.
    const g = grants.get(serverId);
    if (g) for (const key of [...g]) if (key.endsWith(`:${spot.userId}`)) g.delete(key);
    for (const key of [...knocks.keys()]) if (key.startsWith(`${serverId}:`) && key.endsWith(`:${spot.userId}`)) knocks.delete(key);
    emitToServer(serverId, 'office:left', { serverId, userId: spot.userId });
  }
  if (!office.size) {
    offices.delete(serverId);
    grants.delete(serverId);
  }
}

function field(payload: unknown, key: string): unknown {
  return payload && typeof payload === 'object' ? (payload as Record<string, unknown>)[key] : undefined;
}
const str = (v: unknown, max = 64) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null);
const int = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) ? v : null);
type Reply = (res: unknown) => void;
const replyOf = (ack: unknown): Reply => (typeof ack === 'function' ? (ack as Reply) : () => {});

/** Eventos do escritório no socket de uma pessoa (chamado em realtime.ts para cada conexão). */
export function registerOfficeHandlers(socket: Socket, userId: string) {
  const inServer = (serverId: string) => socket.rooms.has(`server:${serverId}`);

  // Abrir o escritório: entra pela porta (ou volta para onde estava, se abriu em outra aba).
  socket.on('office:enter', (payload: unknown, ack: unknown) => {
    const reply = replyOf(ack);
    void (async () => {
      const serverId = str(field(payload, 'serverId'));
      // Logo depois de reconectar a aba ainda pode não estar nas salas dos servidores.
      await socket.data.roomsReady;
      if (!serverId || !inServer(serverId)) return reply({ error: 'Servidor não encontrado.' });
      const entry = await getOfficeMap(serverId);
      if (!entry) return reply({ error: 'Este servidor não tem escritório.' });
      const look = await getOfficeLook(userId);
      // A voz no mapa: sem o canal (erro no banco) o escritório abre do mesmo jeito, só sem voz.
      const voiceChannelId = await officeVoiceChannel(serverId).catch((err) => {
        console.error('[escritório] canal de voz', err);
        return null;
      });
      if (socketOffice.get(socket.id) !== serverId) leaveOffice(socket.id);
      let office = offices.get(serverId);
      if (!office) offices.set(serverId, (office = new Map()));
      const before = office.get(userId);
      // Outra aba com o escritório aberto: a nova assume o boneco.
      if (before && before.socketId !== socket.id) {
        socketOffice.delete(before.socketId);
        for (const hook of leaveHooks) hook(before.socketId, serverId);
      }
      const { width, depth, spawn } = entry.map;
      const spot: Spot = before
        ? { ...before, socketId: socket.id, look }
        : { userId, socketId: socket.id, i: Math.min(spawn.i, width - 1), j: Math.min(spawn.j, depth - 1), lastMove: 0, queue: Promise.resolve(), look };
      office.set(userId, spot);
      socketOffice.set(socket.id, serverId);
      // Quem chega leva junto o boneco (os outros desenham com ele).
      emitToServer(serverId, 'office:move', { serverId, userId, i: spot.i, j: spot.j, ...look });
      reply({ map: entry.map, version: entry.version, people: officePeople(serverId), voiceChannelId });
    })().catch((err) => {
      console.error('[escritório] entrar', err);
      reply({ error: 'Não foi possível abrir o escritório.' });
    });
  });

  socket.on('office:leave', () => leaveOffice(socket.id));

  // Um passo do boneco (um quadradinho por vez). Entrar numa sala privada sem permissão volta.
  socket.on('office:move', (payload: unknown) => {
    const serverId = str(field(payload, 'serverId'));
    const i = int(field(payload, 'i'));
    const j = int(field(payload, 'j'));
    if (!serverId || i === null || j === null || socketOffice.get(socket.id) !== serverId) return;
    const spot = offices.get(serverId)?.get(userId);
    if (!spot || spot.socketId !== socket.id) return;
    if (!inServer(serverId)) {
      leaveOffice(socket.id);
      return;
    }
    const now = Date.now();
    if (now - spot.lastMove < 40) return;
    spot.lastMove = now;
    spot.queue = spot.queue
      .then(async () => {
        const entry = maps.get(serverId);
        if (!entry || i < 0 || j < 0 || i >= entry.map.width || j >= entry.map.depth) return;
        const from = entry.zoneAt.get(`${spot.i},${spot.j}`);
        const to = entry.zoneAt.get(`${i},${j}`);
        if (to && to !== from) {
          const full =
            !!to.capacity &&
            [...(offices.get(serverId)?.values() ?? [])].filter((s) => entry.zoneAt.get(`${s.i},${s.j}`) === to).length >= to.capacity;
          if (full || !(await canEnter(serverId, to, userId))) {
            socket.emit('office:move', { serverId, userId, i: spot.i, j: spot.j, refused: full ? 'full' : 'private' });
            return;
          }
        }
        if (offices.get(serverId)?.get(userId) !== spot) return;
        spot.i = i;
        spot.j = j;
        emitToServer(serverId, 'office:move', { serverId, userId, i, j });
      })
      .catch((err) => console.error('[escritório] andar', err));
  });

  // Bater na porta de uma sala privada: o pedido vai para o dono (ou para quem está na lista).
  socket.on('office:knock', (payload: unknown, ack: unknown) => {
    const reply = replyOf(ack);
    void (async () => {
      const serverId = str(field(payload, 'serverId'));
      const zoneId = str(field(payload, 'zoneId'));
      if (!serverId || !zoneId || socketOffice.get(socket.id) !== serverId) return reply({ error: 'Abra o escritório primeiro.' });
      const entry = maps.get(serverId);
      const zone = entry?.map.zones.find((z) => z.id === zoneId);
      if (!zone || zone.type !== 'private') return reply({ error: 'Esta área não tem porta.' });
      if (await canEnter(serverId, zone, userId)) return reply({ open: true });
      if (zone.outsiders === 'deny') return reply({ error: `“${zone.name}” é privada. Só entra quem está na lista.` });
      const key = `${serverId}:${zone.id}:${userId}`;
      const last = knocks.get(key);
      if (last && Date.now() - last.at < KNOCK_COOLDOWN_MS) return reply({ error: 'Espere um pouco antes de bater de novo.' });
      const here = [...(offices.get(serverId)?.values() ?? [])].filter((s) => s.userId !== userId);
      let approvers = here.filter((s) => s.userId === zone.ownerId).map((s) => s.userId);
      if (!approvers.length && zone.away === 'list') {
        for (const s of here) if (await onList(serverId, zone, s.userId)) approvers.push(s.userId);
      }
      approvers = approvers.slice(0, 10);
      if (!approvers.length) {
        return reply({
          error:
            zone.away === 'list'
              ? `Ninguém que pode abrir “${zone.name}” está no escritório agora.`
              : `O dono de “${zone.name}” não está no escritório, então a sala fica trancada.`,
        });
      }
      knocks.set(key, { at: Date.now(), approvers });
      for (const a of approvers) emitToUser(a, 'office:knock', { serverId, zoneId: zone.id, zoneName: zone.name, userId });
      reply({ ok: true, approvers });
    })().catch((err) => {
      console.error('[escritório] bater na porta', err);
      reply({ error: 'Não foi possível bater na porta.' });
    });
  });

  // Resposta de quem pode abrir: deixa entrar ou pede para esperar.
  socket.on('office:answer', (payload: unknown) => {
    void (async () => {
      const serverId = str(field(payload, 'serverId'));
      const zoneId = str(field(payload, 'zoneId'));
      const knocker = str(field(payload, 'userId'));
      const allow = field(payload, 'allow') === true;
      if (!serverId || !zoneId || !knocker || socketOffice.get(socket.id) !== serverId) return;
      const key = `${serverId}:${zoneId}:${knocker}`;
      const knock = knocks.get(key);
      if (!knock || !knock.approvers.includes(userId)) return;
      knocks.delete(key);
      if (Date.now() - knock.at > KNOCK_TTL_MS) return;
      const zone = maps.get(serverId)?.map.zones.find((z) => z.id === zoneId);
      if (!zone || !(await onList(serverId, zone, userId))) return;
      if (allow) {
        let g = grants.get(serverId);
        if (!g) grants.set(serverId, (g = new Set()));
        g.add(`${zoneId}:${knocker}`);
      }
      emitToUser(knocker, 'office:answer', { serverId, zoneId, allow, by: userId });
      // Os outros que receberam o pedido: já foi respondido.
      for (const a of knock.approvers) if (a !== userId) emitToUser(a, 'office:knock-done', { serverId, zoneId, userId: knocker });
    })().catch((err) => console.error('[escritório] responder', err));
  });

  socket.on('disconnect', () => leaveOffice(socket.id));
}
