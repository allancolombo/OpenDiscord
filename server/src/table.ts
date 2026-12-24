import type { Socket } from 'socket.io';
import { z } from 'zod';
import { newId, q, tx, type Queries } from './db.js';
import { rollDice, type Roll } from './dice.js';
import { HttpError } from './http.js';
import { deleteMedia, storeImage } from './media.js';
import { getAccess, has, Perm, type Access } from './permissions.js';
import { getChannel, mediaUrl } from './repo.js';
import { checkAutomod } from './routes/automod.js';

/**
 * Mesa de RPG: um servidor do tipo 'table' tem um mapa visto de cima com grade, fichinhas, ordem de
 * turnos e um chat com dados. O mestre é quem gerencia o servidor; os outros são jogadores.
 *
 * Tudo passa por aqui: o app só pede, e o servidor confere quem pode, sorteia os dados e manda para
 * cada pessoa só o que ela pode ver. Um jogador nunca recebe as fichinhas escondidas, a vida exata dos
 * inimigos nem o resultado dos dados secretos do mestre.
 */

// --- Formato -------------------------------------------------------------------

export const TABLE_PRESETS = ['ruinas', 'pergaminho'] as const;
export const TOKEN_ARTS = ['nomade', 'mago', 'robo', 'olhos', 'besouro'] as const;
const MAX_TOKENS = 100;
const MAX_CELLS = 200;
const LOG_KEEP = 200;
const LOG_SEND = 100;

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Cor inválida');
/** O que o mestre escolhe numa fichinha (a posição e a imagem mudam por outros caminhos). */
const tokenFields = z.object({
  name: z.string().trim().min(1, 'Dê um nome à fichinha').max(40, 'Nome grande demais'),
  info: z.string().trim().max(60).default(''),
  art: z.enum(TOKEN_ARTS).default('nomade'),
  color: hex.default('#3a9be8'),
  size: z.number().int().min(1).max(4).default(1),
  /** jogador dono da fichinha; null = do mestre (inimigos e figurantes) */
  ownerId: z.string().max(64).nullable().default(null),
  hp: z.number().int().min(0).max(9999).default(10),
  /** 0 = fichinha sem vida (uma porta, um baú) */
  maxHp: z.number().int().min(0).max(9999).default(10),
  /** soma no d20 da iniciativa */
  bonus: z.number().int().min(-50).max(50).default(0),
  hidden: z.boolean().default(false),
});
type TokenFields = z.infer<typeof tokenFields>;

export interface TableToken extends TokenFields {
  id: string;
  x: number;
  y: number;
  /** foto enviada pelo mestre (id em media); passa na frente do desenho */
  imageId: string | null;
  init: number | null;
}

export interface TableData {
  map: { preset: (typeof TABLE_PRESETS)[number]; imageId: string | null; w: number; h: number };
  grid: { opacity: number; snap: boolean; meters: number };
  tokens: TableToken[];
  /** null = fora de combate */
  turn: { round: number; tokenId: string } | null;
}

export const defaultTable = (preset: TableData['map']['preset']): TableData => ({
  map: { preset, imageId: null, w: 26, h: 17 },
  grid: { opacity: 0.26, snap: true, meters: 1.5 },
  tokens: [],
  turn: null,
});

// --- Regras (sem rede nem banco: tests/table.mjs) ---------------------------------

/** Situação de um inimigo para os jogadores, que não veem o número: 0 caído … 4 inteiro. */
export function healthOf(hp: number, maxHp: number): number {
  if (hp <= 0) return 0;
  const p = hp / maxHp;
  return p <= 0.25 ? 1 : p <= 0.6 ? 2 : p < 1 ? 3 : 4;
}

/** Ordem dos turnos: maior iniciativa primeiro; no empate, quem foi criado antes. */
export const turnOrder = (tokens: TableToken[]) =>
  tokens.filter((t) => t.init !== null).sort((a, b) => b.init! - a.init!);

