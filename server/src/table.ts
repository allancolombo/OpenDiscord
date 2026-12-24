import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Response } from 'express';
import type { Socket } from 'socket.io';
import { z } from 'zod';
import { newId, q, tx, type Queries } from './db.js';
import { rollDice, type Roll } from './dice.js';
import { HttpError } from './http.js';
import { deleteMedia, storeImage } from './media.js';
import { getAccess, has, Perm, type Access } from './permissions.js';
import { parseMusicLink } from './profileMusicLinks.js';
import { getChannel, mediaUrl } from './repo.js';
import { checkAutomod } from './routes/automod.js';
import { ATTRS, BURDENS, fixHero, GRADES, hit, MAX_EYES, recover, setActed, settleSides, startSides, tryRoll } from './sombras.js';
import { addOverlay, closeOverlays, overlayOpen, overlayView, pushOverlay, pushOverlayRoll } from './tableOverlay.js';
import {
  arrive,
  clamp,
  defaultScene,
  explore,
  loadScene,
  loadSettings,
  nextTurn,
  paintFog,
  place,
  rect,
  refit,
  resizeMap,
  rollField,
  SCENE_LIGHTS,
  SCENE_WEATHERS,
  seenByPlayers,
  soundWalls,
  TABLE_PRESETS,
  TABLE_SYSTEMS,
  TOKEN_ARTS,
  TOKEN_VOICES,
  turnOrder,
  viewFor,
  voiceGain,
  type Preset,
  type Room,
  type Scene,
  type Settings,
  type TableToken,
} from './tableRules.js';

export { TABLE_PRESETS } from './tableRules.js';

/**
 * Mesa de RPG: um servidor do tipo 'table' tem cenas (cada uma com o seu mapa visto de cima, fichinhas,
 * névoa, clima e música), um chat com dados e as notas do mestre. O mestre é quem gerencia o servidor; os
 * outros são jogadores e veem sempre a cena aberta. O mestre pode preparar outra cena sem ninguém ver.
 *
 * Tudo passa por aqui: o app só pede, e o servidor confere quem pode, sorteia os dados e manda para cada
 * pessoa só o que ela pode ver (tableRules.ts, viewFor). A imagem do mapa é a exceção: ela vai inteira para o
 * app, e é ele que desenha a névoa por cima.
 *
 * As regras do kit Sombras do Deserto ficam em sombras.ts, e a página para a live, em tableOverlay.ts.
 */

// --- Formato -------------------------------------------------------------------

const MAX_SCENES = 20;
const MAX_TOKENS = 100;
const MAX_CELLS = 200;
const MAX_NOTES = 100;
const LOG_KEEP = 200;
const LOG_SEND = 100;

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Cor inválida');
/** O que o mestre escolhe numa fichinha (a posição, a imagem e a ficha mudam por outros caminhos). */
const tokenFields = z.object({
  name: z.string().trim().min(1, 'Dê um nome à fichinha').max(40, 'Nome grande demais'),
  info: z.string().trim().max(60).default(''),
  art: z.enum(TOKEN_ARTS).default('nomade'),
  color: hex.default('#3a9be8'),
  size: z.number().int().min(1).max(4).default(1),
  ownerId: z.string().max(64).nullable().default(null),
  hp: z.number().int().min(0).max(9999).default(10),
  maxHp: z.number().int().min(0).max(9999).default(10),
  bonus: z.number().int().min(-50).max(50).default(0),
  hidden: z.boolean().default(false),
});

const sheetFields = z.object({
  fields: z
    .array(
      z.object({
        name: z.string().trim().min(1, 'Dê um nome a cada linha da ficha').max(24),
        value: z.number().int().min(-9999).max(9999),
        roll: z.string().trim().max(40),
      }),
    )
    .max(40, 'A ficha pode ter no máximo 40 linhas'),
  text: z.string().max(4000, 'Texto grande demais na ficha'),
});

const face = z.union(GRADES.map((n) => z.literal(n)) as [z.ZodLiteral<4>, z.ZodLiteral<6>, ...z.ZodLiteral<8 | 10 | 12>[]]);
const few = (max: number) => z.number().int().min(0).max(max);
const body = { armor: few(99), maxArmor: few(99), breath: few(99), maxBreath: few(99), burdens: z.array(z.boolean()).length(BURDENS.length) };
const line = (max: number) => z.string().trim().max(max);
/** Fichas do Sombras do Deserto (o formato e as contas ficam em sombras.ts). */
const sdFields = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('heroi'),
    ...body,
    maxArmor: few(5),
    dice: z.object({ for: face, agi: face, car: face, int: face }),
    shadow: z.boolean(),
    level: z.number().int().min(1).max(5),
    weapon: few(20),
    hit: z.enum(ATTRS),
    origin: line(30),
    group: line(60),
    crafts: z.array(line(30)).max(6),
    question: line(200),
    sp: few(5),
    rr: few(5),
    notes: line(3000),
  }),
  z.object({
    kind: z.literal('ameaca'),
    ...body,
    die: face,
    res: face,
    grade: few(5),
    damage: few(99),
    damageEyes: z.boolean(),
    limit: few(20),
    notes: line(3000),
  }),
]);

// --- Banco -----------------------------------------------------------------------

const rooms = new Map<string, Room>();
/** servidor -> fila de mudanças: uma por vez, na ordem em que chegaram */
const queues = new Map<string, Promise<unknown>>();

export async function insertTable(t: Queries, serverId: string, preset: Preset, now: number) {
  const id = newId();
  await t.run('INSERT INTO table_rooms (server_id, data, updated_at) VALUES ($1, $2::jsonb, $3)', serverId, JSON.stringify({ active: id }), now);
  await insertScene(t, serverId, defaultScene(id, 'Cena 1', preset), now);
}
const insertScene = (t: Queries, serverId: string, scene: Scene, now: number) =>
  t.run('INSERT INTO table_scenes (id, server_id, created_at, data) VALUES ($1, $2, $3, $4::jsonb)', scene.id, serverId, now, JSON.stringify(scene));

async function getRoom(serverId: string): Promise<Room | null> {
  const cached = rooms.get(serverId);
  if (cached) return cached;
  const row = await q.one<{ data: { active: string } & Partial<Settings> }>('SELECT data FROM table_rooms WHERE server_id = $1', serverId);
  if (!row) return null;
  const list = await q.all<{ id: string; data: Partial<Scene> }>('SELECT id, data FROM table_scenes WHERE server_id = $1 ORDER BY created_at, id', serverId);
  const again = rooms.get(serverId);
  if (again) return again;
  if (!list.length) return null;
  const scenes = list.map((r) => loadScene(r.id, r.data));
  const room = { active: scenes.some((x) => x.id === row.data.active) ? row.data.active : scenes[0]!.id, scenes, settings: loadSettings(row.data) };
  rooms.set(serverId, room);
  return room;
}

