/**
 * Atividades: jogos web que o pessoal da chamada abre e joga junto.
 *
 * O jogo roda num <iframe> isolado (sandbox sem allow-same-origin): não enxerga o login,
 * os dados nem o armazenamento do app. Ele conversa com o app só por postMessage, pelo
 * SDK (/api/activities/sdk.js); o app repassa as mensagens aos outros jogadores pelo
 * servidor (act:send → act:msg) e guarda o que o jogo pedir para salvar (localStorage
 * do app, separado por pessoa e por jogo).
 *
 * Jogo por link: o <iframe> abre o próprio site (na origem dele, que é outra: também não
 * alcança o app). Se o site não deixa ser aberto dentro de outro, ele abre numa janela à
 * parte (aba nova no navegador; o navegador padrão no app de Windows) e o palco mostra só
 * quem está jogando.
 */
import { create } from 'zustand';
import type { Socket } from 'socket.io-client';
import { api, uploadFile } from '../api';
import { can, myAccess, Perm } from '../permissions';
import { getSocket } from '../socket';
import { playSound } from '../sounds';
import { DM_SERVER, toast, useApp } from '../state';
import { useGameView } from './gameView';
import { useVoice, type VoiceState } from './store';

export interface ActivityGame {
  id: string;
  /** null: jogo de fábrica (vale em qualquer chamada) */
  serverId: string | null;
  name: string;
  description: string;
  /** página que abre o jogo, dentro dos arquivos dele */
  entry: string;
  icon: string | null;
  size: number;
  builtin: boolean;
  /** jogo por link: o endereço do site */
  url: string | null;
  /** false: o site não deixa ser aberto dentro do app (abre numa janela à parte) */
  embed: boolean;
  createdBy: string | null;
  createdAt: number;
}

/** O jogo aberto num canal de voz (um por canal). */
export interface ActivitySession {
  /** muda a cada vez que o jogo é aberto */
  id: string;
  gameId: string;
  name: string;
  entry: string;
  icon: string | null;
  url: string | null;
  embed: boolean;
  startedBy: string;
  startedAt: number;
  hostSocketId: string;
  /** na ordem em que entraram */
  players: { socketId: string; userId: string }[];
}

/** Limites do servidor (o app avisa antes de enviar). */
export const MAX_UPLOAD_BYTES = 40 * 1024 * 1024;
export const MAX_GAMES_PER_SERVER = 25;
export const MAX_GAMES_PER_MEMBER = 5;

/** Quadro da atividade no palco da chamada. */
export const ACTIVITY_TILE = 'activity';

export const gameFileUrl = (gameId: string, file: string) =>
  `/api/activities/files/${encodeURIComponent(gameId)}/${file.split('/').map(encodeURIComponent).join('/')}`;

function parseUrl(s: string): URL | null {
  try {
    return new URL(s);
  } catch {
    return null;
  }
}

/** O endereço do site (jogo por link) só se for http(s); null se não for um jogo por link. */
export function linkUrl(x: { url: string | null }): URL | null {
  const u = x.url ? parseUrl(x.url) : null;
  return u && (u.protocol === 'https:' || u.protocol === 'http:') ? u : null;
}

/**
 * O jogo abre dentro do app? Os de arquivo sempre. Os por link, se o site deixa (o servidor
 * conferiu ao adicionar), se não for o próprio servidor (o <iframe> com allow-same-origin
 * teria acesso ao app) e se não for http dentro do app em https (o navegador bloqueia).
 */
export function opensInside(x: { url: string | null; embed: boolean }): boolean {
  if (!x.url) return true;
  const u = linkUrl(x);
  if (!u || !x.embed || u.hostname === location.hostname) return false;
  return !(location.protocol === 'https:' && u.protocol !== 'https:');
}

/**
 * No app para Windows, um jogo por link que o site não deixa abrir aqui abre mesmo assim, numa
 * página do app por cima do quadro (gameView.ts). Nunca o próprio servidor.
 */
export function opensInGameView(x: { url: string | null; embed: boolean }, supported = useGameView.getState().supported): boolean {
  const u = linkUrl(x);
  return supported && !!u && !opensInside(x) && u.hostname !== location.hostname;
}

/** O jogo fica numa janela à parte (nem no quadro, nem por cima dele). */
export const opensOutside = (x: { url: string | null; embed: boolean }) => !opensInside(x) && !opensInGameView(x);

/** Abre o site do jogo numa janela à parte (no app de Windows, no navegador padrão). */
export function openOutside(x: { url: string | null }) {
  const u = linkUrl(x);
  if (u) window.open(u.href, '_blank', 'noopener,noreferrer');
}