/** Próximo da ordem que ainda está de pé. Dar a volta soma uma rodada. */
export function nextTurn(data: TableData): TableData['turn'] {
  const order = turnOrder(data.tokens);
  if (!order.length) return null;
  let at = order.findIndex((t) => t.id === data.turn?.tokenId);
  let round = data.turn?.round ?? 1;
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

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Deixa a fichinha dentro do mapa e, com a grade ligada, num quadrado inteiro. */
export function place(data: TableData, size: number, x: number, y: number): { x: number; y: number } {
  const maxX = Math.max(0, data.map.w - size);
  const maxY = Math.max(0, data.map.h - size);
  if (!data.grid.snap) return { x: clamp(x, 0, maxX), y: clamp(y, 0, maxY) };
  return { x: clamp(Math.round(x), 0, Math.floor(maxX)), y: clamp(Math.round(y), 0, Math.floor(maxY)) };
}

/** A mesa como cada pessoa pode ver. */
export function viewFor(data: TableData, gm: boolean) {
  const tokens = data.tokens
    .filter((t) => gm || !t.hidden)
    .map(({ imageId, bonus, hp, maxHp, ...t }) => {
      const open = gm || t.ownerId !== null;
      return {
        ...t,
        imageUrl: mediaUrl(imageId),
        hp: open ? hp : null,
        maxHp: open ? maxHp : null,
        health: maxHp > 0 ? healthOf(hp, maxHp) : null,
        ...(gm ? { bonus } : {}),
      };
    });
  // É a vez de alguém escondido: o jogador só sabe que não é a vez de quem ele vê.
  const turn = data.turn && {
    round: data.turn.round,
    tokenId: tokens.some((t) => t.id === data.turn!.tokenId) ? data.turn.tokenId : null,
  };
  const { imageId, ...map } = data.map;
  return { map: { ...map, imageUrl: mediaUrl(imageId) }, grid: data.grid, tokens, turn };
}

// --- Banco -----------------------------------------------------------------------

const tables = new Map<string, TableData>();
/** servidor -> fila de mudanças: uma por vez, na ordem em que chegaram */
const queues = new Map<string, Promise<unknown>>();

export async function insertTable(t: Queries, serverId: string, data: TableData, now: number) {
  await t.run('INSERT INTO table_rooms (server_id, data, updated_at) VALUES ($1, $2::jsonb, $3)', serverId, JSON.stringify(data), now);
}

async function getTable(serverId: string): Promise<TableData | null> {
  const cached = tables.get(serverId);
  if (cached) return cached;
  const row = await q.one<{ data: TableData }>('SELECT data FROM table_rooms WHERE server_id = $1', serverId);
  if (!row) return null;
  const again = tables.get(serverId);
  if (again) return again;
  tables.set(serverId, row.data);
  return row.data;
}

/**
 * Muda a mesa: `change` mexe numa cópia, que só passa a valer depois de gravada. Uma mudança por vez em
 * cada mesa, para duas pessoas mexendo juntas não apagarem o que a outra fez.
 */
function mutate<T>(serverId: string, change: (data: TableData, t: Queries) => Promise<T> | T): Promise<T> {
  const run = async () => {
    const current = await getTable(serverId);
    if (!current) throw new HttpError(404, 'Este servidor não tem mesa.');
    const next = structuredClone(current);
    const result = await tx(async (t) => {
      const out = await change(next, t);
      const n = await t.run('UPDATE table_rooms SET data = $2::jsonb, updated_at = $3 WHERE server_id = $1', serverId, JSON.stringify(next), Date.now());
      if (!n) throw new HttpError(404, 'Este servidor não tem mesa.');
      return out;
    });
    tables.set(serverId, next);
    await broadcast(serverId);
    return result;
  };
  const job = (queues.get(serverId) ?? Promise.resolve()).then(run, run);
  const tail = job.catch(() => undefined);
  queues.set(serverId, tail);
  void tail.then(() => queues.get(serverId) === tail && queues.delete(serverId));
  return job;
}

/** Imagens da mesa, para apagar junto com o servidor. */
export async function tableMedia(t: Queries, serverId: string): Promise<string[]> {
  const row = await t.one<{ data: TableData }>('SELECT data FROM table_rooms WHERE server_id = $1', serverId);
  if (!row) return [];
  return [row.data.map.imageId, ...row.data.tokens.map((x) => x.imageId)].filter((id): id is string => !!id);
}

export function forgetTable(serverId: string) {
  tables.delete(serverId);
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

const tokenOf = (data: TableData, id: string) => {
  const token = data.tokens.find((t) => t.id === id);
  if (!token) throw new HttpError(404, 'Essa fichinha não existe mais.');
  return token;
};

// --- Quem está com a mesa aberta ------------------------------------------------------

interface Seat {
  socket: Socket;
  userId: string;
  gm: boolean;
  /** quando o papel (mestre ou jogador) foi conferido */
  checkedAt: number;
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

async function broadcast(serverId: string) {
  const list = await seated(serverId);
  const data = tables.get(serverId);
  if (!data) return;
  const views = { gm: viewFor(data, true), player: viewFor(data, false) };
  for (const s of list) s.socket.emit('table:state', { serverId, gm: s.gm, state: s.gm ? views.gm : views.player });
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
  const room = seats.get(serverId);
  room?.delete(socketId);
  if (room && !room.size) seats.delete(serverId);
  announcePeople(serverId);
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

const refit = (data: TableData) => {
  for (const t of data.tokens) Object.assign(t, place(data, t.size, t.x, t.y));
};

export function setMapImage(serverId: string, body: unknown, size: z.infer<typeof mapSizeSchema>) {
  return mutate(serverId, async (data, t) => {
    const old = data.map.imageId;
    // Sem dono: o mapa continua na mesa mesmo que a conta de quem enviou seja excluída.
    data.map = { ...data.map, imageId: await storeImage(t, body, null), ...size };
    refit(data);
    await deleteMedia(t, old);
  });
}

export function setTokenImage(serverId: string, tokenId: string, body: unknown) {
  return mutate(serverId, async (data, t) => {
    const token = tokenOf(data, tokenId);
    const old = token.imageId;
    token.imageId = body === null ? null : await storeImage(t, body, null);
    await deleteMedia(t, old);
  });
}

// --- Pedidos do app ------------------------------------------------------------------

const id = z.string().min(1).max(64);
const coord = z.number().finite().min(-MAX_CELLS).max(MAX_CELLS * 2);
const opSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('move'), id, x: coord, y: coord }),
  z.object({ op: z.literal('hp'), id, delta: z.number().int().min(-9999).max(9999) }),
  z.object({ op: z.literal('create'), token: tokenFields, x: coord, y: coord }),
  z.object({ op: z.literal('update'), id, token: tokenFields }),
  z.object({ op: z.literal('hide'), id, hidden: z.boolean() }),
  z.object({ op: z.literal('remove'), id }),
  z.object({ op: z.literal('initiative') }),
  z.object({ op: z.literal('init'), id, value: z.number().int().min(-99).max(999).nullable() }),
  z.object({ op: z.literal('next') }),
  z.object({ op: z.literal('end') }),
  z.object({ op: z.literal('grid'), opacity: z.number().min(0).max(1), snap: z.boolean(), meters: z.number().min(0.1).max(1000) }),
  z.object({ op: z.literal('size'), w: cells, h: cells }),
  z.object({ op: z.literal('preset'), preset: z.enum(TABLE_PRESETS) }),
]);
type Op = z.infer<typeof opSchema>;
/** O que um jogador pode pedir (sempre só com a própria fichinha). */
const PLAYER_OPS = new Set<Op['op']>(['move', 'hp', 'next']);