/** Cópia da mesa para mexer: só as cenas tocadas são copiadas e gravadas. */
class Draft {
  readonly touched = new Set<string>();
  readonly added = new Set<string>();
  readonly removed = new Set<string>();
  constructor(readonly room: Room) {}
  scene(sceneId: string): Scene {
    const i = this.room.scenes.findIndex((x) => x.id === sceneId);
    if (i < 0) throw new HttpError(404, 'Essa cena não existe mais.');
    if (!this.touched.has(sceneId)) {
      this.room.scenes[i] = structuredClone(this.room.scenes[i]!);
      this.touched.add(sceneId);
    }
    return this.room.scenes[i]!;
  }
  add(scene: Scene) {
    this.room.scenes.push(scene);
    this.touched.add(scene.id);
    this.added.add(scene.id);
  }
  remove(sceneId: string) {
    this.room.scenes = this.room.scenes.filter((x) => x.id !== sceneId);
    this.touched.delete(sceneId);
    this.removed.add(sceneId);
  }
}

/**
 * Muda a mesa: `change` mexe numa cópia, que só passa a valer depois de gravada. Uma mudança por vez em
 * cada mesa, para duas pessoas mexendo juntas não apagarem o que a outra fez.
 */
function mutate<T>(serverId: string, change: (draft: Draft, t: Queries) => Promise<T> | T): Promise<T> {
  const run = async () => {
    const current = await getRoom(serverId);
    if (!current) throw new HttpError(404, 'Este servidor não tem mesa.');
    const draft = new Draft({ ...current, scenes: [...current.scenes], settings: structuredClone(current.settings) });
    const result = await tx(async (t) => {
      const now = Date.now();
      const out = await change(draft, t);
      const data = JSON.stringify({ active: draft.room.active, ...draft.room.settings });
      const n = await t.run('UPDATE table_rooms SET data = $2::jsonb, updated_at = $3 WHERE server_id = $1', serverId, data, now);
      if (!n) throw new HttpError(404, 'Este servidor não tem mesa.');
      for (const sceneId of draft.touched) {
        const scene = draft.room.scenes.find((x) => x.id === sceneId)!;
        if (draft.added.has(sceneId)) await insertScene(t, serverId, scene, now);
        else await t.run('UPDATE table_scenes SET data = $2::jsonb WHERE id = $1', sceneId, JSON.stringify(scene));
      }
      for (const sceneId of draft.removed) await t.run('DELETE FROM table_scenes WHERE id = $1', sceneId);
      return out;
    });
    rooms.set(serverId, draft.room);
    await broadcast(serverId);
    return result;
  };
  const job = (queues.get(serverId) ?? Promise.resolve()).then(run, run);
  const tail = job.catch(() => undefined);
  queues.set(serverId, tail);
  void tail.then(() => queues.get(serverId) === tail && queues.delete(serverId));
  return job;
}

const sceneMedia = (scene: Pick<Scene, 'map' | 'tokens'>) => [scene.map.imageId, ...scene.tokens.map((x) => x.imageId)];

/** Imagens da mesa, para apagar junto com o servidor. */
export async function tableMedia(t: Queries, serverId: string): Promise<string[]> {
  const scenes = await t.all<{ data: Scene }>('SELECT data FROM table_scenes WHERE server_id = $1', serverId);
  const notes = await t.all<{ image_id: string | null }>('SELECT image_id FROM table_notes WHERE server_id = $1', serverId);
  return [...scenes.flatMap((r) => sceneMedia(r.data)), ...notes.map((n) => n.image_id)].filter((x): x is string => !!x);
}

export function forgetTable(serverId: string) {
  rooms.delete(serverId);
  closeOverlays(serverId);
}

// --- Quem pode ---------------------------------------------------------------------

const isGm = (access: Access | null) => has(access, Perm.MANAGE_SERVER);

async function player(serverId: string, userId: string): Promise<{ access: Access; gm: boolean }> {
  const access = await getAccess(serverId, userId);
  if (!access) throw new HttpError(404, 'Servidor não encontrado.');
  if (!has(access, Perm.SEND_MESSAGES)) throw new HttpError(403, 'Você não pode mexer na mesa agora.');
  return { access, gm: isGm(access) };
}

export async function requireGm(serverId: string, userId: string) {
  if (!(await player(serverId, userId)).gm) throw new HttpError(403, 'Só o mestre pode fazer isso.');
}

const tokenOf = (scene: Scene, id: string) => {
  const token = scene.tokens.find((t) => t.id === id);
  if (!token) throw new HttpError(404, 'Essa fichinha não existe mais.');
  return token;
};

// --- Quem está com a mesa aberta ------------------------------------------------------

interface Seat {
  socket: Socket;
  userId: string;
  gm: boolean;
  /** cena que o mestre está preparando; null = a que está aberta para todos */
  sceneId: string | null;
  /** quando o papel (mestre ou jogador) foi conferido */
  checkedAt: number;
  /** fichinha por quem o mestre está falando */
  mask: string | null;
}
const seats = new Map<string, Map<string, Seat>>();
const socketTable = new Map<string, string>();
const ROLE_TTL_MS = 10_000;

const inServer = (socket: Socket, serverId: string) => socket.rooms.has(`server:${serverId}`);

/** Lugares ainda válidos, com o papel conferido (cargos mudam no meio da sessão). */
async function seated(serverId: string): Promise<Seat[]> {
  const list = [...(seats.get(serverId)?.values() ?? [])].filter((s) => inServer(s.socket, serverId));
  await Promise.all(
    list.map(async (s) => {
      if (Date.now() - s.checkedAt < ROLE_TTL_MS) return;
      s.gm = isGm(await getAccess(serverId, s.userId));
      s.checkedAt = Date.now();
    }),
  );
  return list;
}

/** A cena que esta pessoa está vendo: jogadores, sempre a aberta. */
const sceneAt = (room: Room, s: Pick<Seat, 'gm' | 'sceneId'>): Scene =>
  (s.gm && room.scenes.find((x) => x.id === s.sceneId)) || openScene(room);

const openScene = (room: Room) => room.scenes.find((x) => x.id === room.active)!;

/** Quem está falando por qual fichinha: mestre -> fichinha da cena aberta. */
function masksOf(serverId: string, room: Room): Map<string, TableToken> {
  const out = new Map<string, TableToken>();
  for (const s of seats.get(serverId)?.values() ?? []) {
    const token = s.gm && s.mask && openScene(room).tokens.find((t) => t.id === s.mask);
    // A fichinha saiu da cena: o mestre volta a falar como ele mesmo.
    if (token) out.set(s.userId, token);
    else s.mask = null;
  }
  return out;
}

function stateFor(serverId: string, room: Room, s: Pick<Seat, 'gm' | 'sceneId' | 'userId'>) {
  const { overlay, ...settings } = room.settings;
  const masks = [...masksOf(serverId, room)].filter(([, token]) => s.gm || seenByPlayers(openScene(room), token));
  return {
    gm: s.gm,
    state: viewFor(sceneAt(room, s), s, mediaUrl),
    active: room.active,
    scenes: s.gm ? room.scenes.map(({ id: sceneId, name }) => ({ id: sceneId, name })) : [],
    settings: s.gm ? { ...settings, overlay } : settings,
    masks: Object.fromEntries(masks.map(([who, { id, name, voice }]) => [who, { id, name, ...(s.gm ? { voice: voice ?? null } : {}) }])),
  };
}