/** Nome sugerido a partir do link: "lolidle.com" → "Lolidle". */
export function nameFromLink(raw: string): string {
  const t = raw.trim();
  const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? parseUrl(t) : parseUrl(`https://${t}`);
  const host = url?.hostname.replace(/^www\./, '') ?? '';
  // Endereço IP não vira nome.
  if (/^[\d.]+$|^\[/.test(host)) return '';
  const label = host.split('.')[0] ?? '';
  return label ? (label[0].toUpperCase() + label.slice(1)).slice(0, 40) : '';
}

/** Estou jogando a atividade do meu canal. */
export const isPlaying = (s: Pick<VoiceState, 'status' | 'activity' | 'selfId'>) =>
  s.status === 'connected' && !!s.activity && s.activity.players.some((p) => p.socketId === s.selfId);

// --- Lista de jogos ---------------------------------------------------------------

/** serverId (ou DM_SERVER, só os de fábrica) → jogos; undefined = ainda não carregou */
export const useActivityGames = create<{ byServer: Record<string, ActivityGame[] | undefined> }>(() => ({ byServer: {} }));

export function setGames(serverId: string, games: ActivityGame[]) {
  useActivityGames.setState((s) => ({ byServer: { ...s.byServer, [serverId]: games } }));
}

export async function loadGames(serverId: string) {
  const games =
    serverId === DM_SERVER
      ? await api<ActivityGame[]>('/activities/builtin')
      : await api<ActivityGame[]>(`/servers/${encodeURIComponent(serverId)}/activities`);
  setGames(serverId, games);
  return games;
}

export async function uploadGame(
  serverId: string,
  file: File,
  meta: { name: string; description: string },
  onProgress: (loaded: number) => void,
) {
  const q = new URLSearchParams({ name: meta.name, description: meta.description });
  const game = await uploadFile<ActivityGame>(`/servers/${encodeURIComponent(serverId)}/activities?${q}`, file, onProgress);
  addToList(serverId, game);
  return game;
}

function addToList(serverId: string, game: ActivityGame) {
  const list = useActivityGames.getState().byServer[serverId];
  if (list && !list.some((g) => g.id === game.id)) setGames(serverId, [...list, game]);
}

/** Jogo por link: o servidor confere o site antes (se existe e se deixa abrir dentro do app). */
export async function addLinkGame(serverId: string, data: { url: string; name: string; description: string }) {
  const game = await api<ActivityGame>(`/servers/${encodeURIComponent(serverId)}/activities/link`, { method: 'POST', body: data });
  addToList(serverId, game);
  return game;
}

export async function deleteGame(game: ActivityGame) {
  await api(`/activities/${encodeURIComponent(game.id)}`, { method: 'DELETE' });
  if (!game.serverId) return;
  const list = useActivityGames.getState().byServer[game.serverId];
  if (list) setGames(game.serverId, list.filter((g) => g.id !== game.id));
}

// --- Abrir, entrar, sair ----------------------------------------------------------

/** Última partida que joguei (para voltar sozinho se a conexão cair no meio). */
let lastPlayed: { channelId: string; sessionId: string } | null = null;
/** Fui eu que saí ou encerrei: sem aviso de "a atividade acabou" (se saio sozinho, ela acaba junto). */
let leftByMe = false;

async function ask(event: string, payload?: unknown): Promise<boolean> {
  const socket = getSocket();
  if (useVoice.getState().status !== 'connected' || !socket?.connected) {
    toast('Entre numa chamada para jogar.');
    return false;
  }
  leftByMe = false;
  try {
    const res = (await socket.timeout(8000).emitWithAck(event, payload ?? {})) as { ok?: boolean; error?: string };
    if (res.ok) {
      useVoice.setState({ focus: ACTIVITY_TILE });
      return true;
    }
    toast(res.error ?? 'Não foi possível abrir a atividade.');
  } catch {
    toast('O servidor não respondeu. Tente de novo.');
  }
  return false;
}

/** Quem pode transmitir no canal (permissão de vídeo) pode abrir um jogo. */
export function canStartActivity() {
  const v = useVoice.getState();
  return can(myAccess(v.serverId, v.channelId), Perm.VIDEO);
}

export async function startActivity(game: ActivityGame) {
  if (!canStartActivity()) {
    toast('Seu cargo não permite abrir atividades neste canal.');
    return false;
  }
  const ok = await ask('act:start', { gameId: game.id });
  // Ainda dentro do clique (o navegador só deixa abrir janela logo depois de um clique).
  if (ok && opensOutside(game)) openOutside(game);
  return ok;
}

/** Entrar no jogo aberto no canal. reopen=false: voltando sozinho depois de a conexão cair (sem abrir janela de novo). */
export async function joinActivity(opts: { reopen?: boolean } = {}) {
  const ok = await ask('act:join');
  const s = useVoice.getState().activity;
  if (ok && opts.reopen !== false && s && opensOutside(s)) openOutside(s);
  return ok;
}

export function leaveActivity() {
  leftByMe = true;
  lastPlayed = null;
  getSocket()?.emit('act:leave');
}

export function stopActivity() {
  leftByMe = true;
  lastPlayed = null;
  getSocket()?.emit('act:stop');
}

/** Encerrar para todos: quem abriu, o anfitrião ou quem modera a voz do canal. */
export function canStopActivity(s: Pick<VoiceState, 'activity' | 'selfId' | 'serverId' | 'channelId'>) {
  const a = s.activity;
  if (!a) return false;
  const me = useApp.getState().me?.id;
  return a.hostSocketId === s.selfId || a.startedBy === me || can(myAccess(s.serverId, s.channelId), Perm.MOVE_MEMBERS);
}

/** O motor de voz entrou (ou voltou) no canal: se a conexão caiu no meio do jogo, volta para ele. */
export function activityAfterJoin(channelId: string, session: ActivitySession | null, recovering: boolean) {
  const was = lastPlayed;
  lastPlayed = null;
  if (recovering && session && was && was.channelId === channelId && was.sessionId === session.id) void joinActivity({ reopen: false });
}

// --- Ponte com o jogo (postMessage) -------------------------------------------------

const MARK = 'opendiscord-activity';
/** Mensagem entre jogadores: o mesmo limite do servidor. */
const MAX_MESSAGE_BYTES = 16 * 1024;
const MAX_VALUE_CHARS = 512 * 1024;
const MAX_GAME_STORAGE_CHARS = 1024 * 1024;

let frame: HTMLIFrameElement | null = null;
let frameSession: { id: string; gameId: string } | null = null;
/** O jogo já disse "oi" (o SDK carregou): daqui em diante recebe o estado. */
let frameReady = false;

/** O <iframe> do jogo que está na tela (null quando sai). */
export function bindActivityFrame(el: HTMLIFrameElement | null, session: { id: string; gameId: string } | null) {
  frame = el;
  frameSession = el ? session : null;
  frameReady = false;
}

function postToFrame(msg: Record<string, unknown>) {
  // O jogo tem origem opaca ("null"): não há outro alvo possível além de '*'.
  frame?.contentWindow?.postMessage({ ...msg, __od: MARK }, '*');
}

function playerInfo(userId: string) {
  const app = useApp.getState();
  const v = useVoice.getState();
  const m = app.details[v.serverId ?? '']?.members.find((x) => x.id === userId);
  const u = m ?? (app.me?.id === userId ? app.me : undefined);
  const avatar = u?.avatarUrl ? new URL(u.avatarUrl, location.href).href : null;
  return { id: userId, name: m?.nickname || u?.displayName || u?.username || 'Jogador', avatar };
}

/** O que o SDK recebe: quem sou eu, quem joga e quem é o anfitrião (ids de usuário). */
function sdkState() {
  const v = useVoice.getState();
  const s = v.activity;
  const meId = useApp.getState().me?.id ?? '';
  if (!s) return null;
  const ids: string[] = [];
  for (const p of s.players) if (!ids.includes(p.userId)) ids.push(p.userId);
  return {
    sessionId: s.id,
    gameId: s.gameId,
    me: playerInfo(meId),
    players: ids.map(playerInfo),
    hostId: s.players.find((p) => p.socketId === s.hostSocketId)?.userId ?? ids[0] ?? null,
  };
}

function pushState() {
  if (!frameReady || !frameSession || useVoice.getState().activity?.id !== frameSession.id) return;
  const state = sdkState();
  if (state) postToFrame({ type: 'state', state });
}

const storageKey = (gameId: string, key: string) => `opendiscord.activity.${useApp.getState().me?.id ?? ''}.${gameId}.${key}`;

function storageOp(op: unknown, key: unknown, value: unknown): string | null {
  if (!frameSession) throw new Error('O jogo não está mais aberto.');
  if (typeof key !== 'string' || !key || key.length > 64) throw new Error('Chave inválida (1 a 64 caracteres).');
  const k = storageKey(frameSession.gameId, key);
  if (op === 'get') return localStorage.getItem(k);
  if (op === 'remove') {
    localStorage.removeItem(k);
    return null;
  }
  if (op !== 'set') throw new Error('Operação desconhecida.');
  if (typeof value !== 'string') throw new Error('O valor precisa ser texto (use JSON.stringify).');
  if (value.length > MAX_VALUE_CHARS) throw new Error('Valor grande demais (até 512 KB por chave).');
  // Todas as chaves do jogo juntas: até 1 MB (o resto do armazenamento é do app).
  const prefix = storageKey(frameSession.gameId, '');
  let used = value.length;
  for (let i = 0; i < localStorage.length; i++) {
    const other = localStorage.key(i);
    if (other && other !== k && other.startsWith(prefix)) used += localStorage.getItem(other)?.length ?? 0;
  }
  if (used > MAX_GAME_STORAGE_CHARS) throw new Error('O jogo passou do espaço dele (1 MB).');
  localStorage.setItem(k, value);
  return null;
}

function onFrameMessage(e: MessageEvent) {
  if (!frame || e.source !== frame.contentWindow) return;
  const m = e.data as { __od?: unknown; type?: unknown; [k: string]: unknown } | null;
  if (!m || typeof m !== 'object' || m.__od !== MARK) return;
  if (m.type === 'hello') {
    const state = sdkState();
    if (!state || !frameSession || state.sessionId !== frameSession.id) return;
    frameReady = true;
    postToFrame({ type: 'init', state });
    return;
  }
  if (!frameReady) return;
  if (m.type === 'send') {
    // Só o que vira JSON passa (nada de binário nem objetos especiais), até 16 KB.
    let json: string | undefined;
    try {
      json = JSON.stringify(m.data ?? null);
    } catch {
      return;
    }
    if (json === undefined || json.length > MAX_MESSAGE_BYTES) return;
    getSocket()?.emit('act:send', { data: JSON.parse(json) as unknown, to: typeof m.to === 'string' ? m.to : null });
  } else if (m.type === 'storage') {
    let reply: Record<string, unknown>;
    try {
      reply = { value: storageOp(m.op, m.key, m.value) };
    } catch (err) {
      reply = { error: err instanceof Error ? err.message : 'Não foi possível salvar.' };
    }
    postToFrame({ type: 'reply', id: m.id, ...reply });
  }
}

if (typeof window !== 'undefined') window.addEventListener('message', onFrameMessage);

// --- Eventos do servidor ------------------------------------------------------------

export function attachActivitySocket(socket: Socket) {
  // A atividade do canal começou, alguém entrou ou saiu, o anfitrião mudou, ou acabou.
  socket.on('act:state', ({ channelId, session }: { channelId: string; session: ActivitySession | null }) => {
    const before = useVoice.getState();
    if (before.status === 'idle' || before.channelId !== channelId) return;
    const wasPlaying = isPlaying(before);
    useVoice.setState((s) => ({
      activity: session,
      focus: !session && s.focus === ACTIVITY_TILE ? null : s.focus,
    }));
    const after = useVoice.getState();
    const meId = useApp.getState().me?.id;
    if (isPlaying(after) && session) lastPlayed = { channelId, sessionId: session.id };
    if (!before.activity && session && session.startedBy !== meId) playSound('streamStart');
    if (wasPlaying && !session && !leftByMe) toast('A atividade foi encerrada.');
    if (!session) leftByMe = false;
    pushState();
  });
  // Mensagem de outro jogador para o meu jogo.
  socket.on('act:msg', ({ sessionId, from, data }: { sessionId: string; from: string; data: unknown }) => {
    if (!frameReady || !frameSession || frameSession.id !== sessionId) return;
    postToFrame({ type: 'message', from, data });
  });
  // Alguém enviou ou apagou um jogo do servidor.
  socket.on('activities:update', ({ serverId, games }: { serverId: string; games: ActivityGame[] }) => {
    if (useActivityGames.getState().byServer[serverId] !== undefined) setGames(serverId, games);
  });
}

// --- Onde o jogo aparece --------------------------------------------------------------

/**
 * O <iframe> do jogo fica num lugar só (ActivityFrame, na raiz do app) e é posicionado
 * por cima do quadro da atividade: trocar o destaque ou sair do canal não recarrega o
 * jogo. Sem quadro na tela (fui para outro canal), vira uma janelinha no canto.
 */
export const useActivitySlot = create<{ slot: HTMLElement | null }>(() => ({ slot: null }));
