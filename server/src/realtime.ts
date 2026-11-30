import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { verifyToken } from './auth.js';
import { ICE_SERVERS, MAX_VOICE_PARTICIPANTS } from './config.js';
import { getChannel, getUser, serverIdsForUser } from './repo.js';

/**
 * Estado de quem está em cada canal de voz. Fica só em memória: se o servidor
 * reiniciar, os clientes caem da chamada e entram de novo.
 */
export interface VoiceParticipant {
  socketId: string;
  userId: string;
  serverId: string;
  channelId: string;
  muted: boolean;
  deafened: boolean;
  camera: boolean;
  screen: boolean;
  /** id do MediaStream de microfone+câmera, para o outro lado saber qual stream é qual */
  userStreamId: string | null;
  /** id do MediaStream da transmissão de tela */
  screenStreamId: string | null;
  joinedAt: number;
}

let io: Server | undefined;
const socketsByUser = new Map<string, Set<string>>();
const voice = new Map<string, VoiceParticipant>(); // chave: socketId

const serverRoom = (id: string) => `server:${id}`;
const userRoom = (id: string) => `user:${id}`;
const voiceRoom = (id: string) => `voice:${id}`;

function field(payload: unknown, key: string): unknown {
  return payload && typeof payload === 'object' ? (payload as Record<string, unknown>)[key] : undefined;
}

function str(value: unknown, max = 128): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= max ? value : null;
}

// ---------------------------------------------------------------------------
// API usada pelas rotas REST
// ---------------------------------------------------------------------------

export const isOnline = (userId: string) => (socketsByUser.get(userId)?.size ?? 0) > 0;

export function emitToServer(serverId: string, event: string, payload: unknown) {
  io?.to(serverRoom(serverId)).emit(event, payload);
}

export function emitToUser(userId: string, event: string, payload: unknown) {
  io?.to(userRoom(userId)).emit(event, payload);
}

export function addUserToServerRoom(userId: string, serverId: string) {
  io?.in(userRoom(userId)).socketsJoin(serverRoom(serverId));
}

export function removeUserFromServerRoom(userId: string, serverId: string) {
  io?.in(userRoom(userId)).socketsLeave(serverRoom(serverId));
}

export function closeServerRoom(serverId: string) {
  io?.in(serverRoom(serverId)).socketsLeave(serverRoom(serverId));
}

export function voiceStates(serverId: string): Record<string, VoiceParticipant[]> {
  const out: Record<string, VoiceParticipant[]> = {};
  for (const p of voice.values()) {
    if (p.serverId === serverId) (out[p.channelId] ??= []).push(p);
  }
  for (const list of Object.values(out)) list.sort((a, b) => a.joinedAt - b.joinedAt);
  return out;
}

function broadcastVoice(serverId: string) {
  emitToServer(serverId, 'voice:states', { serverId, channels: voiceStates(serverId) });
}

function leaveVoice(socketId: string, reason?: string) {
  const p = voice.get(socketId);
  if (!p || !io) return;
  voice.delete(socketId);
  const socket = io.sockets.sockets.get(socketId);
  void socket?.leave(voiceRoom(p.channelId));
  io.to(voiceRoom(p.channelId)).emit('voice:peer-left', { socketId });
  if (reason) socket?.emit('voice:kicked', { channelId: p.channelId, reason });
  broadcastVoice(p.serverId);
}

export function kickVoiceChannel(channelId: string, reason: string) {
  for (const p of [...voice.values()]) if (p.channelId === channelId) leaveVoice(p.socketId, reason);
}

export function kickVoiceUser(serverId: string, userId: string, reason: string) {
  for (const p of [...voice.values()]) {
    if (p.serverId === serverId && p.userId === userId) leaveVoice(p.socketId, reason);
  }
}

export function kickVoiceServer(serverId: string, reason: string) {
  for (const p of [...voice.values()]) if (p.serverId === serverId) leaveVoice(p.socketId, reason);
}

// ---------------------------------------------------------------------------
// Socket.IO
// ---------------------------------------------------------------------------

export function initRealtime(httpServer: HttpServer) {
  io = new Server(httpServer, { serveClient: false, maxHttpBufferSize: 512 * 1024 });

  io.use((socket, next) => {
    const token = field(socket.handshake.auth, 'token');
    const userId = typeof token === 'string' ? verifyToken(token) : null;
    if (!userId || !getUser(userId)) {
      next(new Error('unauthorized'));
      return;
    }
    socket.data.userId = userId;
    next();
  });

  io.on('connection', handleConnection);
}