async function broadcast(serverId: string) {
  const list = await seated(serverId);
  const room = rooms.get(serverId);
  if (!room) return;
  if (overlayOpen(serverId)) pushOverlay(serverId, overlayView(room, mediaUrl));
  sendHearing(serverId, room);
  // A mesma pessoa em duas telas (ou dois mestres na mesma cena) recebe a mesma coisa: calcula uma vez.
  const made = new Map<string, ReturnType<typeof stateFor>>();
  for (const s of list) {
    const key = s.gm ? `gm:${sceneAt(room, s).id}` : s.userId;
    if (!made.has(key)) made.set(key, stateFor(serverId, room, s));
    s.socket.emit('table:state', { serverId, ...made.get(key)! });
  }
}

function people(serverId: string) {
  return [...new Set([...(seats.get(serverId)?.values() ?? [])].map((s) => s.userId))];
}
function announcePeople(serverId: string) {
  const list = people(serverId);
  for (const s of seats.get(serverId)?.values() ?? []) s.socket.emit('table:people', { serverId, people: list });
}

function leave(socketId: string) {
  const serverId = socketTable.get(socketId);
  if (!serverId) return;
  socketTable.delete(socketId);
  const list = seats.get(serverId);
  const masked = !!list?.get(socketId)?.mask;
  list?.delete(socketId);
  if (list && !list.size) seats.delete(serverId);
  announcePeople(serverId);
  if (masked) void broadcast(serverId).catch((err) => console.error('[mesa] saída', err));
}

// --- Voz por distância -------------------------------------------------------------------

interface InVoice {
  socket: Socket;
  userId: string;
  channelId: string;
}
let voiceOf: (serverId: string) => InVoice[] = () => [];
/** realtime.ts diz quem está em cada canal de voz. */
export function linkTableVoice(list: typeof voiceOf) {
  voiceOf = list;
}
/** socket -> o que foi mandado por último, para não repetir a cada mudança da mesa */
const heard = new Map<string, string>();

/**
 * Diz a cada pessoa na voz com que volume ela ouve as outras do mesmo canal, e quem recebe o microfone dela.
 * Vale mesmo com a tela da mesa fechada.
 */
function sendHearing(serverId: string, room: Room) {
  const list = voiceOf(serverId);
  if (!list.length) return;
  const rule = room.settings.voice;
  const scene = openScene(room);
  const walls = rule.on ? soundWalls(scene, rule) : [];
  const masks = masksOf(serverId, room);
  const own = (userId: string) => scene.tokens.filter((t) => t.ownerId === userId);
  const mouth = (userId: string) => (masks.has(userId) ? [masks.get(userId)!] : own(userId));
  for (const me of list) {
    if (!rule.on && !heard.has(me.socket.id)) continue;
    const others = [...new Set(list.filter((x) => x.channelId === me.channelId && x.userId !== me.userId).map((x) => x.userId))];
    const gains = rule.on ? Object.fromEntries(others.map((x) => [x, voiceGain(rule, walls, mouth(x), own(me.userId))])) : null;
    const audience = rule.on ? others.filter((x) => voiceGain(rule, walls, mouth(me.userId), own(x)) > 0) : null;
    const json = JSON.stringify([me.channelId, gains, audience]);
    if (heard.get(me.socket.id) === json) continue;
    if (rule.on) heard.set(me.socket.id, json);
    else heard.delete(me.socket.id);
    me.socket.emit('table:hear', { serverId, channelId: me.channelId, gains, audience });
  }
}

/** Alguém entrou num canal de voz deste servidor. */
export async function tableVoiceJoined(serverId: string, socketId: string) {
  heard.delete(socketId);
  const room = await getRoom(serverId);
  if (room?.settings.voice.on) sendHearing(serverId, room);
}

// --- Chat e dados ------------------------------------------------------------------

interface LogRow {
  id: string;
  user_id: string | null;
  at: number;
  text: string | null;
  roll: Roll | null;
  secret: boolean;
}
/** O resultado secreto só vai para o mestre; os outros sabem apenas que ele rolou. */
const logView = (r: LogRow, gm: boolean) => ({
  id: r.id,
  userId: r.user_id,
  at: Number(r.at),
  secret: r.secret,
  text: r.secret && !gm ? null : r.text,
  roll: r.secret && !gm ? null : r.roll,
});

async function addLog(serverId: string, userId: string, entry: { text?: string; roll?: Roll; secret?: boolean }) {
  const row: LogRow = { id: newId(), user_id: userId, at: Date.now(), text: entry.text ?? null, roll: entry.roll ?? null, secret: !!entry.secret };
  await q.run(
    'INSERT INTO table_log (id, server_id, user_id, at, text, roll, secret) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)',
    row.id,
    serverId,
    userId,
    row.at,
    row.text,
    row.roll ? JSON.stringify(row.roll) : null,
    row.secret,
  );
  // Guarda só o fim da conversa; a limpeza não precisa rodar a cada linha.
  if (Math.random() < 0.05) {
    await q.run(
      'DELETE FROM table_log WHERE server_id = $1 AND id NOT IN (SELECT id FROM table_log WHERE server_id = $1 ORDER BY at DESC, id DESC LIMIT $2)',
      serverId,
      LOG_KEEP,
    );
  }
  for (const s of await seated(serverId)) s.socket.emit('table:log', { serverId, entry: logView(row, s.gm) });
  if (row.roll && !row.secret && overlayOpen(serverId) && rooms.get(serverId)?.settings.overlay.dice) {
    pushOverlayRoll(serverId, { id: row.id, name: await nameIn(serverId, userId), roll: row.roll });
  }
}
async function nameIn(serverId: string, userId: string) {
  const row = await q.one<{ name: string }>(
    'SELECT COALESCE(m.nickname, u.display_name) AS name FROM users u LEFT JOIN members m ON m.user_id = u.id AND m.server_id = $1 WHERE u.id = $2',
    serverId,
    userId,
  );
  return row?.name ?? '';
}

async function readLog(serverId: string, gm: boolean) {
  const rows = await q.all<LogRow>(
    'SELECT id, user_id, at, text, roll, secret FROM table_log WHERE server_id = $1 ORDER BY at DESC, id DESC LIMIT $2',
    serverId,
    LOG_SEND,
  );
  return rows.reverse().map((r) => logView(r, gm));
}

// --- Imagens (pedidos HTTP em routes/table.ts) -------------------------------------------

const cells = z.coerce.number().min(4, 'O mapa precisa ter pelo menos 4 quadrados').max(MAX_CELLS, `O mapa pode ter no máximo ${MAX_CELLS} quadrados`);
export const mapSizeSchema = z.object({ w: cells, h: cells });

