/**
 * Estado do escritório virtual aberto e a conversa com o servidor pelo socket (server/src/office.ts).
 * A pessoa está no escritório enquanto a tela dele está aberta (OfficeView) ou enquanto está na voz
 * dele (dá para ler um canal de texto sem sair da conversa no mapa).
 */
import { create } from 'zustand';
import type { Socket } from 'socket.io-client';
import { getSocket } from '../socket';
import type { LookWire } from './avatar';
import type { OfficeMap, OfficePerson } from './types';

/** "Canal" do escritório na lista de canais de um servidor do tipo escritório. */
export const OFFICE_VIEW = 'office';

/** Alguém batendo na porta de uma sala que eu posso abrir. */
export interface KnockRequest {
  serverId: string;
  zoneId: string;
  zoneName: string;
  userId: string;
}

export type OfficeEvent =
  | { type: 'enter'; people: OfficePerson[] }
  | { type: 'move'; userId: string; i: number; j: number; refused?: 'full' | 'private' }
  | { type: 'left'; userId: string }
  | { type: 'answer'; zoneId: string; allow: boolean; by: string }
  | { type: 'look'; userId: string };

interface OfficeState {
  /** escritório aberto agora */
  serverId: string | null;
  map: OfficeMap | null;
  version: number;
  /** quem está no escritório e onde (como o servidor mandou) */
  people: Record<string, { i: number; j: number }>;
  /** o boneco de cada pessoa (opções e skin enviada) */
  looks: Record<string, LookWire>;
  error: string | null;
  /** salas privadas em que o dono me deixou entrar */
  grants: string[];
  /** pedidos para eu responder */
  knocks: KnockRequest[];
  /** canal de voz escondido do escritório (a voz no mapa); null = sem voz */
  voiceChannelId: string | null;
}

export const useOffice = create<OfficeState>(() => ({
  serverId: null,
  map: null,
  version: 0,
  people: {},
  looks: {},
  error: null,
  grants: [],
  knocks: [],
  voiceChannelId: null,
}));

const EMPTY = { map: null, version: 0, people: {}, looks: {}, error: null, grants: [], knocks: [], voiceChannelId: null };

const wireOf = (p: Partial<LookWire>): LookWire => ({ look: p.look ?? null, skin: p.skin ?? null });

/** O meu boneco mudou (salvei em "Meu boneco"): já aparece, antes do servidor avisar todo mundo. */
export function setMyLook(userId: string, look: LookWire) {
  useOffice.setState((s) => ({ looks: { ...s.looks, [userId]: look } }));
  fire({ type: 'look', userId });
}