function handleConnection(socket: Socket) {
  const userId = socket.data.userId as string;

  void socket.join(userRoom(userId));
  const serverIds = serverIdsForUser(userId);
  for (const id of serverIds) void socket.join(serverRoom(id));

  let sockets = socketsByUser.get(userId);
  const cameOnline = !sockets || sockets.size === 0;
  if (!sockets) {
    sockets = new Set();
    socketsByUser.set(userId, sockets);
  }
  sockets.add(socket.id);
  if (cameOnline) for (const id of serverIds) emitToServer(id, 'presence', { userId, online: true });

  socket.on('typing', (payload: unknown) => {
    const channelId = str(field(payload, 'channelId'));
    const channel = channelId ? getChannel(channelId) : undefined;
    if (!channel || channel.type !== 'text' || !socket.rooms.has(serverRoom(channel.server_id))) return;
    socket.to(serverRoom(channel.server_id)).except(userRoom(userId)).emit('typing', { channelId, userId });
  });

  socket.on('voice:join', (payload: unknown, ack: unknown) => {
    const reply = typeof ack === 'function' ? (ack as (res: unknown) => void) : () => {};
    const channelId = str(field(payload, 'channelId'));
    const channel = channelId ? getChannel(channelId) : undefined;
    if (!channel || channel.type !== 'voice' || !socket.rooms.has(serverRoom(channel.server_id))) {
      reply({ error: 'Canal de voz não encontrado.' });
      return;
    }

    // Uma chamada por usuário: derruba a sessão de outra aba/dispositivo.
    for (const p of [...voice.values()]) {
      if (p.userId === userId && p.socketId !== socket.id) {
        leaveVoice(p.socketId, 'Você entrou em uma chamada em outra aba ou dispositivo.');
      }
    }
    leaveVoice(socket.id);

    const others = [...voice.values()].filter((p) => p.channelId === channel.id);
    if (others.length >= MAX_VOICE_PARTICIPANTS) {
      reply({ error: `Este canal está cheio (máximo de ${MAX_VOICE_PARTICIPANTS} pessoas).` });
      return;
    }

    voice.set(socket.id, {
      socketId: socket.id,
      userId,
      serverId: channel.server_id,
      channelId: channel.id,
      muted: field(payload, 'muted') === true,
      deafened: field(payload, 'deafened') === true,
      camera: false,
      screen: false,
      userStreamId: str(field(payload, 'userStreamId')),
      screenStreamId: str(field(payload, 'screenStreamId')),
      joinedAt: Date.now(),
    });
    void socket.join(voiceRoom(channel.id));

    reply({
      ok: true,
      peers: others.map((p) => ({ socketId: p.socketId, userId: p.userId })),
      iceServers: ICE_SERVERS,
    });
    socket.to(voiceRoom(channel.id)).emit('voice:peer-joined', { socketId: socket.id, userId });
    broadcastVoice(channel.server_id);
  });

  socket.on('voice:leave', () => leaveVoice(socket.id));

  socket.on('voice:update', (payload: unknown) => {
    const p = voice.get(socket.id);
    if (!p) return;
    for (const key of ['muted', 'deafened', 'camera', 'screen'] as const) {
      const value = field(payload, key);
      if (typeof value === 'boolean') p[key] = value;
    }
    broadcastVoice(p.serverId);
  });

  // Repassa ofertas/respostas SDP e candidatos ICE entre dois sockets do mesmo canal.
  socket.on('voice:signal', (payload: unknown) => {
    const to = str(field(payload, 'to'));
    const me = voice.get(socket.id);
    const target = to ? voice.get(to) : undefined;
    if (!me || !target || me.channelId !== target.channelId || !io) return;
    io.to(target.socketId).emit('voice:signal', { from: socket.id, data: field(payload, 'data') });
  });

  socket.on('disconnect', () => {
    leaveVoice(socket.id);
    const set = socketsByUser.get(userId);
    set?.delete(socket.id);
    if (set && set.size === 0) {
      socketsByUser.delete(userId);
      for (const id of serverIdsForUser(userId)) emitToServer(id, 'presence', { userId, online: false });
    }
  });
}