export function setMapImage(serverId: string, sceneId: string, body: unknown, size: z.infer<typeof mapSizeSchema>) {
  return mutate(serverId, async (draft, t) => {
    const scene = draft.scene(sceneId);
    const old = scene.map.imageId;
    // Sem dono: o mapa continua na mesa mesmo que a conta de quem enviou seja excluída.
    scene.map = { ...scene.map, imageId: await storeImage(t, body, null), ...size };
    newGround(scene);
    await deleteMedia(t, old);
  });
}

/** O chão mudou: as paredes e a névoa do mapa antigo não valem mais. */
function newGround(scene: Scene) {
  scene.walls = [];
  scene.doors = [];
  scene.lamps = [];
  scene.fog.cells = '';
  refit(scene);
  explore(scene);
}

export function setTokenImage(serverId: string, tokenId: string, body: unknown) {
  return mutate(serverId, async (draft, t) => {
    const home = draft.room.scenes.find((x) => x.tokens.some((k) => k.id === tokenId));
    if (!home) throw new HttpError(404, 'Essa fichinha não existe mais.');
    const token = tokenOf(draft.scene(home.id), tokenId);
    const old = token.imageId;
    token.imageId = body === null ? null : await storeImage(t, body, null);
    await deleteMedia(t, old);
  });
}

// --- Pedidos do app ------------------------------------------------------------------

const id = z.string().min(1).max(64);
const coord = z.number().finite().min(-MAX_CELLS).max(MAX_CELLS * 2);
const cell = z.number().int().min(0).max(MAX_CELLS);
const opSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('move'), id, x: coord, y: coord }),
  z.object({ op: z.literal('hp'), id, delta: z.number().int().min(-9999).max(9999) }),
  z.object({ op: z.literal('create'), token: tokenFields, sd: sdFields.optional(), x: coord, y: coord }),
  z.object({ op: z.literal('update'), id, token: tokenFields }),
  z.object({ op: z.literal('hide'), id, hidden: z.boolean() }),
  z.object({ op: z.literal('remove'), id }),
  z.object({ op: z.literal('sheet'), id, sheet: sheetFields.nullable() }),
  z.object({ op: z.literal('initiative') }),
  z.object({ op: z.literal('init'), id, value: z.number().int().min(-99).max(999).nullable() }),
  z.object({ op: z.literal('next') }),
  z.object({ op: z.literal('end') }),
  z.object({ op: z.literal('grid'), opacity: z.number().min(0).max(1), snap: z.boolean(), meters: z.number().min(0.1).max(1000) }),
  z.object({ op: z.literal('size'), w: cells, h: cells }),
  z.object({ op: z.literal('preset'), preset: z.enum(TABLE_PRESETS) }),
  // Névoa
  z.object({ op: z.literal('fog'), on: z.boolean(), radius: z.number().int().min(0).max(20) }),
  z.object({ op: z.literal('paint'), show: z.boolean(), cells: z.array(cell).max(4000) }),
  z.object({ op: z.literal('area'), show: z.boolean(), x: cell, y: cell, w: cell, h: cell }),
  z.object({ op: z.literal('fogAll'), show: z.boolean() }),
  z.object({ op: z.literal('door'), index: z.number().int().min(0).max(1000), open: z.boolean() }),
  // Paredes, portas e luzes de um mapa importado (.dd2vtt)
  z.object({
    op: z.literal('walls'),
    walls: z.array(coord).max(12_000, 'Esse mapa tem paredes demais'),
    doors: z.array(z.object({ x1: coord, y1: coord, x2: coord, y2: coord, open: z.boolean() })).max(300, 'Esse mapa tem portas demais'),
    lamps: z.array(z.tuple([coord, coord, z.number().min(0).max(100), z.string().regex(/^\d{1,3},\d{1,3},\d{1,3}$/)])).max(150),
  }),
  // Cenas
  z.object({ op: z.literal('sceneNew'), name: z.string().trim().min(1, 'Dê um nome à cena').max(40), preset: z.enum(TABLE_PRESETS) }),
  z.object({
    op: z.literal('sceneSet'),
    name: z.string().trim().min(1, 'Dê um nome à cena').max(40).optional(),
    light: z.enum(SCENE_LIGHTS).optional(),
    weather: z.enum(SCENE_WEATHERS).optional(),
    /** link do YouTube; '' tira a música */
    music: z.string().trim().max(300).optional(),
  }),
  z.object({ op: z.literal('sceneDel'), id }),
  /** abre a cena para todos e leva as fichinhas dos jogadores para perto de x, y */
  z.object({ op: z.literal('go'), id, x: coord, y: coord }),
  // A mesa inteira
  z.object({ op: z.literal('hearing'), on: z.boolean(), reach: z.number().int().min(3).max(40), walls: z.boolean() }),
  z.object({ op: z.literal('voice'), id, voice: z.enum(TOKEN_VOICES).nullable() }),
  z.object({ op: z.literal('system'), system: z.enum(TABLE_SYSTEMS) }),
  z.object({ op: z.literal('overlay'), party: z.boolean(), dice: z.boolean(), turns: z.boolean() }),
  /** on: cria um link novo (o antigo para de valer); off: desliga */
  z.object({ op: z.literal('overlayKey'), on: z.boolean() }),
  // Sombras do Deserto
  z.object({ op: z.literal('sd'), id, sd: sdFields.nullable() }),
  z.object({ op: z.literal('hit'), id, amount: z.number().int().min(1).max(999) }),
  z.object({ op: z.literal('layer'), id, layer: z.enum(['armor', 'breath']), delta: z.number().int().min(-99).max(99) }),
  z.object({ op: z.literal('burden'), id, index: z.number().int().min(0).max(BURDENS.length - 1), on: z.boolean() }),
  z.object({ op: z.literal('desafio'), id, eyes: z.number().int().min(1).max(MAX_EYES), echo: z.boolean() }),
  z.object({ op: z.literal('eyes'), value: z.number().int().min(0).max(MAX_EYES) }),
  z.object({ op: z.literal('recover'), rest: z.boolean() }),
  z.object({ op: z.literal('sides'), side: z.enum(['jogadores', 'mestre']) }),
  z.object({ op: z.literal('acted'), id, done: z.boolean() }),
]);
type Op = z.infer<typeof opSchema>;
/** O que um jogador pode pedir (sempre só com a própria fichinha). */
const PLAYER_OPS = new Set<Op['op']>(['move', 'hp', 'next', 'sheet', 'sd', 'hit', 'layer', 'burden', 'desafio', 'acted']);

async function checkOwner(serverId: string, ownerId: string | null) {
  if (ownerId && !(await q.one('SELECT 1 FROM members WHERE server_id = $1 AND user_id = $2', serverId, ownerId))) {
    throw new HttpError(400, 'Essa pessoa não está no servidor.');
  }
}