const listeners = new Set<(e: OfficeEvent) => void>();
/** Para o OfficeView mexer nos bonecos sem desenhar a tela toda de novo pelo React. */
export function onOfficeEvent(fn: (e: OfficeEvent) => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
const fire = (e: OfficeEvent) => {
  for (const fn of listeners) fn(e);
};

interface EnterReply {
  error?: string;
  map?: OfficeMap;
  version?: number;
  people?: OfficePerson[];
  voiceChannelId?: string | null;
}

/** Escritório com a tela aberta agora (fora dele a pessoa só fica no mapa se estiver na voz). */
let viewOpen: string | null = null;
export const officeViewOpen = () => viewOpen;

/** A tela do escritório abriu: entra nele. */
export function openOfficeView(serverId: string) {
  viewOpen = serverId;
  void enterOffice(serverId);
}

/**
 * A tela fechou. Quem está na voz do escritório continua no mapa (e na conversa); sai quando sair
 * da voz (office/hearing.ts).
 */
export function closeOfficeView(serverId: string, inVoice: boolean) {
  if (viewOpen === serverId) viewOpen = null;
  if (!inVoice) leaveOffice(serverId);
}

/** Entra no escritório (aparece no mapa). Resolve true quando o servidor confirmou. */
export function enterOffice(serverId: string): Promise<boolean> {
  const same = useOffice.getState().serverId === serverId;
  useOffice.setState(same ? { error: null } : { serverId, ...EMPTY });
  const socket = getSocket();
  if (!socket) return Promise.resolve(false);
  return new Promise((resolve) => socket.timeout(10_000).emit('office:enter', { serverId }, (err: Error | null, res: EnterReply) => {
    if (useOffice.getState().serverId !== serverId) return resolve(false);
    if (err || !res || res.error || !res.map) {
      useOffice.setState({ error: res?.error ?? 'Não foi possível abrir o escritório. Tente de novo.' });
      return resolve(false);
    }
    const list = res.people ?? [];
    useOffice.setState({
      map: res.map,
      version: res.version ?? 1,
      people: Object.fromEntries(list.map((p) => [p.userId, { i: p.i, j: p.j }])),
      looks: Object.fromEntries(list.map((p) => [p.userId, wireOf(p)])),
      error: null,
      voiceChannelId: res.voiceChannelId ?? null,
    });
    fire({ type: 'enter', people: list });
    resolve(true);
  }));
}

export function leaveOffice(serverId: string) {
  if (useOffice.getState().serverId !== serverId) return;
  getSocket()?.emit('office:leave');
  useOffice.setState({ serverId: null, ...EMPTY });
}

/** Meu boneco chegou num quadradinho. */
export function sendStep(i: number, j: number) {
  const serverId = useOffice.getState().serverId;
  if (serverId) getSocket()?.emit('office:move', { serverId, i, j });
}

export interface KnockReply {
  ok?: boolean;
  open?: boolean;
  error?: string;
  approvers?: string[];
}

export function knockDoor(zoneId: string): Promise<KnockReply> {
  const serverId = useOffice.getState().serverId;
  const socket = getSocket();
  if (!serverId || !socket) return Promise.resolve({ error: 'Sem conexão com o servidor.' });
  return new Promise((resolve) => {
    socket.timeout(8000).emit('office:knock', { serverId, zoneId }, (err: Error | null, res: KnockReply) =>
      resolve(err || !res ? { error: 'O servidor não respondeu. Tente de novo.' } : res),
    );
  });
}

export function answerKnock(k: KnockRequest, allow: boolean) {
  getSocket()?.emit('office:answer', { serverId: k.serverId, zoneId: k.zoneId, userId: k.userId, allow });
  useOffice.setState((s) => ({ knocks: s.knocks.filter((x) => !(x.zoneId === k.zoneId && x.userId === k.userId)) }));
}

export function wireOfficeSocket(socket: Socket) {
  let first = true;
  // Reconectou: o servidor esqueceu quem estava no escritório; entra de novo.
  socket.on('connect', () => {
    if (first) {
      first = false;
      return;
    }
    const id = useOffice.getState().serverId;
    if (id) enterOffice(id);
  });
  socket.on('office:move', (e: OfficePerson & { serverId: string; refused?: 'full' | 'private' }) => {
    if (e.serverId !== useOffice.getState().serverId) return;
    // Quem acabou de entrar vem com o boneco junto.
    const withLook = 'look' in e || 'skin' in e;
    useOffice.setState((s) => ({
      people: { ...s.people, [e.userId]: { i: e.i, j: e.j } },
      ...(withLook ? { looks: { ...s.looks, [e.userId]: wireOf(e) } } : {}),
    }));
    if (withLook) fire({ type: 'look', userId: e.userId });
    fire({ type: 'move', userId: e.userId, i: e.i, j: e.j, refused: e.refused });
  });
  socket.on('office:look', (e: LookWire & { serverId: string; userId: string }) => {
    if (e.serverId !== useOffice.getState().serverId) return;
    useOffice.setState((s) => ({ looks: { ...s.looks, [e.userId]: wireOf(e) } }));
    fire({ type: 'look', userId: e.userId });
  });
  socket.on('office:left', (e: { serverId: string; userId: string }) => {
    if (e.serverId !== useOffice.getState().serverId) return;
    useOffice.setState((s) => {
      const people = { ...s.people };
      delete people[e.userId];
      return { people, knocks: s.knocks.filter((k) => k.userId !== e.userId) };
    });
    fire({ type: 'left', userId: e.userId });
  });
  socket.on('office:map', (e: { serverId: string; map: OfficeMap; version: number }) => {
    if (e.serverId === useOffice.getState().serverId) useOffice.setState({ map: e.map, version: e.version });
  });
  socket.on('office:knock', (k: KnockRequest) => {
    if (k.serverId !== useOffice.getState().serverId) return;
    useOffice.setState((s) => ({
      knocks: [...s.knocks.filter((x) => !(x.zoneId === k.zoneId && x.userId === k.userId)), k],
    }));
  });
  socket.on('office:knock-done', (k: { serverId: string; zoneId: string; userId: string }) => {
    useOffice.setState((s) => ({ knocks: s.knocks.filter((x) => !(x.serverId === k.serverId && x.zoneId === k.zoneId && x.userId === k.userId)) }));
  });
  socket.on('office:answer', (e: { serverId: string; zoneId: string; allow: boolean; by: string }) => {
    if (e.serverId !== useOffice.getState().serverId) return;
    if (e.allow) useOffice.setState((s) => ({ grants: [...new Set([...s.grants, e.zoneId])] }));
    fire({ type: 'answer', zoneId: e.zoneId, allow: e.allow, by: e.by });
  });
}
