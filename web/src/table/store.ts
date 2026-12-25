/**
 * Mesa de RPG aberta e a conversa com o servidor pelo socket (server/src/table.ts). O servidor manda para
 * cada pessoa só o que ela pode ver, então aqui não há nada escondido para vazar.
 */
import { create } from 'zustand';
import type { Socket } from 'socket.io-client';
import { api } from '../api';
import { getSocket } from '../socket';
import { readLocal, writeLocal } from '../util';
import type { TokenVoice } from './voices';

/** "Canal" do mapa na lista de canais de um servidor do tipo mesa. */
export const TABLE_VIEW = 'table';

export type TokenArt = 'nomade' | 'mago' | 'robo' | 'olhos' | 'besouro' | 'verme' | 'saqueador' | 'aracnideo' | 'cultista' | 'cacador' | 'ceifador' | 'colosso';
export type TablePreset = 'ruinas' | 'dunas' | 'pergaminho';

export type SceneLight = 'dia' | 'entardecer' | 'noite';
export type SceneWeather = 'limpo' | 'chuva' | 'neve' | 'neblina' | 'areia' | 'brasas';

/** Uma linha da ficha. `roll`: os dados que ela rola ("1d20+valor", "1d20+mod"); vazio = só anotação. */
export interface SheetField {
  name: string;
  value: number;
  roll: string;
}
export interface Sheet {
  fields: SheetField[];
  text: string;
}
export interface Door {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  open: boolean;
}
/** Luz do mapa importado: x, y, alcance (em quadrados) e cor "r,g,b". */
export type Lamp = [number, number, number, string];

// Kit Sombras do Deserto (as contas ficam em server/src/sombras.ts)
export type Attr = 'for' | 'agi' | 'car' | 'int';
export type Die = 4 | 6 | 8 | 10 | 12;
interface Body {
  armor: number;
  maxArmor: number;
  breath: number;
  maxBreath: number;
  /** Ferido, Lento, Abalado, Confuso */
  burdens: boolean[];
}
export interface Hero extends Body {
  kind: 'heroi';
  dice: Record<Attr, Die>;
  /** o Dado das Sombras está disponível */
  shadow: boolean;
  level: number;
  weapon: number;
  hit: Attr;
  origin: string;
  group: string;
  crafts: string[];
  question: string;
  sp: number;
  rr: number;
  notes: string;
}
export interface Threat extends Body {
  kind: 'ameaca';
  die: Die;
  res: Die;
  grade: number;
  damage: number;
  /** o dano soma os Olhos de Teracek */
  damageEyes: boolean;
  limit: number;
  notes: string;
}
export type Sd = Hero | Threat;
export type Side = 'jogadores' | 'mestre';