/** Link da música da cena, ou null para tirar. */
function sceneMusic(link: string): Scene['music'] {
  if (!link) return null;
  const found = parseMusicLink(link);
  if (found.kind === 'youtube') return { videoId: found.videoId, start: found.start };
  throw new HttpError(400, found.kind === 'spotify' ? 'Na cena só dá para usar link do YouTube.' : 'Cole o link de um vídeo do YouTube.');
}

/** A fichinha, se esta pessoa pode mexer nela. Escondida, responde como se não existisse. */
function mineOf(scene: Scene, tokenId: string, userId: string, gm: boolean): TableToken {
  const token = tokenOf(scene, tokenId);
  if (!gm && !seenByPlayers(scene, token)) throw new HttpError(404, 'Essa fichinha não existe mais.');
  if (!gm && token.ownerId !== userId) throw new HttpError(403, 'Essa fichinha não é sua.');
  return token;
}

async function apply(serverId: string, userId: string, sceneId: string | undefined, op: Op) {
  const { gm } = await player(serverId, userId);
  if (!gm && !PLAYER_OPS.has(op.op)) throw new HttpError(403, 'Só o mestre pode fazer isso.');
  if (op.op === 'create' || op.op === 'update') await checkOwner(serverId, op.token.ownerId);
  if (op.op === 'sheet') {
    const bad = op.sheet?.fields.find((f) => f.roll && !rollField(f));
    if (bad) throw new HttpError(400, `Não entendi os dados de "${bad.name}". Escreva como 1d20+valor.`);
  }

  let note: string | null = null;
  const done = await mutate(serverId, async (draft, t) => {
    const { room } = draft;
    const { settings } = room;
    switch (op.op) {
      case 'hearing':
        settings.voice = { on: op.on, reach: op.reach, walls: op.walls };
        return;
      case 'system':
        settings.system = op.system;
        return;
      case 'eyes':
        settings.eyes = op.value;
        return;
      case 'overlay':
        Object.assign(settings.overlay, { party: op.party, dice: op.dice, turns: op.turns });
        return;
      case 'overlayKey':
        settings.overlay.key = op.on ? randomBytes(18).toString('base64url') : null;
        return;
      case 'sceneNew': {
        if (room.scenes.length >= MAX_SCENES) throw new HttpError(400, `A mesa pode ter no máximo ${MAX_SCENES} cenas.`);
        const made = defaultScene(newId(), op.name, op.preset);
        draft.add(made);
        return { id: made.id };
      }
      case 'sceneDel': {
        if (op.id === room.active) throw new HttpError(400, 'Os jogadores estão nesta cena. Leve todos para outra antes de excluir.');
        const gone = draft.scene(op.id);
        draft.remove(op.id);
        for (const image of sceneMedia(gone)) await deleteMedia(t, image);
        return;
      }
      case 'go': {
        if (op.id === room.active) return;
        const from = draft.scene(room.active);
        const to = draft.scene(op.id);
        const party = from.tokens.filter((x) => x.ownerId);
        if (to.tokens.length + party.length > MAX_TOKENS) throw new HttpError(400, `A cena pode ter no máximo ${MAX_TOKENS} fichinhas.`);
        from.tokens = from.tokens.filter((x) => !x.ownerId);
        // O combate não atravessa a porta: quem ficou para trás sai da ordem.
        from.turn = null;
        from.sides = null;
        for (const x of from.tokens) x.init = null;
        arrive(to, party, op.x, op.y);
        explore(to);
        room.active = op.id;
        return;
      }
    }

    if (!gm && sceneId && sceneId !== room.active) throw new HttpError(409, 'O mestre mudou de cena.');
    const scene = draft.scene((gm && sceneId) || room.active);
    const mine = (tokenId: string) => mineOf(scene, tokenId, userId, gm);
    const withSd = (tokenId: string) => {
      const token = mine(tokenId);
      if (!token.sd) throw new HttpError(400, 'Essa fichinha ainda não tem ficha do Sombras do Deserto.');
      return { token, sd: token.sd };
    };
    const change = async () => {
      switch (op.op) {
        case 'move': {
          const token = mine(op.id);
          Object.assign(token, place(scene, token.size, op.x, op.y));
          explore(scene, token);
          return;
        }
        case 'hp': {
          const token = mine(op.id);
          token.hp = clamp(token.hp + op.delta, 0, token.maxHp);
          return;
        }
        case 'sheet':
          mine(op.id).sheet = op.sheet;
          return;
        case 'create': {
          if (scene.tokens.length >= MAX_TOKENS) throw new HttpError(400, `A cena pode ter no máximo ${MAX_TOKENS} fichinhas.`);
          const f = { ...op.token, hp: Math.min(op.token.hp, op.token.maxHp) };
          const token: TableToken = { ...f, id: newId(), imageId: null, init: null, ...place(scene, f.size, op.x, op.y) };
          if (op.sd) fixHero(token, (token.sd = op.sd));
          scene.tokens.push(token);
          explore(scene, token);
          return { id: token.id };
        }
        case 'update': {
          const token = tokenOf(scene, op.id);
          Object.assign(token, op.token, { hp: Math.min(op.token.hp, op.token.maxHp) });
          if (token.sd) fixHero(token, token.sd);
          Object.assign(token, place(scene, token.size, token.x, token.y));
          explore(scene, token);
          return;
        }
        case 'hide':
          tokenOf(scene, op.id).hidden = op.hidden;
          return;
        case 'remove': {
          const token = tokenOf(scene, op.id);
          if (scene.turn?.tokenId === token.id) {
            const next = nextTurn(scene);
            scene.turn = next && next.tokenId !== token.id ? next : null;
          }
          scene.tokens = scene.tokens.filter((x) => x !== token);
          await deleteMedia(t, token.imageId);
          return;
        }
        case 'initiative': {
          if (!scene.tokens.length) throw new HttpError(400, 'Crie uma fichinha primeiro.');
          // Coisas sem vida (portas, baús) não entram na ordem.
          for (const token of scene.tokens) token.init = token.maxHp > 0 ? rollDice('1d20')!.total + token.bonus : null;
          const first = turnOrder(scene.tokens).find((x) => x.hp > 0);
          scene.turn = first ? { round: 1, tokenId: first.id } : null;
          scene.sides = null;
          return;
        }
        case 'init': {
          const token = tokenOf(scene, op.id);
          if (op.value === null && scene.turn?.tokenId === token.id) scene.turn = nextTurn(scene);
          token.init = op.value;
          if (scene.turn && !turnOrder(scene.tokens).some((x) => x.id === scene.turn!.tokenId)) scene.turn = null;
          return;
        }
        case 'next': {
          const current = scene.tokens.find((x) => x.id === scene.turn?.tokenId);
          if (!gm && current?.ownerId !== userId) throw new HttpError(403, 'Não é a sua vez.');
          scene.turn = nextTurn(scene);
          return;
        }
        case 'end':
          scene.turn = null;
          scene.sides = null;
          for (const token of scene.tokens) token.init = null;
          return;
        case 'grid':
          scene.grid = { opacity: op.opacity, snap: op.snap, meters: op.meters };
          return;
        case 'size':
          resizeMap(scene, op.w, op.h);
          return;
        case 'preset': {
          const old = scene.map.imageId;
          const { w, h } = defaultScene('', '', op.preset).map;
          scene.map = { preset: op.preset, imageId: null, w, h };
          newGround(scene);
          await deleteMedia(t, old);
          return;
        }
        case 'fog':
          scene.fog.on = op.on;
          scene.fog.radius = op.radius;
          explore(scene);
          return;
        case 'paint': {
          const list: [number, number][] = [];
          for (let i = 0; i + 1 < op.cells.length; i += 2) list.push([op.cells[i]!, op.cells[i + 1]!]);
          paintFog(scene, list, op.show);
          return;
        }
        case 'area':
          paintFog(scene, rect(op.x, op.y, op.w, op.h), op.show);
          return;
        case 'fogAll':
          scene.fog.cells = '';
          if (op.show) paintFog(scene, rect(0, 0, MAX_CELLS, MAX_CELLS), true);
          else explore(scene);
          return;
        case 'door': {
          const door = scene.doors[op.index];
          if (!door) throw new HttpError(404, 'Essa porta não existe mais.');
          door.open = op.open;
          if (op.open) explore(scene);
          return;
        }
        case 'walls':
          if (op.walls.length % 4) throw new HttpError(400, 'Paredes inválidas.');
          scene.walls = op.walls;
          scene.doors = op.doors;
          scene.lamps = op.lamps;
          // O mapa acabou de chegar: o que apareceu antes de existir parede não conta.
          scene.fog.cells = '';
          explore(scene);
          return;
        case 'sceneSet':
          if (op.name !== undefined) scene.name = op.name;
          if (op.light !== undefined) scene.light = op.light;
          if (op.weather !== undefined) scene.weather = op.weather;
          if (op.music !== undefined) scene.music = sceneMusic(op.music);
          return;
        case 'voice':
          tokenOf(scene, op.id).voice = op.voice;
          return;
        case 'sd': {
          const token = mine(op.id);
          if (!gm && op.sd?.kind !== 'heroi') throw new HttpError(403, 'Só o mestre pode fazer isso.');
          token.sd = op.sd;
          if (op.sd) fixHero(token, op.sd);
          return;
        }
        case 'hit':
          hit(mine(op.id), op.amount);
          return;
        case 'layer': {
          const { sd } = withSd(op.id);
          if (op.layer === 'armor') sd.armor = clamp(sd.armor + op.delta, 0, sd.maxArmor);
          else sd.breath = clamp(sd.breath + op.delta, 0, sd.maxBreath);
          return;
        }
        case 'burden':
          withSd(op.id).sd.burdens[op.index] = op.on;
          return;
        case 'desafio': {
          const { token, sd } = withSd(op.id);
          if (sd.kind !== 'heroi') throw new HttpError(400, 'Só personagens desafiam o destino.');
          const before = settings.eyes;
          settings.eyes = Math.min(MAX_EYES, before + op.eyes);
          if (op.echo) sd.shadow = true;
          const what = op.echo ? 'ouviu os Ecos e recuperou o Dado das Sombras' : 'fez um Desafio ao Destino';
          note = `${token.name} ${what}. ${before === MAX_EYES ? 'Os Olhos já estão no máximo: o Mestre ganha um Sussurro.' : `Olhos de Teracek: ${before} → ${settings.eyes}.`}`;
          return;
        }
        case 'recover':
          for (const token of scene.tokens) recover(token, op.rest);
          note = op.rest ? 'O grupo descansou.' : 'Fim da Cena: Armadura e Fôlego cheios.';
          return;
        case 'sides':
          scene.turn = null;
          for (const token of scene.tokens) token.init = null;
          startSides(scene, op.side);
          return;
        case 'acted': {
          const token = mine(op.id);
          if (!gm && (!op.done || scene.sides?.side !== 'jogadores')) throw new HttpError(403, 'Agora não é a vez dos jogadores.');
          setActed(scene, token, op.done);
          return;
        }
      }
    };
    const made = await change();
    // Quem caiu, saiu ou foi embora não pode travar a vez do lado dele.
    settleSides(scene);
    return made;
  });
  if (op.op === 'overlayKey') closeOverlays(serverId);
  if (note) await addLog(serverId, userId, { text: note });
  return done;
}