async function checkOwner(serverId: string, ownerId: string | null) {
  if (ownerId && !(await q.one('SELECT 1 FROM members WHERE server_id = $1 AND user_id = $2', serverId, ownerId))) {
    throw new HttpError(400, 'Essa pessoa não está no servidor.');
  }
}

async function apply(serverId: string, userId: string, op: Op) {
  const { gm } = await player(serverId, userId);
  if (!gm && !PLAYER_OPS.has(op.op)) throw new HttpError(403, 'Só o mestre pode fazer isso.');
  if (op.op === 'create' || op.op === 'update') await checkOwner(serverId, op.token.ownerId);

  return mutate(serverId, async (data, t) => {
    const mine = (tokenId: string) => {
      const token = tokenOf(data, tokenId);
      // Escondida, a fichinha responde como se não existisse.
      if (!gm && token.hidden) throw new HttpError(404, 'Essa fichinha não existe mais.');
      if (!gm && token.ownerId !== userId) throw new HttpError(403, 'Essa fichinha não é sua.');
      return token;
    };
    switch (op.op) {
      case 'move': {
        const token = mine(op.id);
        Object.assign(token, place(data, token.size, op.x, op.y));
        return;
      }
      case 'hp': {
        const token = mine(op.id);
        token.hp = clamp(token.hp + op.delta, 0, token.maxHp);
        return;
      }
      case 'create': {
        if (data.tokens.length >= MAX_TOKENS) throw new HttpError(400, `A mesa pode ter no máximo ${MAX_TOKENS} fichinhas.`);
        const f = { ...op.token, hp: Math.min(op.token.hp, op.token.maxHp) };
        const token: TableToken = { ...f, id: newId(), imageId: null, init: null, ...place(data, f.size, op.x, op.y) };
        data.tokens.push(token);
        return { id: token.id };
      }
      case 'update': {
        const token = tokenOf(data, op.id);
        Object.assign(token, op.token, { hp: Math.min(op.token.hp, op.token.maxHp) });
        Object.assign(token, place(data, token.size, token.x, token.y));
        return;
      }
      case 'hide':
        tokenOf(data, op.id).hidden = op.hidden;
        return;
      case 'remove': {
        const token = tokenOf(data, op.id);
        if (data.turn?.tokenId === token.id) {
          const next = nextTurn(data);
          data.turn = next && next.tokenId !== token.id ? next : null;
        }
        data.tokens = data.tokens.filter((x) => x !== token);
        await deleteMedia(t, token.imageId);
        return;
      }
      case 'initiative': {
        if (!data.tokens.length) throw new HttpError(400, 'Crie uma fichinha primeiro.');
        // Coisas sem vida (portas, baús) não entram na ordem.
        for (const token of data.tokens) token.init = token.maxHp > 0 ? rollDice('1d20')!.total + token.bonus : null;
        const first = turnOrder(data.tokens).find((x) => x.hp > 0);
        data.turn = first ? { round: 1, tokenId: first.id } : null;
        return;
      }
      case 'init': {
        const token = tokenOf(data, op.id);
        if (op.value === null && data.turn?.tokenId === token.id) data.turn = nextTurn(data);
        token.init = op.value;
        if (data.turn && !turnOrder(data.tokens).some((x) => x.id === data.turn!.tokenId)) data.turn = null;
        return;
      }
      case 'next': {
        const current = data.tokens.find((x) => x.id === data.turn?.tokenId);
        if (!gm && current?.ownerId !== userId) throw new HttpError(403, 'Não é a sua vez.');
        data.turn = nextTurn(data);
        return;
      }
      case 'end':
        data.turn = null;
        for (const token of data.tokens) token.init = null;
        return;
      case 'grid':
        data.grid = { opacity: op.opacity, snap: op.snap, meters: op.meters };
        return;
      case 'size':
        data.map.w = op.w;
        data.map.h = op.h;
        refit(data);
        return;
      case 'preset': {
        const old = data.map.imageId;
        const { w, h } = defaultTable(op.preset).map;
        data.map = { preset: op.preset, imageId: null, w, h };
        refit(data);
        await deleteMedia(t, old);
        return;
      }
    }
  });
}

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
      if (!(await getTable(serverId))) return reply({ error: 'Este servidor não tem mesa.' });
      const log = await readLog(serverId, gm);
      if (!socket.connected) return;
      if (socketTable.get(socket.id) !== serverId) leave(socket.id);
      let room = seats.get(serverId);
      if (!room) seats.set(serverId, (room = new Map()));
      room.set(socket.id, { socket, userId, gm, checkedAt: Date.now() });
      socketTable.set(socket.id, serverId);
      reply({ gm, state: viewFor((await getTable(serverId))!, gm), log, people: people(serverId) });
      announcePeople(serverId);
    })().catch((err) => {
      console.error('[mesa] entrar', err);
      reply({ error: 'Não foi possível abrir a mesa.' });
    });
  });

  socket.on('table:leave', () => leave(socket.id));
  socket.on('disconnect', () => leave(socket.id));

  on('table:op', z.object({ serverId: id, change: opSchema }), async ({ serverId, change }) => {
    if (!opLimit(userId)) throw slow();
    return apply(serverId, userId, change);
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
    const room = seats.get(serverId);
    const me = room?.get(socket.id);
    const token = tables.get(serverId)?.tokens.find((t) => t.id === tokenId);
    if (!me || !token || !inServer(socket, serverId)) return;
    if (!me.gm && (token.hidden || token.ownerId !== userId)) return;
    for (const s of room!.values()) {
      if (s !== me && (s.gm || !token.hidden) && inServer(s.socket, serverId)) s.socket.volatile.emit('table:drag', { serverId, id: tokenId, x, y });
    }
  });

  on('table:ping', at, async ({ serverId, x, y }) => {
    if (!pingLimit(userId)) throw slow();
    for (const s of seats.get(serverId)?.values() ?? []) if (inServer(s.socket, serverId)) s.socket.emit('table:ping', { serverId, userId, x, y });
  });
}
