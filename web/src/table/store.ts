/**
 * Mesa de RPG aberta e a conversa com o servidor pelo socket (server/src/table.ts). O servidor manda para
 * cada pessoa só o que ela pode ver, então aqui não há nada escondido para vazar.
 */
import { create } from 'zustand';
import type { Socket } from 'socket.io-client';
import { api } from '../api';
import { getSocket } from '../socket';

/** "Canal" do mapa na lista de canais de um servidor do tipo mesa. */
export const TABLE_VIEW = 'table';

export type TokenArt = 'nomade' | 'mago' | 'robo' | 'olhos' | 'besouro';
export type TablePreset = 'ruinas' | 'pergaminho';

/** O que o mestre preenche numa fichinha. */
export interface TokenFields {
  name: string;
  info: string;
  art: TokenArt;
  color: string;
  size: number;
  ownerId: string | null;
  hp: number;
  maxHp: number;
  bonus: number;
  hidden: boolean;
}
export interface Token extends Omit<TokenFields, 'hp' | 'maxHp' | 'bonus'> {
  id: string;
  x: number;
  y: number;
  imageUrl: string | null;
  init: number | null;
  /** null: a pessoa não pode ver o número (inimigo, para um jogador) */
  hp: number | null;
  maxHp: number | null;
  /** 0 caído … 4 inteiro; null = sem vida (porta, baú) */
  health: number | null;
  /** só o mestre recebe */
  bonus?: number;
}
export interface TableState {
  map: { preset: TablePreset; imageUrl: string | null; w: number; h: number };
  grid: { opacity: number; snap: boolean; meters: number };
  tokens: Token[];
  /** tokenId null: é a vez de alguém que eu não vejo */
  turn: { round: number; tokenId: string | null } | null;
}
export interface Roll {
  formula: string;
  total: number;
  dice: { v: number; f: number; drop?: boolean }[];
}
export interface LogEntry {
  id: string;
  userId: string | null;
  at: number;
  secret: boolean;
  text: string | null;
  roll: Roll | null;
}

export type TableChange =
  | { op: 'move'; id: string; x: number; y: number }
  | { op: 'hp'; id: string; delta: number }
  | { op: 'create'; token: TokenFields; x: number; y: number }
  | { op: 'update'; id: string; token: TokenFields }
  | { op: 'hide'; id: string; hidden: boolean }
  | { op: 'remove'; id: string }
  | { op: 'initiative' }
  | { op: 'init'; id: string; value: number | null }
  | { op: 'next' }
  | { op: 'end' }
  | { op: 'grid'; opacity: number; snap: boolean; meters: number }
  | { op: 'size'; w: number; h: number }
  | { op: 'preset'; preset: TablePreset };

interface Store {
  serverId: string | null;
  gm: boolean;
  state: TableState | null;
  log: LogEntry[];
  people: string[];
  error: string | null;
}
const EMPTY = { gm: false, state: null, log: [], people: [], error: null };
export const useTable = create<Store>(() => ({ serverId: null, ...EMPTY }));

export type TableEvent =
  | { type: 'drag'; id: string; x: number; y: number }
  | { type: 'ping'; userId: string; x: number; y: number }
  | { type: 'roll'; roll: Roll; secret: boolean };
const listeners = new Set<(e: TableEvent) => void>();
export function onTableEvent(fn: (e: TableEvent) => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
const fire = (e: TableEvent) => listeners.forEach((fn) => fn(e));

type Reply = { error?: string } & Record<string, unknown>;

/** Pede ao servidor e espera a resposta; erro vira exceção com o texto para mostrar. */
function ask<T = Reply>(event: string, payload: object): Promise<T> {
  const socket = getSocket();
  const serverId = useTable.getState().serverId;
  if (!socket?.connected || !serverId) return Promise.reject(new Error('Sem conexão com o servidor.'));
  return new Promise((resolve, reject) =>
    socket.timeout(10_000).emit(event, { serverId, ...payload }, (err: Error | null, res: Reply) =>
      err ? reject(new Error('O servidor demorou para responder. Tente de novo.')) : res?.error ? reject(new Error(res.error)) : resolve(res as T),
    ),
  );
}

export const changeTable = (change: TableChange) => ask<{ id?: string }>('table:op', { change });
export const say = (text: string) => ask('table:say', { text });
export const roll = (formula: string, secret: boolean) => ask('table:roll', { formula, secret });
export const ping = (x: number, y: number) => ask('table:ping', { x, y });
export function sendDrag(id: string, x: number, y: number) {
  const serverId = useTable.getState().serverId;
  if (serverId) getSocket()?.volatile.emit('table:drag', { serverId, id, x, y });
}

export const uploadMap = (serverId: string, file: Blob, w: number, h: number) =>
  api(`/servers/${serverId}/table/map?w=${w}&h=${h}`, { method: 'PUT', file });
export const uploadTokenImage = (serverId: string, tokenId: string, file: Blob) =>
  api(`/servers/${serverId}/table/tokens/${tokenId}/image`, { method: 'PUT', file });
export const removeTokenImage = (serverId: string, tokenId: string) =>
  api(`/servers/${serverId}/table/tokens/${tokenId}/image`, { method: 'DELETE' });

export function openTable(serverId: string) {
  const socket = getSocket();
  useTable.setState((s) => (s.serverId === serverId ? { error: null } : { serverId, ...EMPTY }));
  // Sem conexão agora: o 'connect' (wireTableSocket) entra assim que ela voltar.
  if (!socket?.connected) return;
  ask<Omit<Store, 'serverId' | 'error'>>('table:enter', {}).then(
    ({ gm, state, log, people }) => useTable.getState().serverId === serverId && useTable.setState({ gm, state, log, people, error: null }),
    (err: Error) => useTable.getState().serverId === serverId && useTable.setState({ error: err.message }),
  );
}

export function closeTable(serverId: string) {
  if (useTable.getState().serverId !== serverId) return;
  getSocket()?.emit('table:leave');
  useTable.setState({ serverId: null, ...EMPTY });
}

export function wireTableSocket(socket: Socket) {
  const mine = (e: { serverId: string }) => e.serverId === useTable.getState().serverId;
  // Reconectou: volta para a mesa que estava aberta.
  socket.on('connect', () => {
    const { serverId } = useTable.getState();
    if (serverId) openTable(serverId);
  });
  socket.on('table:state', (e: { serverId: string; gm: boolean; state: TableState }) => mine(e) && useTable.setState({ gm: e.gm, state: e.state }));
  socket.on('table:people', (e: { serverId: string; people: string[] }) => mine(e) && useTable.setState({ people: e.people }));
  socket.on('table:log', (e: { serverId: string; entry: LogEntry }) => {
    if (!mine(e)) return;
    useTable.setState((s) => (s.log.some((l) => l.id === e.entry.id) ? s : { log: [...s.log.slice(-199), e.entry] }));
    if (e.entry.roll) fire({ type: 'roll', roll: e.entry.roll, secret: e.entry.secret });
  });
  socket.on('table:drag', (e: { serverId: string; id: string; x: number; y: number }) => mine(e) && fire({ type: 'drag', id: e.id, x: e.x, y: e.y }));
  socket.on('table:ping', (e: { serverId: string; userId: string; x: number; y: number }) => mine(e) && fire({ type: 'ping', userId: e.userId, x: e.x, y: e.y }));
}