/** Abre o overlay da live para quem tem o link certo. */
export async function openOverlay(serverId: string, key: string, res: Response) {
  const room = await getRoom(serverId);
  const good = room?.settings.overlay.key;
  const same = !!good && good.length === key.length && timingSafeEqual(Buffer.from(good), Buffer.from(key));
  if (!room || !same) throw new HttpError(404, 'Este link não vale mais. Peça um novo ao mestre.');
  if (!addOverlay(serverId, res, overlayView(room, mediaUrl))) throw new HttpError(429, 'Este overlay já está aberto em muitos lugares.');
}

// --- Notas do mestre ---------------------------------------------------------------------

/** Quem recebeu a nota: ninguém, a mesa toda ou algumas pessoas. */
type Shared = 'none' | 'all' | string[];
interface NoteRow {
  id: string;
  title: string;
  body: string;
  image_id: string | null;
  shared: Shared;
}
const NOTE = 'id, title, body, image_id, shared';
const gotNote = (n: NoteRow, userId: string) => n.shared === 'all' || (Array.isArray(n.shared) && n.shared.includes(userId));
/** O jogador não fica sabendo quem mais recebeu. */
const noteView = (n: NoteRow, gm: boolean) => ({ id: n.id, title: n.title, body: n.body, imageUrl: mediaUrl(n.image_id), ...(gm ? { shared: n.shared } : {}) });

async function readNotes(serverId: string, userId: string, gm: boolean) {
  const rows = await q.all<NoteRow>(`SELECT ${NOTE} FROM table_notes WHERE server_id = $1 ORDER BY created_at, id`, serverId);
  return rows.filter((n) => gm || gotNote(n, userId)).map((n) => noteView(n, gm));
}

async function noteOf(t: Queries, serverId: string, noteId: string): Promise<NoteRow> {
  const row = await t.one<NoteRow>(`SELECT ${NOTE} FROM table_notes WHERE server_id = $1 AND id = $2 FOR UPDATE`, serverId, noteId);
  if (!row) throw new HttpError(404, 'Essa nota não existe mais.');
  return row;
}

/** Manda a nota a quem pode ver e tira de quem não pode mais. `before`: quem já tinha, para não avisar de novo. */
async function sendNote(serverId: string, note: NoteRow, before: NoteRow | null) {
  for (const s of await seated(serverId)) {
    if (s.gm || gotNote(note, s.userId)) {
      const fresh = !s.gm && !(before && gotNote(before, s.userId));
      s.socket.emit('table:note', { serverId, note: noteView(note, s.gm), fresh });
    } else if (before && gotNote(before, s.userId)) s.socket.emit('table:note-gone', { serverId, id: note.id });
  }
}