/** Vale para a mesa inteira, em qualquer cena. */
export interface TableSettings {
  voice: { on: boolean; reach: number; walls: boolean };
  system: 'livre' | 'sombras';
  eyes: number;
  /** só o mestre recebe; key null = desligado */
  overlay?: { key: string | null; party: boolean; dice: boolean; turns: boolean };
}
/** Fichinha por quem um mestre está falando. */
export interface Mask {
  id: string;
  name: string;
  /** só o mestre recebe */
  voice?: TokenVoice | null;
}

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
  /** só o dono e o mestre recebem */
  sheet?: Sheet | null;
  sd?: Sd | null;
  /** só o mestre recebe */
  voice?: TokenVoice | null;
  burdens: boolean[] | null;
  /** Armadura e Fôlego; null = não tem, ou é de um inimigo */
  layers: Pick<Body, 'armor' | 'maxArmor' | 'breath' | 'maxBreath'> | null;
}
/** A cena que eu estou vendo. */
export interface TableState {
  id: string;
  /** só o mestre recebe */
  name: string | null;
  map: { preset: TablePreset; imageUrl: string | null; w: number; h: number };
  grid: { opacity: number; snap: boolean; meters: number };
  tokens: Token[];
  /** tokenId null: é a vez de alguém que eu não vejo */
  turn: { round: number; tokenId: string | null } | null;
  /** combate do Sombras do Deserto: os lados se alternam */
  sides: { round: number; side: Side; acted: string[] } | null;
  /** cells: um bit por quadrado já revelado (base64) */
  fog: { on: boolean; radius: number; cells: string };
  lamps: Lamp[];
  light: SceneLight;
  weather: SceneWeather;
  music: { videoId: string; start: number } | null;
  /** só o mestre recebe */
  doors?: Door[];
  hasWalls?: boolean;
}
export type NoteShare = 'none' | 'all' | string[];
export interface Note {
  id: string;
  title: string;
  body: string;
  imageUrl: string | null;
  /** quem recebeu (só o mestre sabe) */
  shared?: NoteShare;
}
export interface Roll {
  /** o que foi testado, quando veio de uma ficha */
  label?: string;
  formula: string;
  total: number;
  dice: { v: number; f: number; drop?: boolean }[];
  /** o que o resultado quer dizer, quando as regras dizem */
  outcome?: { good: boolean; text: string };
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
  | { op: 'create'; token: TokenFields; sd?: Sd; x: number; y: number }
  | { op: 'update'; id: string; token: TokenFields }
  | { op: 'hide'; id: string; hidden: boolean }
  | { op: 'remove'; id: string }
  | { op: 'initiative' }
  | { op: 'init'; id: string; value: number | null }
  | { op: 'next' }
  | { op: 'end' }
  | { op: 'grid'; opacity: number; snap: boolean; meters: number }
  | { op: 'size'; w: number; h: number }
  | { op: 'preset'; preset: TablePreset }
  | { op: 'sheet'; id: string; sheet: Sheet | null }
  | { op: 'fog'; on: boolean; radius: number }
  | { op: 'paint'; show: boolean; cells: number[] }
  | { op: 'area'; show: boolean; x: number; y: number; w: number; h: number }
  | { op: 'fogAll'; show: boolean }
  | { op: 'door'; index: number; open: boolean }
  | { op: 'walls'; walls: number[]; doors: Door[]; lamps: Lamp[] }
  | { op: 'sceneNew'; name: string; preset: TablePreset }
  | { op: 'sceneSet'; name?: string; light?: SceneLight; weather?: SceneWeather; music?: string }
  | { op: 'sceneDel'; id: string }
  | { op: 'go'; id: string; x: number; y: number }
  | ({ op: 'hearing' } & TableSettings['voice'])
  | { op: 'voice'; id: string; voice: TokenVoice | null }
  | { op: 'system'; system: TableSettings['system'] }
  | { op: 'overlay'; party: boolean; dice: boolean; turns: boolean }
  | { op: 'overlayKey'; on: boolean }
  | { op: 'sd'; id: string; sd: Sd | null }
  | { op: 'hit'; id: string; amount: number }
  | { op: 'layer'; id: string; layer: 'armor' | 'breath'; delta: number }
  | { op: 'burden'; id: string; index: number; on: boolean }
  | { op: 'desafio'; id: string; eyes: number; echo: boolean }
  | { op: 'eyes'; value: number }
  | { op: 'recover'; rest: boolean }
  | { op: 'sides'; side: Side }
  | { op: 'acted'; id: string; done: boolean };

interface Store {
  serverId: string | null;
  gm: boolean;
  state: TableState | null;
  /** cena aberta para os jogadores (o mestre pode estar vendo outra) */
  active: string | null;
  /** só o mestre recebe */
  scenes: { id: string; name: string }[];
  settings: TableSettings;
  /** mestre -> fichinha por quem ele fala */
  masks: Record<string, Mask>;
  notes: Note[];
  /** pistas que acabaram de chegar e ainda não fechei */
  arrived: string[];
  /** pistas que já li (guardado neste aparelho) */
  read: string[];
  log: LogEntry[];
  people: string[];
  error: string | null;
}
const SETTINGS: TableSettings = { voice: { on: false, reach: 8, walls: true }, system: 'livre', eyes: 1 };
const EMPTY = { gm: false, state: null, active: null, scenes: [], settings: SETTINGS, masks: {}, notes: [], arrived: [], read: [], log: [], people: [], error: null };
export const useTable = create<Store & { /** o mestre está rolando escondido */ secret: boolean }>(() => ({ serverId: null, secret: false, ...EMPTY }));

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

/** `scene`: a cena que muda; sem dizer, a que está na tela. */
export const changeTable = (change: TableChange, scene = useTable.getState().state?.id) => ask<{ id?: string }>('table:op', { scene, change });
/** O mestre passa a ver outra cena, sem ninguém mais sair do lugar; null = volta para a de todos. */
export const lookAt = (scene: string | null) => ask('table:look', { scene });
export const say = (text: string) => ask('table:say', { text });
export const roll = (formula: string, secret: boolean) => ask('table:roll', { formula, secret });
/** Rola uma linha da ficha. */
export const check = (id: string, index: number, name: string) => {
  const { state, secret } = useTable.getState();
  return ask('table:check', { scene: state?.id, id, index, name, secret });
};
/** Teste, Aposta ou dano de uma ficha do Sombras do Deserto. */
export const tryDice = (id: string, t: { kind: 'teste' | 'aposta' | 'dano'; what: Attr | 'ameaca' | 'recursos'; edge: number; shadow: boolean }) => {
  const { state, secret } = useTable.getState();
  return ask('table:try', { scene: state?.id, id, ...t, secret });
};
/** O mestre fala por uma fichinha (voz e lugar dela); null = volta a falar como ele mesmo. */
export const speakAs = (id: string | null) => ask('table:mask', { id });
export const saveNote = (note: { id?: string; title: string; body: string }) => ask<{ id: string }>('table:note-save', note);
export const shareNote = (id: string, to: NoteShare) => ask('table:note-share', { id, to });
export const deleteNote = (id: string) => ask('table:note-delete', { id });
export const ping = (x: number, y: number) => ask('table:ping', { x, y });
export function sendDrag(id: string, x: number, y: number) {
  const serverId = useTable.getState().serverId;
  if (serverId) getSocket()?.volatile.emit('table:drag', { serverId, id, x, y });
}

export const uploadMap = (serverId: string, sceneId: string, file: Blob, w: number, h: number) =>
  api(`/servers/${serverId}/table/scenes/${sceneId}/map?w=${w}&h=${h}`, { method: 'PUT', file });
export const uploadNoteImage = (serverId: string, noteId: string, file: Blob) => api(`/servers/${serverId}/table/notes/${noteId}/image`, { method: 'PUT', file });
export const removeNoteImage = (serverId: string, noteId: string) => api(`/servers/${serverId}/table/notes/${noteId}/image`, { method: 'DELETE' });
export const uploadTokenImage = (serverId: string, tokenId: string, file: Blob) =>
  api(`/servers/${serverId}/table/tokens/${tokenId}/image`, { method: 'PUT', file });
export const removeTokenImage = (serverId: string, tokenId: string) =>
  api(`/servers/${serverId}/table/tokens/${tokenId}/image`, { method: 'DELETE' });

const readKey = (serverId: string) => `opendiscord.tableRead.${serverId}`;
function savedRead(serverId: string): string[] {
  try {
    const list: unknown = JSON.parse(readLocal(readKey(serverId)) ?? '[]');
    return Array.isArray(list) ? list.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
/** Marca todas as pistas que tenho como lidas. */
export function markNotesRead() {
  const { serverId, notes } = useTable.getState();
  if (!serverId) return;
  const read = notes.map((n) => n.id);
  useTable.setState({ read });
  writeLocal(readKey(serverId), JSON.stringify(read));
}

export function openTable(serverId: string) {
  const socket = getSocket();
  useTable.setState((s) => (s.serverId === serverId ? { error: null } : { serverId, ...EMPTY }));
  // Sem conexão agora: o 'connect' (wireTableSocket) entra assim que ela voltar.
  if (!socket?.connected) return;
  ask<Pick<Store, 'gm' | 'state' | 'active' | 'scenes' | 'settings' | 'masks' | 'notes' | 'log' | 'people'>>('table:enter', {}).then(
    ({ gm, state, active, scenes, settings, masks, notes, log, people }) =>
      useTable.getState().serverId === serverId && useTable.setState({ gm, state, active, scenes, settings, masks, notes, log, people, read: savedRead(serverId), error: null }),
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
  socket.on('table:state', ({ gm, state, active, scenes, settings, masks, ...e }: { serverId: string } & Pick<Store, 'gm' | 'state' | 'active' | 'scenes' | 'settings' | 'masks'>) => {
    // Só a mesa que já abriu: um aviso que chega antes da resposta de entrar viria sem o resto.
    if (mine(e) && useTable.getState().state) useTable.setState({ gm, state, active, scenes, settings, masks });
  });
  socket.on('table:note', (e: { serverId: string; note: Note; fresh: boolean }) => {
    if (!mine(e)) return;
    useTable.setState((s) => ({
      notes: s.notes.some((n) => n.id === e.note.id) ? s.notes.map((n) => (n.id === e.note.id ? e.note : n)) : [...s.notes, e.note],
      arrived: e.fresh ? [...s.arrived.filter((x) => x !== e.note.id), e.note.id] : s.arrived,
    }));
  });
  socket.on('table:note-gone', (e: { serverId: string; id: string }) => {
    if (mine(e)) useTable.setState((s) => ({ notes: s.notes.filter((n) => n.id !== e.id), arrived: s.arrived.filter((x) => x !== e.id) }));
  });
  socket.on('table:people', (e: { serverId: string; people: string[] }) => mine(e) && useTable.setState({ people: e.people }));
  socket.on('table:log', (e: { serverId: string; entry: LogEntry }) => {
    if (!mine(e)) return;
    useTable.setState((s) => (s.log.some((l) => l.id === e.entry.id) ? s : { log: [...s.log.slice(-199), e.entry] }));
    if (e.entry.roll) fire({ type: 'roll', roll: e.entry.roll, secret: e.entry.secret });
  });
  socket.on('table:drag', (e: { serverId: string; id: string; x: number; y: number }) => mine(e) && fire({ type: 'drag', id: e.id, x: e.x, y: e.y }));
  socket.on('table:ping', (e: { serverId: string; userId: string; x: number; y: number }) => mine(e) && fire({ type: 'ping', userId: e.userId, x: e.x, y: e.y }));
}