async function saveNote(serverId: string, noteId: string | undefined, title: string, body: string) {
  const note = await tx(async (t) => {
    if (noteId) {
      const old = await noteOf(t, serverId, noteId);
      await t.run('UPDATE table_notes SET title = $2, body = $3 WHERE id = $1', noteId, title, body);
      return { ...old, title, body };
    }
    const row = await t.one<{ n: string }>('SELECT count(*) AS n FROM table_notes WHERE server_id = $1', serverId);
    if (Number(row?.n) >= MAX_NOTES) throw new HttpError(400, `A mesa pode ter no máximo ${MAX_NOTES} notas.`);
    const made: NoteRow = { id: newId(), title, body, image_id: null, shared: 'none' };
    await t.run('INSERT INTO table_notes (id, server_id, title, body, created_at) VALUES ($1, $2, $3, $4, $5)', made.id, serverId, title, body, Date.now());
    return made;
  });
  await sendNote(serverId, note, note);
  return { id: note.id };
}

async function shareNote(serverId: string, noteId: string, to: Shared) {
  const shared = Array.isArray(to) && !to.length ? 'none' : to;
  const old = await tx(async (t) => {
    const row = await noteOf(t, serverId, noteId);
    await t.run('UPDATE table_notes SET shared = $2::jsonb WHERE id = $1', noteId, JSON.stringify(shared));
    return row;
  });
  await sendNote(serverId, { ...old, shared }, old);
}

async function deleteNote(serverId: string, noteId: string) {
  await tx(async (t) => {
    const row = await noteOf(t, serverId, noteId);
    await t.run('DELETE FROM table_notes WHERE id = $1', noteId);
    await deleteMedia(t, row.image_id);
  });
  for (const s of await seated(serverId)) s.socket.emit('table:note-gone', { serverId, id: noteId });
}

export async function setNoteImage(serverId: string, noteId: string, body: unknown) {
  const note = await tx(async (t) => {
    const row = await noteOf(t, serverId, noteId);
    const imageId = body === null ? null : await storeImage(t, body, null);
    await t.run('UPDATE table_notes SET image_id = $2 WHERE id = $1', noteId, imageId);
    await deleteMedia(t, row.image_id);
    return { ...row, image_id: imageId };
  });
  await sendNote(serverId, note, note);
}

// --- Socket --------------------------------------------------------------------------------

/** No máximo `max` por pessoa a cada `ms` (em memória). */
function limit(max: number, ms: number) {
  const hits = new Map<string, number[]>();
  return (key: string) => {
    const now = Date.now();
    const recent = (hits.get(key) ?? []).filter((t) => now - t < ms);
    if (hits.size > 5000) hits.clear();
    hits.set(key, recent);
    if (recent.length >= max) return false;
    recent.push(now);
    return true;
  };
}
const opLimit = limit(40, 5000);
const logLimit = limit(10, 5000);
const pingLimit = limit(6, 5000);

const sayAs = z.object({ serverId: id, text: z.string().trim().min(1).max(500) });
const rollAs = z.object({ serverId: id, formula: z.string().min(1).max(80), secret: z.boolean().default(false) });
const at = z.object({ serverId: id, x: coord, y: coord });

type Reply = (res: unknown) => void;

/** Eventos da mesa no socket de uma pessoa (chamado em realtime.ts para cada conexão). */
export function registerTableHandlers(socket: Socket, userId: string) {
  /** Lê o pedido, confere que a mesa está aberta nesta aba e responde com o erro, se houver. */
  const on = <S extends z.ZodType<{ serverId: string }>>(event: string, schema: S, fn: (p: z.output<S>) => Promise<unknown>) => {
    socket.on(event, (payload: unknown, ack: unknown) => {
      const reply: Reply = typeof ack === 'function' ? (ack as Reply) : () => {};
      void (async () => {
        const parsed = schema.safeParse(payload);
        if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Pedido inválido.');
        const { serverId } = parsed.data;
        if (socketTable.get(socket.id) !== serverId || !inServer(socket, serverId)) throw new HttpError(400, 'Abra a mesa primeiro.');
        reply({ ok: true, ...((await fn(parsed.data)) as object | undefined) });
      })().catch((err) => {
        if (!(err instanceof HttpError)) console.error(`[mesa] ${event}`, err);
        reply({ error: err instanceof HttpError ? err.message : 'Não deu certo. Tente de novo.' });
      });
    });
  };
  const slow = () => new HttpError(429, 'Calma! Espere alguns segundos.');

  socket.on('table:enter', (payload: unknown, ack: unknown) => {
    const reply: Reply = typeof ack === 'function' ? (ack as Reply) : () => {};
    void (async () => {
      const parsed = z.object({ serverId: id }).safeParse(payload);
      await socket.data.roomsReady;
      if (!parsed.success || !inServer(socket, parsed.data.serverId)) return reply({ error: 'Servidor não encontrado.' });
      const { serverId } = parsed.data;
      const gm = isGm(await getAccess(serverId, userId));
      if (!(await getRoom(serverId))) return reply({ error: 'Este servidor não tem mesa.' });
      const [log, notes] = await Promise.all([readLog(serverId, gm), readNotes(serverId, userId, gm)]);
      if (!socket.connected) return;
      if (socketTable.get(socket.id) !== serverId) leave(socket.id);
      let room = seats.get(serverId);
      if (!room) seats.set(serverId, (room = new Map()));
      const seat: Seat = { socket, userId, gm, sceneId: room.get(socket.id)?.sceneId ?? null, checkedAt: Date.now(), mask: room.get(socket.id)?.mask ?? null };
      room.set(socket.id, seat);
      socketTable.set(socket.id, serverId);
      reply({ ...stateFor(serverId, (await getRoom(serverId))!, seat), log, notes, people: people(serverId) });
      announcePeople(serverId);
    })().catch((err) => {
      console.error('[mesa] entrar', err);
      reply({ error: 'Não foi possível abrir a mesa.' });
    });
  });

  socket.on('table:leave', () => leave(socket.id));
  socket.on('disconnect', () => {
    leave(socket.id);
    heard.delete(socket.id);
  });

  on('table:op', z.object({ serverId: id, scene: id.optional(), change: opSchema }), async ({ serverId, scene, change }) => {
    if (!opLimit(userId)) throw slow();
    return apply(serverId, userId, scene, change);
  });

  // O mestre abre outra cena só para ele (preparar) ou volta para a de todos.
  on('table:look', z.object({ serverId: id, scene: id.nullable() }), async ({ serverId, scene }) => {
    const seat = seats.get(serverId)?.get(socket.id);
    const room = await getRoom(serverId);
    if (!seat || !room) throw new HttpError(400, 'Abra a mesa primeiro.');
    if (!(await player(serverId, userId)).gm) throw new HttpError(403, 'Só o mestre pode fazer isso.');
    if (scene && !room.scenes.some((x) => x.id === scene)) throw new HttpError(404, 'Essa cena não existe mais.');
    seat.sceneId = scene === room.active ? null : scene;
    socket.emit('table:state', { serverId, ...stateFor(serverId, room, seat) });
  });

  on('table:check', z.object({ serverId: id, scene: id, id, index: z.number().int().min(0).max(100), name: z.string().max(24), secret: z.boolean() }), async (p) => {
    const { gm } = await player(p.serverId, userId);
    if (!logLimit(userId)) throw slow();
    const room = await getRoom(p.serverId);
    const scene = room?.scenes.find((x) => x.id === (gm ? p.scene : room.active));
    if (!room || !scene) throw new HttpError(404, 'Essa cena não existe mais.');
    const token = mineOf(scene, p.id, userId, gm);
    const field = token.sheet?.fields[p.index];
    const roll = field?.name === p.name && field.roll ? rollField(field) : null;
    if (!field || !roll) throw new HttpError(409, 'A ficha mudou. Tente de novo.');
    // Rolar por quem os jogadores não veem entregaria o nome dele.
    const unseen = scene.id !== room.active || !seenByPlayers(scene, token);
    await addLog(p.serverId, userId, { roll: { ...roll, label: `${field.name} · ${token.name}` }, secret: gm && (p.secret || unseen) });
  });

  // Teste, Aposta ou dano de uma ficha do Sombras do Deserto.
  const tryAs = z.object({
    serverId: id,
    scene: id,
    id,
    kind: z.enum(['teste', 'aposta', 'dano']),
    what: z.enum([...ATTRS, 'ameaca', 'recursos']),
    edge: z.number().int().min(-2).max(2),
    shadow: z.boolean(),
    secret: z.boolean(),
  });
  on('table:try', tryAs, async (p) => {
    const { gm } = await player(p.serverId, userId);
    if (!logLimit(userId)) throw slow();
    const { roll, name, unseen } = await mutate(p.serverId, (draft) => {
      const { room } = draft;
      const scene = draft.scene(gm ? p.scene : room.active);
      const token = mineOf(scene, p.id, userId, gm);
      const { sd } = token;
      const made = sd && tryRoll(sd, p, room.settings.eyes);
      if (!made) throw new HttpError(409, 'A ficha mudou. Tente de novo.');
      if (p.shadow && sd.kind === 'heroi' && p.kind !== 'dano') {
        if (!sd.shadow) throw new HttpError(400, 'O Dado das Sombras já foi usado. Ouça os Ecos para recuperar.');
        sd.shadow = false;
      }
      return { roll: made, name: token.name, unseen: scene.id !== room.active || !seenByPlayers(scene, token) };
    });
    await addLog(p.serverId, userId, { roll: { ...roll, label: `${roll.label} · ${name}` }, secret: gm && (p.secret || unseen) });
  });

  // O mestre fala por uma fichinha (voz e lugar dela) ou volta a falar como ele mesmo.
  on('table:mask', z.object({ serverId: id, id: id.nullable() }), async (p) => {
    const room = await getRoom(p.serverId);
    const seat = seats.get(p.serverId)?.get(socket.id);
    if (!room || !seat) throw new HttpError(400, 'Abra a mesa primeiro.');
    await requireGm(p.serverId, userId);
    if (p.id) tokenOf(openScene(room), p.id);
    // Vale para a pessoa, não para a aba: quem está na voz pode estar em outra.
    for (const s of seats.get(p.serverId)!.values()) if (s.userId === userId) s.mask = null;
    seat.mask = p.id;
    await broadcast(p.serverId);
  });

  const noteId = z.object({ serverId: id, id });
  on('table:note-save', noteId.extend({ id: id.optional(), title: z.string().trim().min(1, 'Dê um título à nota').max(80), body: z.string().max(5000, 'Nota grande demais') }), async (p) => {
    await requireGm(p.serverId, userId);
    if (!opLimit(userId)) throw slow();
    return saveNote(p.serverId, p.id, p.title, p.body);
  });
  on('table:note-share', noteId.extend({ to: z.union([z.enum(['none', 'all']), z.array(id).max(100)]) }), async (p) => {
    await requireGm(p.serverId, userId);
    await shareNote(p.serverId, p.id, p.to);
  });
  on('table:note-delete', noteId, async (p) => {
    await requireGm(p.serverId, userId);
    await deleteNote(p.serverId, p.id);
  });

  on('table:say', sayAs, async ({ serverId, text }) => {
    const { access } = await player(serverId, userId);
    if (!logLimit(userId)) throw slow();
    // O filtro automático do servidor vale aqui também (como se fosse no primeiro canal de texto).
    const first = await q.one<{ id: string }>("SELECT id FROM channels WHERE server_id = $1 AND type = 'text' ORDER BY position LIMIT 1", serverId);
    const channel = first && (await getChannel(first.id));
    if (channel) await checkAutomod(channel, access, userId, text);
    await addLog(serverId, userId, { text });
  });

  on('table:roll', rollAs, async ({ serverId, formula, secret }) => {
    const { gm } = await player(serverId, userId);
    if (!logLimit(userId)) throw slow();
    const roll = rollDice(formula);
    if (!roll) throw new HttpError(400, 'Não entendi os dados. Escreva como 2d6+3.');
    await addLog(serverId, userId, { roll, secret: secret && gm });
  });

  // Fichinha sendo arrastada: os outros veem andar, sem gravar. A posição final vem no 'move'.
  let lastDrag = 0;
  socket.on('table:drag', (payload: unknown) => {
    const p = at.extend({ id }).safeParse(payload);
    if (!p.success || Date.now() - lastDrag < 40) return;
    lastDrag = Date.now();
    const { serverId, id: tokenId, x, y } = p.data;
    const seat = seats.get(serverId)?.get(socket.id);
    const room = rooms.get(serverId);
    if (!seat || !room || !inServer(socket, serverId)) return;
    const scene = sceneAt(room, seat);
    const token = scene.tokens.find((t) => t.id === tokenId);
    if (!token || (!seat.gm && token.ownerId !== userId)) return;
    const open = seenByPlayers(scene, token) && seenByPlayers(scene, token, x, y);
    for (const s of seats.get(serverId)!.values()) {
      if (s !== seat && (s.gm || open) && sceneAt(room, s) === scene && inServer(s.socket, serverId)) s.socket.volatile.emit('table:drag', { serverId, id: tokenId, x, y });
    }
  });

  on('table:ping', at, async ({ serverId, x, y }) => {
    if (!pingLimit(userId)) throw slow();
    const seat = seats.get(serverId)?.get(socket.id);
    const room = rooms.get(serverId);
    if (!seat || !room) return;
    for (const s of seats.get(serverId)!.values()) {
      if (sceneAt(room, s) === sceneAt(room, seat) && inServer(s.socket, serverId)) s.socket.emit('table:ping', { serverId, userId, x, y });
    }
  });
}
