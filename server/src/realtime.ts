import { randomBytes } from 'node:crypto';
import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { verifyToken } from './auth.js';
import { botTokenOf, isBot, verifyBotToken } from './bots.js';
import { hasPanel, isSuperadmin } from './superadmin.js';
import { ICE_SERVERS, MAX_VOICE_PARTICIPANTS } from './config.js';
import { companionIdentity, companionToken, removeFromVoice, updateVoiceGrants, voiceToken, type VoiceGrants } from './livekit.js';
import { voiceMode } from './voiceMode.js';
import { has, Perm } from './permissions.js';
import { canView, channelAccess, getChannelAccess, loadSnapshot, visibleChannelIds, type PermSnapshot } from './channel-perms.js';
import { q } from './db.js';
import { audit, memberTarget } from './audit.js';
import { getChannel, getMessage, getServer, getUser, insertSystemMessage, listChannels, mediaUrl, serverIdsForUser, toPublicUser, type PublicUser } from './repo.js';
import { approvedGame, cleanColor, cleanExe, closeSession, iconFromApp, openSession, seenGame } from './games.js';
import { getGame } from './activities.js';
import { cleanDeadlock, type DeadlockInfo } from './deadlockDetail.js';
import { cleanCs2, type Cs2Info } from './cs2Detail.js';
import { hasTurbo, turboSound } from './turbo.js';
import { linkTableVoice, registerTableHandlers, tableVoiceJoined } from './table.js';
import { inOffice, officeOfVoiceChannel, onOfficeLeave, registerOfficeHandlers } from './office.js';
import { WEB_BUILD } from './webBuild.js';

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
  /** silenciado por um moderador (vale em todas as chamadas do servidor) */
  serverMuted: boolean;
  /** ensurdecido por um moderador */
  serverDeafened: boolean;
  /** id do MediaStream de microfone+câmera, para o outro lado saber qual stream é qual */
  userStreamId: string | null;
  /** id do MediaStream da transmissão de tela */
  screenStreamId: string | null;
  joinedAt: number;
  /** desde quando o canal tem gente (igual para todos nele; zera quando o canal esvazia) */
  channelSince: number;
  /** S6: está no canal de ausentes (ninguém fala lá) */
  afk?: boolean;
  /** está passando um vídeo do YouTube para o canal (Assistir juntos) */
  youtube?: boolean;
  /** nome do jogo da atividade do canal, se a pessoa está jogando */
  activity?: string | null;
  /** lives (socketId de quem transmite, no mesmo canal) que a pessoa está assistindo agora */
  watching: string[];
  /** desde quando está transmitindo a tela (modo TV: "ao vivo há 12 min") */
  screenSince?: number;
  /** modo TV: contas que assistem a esta live por uma TV (fora da chamada) */
  tvWatchers?: string[];
  /** webcam junto da tela: quem assiste à live vê a câmera de quem transmite num canto */
  liveCam?: LiveCam | null;
  /** celular como câmera: a câmera da pessoa vem de outro aparelho da mesma conta */
  phoneCam?: boolean;
}

export interface LiveCam {
  corner: 'tl' | 'tr' | 'bl' | 'br';
  size: 's' | 'm' | 'l';
}

/** Painel de sons: até SOUND_BURST efeitos seguidos por pessoa a cada SOUND_WINDOW_MS. */
const SOUND_BURST = 10;
const SOUND_WINDOW_MS = 10_000;
/** socketId -> quando tocou os últimos efeitos (fora do participante: não vai para os clientes) */
const soundTimes = new Map<string, number[]>();
/** Último "pedir live" de cada par (quem pediu → para quem), para não virar spam. */
const liveAsks = new Map<string, number>();
const LIVE_ASK_COOLDOWN_MS = 30_000;
/** "quem assiste>quem transmite" → quando avisou que começou a assistir (um aviso a cada 10 s por par). */
const viewerPings = new Map<string, number>();
const VIEWER_PING_EVERY_MS = 10_000;

/**
 * Assistir juntos (YouTube): um vídeo por canal de voz. O servidor só guarda o estado
 * (qual vídeo, tocando ou pausado, em que segundo e quando); cada app toca o vídeo
 * no próprio player e se acerta por esse estado. Só quem passou o vídeo controla.
 */
interface YoutubeSession {
  videoId: string;
  title: string | null;
  ownerSocketId: string;
  ownerUserId: string;
  playing: boolean;
  /** segundo do vídeo no instante `at` */
  position: number;
  /** relógio do servidor (ms) em que `position` valia */
  at: number;
}
const youtube = new Map<string, YoutubeSession>(); // chave: channelId

/**
 * Atividades: um jogo web por canal de voz. Cada pessoa roda o jogo no próprio app; o
 * servidor guarda quem está jogando e repassa as mensagens do jogo entre os jogadores.
 * Quem abre é o anfitrião; se sair, passa para quem entrou primeiro depois dele. Sem
 * jogadores, a atividade acaba.
 */
interface ActivitySession {
  /** muda a cada vez que o jogo é aberto (o jogo pode usar como id da partida) */
  id: string;
  gameId: string;
  name: string;
  /** página inicial e ícone do jogo (caminhos dentro de /api/activities/files/<gameId>/) */
  entry: string;
  icon: string | null;
  /** jogo por link: o site; embed=false quando o site não deixa ser aberto dentro de outro */
  url: string | null;
  embed: boolean;
  startedBy: string;
  startedAt: number;
  hostSocketId: string;
  /** socketIds, na ordem em que entraram */
  players: string[];
}
const activities = new Map<string, ActivitySession>(); // chave: channelId
/** Mensagens do jogo: até ACT_BURST por pessoa a cada ACT_WINDOW_MS, de até ACT_MAX_BYTES cada. */
const ACT_BURST = 120;
const ACT_WINDOW_MS = 2000;
const ACT_MAX_BYTES = 16 * 1024;
/** socketId -> janela atual de mensagens do jogo */
const actTimes = new Map<string, { start: number; n: number }>();

let io: Server | undefined;

/**
 * Chamadas em conversa privada (D5) usam este "servidor" nos estados de voz, igual ao
 * id local que o app usa para as conversas. Nunca vira consulta de servidor real.
 */
export const DM_VOICE = '@me';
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

// --- Presença (U1) ----------------------------------------------------------

/** Status escolhido pela pessoa; "invisível" aparece como offline para os outros. */
export type ChosenStatus = 'online' | 'idle' | 'dnd' | 'invisible';
/** O que os outros veem. */
export type Presence = 'online' | 'idle' | 'dnd' | 'offline';

const chosenStatus = new Map<string, ChosenStatus>();
/** sockets cujo app está sem uso há alguns minutos (o cliente avisa) */
const idleSockets = new Set<string>();
/** sockets cujo app está escondido (aba em segundo plano, app minimizado; o cliente avisa) */
const hiddenSockets = new Set<string>();
const lastPresence = new Map<string, Presence>();

export function presenceOf(userId: string): Presence {
  const sockets = socketsByUser.get(userId);
  if (!sockets || sockets.size === 0) return 'offline';
  const chosen = chosenStatus.get(userId) ?? 'online';
  if (chosen === 'invisible') return 'offline';
  if (chosen === 'dnd' || chosen === 'idle') return chosen;
  return [...sockets].every((id) => idleSockets.has(id)) ? 'idle' : 'online';
}

/** Online para os outros (invisível conta como offline). */
export const isOnline = (userId: string) => presenceOf(userId) !== 'offline';

/** Recalcula e, se mudou, avisa servidores e amigos. */
async function refreshPresence(userId: string) {
  const now = presenceOf(userId);
  if ((lastPresence.get(userId) ?? 'offline') === now) return;
  if (now === 'offline') lastPresence.delete(userId);
  else lastPresence.set(userId, now);
  await broadcastPresence(userId, now, await serverIdsForUser(userId));
}

// --- Tempo online e em chamada (U8: insígnias) ---------------------------------

/** userId → desde quando a pessoa está com o app aberto e em uso (alguma conexão não ausente). */
const activeSince = new Map<string, number>();
/** socketId → desde quando conta o tempo em chamada desta conexão. */
const voiceSince = new Map<string, number>();

/**
 * Espirro do Turbo: quem tem Turbo entra na chamada fazendo barulho. O aviso vai para a sala toda
 * (a pessoa também) antes da resposta do voice:join e do voice:peer-joined, e o app troca o som de
 * entrada pelo espirro (ou pelo som próprio da pessoa, `sound`). Uma vez a cada 15 s por pessoa,
 * para não virar buzina de quem entra e sai.
 */
const TURBO_JOIN_EVERY = 15_000;
const turboJoinAt = new Map<string, number>();
function turboJoin(socket: Socket, userId: string, channelId: string) {
  if (!hasTurbo(userId)) return;
  const now = Date.now();
  if (now - (turboJoinAt.get(userId) ?? 0) < TURBO_JOIN_EVERY) return;
  turboJoinAt.set(userId, now);
  const payload = { socketId: socket.id, userId, sound: turboSound(userId) };
  socket.emit('voice:turbo-join', payload);
  socket.to(voiceRoom(channelId)).emit('voice:turbo-join', payload);
}
/** Tempo ainda não gravado em user_stats (ms), por pessoa. */
const unsavedOnline = new Map<string, number>();
const unsavedVoice = new Map<string, number>();

function addTime(map: Map<string, number>, userId: string, ms: number) {
  if (ms > 0) map.set(userId, (map.get(userId) ?? 0) + ms);
}

/**
 * A pessoa está olhando o Concord agora (alguma conexão visível e em uso). Aí o próprio app
 * avisa das novidades e o push (notificação com o app fechado) não precisa ir.
 */
export function isWatching(userId: string): boolean {
  const sockets = socketsByUser.get(userId);
  return !!sockets && [...sockets].some((id) => !idleSockets.has(id) && !hiddenSockets.has(id));
}

/** Status escolhido (online, ausente, não perturbe, invisível), se a pessoa está conectada. */
export const chosenStatusOf = (userId: string): ChosenStatus | undefined => chosenStatus.get(userId);

/** Com o app aberto e em uso: o status escolhido não importa, mas ausente (sem mexer) não conta. */
function inUse(userId: string): boolean {
  const sockets = socketsByUser.get(userId);
  return !!sockets && sockets.size > 0 && ![...sockets].every((id) => idleSockets.has(id));
}

/** Fecha o trecho online em andamento e, se a pessoa continua em uso, abre outro agora. */
function markOnline(userId: string, now = Date.now()) {
  const since = activeSince.get(userId);
  if (since !== undefined) addTime(unsavedOnline, userId, now - since);
  if (inUse(userId)) activeSince.set(userId, now);
  else activeSince.delete(userId);
}

/** Fecha o trecho em chamada da conexão (o canal de ausentes não conta); `stop` = saiu da chamada. */
function markVoice(socketId: string, now = Date.now(), stop = false) {
  const p = voice.get(socketId);
  const since = voiceSince.get(socketId);
  if (p && since !== undefined && !p.afk) addTime(unsavedVoice, p.userId, now - since);
  if (stop || !p) voiceSince.delete(socketId);
  else voiceSince.set(socketId, now);
}

export interface UnsavedTime {
  onlineMs: number;
  voiceMs: number;
}

/** Entrega (e zera) o tempo online e em chamada ainda não gravado de cada pessoa. */
export function takeUnsavedTimes(): Map<string, UnsavedTime> {
  const now = Date.now();
  for (const userId of [...activeSince.keys()]) markOnline(userId, now);
  for (const socketId of [...voiceSince.keys()]) markVoice(socketId, now);
  const out = new Map<string, UnsavedTime>();
  for (const [userId, ms] of unsavedOnline) out.set(userId, { onlineMs: ms, voiceMs: 0 });
  for (const [userId, ms] of unsavedVoice) out.set(userId, { onlineMs: out.get(userId)?.onlineMs ?? 0, voiceMs: ms });
  unsavedOnline.clear();
  unsavedVoice.clear();
  return out;
}

/** Devolve um tempo que não conseguiu ser gravado (tenta de novo na próxima vez). */
export function restoreUnsavedTimes(times: Map<string, UnsavedTime>) {
  for (const [userId, t] of times) {
    addTime(unsavedOnline, userId, t.onlineMs);
    addTime(unsavedVoice, userId, t.voiceMs);
  }
}

/** O que ainda não está no banco, contando o trecho em andamento (valor ao vivo no perfil). */
export function liveTimes(userId: string): UnsavedTime {
  const now = Date.now();
  let onlineMs = unsavedOnline.get(userId) ?? 0;
  const since = activeSince.get(userId);
  if (since !== undefined) onlineMs += now - since;
  let voiceMs = unsavedVoice.get(userId) ?? 0;
  for (const [socketId, at] of voiceSince) {
    const p = voice.get(socketId);
    if (p?.userId === userId && !p.afk) voiceMs += now - at;
  }
  return { onlineMs, voiceMs };
}

/** Todas as pessoas com o app aberto agora (inclusive invisíveis). */
export const connectedUserIds = () => [...socketsByUser.keys()];

// --- Jogando agora (app desktop) ----------------------------------------------

/** socketId → executável do jogo que o app desktop daquela conexão está vendo. */
const gameBySocket = new Map<string, string>();
/** socketId → quando o jogo atual daquela conexão começou (ms). */
const gameSinceBySocket = new Map<string, number>();
/** socketId → sessão aberta no histórico. */
const sessionBySocket = new Map<string, Promise<string | null>>();
/**
 * socketId → desde quando a pessoa está ausente (sem teclado/mouse) com o jogo aberto. Nesse
 * tempo o contador fica parado e a sessão do histórico fica fechada; ao voltar, o início
 * (gameSinceBySocket) anda para frente o tanto que ficou parado.
 */
const idleSinceBySocket = new Map<string, number>();
/** Detalhe da partida que o app manda (placar do Valorant: "Competitivo · Ascent · 8–5"). */
const detailBySocket = new Map<string, string>();
/** Grupo, elo e última partida do Valorant (app desktop). */
type ValorantInfo = {
  state: string;
  map: string;
  queue: string;
  ally: number;
  enemy: number;
  partySize: number;
  partyId: string;
  party: string[];
  rank: string;
  /** Jogadores da partida (aliados primeiro); elo só dos aliados. */
  players: ValorantPlayer[];
  /** custom: partida personalizada (não conta no Triunfo nem na Resiliência) */
  last: { won: boolean | null; ally: number; enemy: number; kills: number; deaths: number; assists: number; map: string; queue: string; endedAt: number; custom: boolean } | null;
};
type ValorantPlayer = { name: string; agent: string; ally: boolean; me: boolean; rank: string };
type LolPlayer = { name: string; champion: string; level: number; kills: number; deaths: number; assists: number; cs: number; ally: boolean; me: boolean; rank: string };
const valorantBySocket = new Map<string, ValorantInfo>();
/** Partida do LoL (app desktop): campeão, K/D/A, farm e placar dos times. */
type LolInfo = {
  champion: string; level: number; kills: number; deaths: number; assists: number; cs: number; gold: number; time: number;
  allyKills: number; enemyKills: number; allyTowers: number; enemyTowers: number; allyDragons: number; enemyDragons: number;
  mode: string; rank: string; players: LolPlayer[];
  /** Última partida terminada (só as da fila: sem treino nem personalizada), para o Triunfo e a Resiliência. */
  last: { won: boolean | null; champion: string; kills: number; deaths: number; assists: number; mode: string; endedAt: number } | null;
};
const lolBySocket = new Map<string, LolInfo>();
/** Deadlock (app desktop): elo, hoje, última partida e partida ao vivo (deadlockDetail.ts). */
const deadlockBySocket = new Map<string, DeadlockInfo>();
/** CS2 (app desktop): placar pela integração de estado do jogo (cs2Detail.ts). */
const cs2BySocket = new Map<string, Cs2Info>();
const vStr = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const vInt = (v: unknown, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : min);
const vBool = (v: unknown) => v === true;
/** Lista de jogadores: no máximo 10, só objetos. */
function cleanList<T>(v: unknown, each: (o: Record<string, unknown>) => T): T[] {
  if (!Array.isArray(v)) return [];
  return v
    .slice(0, 10)
    .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x))
    .map(each);
}
const cleanLolPlayer = (o: Record<string, unknown>): LolPlayer => ({
  name: vStr(o.name, 40), champion: vStr(o.champion, 30), level: vInt(o.level, 0, 30),
  kills: vInt(o.kills, 0, 999), deaths: vInt(o.deaths, 0, 999), assists: vInt(o.assists, 0, 999), cs: vInt(o.cs, 0, 9999),
  ally: vBool(o.ally), me: vBool(o.me), rank: vStr(o.rank, 30),
});
const cleanValorantPlayer = (o: Record<string, unknown>): ValorantPlayer => {
  const ally = vBool(o.ally);
  // Elo de inimigo não passa, nem se o app mandar.
  return { name: vStr(o.name, 40), agent: vStr(o.agent, 30), ally, me: vBool(o.me), rank: ally ? vStr(o.rank, 30) : '' };
};
function cleanLol(v: unknown): LolInfo | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const n = (k: string, max = 999) => vInt(o[k], 0, max);
  const l = o.last && typeof o.last === 'object' ? (o.last as Record<string, unknown>) : null;
  return {
    champion: vStr(o.champion, 30), level: n('level', 30), kills: n('kills'), deaths: n('deaths'), assists: n('assists'),
    cs: n('cs', 9999), gold: n('gold', 999_999), time: n('time', 36_000),
    allyKills: n('allyKills'), enemyKills: n('enemyKills'), allyTowers: n('allyTowers', 30), enemyTowers: n('enemyTowers', 30),
    allyDragons: n('allyDragons', 10), enemyDragons: n('enemyDragons', 10), mode: vStr(o.mode, 30), rank: vStr(o.rank, 40),
    players: cleanList(o.players, cleanLolPlayer),
    last: l
      ? {
          won: typeof l.won === 'boolean' ? l.won : null,
          champion: vStr(l.champion, 30),
          kills: vInt(l.kills, 0, 999),
          deaths: vInt(l.deaths, 0, 999),
          assists: vInt(l.assists, 0, 999),
          mode: vStr(l.mode, 30),
          endedAt: vInt(l.endedAt, 0, 8_640_000_000_000_000),
        }
      : null,
  };
}
function cleanValorant(v: unknown): ValorantInfo | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const l = o.last && typeof o.last === 'object' ? (o.last as Record<string, unknown>) : null;
  return {
    state: vStr(o.state, 16),
    map: vStr(o.map, 30),
    queue: vStr(o.queue, 30),
    ally: vInt(o.ally, 0, 99),
    enemy: vInt(o.enemy, 0, 99),
    partySize: vInt(o.partySize, 1, 5),
    partyId: vStr(o.partyId, 64),
    party: Array.isArray(o.party) ? o.party.slice(0, 4).map((x) => vStr(x, 40)).filter(Boolean) : [],
    rank: vStr(o.rank, 30),
    players: cleanList(o.players, cleanValorantPlayer),
    last: l
      ? {
          won: typeof l.won === 'boolean' ? l.won : null,
          ally: vInt(l.ally, 0, 99),
          enemy: vInt(l.enemy, 0, 99),
          kills: vInt(l.kills, 0, 999),
          deaths: vInt(l.deaths, 0, 999),
          assists: vInt(l.assists, 0, 999),
          map: vStr(l.map, 30),
          queue: vStr(l.queue, 30),
          endedAt: vInt(l.endedAt, 0, 8_640_000_000_000_000),
          custom: l.custom === true,
        }
      : null,
  };
}

/** Placar já limpo dos jogos que têm resultado de partida (Triunfo e Resiliência, em badges.ts). */
export type MatchDetail = { valorant: ValorantInfo | null; lol: LolInfo | null; deadlock: DeadlockInfo | null; cs2: Cs2Info | null };
const matchDetailHooks: ((userId: string, info: MatchDetail) => void)[] = [];
/** Avisos de "chegou placar novo de um jogo" (a última partida pode ter terminado). */
export function onMatchDetail(hook: (userId: string, info: MatchDetail) => void) {
  matchDetailHooks.push(hook);
}

/** Fecha a sessão de histórico da conexão (parou de jogar, trocou de jogo, ficou ausente ou desconectou). */
function endSession(socketId: string, at = Date.now()) {
  const pending = sessionBySocket.get(socketId);
  sessionBySocket.delete(socketId);
  void pending
    ?.then((id) => (id ? closeSession(id, at) : undefined))
    .catch((err) => console.error('[jogos] fechar sessão', err));
}
/** Último "jogando" avisado de cada pessoa (para só avisar quando muda). */
/** since: início descontando o tempo ausente; pausedAt: ausente desde (contador parado). */
type Activity = { name: string; icon: string | null; color: string | null; since: number; pausedAt: number | null; detail: string | null; valorant: ValorantInfo | null; lol: LolInfo | null; deadlock: DeadlockInfo | null; cs2: Cs2Info | null };
const lastActivity = new Map<string, Activity>();

/** Jogo que os outros veem (só aprovado, e nunca para quem está invisível). */
export function activityOf(userId: string): Activity | null {
  if (presenceOf(userId) === 'offline') return null;
  for (const id of socketsByUser.get(userId) ?? []) {
    const exe = gameBySocket.get(id);
    const game = exe ? approvedGame(exe) : null;
    if (game) return { ...game, since: gameSinceBySocket.get(id) ?? Date.now(), pausedAt: idleSinceBySocket.get(id) ?? null, detail: detailBySocket.get(id) ?? null, valorant: valorantBySocket.get(id) ?? null, lol: lolBySocket.get(id) ?? null, deadlock: deadlockBySocket.get(id) ?? null, cs2: cs2BySocket.get(id) ?? null };
  }
  return null;
}

async function refreshActivity(userId: string) {
  const game = activityOf(userId);
  const before = lastActivity.get(userId) ?? null;
  if (before?.name === game?.name && before?.icon === game?.icon && before?.color === game?.color && before?.since === game?.since && before?.pausedAt === game?.pausedAt && before?.detail === game?.detail && JSON.stringify(before?.valorant ?? null) === JSON.stringify(game?.valorant ?? null) && JSON.stringify(before?.lol ?? null) === JSON.stringify(game?.lol ?? null) && JSON.stringify(before?.deadlock ?? null) === JSON.stringify(game?.deadlock ?? null) && JSON.stringify(before?.cs2 ?? null) === JSON.stringify(game?.cs2 ?? null)) return;
  if (before && before.name !== game?.name) gameEnded.set(userId, { name: before.name, at: Date.now() });
  if (game) lastActivity.set(userId, game);
  else lastActivity.delete(userId);
  const payload = { userId, game: game?.name ?? null, icon: game?.icon ?? null, color: game?.color ?? null, since: game?.since ?? null, pausedAt: game?.pausedAt ?? null, detail: game?.detail ?? null, valorant: game?.valorant ?? null, lol: game?.lol ?? null, deadlock: game?.deadlock ?? null, cs2: game?.cs2 ?? null };
  for (const id of await serverIdsForUser(userId)) emitToServer(id, 'activity', payload);
  const friends = await q.all<{ target_id: string }>(
    `SELECT target_id FROM relationships WHERE user_id = $1 AND kind = 'friend'`,
    userId,
  );
  for (const f of friends) emitToUser(f.target_id, 'activity', payload);
  // A própria pessoa também vê o seu contador (mesmo sem servidor/amigo em comum).
  emitToUser(userId, 'activity', payload);
}

// --- "Fulano iniciou tal jogo" para os amigos ------------------------------------

/** Último jogo de cada pessoa e quando parou: reconectar ou reabrir logo em seguida não avisa de novo. */
const gameEnded = new Map<string, { name: string; at: number }>();
const GAME_RESTART_GRACE_MS = 3 * 60_000;

/** Onde a pessoa está jogando, do jeito que cada amigo pode ver (null = sem servidor em comum). */
type GamePlace = { serverId: string; serverName: string; channelId: string | null; channelName: string | null };

/**
 * O app desktop acabou de ver um jogo novo (`prevName` = o que os outros viam antes). Avisa os
 * amigos conectados só se a pessoa abriu o jogo já dentro de uma chamada (abriu antes e entrou na
 * chamada depois: não avisa) e está online ou ausente (não perturbe e invisível: ninguém fica
 * sabendo). Cada amigo vê o servidor só se for membro dele, e o canal só se puder ver o canal.
 */
async function announceGameStart(userId: string, exe: string, prevName: string | null) {
  const game = approvedGame(exe);
  if (!game || game.name === prevName || isBot(userId)) return;
  const status = presenceOf(userId);
  if (status !== 'online' && status !== 'idle') return;
  const call = [...voice.values()].find((p) => p.userId === userId && !p.afk);
  if (!call) return;
  const ended = gameEnded.get(userId);
  if (ended?.name === game.name && Date.now() - ended.at < GAME_RESTART_GRACE_MS) return;
  const friends = (await q.all<{ target_id: string }>(`SELECT target_id FROM relationships WHERE user_id = $1 AND kind = 'friend'`, userId))
    .map((f) => f.target_id)
    .filter((id) => (socketsByUser.get(id)?.size ?? 0) > 0);
  if (!friends.length) return;
  const user = await getUser(userId);
  if (!user) return;
  const placeFor = new Map<string, GamePlace>();
  if (call.serverId !== DM_VOICE) {
    const [snap, server, channel] = await Promise.all([
      loadSnapshot(call.serverId, friends),
      q.one<{ name: string }>('SELECT name FROM servers WHERE id = $1', call.serverId),
      getChannel(call.channelId),
    ]);
    if (snap && server) {
      for (const id of friends) {
        if (!channelAccess(snap, id, call.channelId)) continue; // não é membro do servidor
        const sees = canView(snap, id, call.channelId);
        placeFor.set(id, {
          serverId: call.serverId,
          serverName: server.name,
          channelId: sees ? call.channelId : null,
          channelName: sees ? (channel?.name ?? null) : null,
        });
      }
    }
  }
  const payload = { user: toPublicUser(user), game: { name: game.name, icon: game.icon, color: game.color } };
  for (const id of friends) emitToUser(id, 'friend:game', { ...payload, place: placeFor.get(id) ?? null });
}

/** O admin aprovou/renomeou/rejeitou um jogo: atualiza quem está jogando ele agora. */
export async function gameChanged(exe: string) {
  const users = new Set<string>();
  for (const [socketId, e] of gameBySocket) {
    if (e !== exe) continue;
    for (const [userId, set] of socketsByUser) if (set.has(socketId)) users.add(userId);
  }
  for (const userId of users) await refreshActivity(userId);
}

/** Quem está jogando o quê agora (para o painel de admin), por executável. */
export function playersByGame(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [userId, set] of socketsByUser) {
    for (const id of set) {
      const exe = gameBySocket.get(id);
      if (exe && !(out[exe] ??= []).includes(userId)) out[exe].push(userId);
    }
  }
  return out;
}

/** "Jogando" de quem divide servidor ou é amigo (enviado ao conectar). */
type ActivityView = { userId: string; game: string; icon: string | null; color: string | null; since: number; pausedAt: number | null; detail: string | null; valorant: ValorantInfo | null; lol: LolInfo | null; deadlock: DeadlockInfo | null; cs2: Cs2Info | null };
async function activitiesFor(userId: string): Promise<ActivityView[]> {
  const mine = new Set(await serverIdsForUser(userId));
  const friends = new Set(
    (await q.all<{ target_id: string }>(`SELECT target_id FROM relationships WHERE user_id = $1 AND kind = 'friend'`, userId)).map(
      (f) => f.target_id,
    ),
  );
  const out: ActivityView[] = [];
  for (const [other, game] of lastActivity) {
    if (other === userId || friends.has(other) || (await serverIdsForUser(other)).some((id) => mine.has(id))) out.push({ userId: other, game: game.name, icon: game.icon, color: game.color, since: game.since, pausedAt: game.pausedAt, detail: game.detail, valorant: game.valorant, lol: game.lol, deadlock: game.deadlock, cs2: game.cs2 });
  }
  return out;
}

/** A pessoa trocou o status (rota PATCH /me/status). */
export async function setChosenStatus(userId: string, status: ChosenStatus) {
  chosenStatus.set(userId, status);
  emitToUser(userId, 'status:self', { status });
  await refreshPresence(userId);
  await refreshActivity(userId);
}

/**
 * Sessão encerrada (A2): avisa e desconecta os sockets dela. Com `exceptSession`,
 * encerra todas as da pessoa menos essa (tokens antigos, sem sessão, também caem).
 */
export function disconnectSessions(userId: string, opts: { only?: string; exceptSession?: string | null }) {
  for (const socketId of [...(socketsByUser.get(userId) ?? []), ...tvSocketsOf(userId)]) {
    const socket = io?.sockets.sockets.get(socketId);
    if (!socket) continue;
    const sid = (socket.data.sessionId as string | null | undefined) ?? null;
    // Quem pede com token antigo (sem sessão) não derruba as próprias abas antigas aqui:
    // elas recebem 401 na próxima requisição.
    const hit =
      opts.only !== undefined
        ? sid === opts.only
        : opts.exceptSession === null || opts.exceptSession === undefined
          ? sid !== null
          : sid === null || sid !== opts.exceptSession;
    if (!hit) continue;
    socket.emit('session:revoked', {});
    socket.disconnect(true);
  }
}

/** B2: derruba todas as conexões de uma conta (token de bot renovado ou bot apagado). */
export function disconnectUser(userId: string) {
  for (const socketId of [...(socketsByUser.get(userId) ?? []), ...tvSocketsOf(userId)]) {
    const socket = io?.sockets.sockets.get(socketId);
    if (!socket) continue;
    socket.emit('session:revoked', {});
    socket.disconnect(true);
  }
}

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

/** Quem está em cada canal de voz; com `visible`, só os canais que a pessoa vê. */
export function voiceStates(serverId: string, visible?: Set<string>): Record<string, VoiceParticipant[]> {
  const out: Record<string, VoiceParticipant[]> = {};
  for (const p of voice.values()) {
    if (p.serverId === serverId && (!visible || visible.has(p.channelId))) (out[p.channelId] ??= []).push(p);
  }
  for (const list of Object.values(out)) list.sort((a, b) => a.joinedAt - b.joinedAt);
  return out;
}

/** Pessoas com o app aberto neste servidor agora. */
function onlineUserIds(serverId: string): string[] {
  const ids = new Set<string>();
  for (const socketId of io?.sockets.adapter.rooms.get(serverRoom(serverId)) ?? []) {
    const userId = io?.sockets.sockets.get(socketId)?.data.userId as string | undefined;
    if (userId) ids.add(userId);
  }
  return [...ids];
}

async function onlineSnapshot(serverId: string): Promise<{ snap: PermSnapshot; users: string[] } | null> {
  const users = onlineUserIds(serverId);
  if (!users.length) return null;
  const snap = await loadSnapshot(serverId, users);
  return snap ? { snap, users } : null;
}

/**
 * Manda um evento a cada pessoa online do servidor, montado com os canais que ela vê
 * (ex.: sons de canais privados só para quem vê o canal).
 */
export async function emitPerVisibility(serverId: string, event: string, build: (visible: Set<string>) => unknown) {
  const res = await onlineSnapshot(serverId);
  if (!res) return;
  for (const userId of res.users) emitToUser(userId, event, build(visibleChannelIds(res.snap, userId)));
}

/** Cada pessoa só recebe a situação dos canais de voz que ela vê. */
function broadcastVoice(serverId: string, channelId?: string) {
  scheduleTvRefresh();
  if (serverId === DM_VOICE) {
    if (channelId) void broadcastDmVoice(channelId).catch((err) => console.error('[voz] estados da conversa', err));
    return;
  }
  void onlineSnapshot(serverId)
    .then((res) => {
      if (!res) return;
      for (const userId of res.users) {
        const visible = visibleChannelIds(res.snap, userId);
        // Lido depois do await: sempre manda o estado mais recente.
        emitToUser(userId, 'voice:states', { serverId, channels: voiceStates(serverId, visible) });
      }
    })
    .catch((err) => console.error('[voz] estados', err));
}

/** Chamada de conversa privada: cada participante recebe o estado das chamadas das conversas dele. */
async function broadcastDmVoice(channelId: string) {
  const people = await q.all<{ user_id: string }>('SELECT user_id FROM dm_participants WHERE channel_id = $1', channelId);
  for (const { user_id } of people) {
    const mine = await q.all<{ channel_id: string }>('SELECT channel_id FROM dm_participants WHERE user_id = $1', user_id);
    emitToUser(user_id, 'voice:states', { serverId: DM_VOICE, channels: voiceStates(DM_VOICE, new Set(mine.map((r) => r.channel_id))) });
  }
}

/** Pode ligar na conversa: sem bloqueio e ainda amigos ou num servidor em comum. */
async function canCallDm(channelId: string, userId: string): Promise<string | null> {
  const group = await q.one<{ dm_group: boolean }>('SELECT dm_group FROM channels WHERE id = $1', channelId);
  if (group?.dm_group) {
    const inside = await q.one('SELECT 1 FROM dm_participants WHERE channel_id = $1 AND user_id = $2', channelId, userId);
    return inside ? null : 'Conversa não encontrada.';
  }
  const other = await q.one<{ user_id: string }>(
    'SELECT user_id FROM dm_participants WHERE channel_id = $1 AND user_id <> $2',
    channelId,
    userId,
  );
  if (!other) return 'Conversa não encontrada.';
  const rel = await q.all<{ user_id: string; kind: string }>(
    `SELECT user_id, kind FROM relationships WHERE (user_id = $1 AND target_id = $2) OR (user_id = $2 AND target_id = $1)`,
    userId,
    other.user_id,
  );
  if (rel.some((r) => r.kind === 'blocked')) return 'Não é possível ligar para esta pessoa.';
  if (rel.some((r) => r.kind === 'friend')) return null;
  const policy = await q.one<{ dm_policy: string }>('SELECT dm_policy FROM users WHERE id = $1', other.user_id);
  if (policy?.dm_policy === 'friends') return 'Essa pessoa só recebe chamadas de amigos.';
  const shared = await q.one(
    'SELECT 1 FROM members a JOIN members b ON b.server_id = a.server_id WHERE a.user_id = $1 AND b.user_id = $2 LIMIT 1',
    userId,
    other.user_id,
  );
  return shared ? null : 'Vocês precisam ser amigos ou estar num mesmo servidor para conversar.';
}

/** Toca para quem ainda não está na chamada da conversa; para de tocar quando a chamada esvazia. */
async function ringDm(channelId: string, callerId: string) {
  const inCall = new Set([...voice.values()].filter((p) => p.channelId === channelId).map((p) => p.userId));
  const people = await q.all<{ user_id: string }>('SELECT user_id FROM dm_participants WHERE channel_id = $1', channelId);
  for (const { user_id } of people) {
    if (!inCall.has(user_id)) emitToUser(user_id, 'call:ring', { channelId, callerId });
  }
}

/** M12: aviso "fulano iniciou uma chamada" na conversa; ao terminar, guarda a duração. */
const activeCalls = new Map<string, { messageId: number; callerId: string; startedAt: number; answered: boolean }>();

async function startCallNotice(channelId: string, callerId: string) {
  if (activeCalls.has(channelId)) return;
  const startedAt = Date.now();
  const messageId = await insertSystemMessage(channelId, callerId, 'call', JSON.stringify({ startedAt }));
  activeCalls.set(channelId, { messageId, callerId, startedAt, answered: false });
  const m = await getMessage(messageId);
  if (m) await emitToChannel(null, channelId, 'message:new', m);
}

async function endCallNotice(channelId: string) {
  const call = activeCalls.get(channelId);
  if (!call) return;
  activeCalls.delete(channelId);
  const endedAt = Date.now();
  await q.run(
    'UPDATE messages SET content = $2 WHERE id = $1',
    call.messageId,
    JSON.stringify({ startedAt: call.startedAt, endedAt, answered: call.answered }),
  );
  const m = await getMessage(call.messageId);
  if (m) await emitToChannel(null, channelId, 'message:update', m);
}

function stopRingIfEmpty(channelId: string) {
  if ([...voice.values()].some((p) => p.channelId === channelId)) return;
  void endCallNotice(channelId).catch((err) => console.error('[voz] aviso de fim da chamada', err));
  void q
    .all<{ user_id: string }>('SELECT user_id FROM dm_participants WHERE channel_id = $1', channelId)
    .then((rows) => rows.forEach((r) => emitToUser(r.user_id, 'call:ended', { channelId })))
    .catch((err) => console.error('[voz] fim da chamada', err));
}

/** Avisos de "mensagem nova num canal" (push para quem está com o app fechado). */
type MessageHook = (serverId: string | null, channelId: string, message: unknown) => void;
const messageHooks: MessageHook[] = [];
export function onChannelMessage(hook: MessageHook) {
  messageHooks.push(hook);
}

/** Avisos de "a pessoa entrou num canal de voz de servidor" (push para os amigos dela). */
type VoiceJoinHook = (userId: string, serverId: string, channelId: string) => void;
const voiceJoinHooks: VoiceJoinHook[] = [];
export function onVoiceJoin(hook: VoiceJoinHook) {
  voiceJoinHooks.push(hook);
}

/** Evento de um canal (mensagens, digitando…) só para quem vê o canal. */
export async function emitToChannel(serverId: string | null, channelId: string, event: string, payload: unknown, exceptUser?: string) {
  if (event === 'message:new') for (const hook of messageHooks) hook(serverId, channelId, payload);
  if (serverId === null) {
    // Conversa privada: vai para os participantes.
    const rows = await q.all<{ user_id: string }>('SELECT user_id FROM dm_participants WHERE channel_id = $1', channelId);
    for (const r of rows) if (r.user_id !== exceptUser) emitToUser(r.user_id, event, payload);
    return;
  }
  const res = await onlineSnapshot(serverId);
  if (!res) return;
  for (const userId of res.users) {
    if (userId !== exceptUser && canView(res.snap, userId, channelId)) emitToUser(userId, event, payload);
  }
}

/**
 * Manda para cada pessoa online a lista de canais que ela vê. Usado depois de
 * qualquer mudança em canais, cargos ou exceções: canais podem aparecer e sumir.
 */
export async function syncChannels(serverId: string, onlyUsers?: string[]) {
  const res = await onlineSnapshot(serverId);
  if (!res) return;
  const all = await listChannels(serverId);
  for (const userId of res.users) {
    if (onlyUsers && !onlyUsers.includes(userId)) continue;
    const visible = visibleChannelIds(res.snap, userId);
    emitToUser(userId, 'channels:sync', { serverId, channels: all.filter((c) => visible.has(c.id)) });
    emitToUser(userId, 'voice:states', { serverId, channels: voiceStates(serverId, visible) });
  }
}

/** Auditoria: entrou/saiu de um canal de voz (nunca atrasa a chamada). */
function logVoice(serverId: string, userId: string, action: 'voice.join' | 'voice.leave', channelId: string, duration?: number) {
  void (async () => {
    const ch = await getChannel(channelId);
    const changes = [{ key: 'channel', new: { id: channelId, name: ch?.name ?? null } }];
    if (duration !== undefined) changes.push({ key: 'duration', new: duration } as never);
    await audit(serverId, userId, action, await memberTarget(serverId, userId), changes);
  })().catch((err) => console.error('[audit] voz', err));
}

/** Estatísticas (painel do servidor): a cada 5 min guarda quantos estavam online e em chamada. */
export const STATS_EVERY_MS = 5 * 60 * 1000;
/** Amostras do Concord todo (app_stats) e tempo de uso por hora (user_usage): 400 dias. */
const APP_STATS_KEEP_MS = 400 * 24 * 60 * 60 * 1000;
async function sampleStats() {
  if (!io) return;
  const at = Math.floor(Date.now() / STATS_EVERY_MS) * STATS_EVERY_MS;
  for (const room of io.sockets.adapter.rooms.keys()) {
    if (!room.startsWith('server:')) continue;
    const serverId = room.slice('server:'.length);
    const { online, inVoice } = liveStats(serverId);
    await q.run(
      'INSERT INTO server_stats (server_id, at, online, in_voice) VALUES ($1, $2, $3, $4) ON CONFLICT (server_id, at) DO UPDATE SET online = GREATEST(server_stats.online, $3), in_voice = GREATEST(server_stats.in_voice, $4)',
      serverId, at, online, inVoice,
    ).catch(() => undefined); // servidor recém-excluído: ignora
  }
  // Painel geral do superadmin: cada pessoa conta uma vez, esteja em quantos servidores estiver.
  const people = [...socketsByUser.entries()].filter(([id, s]) => s.size > 0 && !isBot(id)).length;
  const talking = new Set([...voice.values()].map((p) => p.userId).filter((id) => !isBot(id))).size;
  await q.run(
    'INSERT INTO app_stats (at, online, in_voice) VALUES ($1, $2, $3) ON CONFLICT (at) DO UPDATE SET online = GREATEST(app_stats.online, $2), in_voice = GREATEST(app_stats.in_voice, $3)',
    at, people, talking,
  );
  await q.run('DELETE FROM server_stats WHERE at < $1', Date.now() - 90 * 24 * 60 * 60 * 1000);
  await q.run('DELETE FROM app_stats WHERE at < $1', Date.now() - APP_STATS_KEEP_MS);
  await q.run('DELETE FROM user_usage WHERE hour < $1', Date.now() - APP_STATS_KEEP_MS);
}

/**
 * Agora: online e em chamada (para o painel). Bots não contam. Superadmin é membro de todos os
 * servidores; se contasse como online em todos, inflava os números: só conta onde está em chamada.
 */
export function liveStats(serverId: string) {
  const talking = new Set([...voice.values()].filter((p) => p.serverId === serverId && !isBot(p.userId)).map((p) => p.userId));
  return {
    online: onlineUserIds(serverId).filter((id) => !isBot(id) && (!isSuperadmin(id) || talking.has(id))).length,
    inVoice: talking.size,
  };
}

/** A live da pessoa acabou (parou, saiu ou perdeu a permissão): ninguém mais está assistindo. */
function clearViewers(streamer: VoiceParticipant) {
  for (const p of voice.values()) {
    if (p.channelId === streamer.channelId && p.watching.includes(streamer.socketId)) {
      p.watching = p.watching.filter((id) => id !== streamer.socketId);
    }
  }
  // Modo TV: as TVs que assistiam saem da live (quem chamou já manda os estados novos).
  for (const [tvId, target] of tvWatching) {
    if (target === streamer.socketId) endTvWatch(tvId, 'A transmissão terminou.', false);
  }
  delete streamer.tvWatchers;
}

/** O que cada participante (socketId) pode publicar no LiveKit; recalculado na moderação e nos cargos. */
const lkGrants = new Map<string, VoiceGrants>();

function setGrants(p: VoiceParticipant, patch: Partial<VoiceGrants>) {
  const prev = lkGrants.get(p.socketId);
  if (!prev) return;
  const next = { ...prev, ...patch };
  if (next.canSpeak === prev.canSpeak && next.canVideo === prev.canVideo && next.serverMuted === prev.serverMuted) return;
  lkGrants.set(p.socketId, next);
  void updateVoiceGrants(p.channelId, p.socketId, next);
}

// Saiu do escritório (fechou a aba, foi tirado do servidor, abriu em outra aba): sai da voz dele.
onOfficeLeave((socketId, serverId) => {
  const p = voice.get(socketId);
  if (!p || p.serverId !== serverId) return;
  void officeOfVoiceChannel(p.channelId).then((office) => {
    if (office === serverId && voice.get(socketId) === p) leaveVoice(socketId, 'Você saiu do escritório, então saiu da voz dele.');
  });
});

// Mesa de RPG (table.ts): voz por distância entre as fichinhas de quem está na chamada.
linkTableVoice((serverId) =>
  [...voice.values()].flatMap((p) => {
    const socket = p.serverId === serverId ? io?.sockets.sockets.get(p.socketId) : undefined;
    return socket ? [{ socket, userId: p.userId, channelId: p.channelId }] : [];
  }),
);

function leaveVoice(socketId: string, reason?: string) {
  const p = voice.get(socketId);
  if (!p || !io) return;
  // Só quem entrou pelo LiveKit está numa sala de lá.
  if (lkGrants.delete(socketId)) void removeFromVoice(p.channelId, socketId);
  markVoice(socketId, Date.now(), true);
  voice.delete(socketId);
  clearViewers(p);
  soundTimes.delete(socketId);
  if (p.serverId !== DM_VOICE) logVoice(p.serverId, p.userId, 'voice.leave', p.channelId, Date.now() - p.joinedAt);
  // Quem passava o vídeo saiu: o vídeo acaba para todos.
  if (youtube.get(p.channelId)?.ownerSocketId === socketId) endYoutube(p.channelId);
  leaveActivity(socketId, p.channelId);
  leaveVoiceExtras(p);
  if (!inVoiceChannel(p.userId, p.channelId)) clearPanel(p.userId, p.channelId);
  const socket = io.sockets.sockets.get(socketId);
  void socket?.leave(voiceRoom(p.channelId));
  io.to(voiceRoom(p.channelId)).emit('voice:peer-left', { socketId });
  if (reason) socket?.emit('voice:kicked', { channelId: p.channelId, reason });
  broadcastVoice(p.serverId, p.channelId);
  if (p.serverId === DM_VOICE) stopRingIfEmpty(p.channelId);
}

/** Estado do vídeo como os apps recebem (serverNow: para cada um acertar o próprio relógio). */
const youtubeView = (s: YoutubeSession | undefined) =>
  s ? { videoId: s.videoId, title: s.title, ownerSocketId: s.ownerSocketId, ownerUserId: s.ownerUserId, playing: s.playing, position: s.position, at: s.at } : null;

function emitYoutube(channelId: string) {
  io?.to(voiceRoom(channelId)).emit('yt:state', { channelId, session: youtubeView(youtube.get(channelId)), serverNow: Date.now() });
}

/** Encerra o vídeo do canal (dono saiu, encerrou ou perdeu a permissão de vídeo). */
function endYoutube(channelId: string) {
  const s = youtube.get(channelId);
  if (!s) return;
  youtube.delete(channelId);
  const owner = voice.get(s.ownerSocketId);
  if (owner) {
    owner.youtube = false;
    broadcastVoice(owner.serverId, owner.channelId);
  }
  emitYoutube(channelId);
}

/** Segundo em que o vídeo está agora, pelo relógio do servidor. */
const youtubeNow = (s: YoutubeSession) => s.position + (s.playing ? (Date.now() - s.at) / 1000 : 0);

/** A atividade como os apps recebem: quem joga (socket e usuário) e quem é o anfitrião. */
const activityView = (s: ActivitySession | undefined) =>
  s
    ? {
        id: s.id,
        gameId: s.gameId,
        name: s.name,
        entry: s.entry,
        icon: s.icon,
        url: s.url,
        embed: s.embed,
        startedBy: s.startedBy,
        startedAt: s.startedAt,
        hostSocketId: s.hostSocketId,
        players: s.players.flatMap((socketId) => {
          const p = voice.get(socketId);
          return p ? [{ socketId, userId: p.userId }] : [];
        }),
      }
    : null;

function emitActivity(channelId: string) {
  io?.to(voiceRoom(channelId)).emit('act:state', { channelId, session: activityView(activities.get(channelId)) });
}

/** Tira a pessoa do jogo do canal (o anfitrião passa adiante; sem ninguém, acaba). Diz se ela jogava. */
function leaveActivity(socketId: string, channelId: string) {
  const s = activities.get(channelId);
  if (!s || !s.players.includes(socketId)) return false;
  s.players = s.players.filter((id) => id !== socketId);
  actTimes.delete(socketId);
  const p = voice.get(socketId);
  if (p) p.activity = null;
  if (!s.players.length) activities.delete(channelId);
  else if (s.hostSocketId === socketId) s.hostSocketId = s.players[0];
  emitActivity(channelId);
  return true;
}

/** Encerra a atividade do canal para todos. */
function endActivity(channelId: string) {
  const s = activities.get(channelId);
  if (!s) return;
  activities.delete(channelId);
  let scope: string | null = null;
  for (const socketId of s.players) {
    actTimes.delete(socketId);
    const p = voice.get(socketId);
    if (!p) continue;
    p.activity = null;
    scope = p.serverId;
  }
  emitActivity(channelId);
  if (scope) broadcastVoice(scope, channelId);
}

/** O jogo foi apagado do servidor: as partidas dele acabam. */
export function endActivitiesOfGame(gameId: string) {
  for (const [channelId, s] of [...activities]) if (s.gameId === gameId) endActivity(channelId);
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

/**
 * Depois de mudar cargos/permissões: tira da chamada quem perdeu "Conectar" e
 * desliga microfone/vídeo de quem perdeu "Falar"/"Vídeo".
 *
 * A mídia passa pelo LiveKit: além de corrigir o estado e avisar o app, o servidor tira a
 * permissão de publicar lá, então nem um cliente modificado continua falando.
 */
export async function enforceVoicePermissions(serverId: string) {
  let changed = false;
  const inCall = [...voice.values()].filter((p) => p.serverId === serverId);
  const snap = inCall.length ? await loadSnapshot(serverId, [...new Set(inCall.map((p) => p.userId))]) : null;
  for (const p of inCall) {
    const access = snap ? channelAccess(snap, p.userId, p.channelId) : null;
    if (!voice.has(p.socketId)) continue;
    if (!has(access, Perm.CONNECT)) {
      leaveVoice(p.socketId, 'Você não tem mais permissão para ficar neste canal de voz.');
      continue;
    }
    setGrants(p, { canSpeak: has(access, Perm.SPEAK) && !p.afk, canVideo: has(access, Perm.VIDEO) });
    const revoke: { speak?: boolean; video?: boolean } = {};
    if (!has(access, Perm.SPEAK) && !p.muted) {
      p.muted = true;
      revoke.speak = true;
    }
    if (!has(access, Perm.VIDEO) && (p.camera || p.screen || p.youtube)) {
      p.camera = false;
      p.screen = false;
      clearViewers(p);
      endStreamExtras(p.socketId);
      if (p.youtube) endYoutube(p.channelId);
      revoke.video = true;
    }
    if (revoke.speak || revoke.video) {
      io?.to(p.socketId).emit('voice:revoke', revoke);
      changed = true;
    }
  }
  if (changed) broadcastVoice(serverId);
  // Cargos e exceções também mudam quais canais cada pessoa vê.
  await syncChannels(serverId);
}

/** Quem está numa chamada deste servidor (um usuário só fica em uma chamada por vez). */
export function voiceParticipant(serverId: string, userId: string): VoiceParticipant | undefined {
  for (const p of voice.values()) if (p.serverId === serverId && p.userId === userId) return p;
  return undefined;
}

/** Aplica o silenciar/ensurdecer de moderação na chamada em andamento. */
export function applyVoiceModeration(serverId: string, userId: string, state: { serverMuted: boolean; serverDeafened: boolean }) {
  const p = voiceParticipant(serverId, userId);
  if (!p) return;
  p.serverMuted = state.serverMuted;
  p.serverDeafened = state.serverDeafened;
  setGrants(p, { serverMuted: state.serverMuted || state.serverDeafened });
  if (p.serverMuted || p.serverDeafened) p.muted = true;
  if (p.serverDeafened) p.deafened = true;
  io?.to(p.socketId).emit('voice:moderation', state);
  broadcastVoice(serverId);
}

/** Quem está com o sensor de pinto mole ligado (só em memória; zera quando o servidor reinicia). */
const softUsers = new Set<string>();

/** O superadmin trocou o modo de voz: todo mundo sai das chamadas e entra de novo no modo novo. */
export function resetVoiceCalls() {
  for (const id of [...voice.keys()]) leaveVoice(id, 'O modo de voz do Concord mudou. Entre de novo no canal.');
}

/** Pede ao app da pessoa para trocar de canal de voz (ela entra no novo canal sozinha). `self`: foi ela mesma. */
export function moveVoiceUser(p: VoiceParticipant, channelId: string, self = false) {
  io?.to(p.socketId).emit('voice:move', { serverId: p.serverId, channelId, self });
}

export const voiceCount = (channelId: string) => [...voice.values()].filter((p) => p.channelId === channelId).length;

/** Servidor em cuja chamada a pessoa está agora (chamadas de conversa privada não contam). */
export function voiceServerOf(userId: string): string | null {
  for (const p of voice.values()) if (p.userId === userId && p.serverId !== DM_VOICE) return p.serverId;
  return null;
}

// --- Datas comemorativas (U10) -------------------------------------------------------

/** Quem está numa chamada agora (fora do canal de ausentes) e quantas pessoas há nela. */
export function voiceNow(): Map<string, { channelId: string; people: number }> {
  const byChannel = new Map<string, Set<string>>();
  for (const p of voice.values()) {
    if (p.afk) continue;
    let users = byChannel.get(p.channelId);
    if (!users) byChannel.set(p.channelId, (users = new Set()));
    users.add(p.userId);
  }
  const out = new Map<string, { channelId: string; people: number }>();
  for (const [channelId, users] of byChannel) for (const userId of users) out.set(userId, { channelId, people: users.size });
  return out;
}

/** Jogando um jogo reconhecido agora, sem estar ausente (vale também para quem está invisível). */
export function isPlaying(userId: string): boolean {
  for (const id of socketsByUser.get(userId) ?? []) {
    const exe = gameBySocket.get(id);
    if (exe && approvedGame(exe) && !idleSinceBySocket.has(id)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Socket.IO
// ---------------------------------------------------------------------------

export function initRealtime(httpServer: HttpServer) {
  io = new Server(httpServer, { serveClient: false, maxHttpBufferSize: 512 * 1024 });
  setInterval(() => void sampleStats().catch((err) => console.error('[stats]', err)), STATS_EVERY_MS).unref();

  io.use(async (socket, next) => {
    try {
      const token = field(socket.handshake.auth, 'token');
      // B2: bots entram com `Bot <token>` (o mesmo cabeçalho da API).
      const botToken = typeof token === 'string' ? botTokenOf(token) : null;
      const info = botToken
        ? await verifyBotToken(botToken).then((id) => (id ? { userId: id, sessionId: null, tv: false } : null))
        : typeof token === 'string'
          ? await verifyToken(token)
          : null;
      const userId = info?.userId;
      const user = userId ? await getUser(userId) : undefined;
      if (!userId || !user) {
        next(new Error('unauthorized'));
        return;
      }
      socket.data.userId = userId;
      socket.data.sessionId = info!.sessionId;
      socket.data.isBot = !!botToken;
      socket.data.tv = info!.tv;
      socket.data.status = user.status;
      next();
    } catch (err) {
      console.error('[socket] auth', err);
      next(new Error('server_error'));
    }
  });

  io.on('connection', (socket) => {
    // Modo TV: a TV só assiste às lives; não conta como a pessoa online.
    if (socket.data.tv) {
      handleTvConnection(socket);
      return;
    }
    handleConnection(socket).catch((err) => console.error('[socket] conexão', err));
  });
}

/** Envolve handlers assíncronos para que um erro não derrube o processo. */
function safe<A extends unknown[]>(fn: (...args: A) => Promise<void>) {
  return (...args: A) => {
    fn(...args).catch((err) => console.error('[socket]', err));
  };
}

/**
 * B2: o que um bot pode mandar pelo socket. B3: entrar e sair da voz (a mídia vai pelo LiveKit, com o
 * token da resposta) e o painel do bot (estado e respostas). Jogos, lives, rádio e o resto exigem um
 * app de verdade.
 */
const BOT_SOCKET_EVENTS = new Set(['typing', 'voice:join', 'voice:leave', 'panel:state', 'panel:reply']);

// --- Painel de bot (B3) -------------------------------------------------------------------
// Um bot na chamada publica o estado dele (`panel:state`, ex.: a música e a fila do Groove) e quem
// está na MESMA chamada vê e mexe pelo app (`bot:panel:action`). O servidor só repassa: confere
// que a pessoa e o bot estão no mesmo canal, guarda o último estado para quem abre o painel depois e
// devolve a resposta do bot a quem pediu. O que cada ação faz e quem pode é com o bot.

/**
 * Último estado de cada bot em cada canal de voz: `bot:canal` -> estado e quando chegou. Quem pega
 * depois recebe a idade (`age`, em ms): o estado pode ser um relógio (o segundo da música do Groove,
 * que cada app toca no próprio player) e quem entra no meio precisa saber quanto ele já andou.
 */
const panelStates = new Map<string, { state: unknown; at: number }>();
/** Ações esperando a resposta do bot: id -> quem responder. */
const panelPending = new Map<string, { botId: string; reply: (result: unknown) => void; timer: NodeJS.Timeout }>();
/** `pessoa` -> ações na janela atual (limite para não inundar o bot) */
const panelRate = new Map<string, { windowAt: number; n: number }>();
const PANEL_STATE_MAX = 64 * 1024;
const PANEL_ARGS_MAX = 2 * 1024;
const PANEL_REPLY_MAX = 16 * 1024;
const PANEL_TIMEOUT_MS = 20_000;
const PANEL_RATE = { windowMs: 10_000, max: 15 };

const panelKey = (botId: string, channelId: string) => `${botId}:${channelId}`;
const jsonSize = (value: unknown) => JSON.stringify(value ?? null)?.length ?? 0;

/** Alguma conexão de `userId` está na chamada do canal? */
function inVoiceChannel(userId: string, channelId: string): VoiceParticipant | null {
  for (const p of voice.values()) if (p.userId === userId && p.channelId === channelId) return p;
  return null;
}

/** O bot saiu da chamada: o painel some para quem está nela. */
function clearPanel(botId: string, channelId: string) {
  if (!panelStates.delete(panelKey(botId, channelId))) return;
  io?.to(voiceRoom(channelId)).emit('bot:panel', { botId, channelId, state: null });
}

const NUDGE_KINDS = new Set(['nudge', 'gordao', 'kiss', 'hearts', 'laugh']);
const NUDGE_COOLDOWN_MS = 6000;
/** `pessoa:canal` -> quando chamou a atenção pela última vez */
const lastNudge = new Map<string, number>();
const NUDGE_SETTING = 'features.nudge';
/** Superadmin liga/desliga o "chamar a atenção" para todo mundo (Configurações > Recursos). */
let nudgeEnabled = true;
export const isNudgeEnabled = () => nudgeEnabled;
export async function loadNudgeSetting() {
  const row = await q.one<{ value: string }>('SELECT value FROM app_settings WHERE key = $1', NUDGE_SETTING);
  nudgeEnabled = row?.value !== '0';
}
export async function setNudgeEnabled(on: boolean) {
  await q.run(
    'INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2',
    NUDGE_SETTING,
    on ? '1' : '0',
  );
  nudgeEnabled = on;
  io?.emit('features', { nudge: on });
}

async function handleConnection(socket: Socket) {
  const userId = socket.data.userId as string;
  if (socket.data.isBot) {
    // Evento fora da lista: ignorado em silêncio (sem chamar next).
    socket.use(([event], next) => {
      if (BOT_SOCKET_EVENTS.has(String(event))) next();
    });
  }

  let sockets = socketsByUser.get(userId);
  const cameOnline = !sockets || sockets.size === 0;
  if (!sockets) {
    sockets = new Set();
    socketsByUser.set(userId, sockets);
  }
  sockets.add(socket.id);
  // Pronto quando a conexão já está nas salas dos servidores (logo abaixo, depois de ir ao banco).
  // Quem pede algo assim que reconecta (voltar ao escritório, à chamada) espera por isso.
  let roomsReady!: () => void;
  socket.data.roomsReady = new Promise<void>((resolve) => (roomsReady = resolve));
  socket.emit('features', { nudge: nudgeEnabled, build: WEB_BUILD });
  // Escritório virtual (office.ts): entrar, andar e bater na porta das salas privadas.
  if (!socket.data.isBot) registerOfficeHandlers(socket, userId);
  // Mesa de RPG (table.ts): mapa, fichinhas, turnos e dados.
  if (!socket.data.isBot) registerTableHandlers(socket, userId);
  markOnline(userId);
  if (!chosenStatus.has(userId)) chosenStatus.set(userId, (socket.data.status as ChosenStatus | undefined) ?? 'online');

  // Ausente automático: o cliente avisa quando fica alguns minutos sem uso e quando volta.
  socket.on('presence:idle', (payload: unknown) => {
    const idle = field(payload, 'idle') === true;
    if (idle) idleSockets.add(socket.id);
    else idleSockets.delete(socket.id);
    markOnline(userId);
    void refreshPresence(userId).catch((err) => console.error('[socket] ausente', err));
  });

  // App visível ou escondido (aba em segundo plano, celular com a tela em outro app): decide o push.
  socket.on('presence:visible', (payload: unknown) => {
    if (field(payload, 'visible') === false) hiddenSockets.add(socket.id);
    else hiddenSockets.delete(socket.id);
  });

  // App desktop: jogo em tela cheia que ele está vendo (null = parou de jogar).
  socket.on('activity:set', (payload: unknown) => {
    const exe = cleanExe(field(payload, 'exe'));
    const rawTitle = field(payload, 'title');
    const title = typeof rawTitle === 'string' ? rawTitle.trim().slice(0, 120) || null : null;
    const before = gameBySocket.get(socket.id);
    if (exe) {
      if (exe !== before) gameSinceBySocket.set(socket.id, Date.now());
      gameBySocket.set(socket.id, exe);
    } else {
      gameBySocket.delete(socket.id);
      gameSinceBySocket.delete(socket.id);
    }
    if (exe !== before) {
      detailBySocket.delete(socket.id);
      valorantBySocket.delete(socket.id);
      lolBySocket.delete(socket.id);
      deadlockBySocket.delete(socket.id);
      cs2BySocket.delete(socket.id);
      endSession(socket.id, idleSinceBySocket.get(socket.id));
      idleSinceBySocket.delete(socket.id);
    }
    void (async () => {
      // O que os amigos viam antes deste jogo (para o aviso "iniciou" só sair quando muda de verdade).
      const prevName = lastActivity.get(userId)?.name ?? null;
      if (exe && exe !== before) {
        await seenGame(exe, title, userId, iconFromApp(field(payload, 'icon')), cleanColor(field(payload, 'color')));
        // Histórico: a sessão abre depois que o jogo existe na tabela.
        const at = gameSinceBySocket.get(socket.id) ?? Date.now();
        const session = openSession(userId, exe, at).catch((err) => {
          console.error('[jogos] abrir sessão', err);
          return null;
        });
        sessionBySocket.set(socket.id, session);
        // Desconectou enquanto abria: fecha na hora.
        if (!socket.connected) endSession(socket.id);
      }
      await refreshActivity(userId);
      if (exe && exe !== before && socket.connected) await announceGameStart(userId, exe, prevName);
    })().catch((err) => console.error('[socket] jogo', err));
  });

  // App desktop: a pessoa parou de mexer no teclado/mouse (idle) ou voltou. `at` = último uso.
  // App desktop: detalhe da partida (placar do Valorant). null = sem detalhe.
  socket.on('activity:detail', (payload: unknown) => {
    if (!gameBySocket.get(socket.id)) return;
    const raw = field(payload, 'detail');
    const detail = typeof raw === 'string' ? raw.trim().slice(0, 80) : '';
    const val = cleanValorant(field(payload, 'valorant'));
    const lol = cleanLol(field(payload, 'lol'));
    const deadlock = cleanDeadlock(field(payload, 'deadlock'));
    const cs2 = cleanCs2(field(payload, 'cs2'));
    if (
      (detailBySocket.get(socket.id) ?? '') === detail &&
      JSON.stringify(valorantBySocket.get(socket.id) ?? null) === JSON.stringify(val) &&
      JSON.stringify(lolBySocket.get(socket.id) ?? null) === JSON.stringify(lol) &&
      JSON.stringify(deadlockBySocket.get(socket.id) ?? null) === JSON.stringify(deadlock) &&
      JSON.stringify(cs2BySocket.get(socket.id) ?? null) === JSON.stringify(cs2)
    )
      return;
    if (lol) lolBySocket.set(socket.id, lol);
    else lolBySocket.delete(socket.id);
    if (deadlock) deadlockBySocket.set(socket.id, deadlock);
    else deadlockBySocket.delete(socket.id);
    if (cs2) cs2BySocket.set(socket.id, cs2);
    else cs2BySocket.delete(socket.id);
    if (detail) detailBySocket.set(socket.id, detail);
    else detailBySocket.delete(socket.id);
    if (val) valorantBySocket.set(socket.id, val);
    else valorantBySocket.delete(socket.id);
    void refreshActivity(userId).catch((err) => console.error('[socket] detalhe do jogo', err));
    for (const hook of matchDetailHooks) hook(userId, { valorant: val, lol, deadlock, cs2 });
  });

  socket.on('activity:idle', (payload: unknown) => {
    const exe = gameBySocket.get(socket.id);
    if (!exe) return;
    const idle = field(payload, 'idle') === true;
    const now = Date.now();
    const since = gameSinceBySocket.get(socket.id) ?? now;
    if (idle) {
      if (idleSinceBySocket.has(socket.id)) return;
      const raw = Number(field(payload, 'at'));
      const at = Number.isFinite(raw) ? Math.min(now, Math.max(since, raw)) : now;
      idleSinceBySocket.set(socket.id, at);
      endSession(socket.id, at);
    } else {
      const pausedAt = idleSinceBySocket.get(socket.id);
      if (pausedAt === undefined) return;
      idleSinceBySocket.delete(socket.id);
      gameSinceBySocket.set(socket.id, since + (now - pausedAt));
      const session = openSession(userId, exe, now).catch((err) => {
        console.error('[jogos] abrir sessão', err);
        return null;
      });
      sessionBySocket.set(socket.id, session);
      if (!socket.connected) endSession(socket.id);
    }
    void refreshActivity(userId).catch((err) => console.error('[socket] ausente', err));
  });

  socket.on('typing', (payload: unknown) => {
    const channelId = str(field(payload, 'channelId'));
    if (!channelId) return;
    void getChannel(channelId)
      .then(async (channel) => {
        if (!channel) return;
        if (channel.type === 'dm') {
          if (!(await getChannelAccess(null, channel.id, userId))) return;
        } else if ((channel.type !== 'text' && channel.type !== 'voice') || !channel.server_id || !socket.rooms.has(serverRoom(channel.server_id))) return;
        await emitToChannel(channel.server_id, channel.id, 'typing', { channelId, userId }, userId);
      })
      .catch((err) => console.error('[socket] digitando', err));
  });

  // Cutucar / chamar atenção nas conversas privadas, como no antigo MSN. Só repassa o efeito, não grava.
  socket.on(
    'nudge',
    safe(async (payload: unknown, ack: unknown) => {
      const reply = typeof ack === 'function' ? (ack as (res: unknown) => void) : () => {};
      const channelId = str(field(payload, 'channelId'));
      const kind = str(field(payload, 'kind'), 16);
      if (!nudgeEnabled) return reply({ error: 'Chamar a atenção está desligado neste Concord.' });
      if (!channelId || !kind || !NUDGE_KINDS.has(kind)) return reply({ error: 'Pedido inválido.' });
      const channel = await getChannel(channelId);
      if (!channel || channel.type !== 'dm' || !(await getChannelAccess(null, channel.id, userId))) {
        return reply({ error: 'Conversa não encontrada.' });
      }
      const key = `${userId}:${channel.id}`;
      const now = Date.now();
      const last = lastNudge.get(key) ?? 0;
      if (now - last < NUDGE_COOLDOWN_MS) {
        return reply({ error: 'Calma! Espere alguns segundos para chamar a atenção de novo.', wait: NUDGE_COOLDOWN_MS - (now - last) });
      }
      const why = await canCallDm(channel.id, userId);
      if (why) return reply({ error: why.replace('ligar para', 'chamar a atenção de') });
      if (lastNudge.size > 5000) lastNudge.clear();
      lastNudge.set(key, now);
      await emitToChannel(null, channel.id, 'nudge', { channelId: channel.id, userId, kind }, userId);
      reply({ ok: true });
    }),
  );

  socket.on(
    'voice:join',
    safe(async (payload: unknown, ack: unknown) => {
      const reply = typeof ack === 'function' ? (ack as (res: unknown) => void) : () => {};
      await socket.data.roomsReady;
      const channelId = str(field(payload, 'channelId'));
      const channel = channelId ? await getChannel(channelId) : undefined;
      const isDm = channel?.type === 'dm';
      if (
        !channel ||
        (!isDm && (channel.type !== 'voice' || !channel.server_id || !socket.rooms.has(serverRoom(channel.server_id))))
      ) {
        reply({ error: 'Canal de voz não encontrado.' });
        return;
      }
      const scope = isDm ? DM_VOICE : channel.server_id!;
      // B3: bot só entra em canal de voz de servidor, e só pelo LiveKit (no P2P cada app teria de
      // conectar direto com o bot, que não fala esse protocolo).
      if (socket.data.isBot && (isDm || voiceMode() !== 'livekit')) {
        reply({
          error: isDm ? 'Bots não entram em chamadas privadas.' : 'Bots só entram na chamada com o servidor de voz (LiveKit) ligado.',
        });
        return;
      }
      const access = await getChannelAccess(isDm ? null : scope, channel.id, userId);
      if (isDm && access) {
        const why = await canCallDm(channel.id, userId);
        if (why) {
          reply({ error: why });
          return;
        }
      }
      if (!has(access, Perm.VIEW_CHANNEL)) {
        reply({ error: 'Canal de voz não encontrado.' });
        return;
      }
      if (!has(access, Perm.CONNECT)) {
        reply({ error: 'Você não tem permissão para entrar neste canal de voz.' });
        return;
      }
      // Voz do escritório: só com o escritório aberto nesta aba, e só pelo LiveKit (é ele que impõe
      // quem recebe o microfone de quem; no P2P cada app receberia todo mundo).
      const office = isDm ? null : await officeOfVoiceChannel(channel.id);
      if (office) {
        if (voiceMode() !== 'livekit') {
          reply({ error: 'A voz no escritório precisa do servidor de voz, que está desligado agora.' });
          return;
        }
        if (!inOffice(socket.id, office)) {
          reply({ error: 'Abra o escritório para entrar na voz dele.' });
          return;
        }
      }
      if (!socket.connected) return;

      // Uma chamada por usuário: derruba a sessão de outra aba/dispositivo. Bot: uma por servidor
      // (como um bot de música, que toca em vários servidores ao mesmo tempo, uma conexão por chamada).
      for (const p of [...voice.values()]) {
        if (p.userId === userId && p.socketId !== socket.id && (!socket.data.isBot || p.serverId === scope)) {
          leaveVoice(
            p.socketId,
            socket.data.isBot ? 'O bot entrou em outro canal de voz deste servidor.' : 'Você entrou em uma chamada em outra aba ou dispositivo.',
          );
        }
      }
      leaveVoice(socket.id);

      const others = [...voice.values()].filter((p) => p.channelId === channel.id);
      if (others.length >= MAX_VOICE_PARTICIPANTS) {
        reply({ error: `Este canal está cheio (máximo de ${MAX_VOICE_PARTICIPANTS} pessoas).` });
        return;
      }
      // S6: limite do próprio canal (quem pode mover membros entra mesmo cheio).
      const limit = channel.user_limit ?? 0;
      if (limit > 0 && others.length >= limit && !has(access, Perm.MOVE_MEMBERS)) {
        reply({ error: `Este canal está cheio (limite de ${limit} ${limit === 1 ? 'pessoa' : 'pessoas'}).` });
        return;
      }
      // S6: no canal de ausentes ninguém fala.
      const afk = isDm
        ? null
        : await q.one<{ afk_channel_id: string | null }>('SELECT afk_channel_id FROM servers WHERE id = $1', channel.server_id);

      const canSpeak = has(access, Perm.SPEAK) && afk?.afk_channel_id !== channel.id;
      const mod = isDm
        ? null
        : await q.one<{ voice_muted: boolean; voice_deafened: boolean }>(
            'SELECT voice_muted, voice_deafened FROM members WHERE server_id = $1 AND user_id = $2',
            channel.server_id,
            userId,
          );
      const serverMuted = mod?.voice_muted === true;
      const serverDeafened = mod?.voice_deafened === true;
      if (!socket.connected) return;
      // Cronômetro do canal: continua de quem já está lá; canal vazio começa agora.
      const inChannel = [...voice.values()].filter((p) => p.channelId === channel.id && p.socketId !== socket.id);
      const channelSince = inChannel.length ? Math.min(...inChannel.map((p) => p.channelSince)) : Date.now();
      voice.set(socket.id, {
        socketId: socket.id,
        userId,
        serverId: scope,
        channelId: channel.id,
        muted: !canSpeak || serverMuted || serverDeafened || field(payload, 'muted') === true,
        deafened: serverDeafened || field(payload, 'deafened') === true,
        serverMuted,
        serverDeafened,
        camera: false,
        screen: false,
        userStreamId: str(field(payload, 'userStreamId')),
        screenStreamId: str(field(payload, 'screenStreamId')),
        joinedAt: Date.now(),
        channelSince,
        afk: !!afk && afk.afk_channel_id === channel.id,
        watching: [],
      });
      voiceSince.set(socket.id, Date.now());
      const grants: VoiceGrants = { canSpeak, canVideo: has(access, Perm.VIDEO), serverMuted: serverMuted || serverDeafened };
      // Modo P2P (apps antigos): sem token, o app conecta direto com os outros (peers + voice:signal).
      const useLivekit = voiceMode() === 'livekit';
      if (useLivekit) lkGrants.set(socket.id, grants);
      const livekit = useLivekit ? await voiceToken(socket.id, userId, channel.id, grants) : null;
      if (!voice.has(socket.id)) return;
      void socket.join(voiceRoom(channel.id));
      if (!isDm) logVoice(scope, userId, 'voice.join', channel.id);
      turboJoin(socket, userId, channel.id);

      reply({
        ok: true,
        peers: others.map((p) => ({ socketId: p.socketId, userId: p.userId })),
        // Mídia pelo LiveKit (sala = canal, identity = socket.id); null = modo P2P.
        livekit,
        iceServers: ICE_SERVERS,
        canSpeak,
        canVideo: has(access, Perm.VIDEO),
        serverMuted,
        serverDeafened,
        // Vídeo do YouTube que já está passando no canal (quem entra pode assistir junto).
        youtube: youtubeView(youtube.get(channel.id)),
        // Atividade aberta no canal (quem entra pode entrar no jogo).
        activity: activityView(activities.get(channel.id)),
        // Rádio da chamada: a fila que já está tocando no canal.
        radio: radioView(radios.get(channel.id)),
        serverNow: Date.now(),
      });
      socket.to(voiceRoom(channel.id)).emit('voice:peer-joined', { socketId: socket.id, userId });
      broadcastVoice(scope, channel.id);
      if (!isDm) void tableVoiceJoined(scope, socket.id).catch((err) => console.error('[mesa] voz', err));
      // Canal de ausentes não conta como "entrou na call"; bot também não (sem aviso de "entrou na call").
      if (!isDm && !socket.data.isBot && !(afk && afk.afk_channel_id === channel.id)) {
        for (const hook of voiceJoinHooks) hook(userId, scope, channel.id);
      }
      if (isDm) {
        // Quem entrou para de tocar nos outros aparelhos dele; quem falta recebe o toque.
        emitToUser(userId, 'call:answered', { channelId: channel.id });
        if (others.length === 0) {
          await ringDm(channel.id, userId);
          await startCallNotice(channel.id, userId);
        } else {
          const call = activeCalls.get(channel.id);
          if (call && call.callerId !== userId) call.answered = true;
        }
      }
    }),
  );

  socket.on('voice:leave', () => leaveVoice(socket.id));

  // --- Painel de bot (B3) ---
  // O bot publica o estado da chamada onde está; null apaga.
  socket.on('panel:state', (payload: unknown) => {
    if (!socket.data.isBot || !io) return;
    const channelId = str(field(payload, 'channelId'));
    const state = field(payload, 'state');
    if (!channelId) return;
    if (state === null || state === undefined) return clearPanel(userId, channelId);
    if (!inVoiceChannel(userId, channelId) || typeof state !== 'object' || jsonSize(state) > PANEL_STATE_MAX) return;
    panelStates.set(panelKey(userId, channelId), { state, at: Date.now() });
    io.to(voiceRoom(channelId)).emit('bot:panel', { botId: userId, channelId, state, age: 0 });
  });

  // O bot respondeu a uma ação: a resposta volta para quem pediu.
  socket.on('panel:reply', (payload: unknown) => {
    if (!socket.data.isBot) return;
    const id = str(field(payload, 'id'));
    const pending = id ? panelPending.get(id) : undefined;
    if (!id || !pending || pending.botId !== userId) return;
    clearTimeout(pending.timer);
    panelPending.delete(id);
    const result = field(payload, 'result');
    pending.reply(result && typeof result === 'object' && jsonSize(result) <= PANEL_REPLY_MAX ? result : { ok: true });
  });

  // Quem abre o painel pega o último estado do bot na chamada em que está.
  socket.on('bot:panel:get', (payload: unknown, ack?: unknown) => {
    const reply = typeof ack === 'function' ? (ack as (r: unknown) => void) : () => {};
    const botId = str(field(payload, 'botId'));
    const me = voice.get(socket.id);
    const saved = botId && me ? panelStates.get(panelKey(botId, me.channelId)) : undefined;
    reply({ state: saved?.state ?? null, age: saved ? Date.now() - saved.at : 0 });
  });

  socket.on('bot:panel:action', (payload: unknown, ack?: unknown) => {
    const reply = typeof ack === 'function' ? (ack as (r: unknown) => void) : () => {};
    const botId = str(field(payload, 'botId'));
    const action = str(field(payload, 'action'), 40);
    const args = field(payload, 'args') ?? null;
    if (socket.data.isBot || !botId || !action || jsonSize(args) > PANEL_ARGS_MAX) return reply({ error: 'Pedido inválido.' });
    const me = voice.get(socket.id);
    if (!me) return reply({ error: 'Entre na chamada para usar o painel.' });
    if (!inVoiceChannel(botId, me.channelId) || !panelStates.has(panelKey(botId, me.channelId))) {
      return reply({ error: 'O bot não está nesta chamada.' });
    }
    const now = Date.now();
    const rate = panelRate.get(userId);
    if (!rate || now - rate.windowAt > PANEL_RATE.windowMs) panelRate.set(userId, { windowAt: now, n: 1 });
    else if (++rate.n > PANEL_RATE.max) return reply({ error: 'Calma: muitas ações seguidas. Espere uns segundos.' });
    const id = randomBytes(12).toString('hex');
    const timer = setTimeout(() => {
      panelPending.delete(id);
      reply({ error: 'O bot não respondeu.' });
    }, PANEL_TIMEOUT_MS);
    panelPending.set(id, { botId, reply, timer });
    emitToUser(botId, 'panel:action', { id, userId, serverId: me.serverId, channelId: me.channelId, action, args });
  });
  // Sensor de pinto mole (brincadeira, só o superadmin liga/desliga): coroa no quadro + alarme para todos.
  socket.on('voice:soft', (payload: unknown) => {
    if (!hasPanel(userId)) return;
    const target = field(payload, 'userId');
    if (typeof target !== 'string' || target.length > 64) return;
    const on = !softUsers.has(target);
    if (on) softUsers.add(target);
    else softUsers.delete(target);
    io?.emit('voice:soft', { userId: target, on });
  });

  // --- Assistir juntos (YouTube) ----------------------------------------------
  // Passar um vídeo: quem pode transmitir no canal (permissão de vídeo). Um por canal.
  socket.on(
    'yt:start',
    safe(async (payload: unknown, ack: unknown) => {
      const reply = typeof ack === 'function' ? (ack as (res: unknown) => void) : () => {};
      const p = voice.get(socket.id);
      if (!p) return reply({ error: 'Entre numa chamada para passar um vídeo.' });
      const videoId = str(field(payload, 'videoId'), 16);
      if (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) return reply({ error: 'Link do YouTube inválido.' });
      const startAt = Number(field(payload, 'start'));
      const access = await getChannelAccess(p.serverId === DM_VOICE ? null : p.serverId, p.channelId, userId);
      if (voice.get(socket.id) !== p) return;
      if (!has(access, Perm.VIDEO)) return reply({ error: 'Seu cargo não permite transmitir neste canal.' });
      const current = youtube.get(p.channelId);
      if (current && current.ownerSocketId !== socket.id && voice.has(current.ownerSocketId)) {
        return reply({ error: 'Já tem um vídeo passando neste canal. Espere acabar ou peça para encerrarem.' });
      }
      youtube.set(p.channelId, {
        videoId,
        title: null,
        ownerSocketId: socket.id,
        ownerUserId: userId,
        playing: true,
        position: Number.isFinite(startAt) ? Math.min(Math.max(0, startAt), 24 * 3600) : 0,
        at: Date.now(),
      });
      p.youtube = true;
      broadcastVoice(p.serverId, p.channelId);
      emitYoutube(p.channelId);
      reply({ ok: true });
    }),
  );

  // Só quem passou o vídeo controla: tocar/pausar, pular para um segundo e o título.
  socket.on('yt:control', (payload: unknown) => {
    const p = voice.get(socket.id);
    const s = p ? youtube.get(p.channelId) : undefined;
    if (!p || !s || s.ownerSocketId !== socket.id) return;
    const playing = field(payload, 'playing');
    const position = Number(field(payload, 'position'));
    const title = str(field(payload, 'title'), 200);
    let changed = false;
    if (typeof playing === 'boolean' || Number.isFinite(position)) {
      s.position = Number.isFinite(position) ? Math.min(Math.max(0, position), 24 * 3600) : youtubeNow(s);
      if (typeof playing === 'boolean') s.playing = playing;
      s.at = Date.now();
      changed = true;
    }
    if (title && !s.title) {
      s.title = title;
      changed = true;
    }
    if (changed) emitYoutube(p.channelId);
  });

  // Encerrar: quem passou o vídeo ou quem modera a voz do canal (mover membros).
  socket.on(
    'yt:stop',
    safe(async () => {
      const p = voice.get(socket.id);
      const s = p ? youtube.get(p.channelId) : undefined;
      if (!p || !s) return;
      if (s.ownerSocketId !== socket.id) {
        const access = await getChannelAccess(p.serverId === DM_VOICE ? null : p.serverId, p.channelId, userId);
        if (!has(access, Perm.MOVE_MEMBERS) || youtube.get(p.channelId) !== s) return;
      }
      endYoutube(p.channelId);
    }),
  );

  // --- Atividades (jogos web na chamada) ------------------------------------------
  // Abrir um jogo: quem pode transmitir no canal (permissão de vídeo). Um por canal.
  socket.on(
    'act:start',
    safe(async (payload: unknown, ack: unknown) => {
      const reply = typeof ack === 'function' ? (ack as (res: unknown) => void) : () => {};
      const p = voice.get(socket.id);
      if (!p) return reply({ error: 'Entre numa chamada para abrir uma atividade.' });
      const gameId = str(field(payload, 'gameId'), 64);
      const game = gameId ? await getGame(gameId) : null;
      // Jogo de fábrica vale em qualquer chamada; jogo enviado, só no servidor dele.
      if (!game || (game.serverId !== null && game.serverId !== p.serverId)) return reply({ error: 'Jogo não encontrado.' });
      const access = await getChannelAccess(p.serverId === DM_VOICE ? null : p.serverId, p.channelId, userId);
      if (voice.get(socket.id) !== p) return;
      if (!has(access, Perm.VIDEO)) return reply({ error: 'Seu cargo não permite abrir atividades neste canal.' });
      const current = activities.get(p.channelId);
      if (current && current.gameId !== game.id) {
        return reply({ error: `Já tem uma atividade neste canal (${current.name}). Entre nela ou espere acabar.` });
      }
      if (current) {
        // Mesmo jogo já aberto: entra nele.
        if (!current.players.includes(socket.id)) current.players.push(socket.id);
      } else {
        activities.set(p.channelId, {
          id: randomBytes(8).toString('hex'),
          gameId: game.id,
          name: game.name,
          entry: game.entry,
          icon: game.icon,
          url: game.url,
          embed: game.embed,
          startedBy: userId,
          startedAt: Date.now(),
          hostSocketId: socket.id,
          players: [socket.id],
        });
      }
      p.activity = game.name;
      broadcastVoice(p.serverId, p.channelId);
      emitActivity(p.channelId);
      reply({ ok: true });
    }),
  );

  // Entrar no jogo que já está aberto no canal.
  socket.on('act:join', (_payload: unknown, ack: unknown) => {
    const reply = typeof ack === 'function' ? (ack as (res: unknown) => void) : () => {};
    const p = voice.get(socket.id);
    const s = p ? activities.get(p.channelId) : undefined;
    if (!p || !s) return reply({ error: 'Essa atividade já acabou.' });
    if (!s.players.includes(socket.id)) {
      s.players.push(socket.id);
      p.activity = s.name;
      broadcastVoice(p.serverId, p.channelId);
      emitActivity(p.channelId);
    }
    reply({ ok: true });
  });

  socket.on('act:leave', () => {
    const p = voice.get(socket.id);
    if (p && leaveActivity(socket.id, p.channelId)) broadcastVoice(p.serverId, p.channelId);
  });

  // Encerrar para todos: quem abriu, o anfitrião de agora ou quem modera a voz (mover membros).
  socket.on(
    'act:stop',
    safe(async () => {
      const p = voice.get(socket.id);
      const s = p ? activities.get(p.channelId) : undefined;
      if (!p || !s) return;
      if (s.hostSocketId !== socket.id && s.startedBy !== userId) {
        const access = await getChannelAccess(p.serverId === DM_VOICE ? null : p.serverId, p.channelId, userId);
        if (!has(access, Perm.MOVE_MEMBERS) || activities.get(p.channelId) !== s) return;
      }
      endActivity(p.channelId);
    }),
  );

  // Mensagem do jogo para os outros jogadores (ou só para um, pelo id de usuário em `to`).
  // O servidor não olha o conteúdo: só confere quem manda, o tamanho e o ritmo.
  socket.on('act:send', (payload: unknown) => {
    const p = voice.get(socket.id);
    const s = p ? activities.get(p.channelId) : undefined;
    if (!p || !s || !s.players.includes(socket.id)) return;
    const now = Date.now();
    let win = actTimes.get(socket.id);
    if (!win || now - win.start > ACT_WINDOW_MS) {
      win = { start: now, n: 0 };
      actTimes.set(socket.id, win);
    }
    if (++win.n > ACT_BURST) return;
    const data = field(payload, 'data') ?? null;
    let size: number;
    try {
      size = Buffer.byteLength(JSON.stringify(data));
    } catch {
      return;
    }
    if (size > ACT_MAX_BYTES) return;
    const to = str(field(payload, 'to'), 64);
    const msg = { sessionId: s.id, from: userId, data };
    for (const sid of s.players) {
      if (sid === socket.id) continue;
      if (to && voice.get(sid)?.userId !== to) continue;
      io?.to(sid).emit('act:msg', msg);
    }
  });

  // Recusar uma chamada de conversa privada: para de tocar e avisa quem ligou.
  socket.on(
    'call:decline',
    safe(async (payload: unknown) => {
      const channelId = str(field(payload, 'channelId'));
      if (!channelId || !(await getChannelAccess(null, channelId, userId))) return;
      emitToUser(userId, 'call:ended', { channelId });
      for (const p of voice.values()) {
        if (p.channelId === channelId) io?.to(p.socketId).emit('call:declined', { channelId, userId });
      }
    }),
  );

  socket.on(
    'voice:update',
    safe(async (payload: unknown) => {
      const p = voice.get(socket.id);
      if (!p) return;
      const wantsUnmute = field(payload, 'muted') === false;
      const wantsVideo = field(payload, 'camera') === true || field(payload, 'screen') === true;
      const access =
        wantsUnmute || wantsVideo
          ? await getChannelAccess(p.serverId === DM_VOICE ? null : p.serverId, p.channelId, userId)
          : null;
      if (!voice.has(socket.id)) return;

      for (const key of ['muted', 'deafened', 'camera', 'screen'] as const) {
        const value = field(payload, key);
        if (typeof value !== 'boolean') continue;
        if (key === 'muted' && !value && (!has(access, Perm.SPEAK) || p.serverMuted || p.serverDeafened || p.afk)) continue;
        if (key === 'deafened' && !value && p.serverDeafened) continue;
        if ((key === 'camera' || key === 'screen') && value && !has(access, Perm.VIDEO)) continue;
        p[key] = value;
      }
      // Webcam junto da tela: canto e tamanho escolhidos por quem transmite (null desliga).
      const liveCam = field(payload, 'liveCam');
      if (liveCam === null) p.liveCam = null;
      else if (liveCam !== undefined) {
        const corner = field(liveCam, 'corner');
        const size = field(liveCam, 'size');
        if (['tl', 'tr', 'bl', 'br'].includes(corner as string) && ['s', 'm', 'l'].includes(size as string)) {
          p.liveCam = { corner: corner as LiveCam['corner'], size: size as LiveCam['size'] };
        }
      }
      if (p.screen) p.screenSince ??= Date.now();
      else {
        delete p.screenSince;
        clearViewers(p);
        endStreamExtras(p.socketId);
      }
      broadcastVoice(p.serverId, p.channelId);
    }),
  );

  // Quais lives a pessoa está assistindo (o olhinho com a contagem em cada transmissão).
  // Só vale para quem está transmitindo agora no mesmo canal.
  socket.on('voice:watch', (payload: unknown) => {
    const p = voice.get(socket.id);
    const list = field(payload, 'watching');
    if (!p || !Array.isArray(list)) return;
    const next: string[] = [];
    for (const raw of list.slice(0, MAX_VOICE_PARTICIPANTS)) {
      const id = str(raw);
      const target = id ? voice.get(id) : undefined;
      if (!target || target.socketId === socket.id || target.channelId !== p.channelId || !target.screen) continue;
      if (!next.includes(target.socketId)) next.push(target.socketId);
    }
    if (next.length === p.watching.length && next.every((id) => p.watching.includes(id))) return;
    // Quem transmite ouve um aviso quando alguém começa a assistir (só ele; quem abre e fecha
    // a live sem parar não vira buzina: um aviso por pessoa a cada 10 s).
    const now = Date.now();
    for (const id of next) {
      if (p.watching.includes(id)) continue;
      const key = `${socket.id}>${id}`;
      if (now - (viewerPings.get(key) ?? 0) < VIEWER_PING_EVERY_MS) continue;
      viewerPings.set(key, now);
      socket.to(id).emit('voice:viewer-joined', { socketId: socket.id, userId: p.userId });
    }
    if (viewerPings.size > 5000) for (const [k, t] of viewerPings) if (now - t > VIEWER_PING_EVERY_MS) viewerPings.delete(k);
    for (const id of p.watching) if (!next.includes(id)) endInkAccess(id, socket.id);
    p.watching = next;
    broadcastVoice(p.serverId, p.channelId);
  });

  // Painel de sons: um efeito curto para todos do canal. Só o id viaja; cada app
  // sintetiza e toca o som localmente (nada passa pelo áudio da chamada).
  socket.on(
    'voice:sound',
    safe(async (payload: unknown, ack: unknown) => {
      const reply = typeof ack === 'function' ? (ack as (res: unknown) => void) : () => {};
      const p = voice.get(socket.id);
      const soundId = str(field(payload, 'soundId'), 32);
      if (!p) return reply({ error: 'Entre numa chamada para usar o painel de sons.' });
      if (!soundId || !/^[a-z0-9-]+$/.test(soundId)) return reply({ error: 'Som desconhecido.' });
      if (p.serverMuted || p.serverDeafened) return reply({ error: 'Um moderador silenciou você neste servidor.' });
      if (p.afk) return reply({ error: 'No canal de ausentes ninguém fala.' });
      // Dá para "espamar" até SOUND_BURST sons seguidos; depois, espera o mais antigo sair da janela.
      const now = Date.now();
      const recent = (soundTimes.get(socket.id) ?? []).filter((t) => now - t < SOUND_WINDOW_MS);
      if (recent.length >= SOUND_BURST) {
        const wait = Math.ceil((SOUND_WINDOW_MS - (now - recent[0]!)) / 1000);
        soundTimes.set(socket.id, recent);
        return reply({ error: `Calma! Você já tocou ${SOUND_BURST} sons seguidos. Espere ${wait} s.` });
      }
      // Marca antes do await: cliques seguidos não passam juntos pela checagem.
      soundTimes.set(socket.id, [...recent, now]);
      const access = await getChannelAccess(p.serverId === DM_VOICE ? null : p.serverId, p.channelId, userId);
      if (voice.get(socket.id) !== p) return;
      if (!has(access, Perm.SPEAK)) return reply({ error: 'Seu cargo não permite falar neste canal.' });
      // Som enviado pelo servidor (id da mídia): só deste servidor e, se for de um canal, só nele.
      if (/^[a-f0-9]{32}$/.test(soundId)) {
        const sound =
          p.serverId === DM_VOICE
            ? undefined
            : await q.one<{ server_id: string; channel_id: string | null }>('SELECT server_id, channel_id FROM sounds WHERE id = $1', soundId);
        if (!sound || sound.server_id !== p.serverId || (sound.channel_id && sound.channel_id !== p.channelId)) {
          return reply({ error: 'Este som não está disponível neste canal.' });
        }
        if (voice.get(socket.id) !== p) return;
      }
      io?.to(voiceRoom(p.channelId)).emit('voice:sound', { socketId: socket.id, userId, soundId });
      reply({ ok: true });
    }),
  );

  // Pedir live: avisa alguém do mesmo canal que querem ver a tela dele.
  socket.on('voice:ask-live', (payload: unknown, ack: unknown) => {
    const reply = typeof ack === 'function' ? (ack as (res: unknown) => void) : () => {};
    const me = voice.get(socket.id);
    const to = str(field(payload, 'to'));
    const target = to ? voice.get(to) : undefined;
    if (!me || !target || target.socketId === socket.id || target.channelId !== me.channelId || !io) {
      return reply({ error: 'Essa pessoa não está mais na chamada.' });
    }
    if (target.screen) return reply({ error: 'Essa pessoa já está transmitindo.' });
    const key = `${socket.id}>${target.socketId}`;
    const now = Date.now();
    const last = liveAsks.get(key) ?? 0;
    if (now - last < LIVE_ASK_COOLDOWN_MS) {
      return reply({ error: `Você já pediu. Espere ${Math.ceil((LIVE_ASK_COOLDOWN_MS - (now - last)) / 1000)} s.` });
    }
    liveAsks.set(key, now);
    if (liveAsks.size > 5000) for (const [k, t] of liveAsks) if (now - t > LIVE_ASK_COOLDOWN_MS) liveAsks.delete(k);
    io.to(target.socketId).emit('voice:live-request', { socketId: socket.id, userId });
    reply({ ok: true });
  });

  attachVoiceExtras(socket, userId);

  // Repassa ofertas/respostas SDP e candidatos ICE entre dois sockets do mesmo canal.
  socket.on('voice:signal', (payload: unknown) => {
    const to = str(field(payload, 'to'));
    const me = voice.get(socket.id);
    if (!me || !to || !io) return;
    // Modo TV: oferta/candidatos para uma TV que está assistindo a minha live.
    if (tvWatching.get(to) === socket.id) {
      io.to(to).emit('voice:signal', { from: socket.id, data: field(payload, 'data') });
      return;
    }
    const target = voice.get(to);
    if (!target || me.channelId !== target.channelId) return;
    io.to(target.socketId).emit('voice:signal', { from: socket.id, data: field(payload, 'data') });
  });

  socket.on(
    'disconnect',
    safe(async () => {
      leaveVoice(socket.id);
      const set = socketsByUser.get(userId);
      set?.delete(socket.id);
      if (set && set.size === 0) {
        socketsByUser.delete(userId);
      }
      idleSockets.delete(socket.id);
      hiddenSockets.delete(socket.id);
      markOnline(userId);
      gameBySocket.delete(socket.id);
      detailBySocket.delete(socket.id);
      valorantBySocket.delete(socket.id);
      lolBySocket.delete(socket.id);
      deadlockBySocket.delete(socket.id);
      cs2BySocket.delete(socket.id);
      gameSinceBySocket.delete(socket.id);
      // Ausente quando caiu: a sessão já foi fechada lá atrás (endSession não faz nada).
      endSession(socket.id);
      idleSinceBySocket.delete(socket.id);
      await refreshPresence(userId);
      await refreshActivity(userId);
      if (!socketsByUser.has(userId)) {
        chosenStatus.delete(userId);
        for (const hook of offlineHooks) hook(userId);
      }
    }),
  );

  // Entra nas salas depois de registrar os handlers (nenhum evento do cliente se perde).
  void socket.join(userRoom(userId));
  const serverIds = await serverIdsForUser(userId).finally(() => setTimeout(roomsReady, 0));
  if (!socket.connected) return;
  for (const id of serverIds) void socket.join(serverRoom(id));
  roomsReady();
  if (cameOnline || !lastPresence.has(userId)) await refreshPresence(userId);
  socket.emit('activity:all', await activitiesFor(userId));
  socket.emit('voice:soft:all', [...softUsers]);
  for (const hook of connectHooks) hook(userId);
}

/** Avisos de "a pessoa ficou sem nenhuma conexão" (S5: acesso temporário). */
const offlineHooks: ((userId: string) => void)[] = [];
export function onUserOffline(hook: (userId: string) => void) {
  offlineHooks.push(hook);
}

/** Avisos de "uma conexão da pessoa ficou pronta" (já na sala dela: o que for emitido chega). */
const connectHooks: ((userId: string) => void)[] = [];
export function onUserConnect(hook: (userId: string) => void) {
  connectHooks.push(hook);
}

/** Presença vai para os servidores da pessoa e para os amigos dela (D2). */
async function broadcastPresence(userId: string, status: Presence, serverIds: string[]) {
  const online = status !== 'offline';
  const payload = { userId, online, status };
  for (const id of serverIds) emitToServer(id, 'presence', payload);
  const friends = await q.all<{ target_id: string }>(
    `SELECT target_id FROM relationships WHERE user_id = $1 AND kind = 'friend'`,
    userId,
  );
  for (const f of friends) emitToUser(f.target_id, 'presence', payload);
}

// ---------------------------------------------------------------------------
// Modo TV
// ---------------------------------------------------------------------------

/**
 * Uma TV conectada (sessão 'tv') não entra em chamadas: vê a lista de lives que a conta
 * dela pode assistir e recebe uma delas direto de quem transmite (uma conexão P2P a mais,
 * só com a tela e o som da live). Quem transmite vê "fulano está te assistindo pela TV".
 */
/** socketId da TV -> conta conectada nela */
const tvSockets = new Map<string, string>();
/** socketId da TV -> socketId de quem transmite a live que ela está assistindo */
const tvWatching = new Map<string, string>();
/** Último pacote de lives mandado a cada TV (só manda de novo quando muda). */
const tvLastLives = new Map<string, string>();
/** Cada TV a mais é mais um envio da tela saindo do computador de quem transmite. */
const MAX_TVS_PER_LIVE = 4;
/** O modo TV só manda e recebe estes eventos. */
const TV_SOCKET_EVENTS = new Set(['tv:watch', 'tv:unwatch', 'voice:signal']);

export interface TvLive {
  socketId: string;
  user: PublicUser;
  /** nome no servidor (apelido) */
  name: string;
  /** DM_VOICE para chamada de conversa privada */
  serverId: string;
  serverName: string | null;
  serverIconUrl: string | null;
  channelId: string;
  channelName: string | null;
  since: number | null;
  /** quem assiste agora (na chamada e pelas TVs) */
  viewers: number;
  friend: boolean;
  /** a live é da própria conta da TV */
  self: boolean;
}

function tvSocketsOf(userId: string): string[] {
  const out: string[] = [];
  for (const [id, owner] of tvSockets) if (owner === userId) out.push(id);
  return out;
}

const tvViewerIds = (streamerSocketId: string) => {
  const ids: string[] = [];
  for (const [tvId, target] of tvWatching) {
    const owner = tvSockets.get(tvId);
    if (target === streamerSocketId && owner) ids.push(owner);
  }
  return ids;
};

/** A TV para de assistir. `reason`: avisa a TV (a live acabou, perdeu o acesso). */
function endTvWatch(tvSocketId: string, reason?: string, broadcast = true) {
  const streamerId = tvWatching.get(tvSocketId);
  if (!streamerId) return;
  tvWatching.delete(tvSocketId);
  io?.to(streamerId).emit('voice:tv-viewer', { socketId: tvSocketId, userId: tvSockets.get(tvSocketId) ?? null, on: false });
  if (reason) io?.to(tvSocketId).emit('tv:ended', { socketId: streamerId, reason });
  const p = voice.get(streamerId);
  if (!p) return;
  const ids = tvViewerIds(streamerId);
  if (ids.length) p.tvWatchers = ids;
  else delete p.tvWatchers;
  if (broadcast) broadcastVoice(p.serverId, p.channelId);
}

/** Lives que a conta pode assistir: canais que ela vê e onde poderia entrar. Amigos primeiro. */
async function livesFor(userId: string): Promise<TvLive[]> {
  const streamers = [...voice.values()].filter((p) => p.screen);
  if (!streamers.length) return [];
  const servers = new Set(await serverIdsForUser(userId));
  const rels = await q.all<{ target_id: string; kind: string }>(
    `SELECT target_id, kind FROM relationships WHERE user_id = $1 AND kind IN ('friend', 'blocked')`,
    userId,
  );
  const friends = new Set(rels.filter((r) => r.kind === 'friend').map((r) => r.target_id));
  const blocked = new Set(rels.filter((r) => r.kind === 'blocked').map((r) => r.target_id));
  const snaps = new Map<string, PermSnapshot | null>();
  const out: TvLive[] = [];
  for (const p of streamers) {
    if (blocked.has(p.userId)) continue;
    const dm = p.serverId === DM_VOICE;
    let access;
    if (dm) access = await getChannelAccess(null, p.channelId, userId);
    else {
      if (!servers.has(p.serverId)) continue;
      if (!snaps.has(p.serverId)) snaps.set(p.serverId, await loadSnapshot(p.serverId, [userId]));
      const snap = snaps.get(p.serverId);
      access = snap ? channelAccess(snap, userId, p.channelId) : null;
    }
    if (!has(access, Perm.VIEW_CHANNEL) || !has(access, Perm.CONNECT)) continue;
    const [user, channel, server, member] = await Promise.all([
      getUser(p.userId),
      getChannel(p.channelId),
      dm ? undefined : getServer(p.serverId),
      dm
        ? undefined
        : q.one<{ nickname: string | null }>('SELECT nickname FROM members WHERE server_id = $1 AND user_id = $2', p.serverId, p.userId),
    ]);
    // Leu do banco: a live pode ter acabado no meio.
    if (!user || !channel || voice.get(p.socketId) !== p || !p.screen) continue;
    let viewers = p.tvWatchers?.length ?? 0;
    for (const v of voice.values()) if (v.watching.includes(p.socketId)) viewers++;
    out.push({
      socketId: p.socketId,
      user: toPublicUser(user),
      name: member?.nickname || user.display_name,
      serverId: p.serverId,
      serverName: server?.name ?? null,
      serverIconUrl: server ? mediaUrl(server.icon_id) : null,
      channelId: p.channelId,
      channelName: channel.name ?? null,
      since: p.screenSince ?? null,
      viewers,
      friend: friends.has(p.userId),
      self: p.userId === userId,
    });
  }
  out.sort(
    (a, b) => Number(b.friend) - Number(a.friend) || b.viewers - a.viewers || (a.since ?? 0) - (b.since ?? 0),
  );
  return out;
}

let tvRefreshTimer: NodeJS.Timeout | null = null;

/** Algo mudou nas chamadas: atualiza as listas das TVs (agrupando mudanças seguidas). */
function scheduleTvRefresh() {
  if (!tvSockets.size || tvRefreshTimer) return;
  tvRefreshTimer = setTimeout(() => {
    tvRefreshTimer = null;
    void refreshTvs().catch((err) => console.error('[tv] lives', err));
  }, 400);
}

async function refreshTvs() {
  const users = new Set(tvSockets.values());
  for (const userId of users) {
    const lives = await livesFor(userId);
    const json = JSON.stringify(lives);
    for (const socketId of tvSocketsOf(userId)) {
      // A live que esta TV assistia saiu da lista (acabou ou a conta perdeu o acesso).
      const target = tvWatching.get(socketId);
      if (target && !lives.some((l) => l.socketId === target)) endTvWatch(socketId, 'A transmissão terminou.');
      if (tvLastLives.get(socketId) === json) continue;
      tvLastLives.set(socketId, json);
      io?.to(socketId).emit('tv:lives', { lives });
    }
  }
}

function handleTvConnection(socket: Socket) {
  const userId = socket.data.userId as string;
  tvSockets.set(socket.id, userId);
  // Evento fora da lista: ignorado em silêncio.
  socket.use(([event], next) => {
    if (TV_SOCKET_EVENTS.has(String(event))) next();
  });

  // Começa a assistir uma live. Quem transmite recebe o aviso e abre a conexão com a TV.
  socket.on(
    'tv:watch',
    safe(async (payload: unknown, ack: unknown) => {
      const reply = typeof ack === 'function' ? (ack as (res: unknown) => void) : () => {};
      const id = str(field(payload, 'socketId'));
      const target = id ? voice.get(id) : undefined;
      if (!target?.screen) return reply({ error: 'Essa transmissão já terminou.' });
      const access = await getChannelAccess(target.serverId === DM_VOICE ? null : target.serverId, target.channelId, userId);
      if (!has(access, Perm.VIEW_CHANNEL) || !has(access, Perm.CONNECT)) return reply({ error: 'Você não pode assistir a esta transmissão.' });
      if (!socket.connected || voice.get(target.socketId) !== target || !target.screen) return reply({ error: 'Essa transmissão já terminou.' });
      if (tvWatching.get(socket.id) === target.socketId) return reply({ ok: true, iceServers: ICE_SERVERS });
      if (tvViewerIds(target.socketId).length >= MAX_TVS_PER_LIVE) {
        return reply({ error: 'Esta transmissão já tem o máximo de TVs assistindo.' });
      }
      // Uma live por vez em cada TV.
      endTvWatch(socket.id);
      tvWatching.set(socket.id, target.socketId);
      target.tvWatchers = tvViewerIds(target.socketId);
      io?.to(target.socketId).emit('voice:tv-viewer', { socketId: socket.id, userId, on: true });
      broadcastVoice(target.serverId, target.channelId);
      reply({ ok: true, iceServers: ICE_SERVERS });
    }),
  );

  socket.on('tv:unwatch', () => endTvWatch(socket.id));

  // Resposta e candidatos ICE da TV, só para quem transmite a live que ela assiste.
  socket.on('voice:signal', (payload: unknown) => {
    const to = str(field(payload, 'to'));
    if (!to || tvWatching.get(socket.id) !== to || !voice.get(to)?.screen) return;
    io?.to(to).emit('voice:signal', { from: socket.id, data: field(payload, 'data') });
  });

  socket.on('disconnect', () => {
    endTvWatch(socket.id);
    tvSockets.delete(socket.id);
    tvLastLives.delete(socket.id);
  });

  void livesFor(userId)
    .then((lives) => {
      if (!socket.connected) return;
      tvLastLives.set(socket.id, JSON.stringify(lives));
      socket.emit('tv:lives', { lives });
    })
    .catch((err) => console.error('[tv] lives', err));
}

// ===========================================================================
// Extras da chamada: prévia da live, rabiscos, controle da tela, sussurro,
// celular como câmera e rádio. Tudo em memória, como o resto da voz.
// ===========================================================================

/** Janela simples de limite por socket: até `burst` eventos a cada `windowMs`. */
function makeLimiter(burst: number, windowMs: number) {
  const times = new Map<string, { start: number; n: number }>();
  return {
    ok(id: string) {
      const now = Date.now();
      const t = times.get(id);
      if (!t || now - t.start > windowMs) {
        times.set(id, { start: now, n: 1 });
        if (times.size > 5000) for (const [k, v] of times) if (now - v.start > windowMs) times.delete(k);
        return true;
      }
      return ++t.n <= burst;
    },
    forget: (id: string) => times.delete(id),
  };
}

// --- Prévia da live ao passar o mouse ------------------------------------------
/** socketId de quem transmite -> última miniatura (data URL JPEG) e quando chegou */
const thumbs = new Map<string, { data: string; at: number }>();
/** pedidos em andamento (vários olhando ao mesmo tempo: um pedido só para quem transmite) */
const thumbAsks = new Map<string, Promise<string | null>>();
const THUMB_FRESH_MS = 4000;
const THUMB_MAX = 160 * 1024;
const thumbLimiter = makeLimiter(30, 10_000);

// --- Rabiscos na live --------------------------------------------------------------
const inkLimiter = makeLimiter(80, 2000);
const inkAskLimiter = makeLimiter(5, 60_000);
const inkGrants = new Map<string, Set<string>>();
const inkAsks = new Map<string, { streamer: string; from: string; requestId: string; timer: ReturnType<typeof setTimeout> }>();

/** Cancela o pedido ou a autorização e apaga imediatamente os traços dessa pessoa. */
function endInkAccess(streamer: string, from: string) {
  const key = `${from}>${streamer}`;
  const ask = inkAsks.get(key);
  if (ask) clearTimeout(ask.timer);
  inkAsks.delete(key);
  const grants = inkGrants.get(streamer);
  const granted = grants?.delete(from);
  if (!grants?.size) inkGrants.delete(streamer);
  if (!ask && !granted) return;
  io?.to(from).emit('voice:ink-ended', { streamer, from });
  io?.to(streamer).emit('voice:ink-ended', { streamer, from });
  const channelId = voice.get(streamer)?.channelId ?? voice.get(from)?.channelId;
  if (granted && channelId) io?.to(voiceRoom(channelId)).emit('voice:ink', { streamer, from, clear: true });
}

// --- Pedir controle da tela ---------------------------------------------------------
/** quem transmite -> quem está controlando a tela (um por vez) */
const controlGrants = new Map<string, string>();
/** "quem pediu>quem transmite" -> último pedido (evita spam) */
const controlAsks = new Map<string, number>();
const CONTROL_ASK_COOLDOWN_MS = 15_000;
const controlInputLimiter = makeLimiter(400, 2000);
const perfLimiter = makeLimiter(4, 4000);

// --- Celular como câmera -------------------------------------------------------------
/** socket do celular -> socket do PC na chamada */
const companions = new Map<string, string>();

// --- Rádio da chamada --------------------------------------------------------------------
interface RadioItem {
  id: string;
  videoId: string;
  title: string | null;
  /** segundos (o primeiro app que abre a música informa) */
  duration: number | null;
  addedBy: string;
}
interface RadioSession {
  /** a primeira é a que está tocando */
  queue: RadioItem[];
  playing: boolean;
  /** segundo da música atual no instante `at` */
  position: number;
  at: number;
  timer?: ReturnType<typeof setTimeout>;
}
const radios = new Map<string, RadioSession>(); // chave: channelId
const RADIO_MAX_QUEUE = 100;
const radioLimiter = makeLimiter(20, 60_000);

const radioView = (s: RadioSession | undefined) =>
  s && s.queue.length
    ? {
        queue: s.queue.map((i) => ({ id: i.id, videoId: i.videoId, title: i.title, duration: i.duration, addedBy: i.addedBy })),
        playing: s.playing,
        position: s.position,
        at: s.at,
      }
    : null;

const radioNow = (s: RadioSession) => s.position + (s.playing ? (Date.now() - s.at) / 1000 : 0);

function emitRadio(channelId: string) {
  io?.to(voiceRoom(channelId)).emit('radio:state', { channelId, radio: radioView(radios.get(channelId)), serverNow: Date.now() });
}

/** Agenda a próxima música para quando a atual acabar (se já se sabe a duração). */
function scheduleRadio(channelId: string) {
  const s = radios.get(channelId);
  if (!s) return;
  if (s.timer) clearTimeout(s.timer);
  s.timer = undefined;
  const cur = s.queue[0];
  if (!cur || !s.playing || !cur.duration) return;
  const left = Math.max(0, cur.duration - radioNow(s));
  s.timer = setTimeout(() => {
    if (radios.get(channelId) === s && s.queue[0] === cur) nextRadio(channelId);
  }, left * 1000 + 1500);
}

function nextRadio(channelId: string) {
  const s = radios.get(channelId);
  if (!s) return;
  s.queue.shift();
  s.position = 0;
  s.at = Date.now();
  s.playing = true;
  if (!s.queue.length) return endRadio(channelId);
  scheduleRadio(channelId);
  emitRadio(channelId);
}

function endRadio(channelId: string) {
  const s = radios.get(channelId);
  if (!s) return;
  if (s.timer) clearTimeout(s.timer);
  radios.delete(channelId);
  emitRadio(channelId);
}

/** A live acabou (parou de transmitir ou saiu): encerra a prévia e o controle da tela. */
function endStreamExtras(streamerSocketId: string) {
  thumbs.delete(streamerSocketId);
  for (const from of [...(inkGrants.get(streamerSocketId) ?? [])]) endInkAccess(streamerSocketId, from);
  for (const ask of [...inkAsks.values()]) if (ask.streamer === streamerSocketId) endInkAccess(ask.streamer, ask.from);
  const controller = controlGrants.get(streamerSocketId);
  if (controller) {
    controlGrants.delete(streamerSocketId);
    io?.to(controller).emit('voice:control-ended', { streamer: streamerSocketId });
    io?.to(streamerSocketId).emit('voice:control-ended', { streamer: streamerSocketId });
  }
}

function leaveVoiceExtras(p: VoiceParticipant) {
  endStreamExtras(p.socketId);
  for (const [streamer, grants] of inkGrants) if (grants.has(p.socketId)) endInkAccess(streamer, p.socketId);
  for (const ask of [...inkAsks.values()]) if (ask.from === p.socketId) endInkAccess(ask.streamer, ask.from);
  inkAskLimiter.forget(p.socketId);
  // Quem controlava a tela de alguém saiu.
  for (const [streamer, controller] of controlGrants) {
    if (controller === p.socketId) {
      controlGrants.delete(streamer);
      io?.to(streamer).emit('voice:control-ended', { streamer });
    }
  }
  inkLimiter.forget(p.socketId);
  controlInputLimiter.forget(p.socketId);
  // O celular que era a câmera desta pessoa sai da sala de mídia.
  for (const [phone, owner] of companions) {
    if (owner !== p.socketId) continue;
    companions.delete(phone);
    void removeFromVoice(p.channelId, companionIdentity(owner));
    io?.to(phone).emit('voice:companion-end', { reason: 'A chamada no outro aparelho terminou.' });
  }
  // Canal vazio: a rádio para.
  if (![...voice.values()].some((x) => x.channelId === p.channelId)) endRadio(p.channelId);
}

/** Pede a miniatura a quem transmite (um pedido por vez, mesmo com várias pessoas olhando). */
function askThumb(streamer: VoiceParticipant): Promise<string | null> {
  const cached = thumbs.get(streamer.socketId);
  if (cached && Date.now() - cached.at < THUMB_FRESH_MS) return Promise.resolve(cached.data);
  const running = thumbAsks.get(streamer.socketId);
  if (running) return running;
  const target = io?.sockets.sockets.get(streamer.socketId);
  if (!target) return Promise.resolve(null);
  const ask = target
    .timeout(3000)
    .emitWithAck('voice:thumb-req')
    .then((data: unknown) => {
      if (typeof data !== 'string' || data.length > THUMB_MAX || !/^data:image\/(jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(data)) {
        return cached?.data ?? null;
      }
      if (voice.get(streamer.socketId)?.screen) thumbs.set(streamer.socketId, { data, at: Date.now() });
      return data;
    })
    .catch(() => cached?.data ?? null)
    .finally(() => thumbAsks.delete(streamer.socketId));
  thumbAsks.set(streamer.socketId, ask);
  return ask;
}

function attachVoiceExtras(socket: Socket, userId: string) {
  const replyOf = (ack: unknown) => (typeof ack === 'function' ? (ack as (res: unknown) => void) : () => {});

  // --- Prévia da live: quem vê o canal (mesmo sem estar na chamada) passa o mouse no "LIVE".
  socket.on(
    'voice:thumb',
    safe(async (payload: unknown, ack: unknown) => {
      const reply = replyOf(ack);
      const id = str(field(payload, 'socketId'));
      const streamer = id ? voice.get(id) : undefined;
      if (!streamer?.screen || streamer.socketId === socket.id) return reply({ error: 'gone' });
      if (!thumbLimiter.ok(socket.id)) return reply({ error: 'slow' });
      if (streamer.serverId === DM_VOICE) {
        if (voice.get(socket.id)?.channelId !== streamer.channelId) return reply({ error: 'gone' });
      } else {
        if (!socket.rooms.has(serverRoom(streamer.serverId))) return reply({ error: 'gone' });
        const access = await getChannelAccess(streamer.serverId, streamer.channelId, userId);
        if (!has(access, Perm.VIEW_CHANNEL)) return reply({ error: 'gone' });
      }
      const data = await askThumb(streamer);
      reply(data ? { ok: true, data } : { error: 'none' });
    }),
  );

  // --- Rabiscos: só quem transmite pode autorizar cada pessoa que assiste.
  socket.on('voice:ink-ask', (payload: unknown, ack: unknown) => {
    const reply = replyOf(ack);
    const me = voice.get(socket.id);
    const to = str(field(payload, 'streamer'));
    const streamer = to ? voice.get(to) : undefined;
    if (!me || !streamer?.screen || streamer.socketId === socket.id || streamer.channelId !== me.channelId || !me.watching.includes(streamer.socketId)) {
      return reply({ error: 'Assista a uma transmissão ativa para pedir permissão.' });
    }
    const key = `${socket.id}>${streamer.socketId}`;
    if (inkGrants.get(streamer.socketId)?.has(socket.id)) return reply({ error: 'Você já tem permissão para desenhar.' });
    if (inkAsks.has(key)) return reply({ error: 'Seu pedido ainda está aguardando resposta.' });
    if (!inkAskLimiter.ok(socket.id)) return reply({ error: 'Espere um minuto antes de pedir novamente.' });
    const requestId = randomBytes(16).toString('hex');
    const timer = setTimeout(() => endInkAccess(streamer.socketId, socket.id), 30_000);
    inkAsks.set(key, { streamer: streamer.socketId, from: socket.id, requestId, timer });
    io?.to(streamer.socketId).emit('voice:ink-ask', { socketId: socket.id, userId, requestId });
    reply({ ok: true });
  });

  socket.on('voice:ink-answer', (payload: unknown) => {
    const me = voice.get(socket.id);
    const to = str(field(payload, 'to'));
    const asker = to ? voice.get(to) : undefined;
    if (!me?.screen || !asker || asker.channelId !== me.channelId || !asker.watching.includes(socket.id)) return;
    const key = `${asker.socketId}>${socket.id}`;
    const ask = inkAsks.get(key);
    if (!ask || ask.requestId !== field(payload, 'requestId')) return;
    if (field(payload, 'allow') !== true) {
      endInkAccess(socket.id, asker.socketId);
      return;
    }
    clearTimeout(ask.timer);
    inkAsks.delete(key);
    const grants = inkGrants.get(socket.id) ?? new Set<string>();
    grants.add(asker.socketId);
    inkGrants.set(socket.id, grants);
    const result = { streamer: socket.id, from: asker.socketId };
    io?.to(asker.socketId).emit('voice:ink-granted', result);
    io?.to(socket.id).emit('voice:ink-granted', result);
  });

  socket.on('voice:ink-revoke', (payload: unknown) => {
    const from = str(field(payload, 'from'));
    if (from) endInkAccess(socket.id, from);
  });

  socket.on('voice:ink', (payload: unknown) => {
    const me = voice.get(socket.id);
    const to = str(field(payload, 'streamer'));
    const streamer = to ? voice.get(to) : undefined;
    if (!me || !streamer?.screen || streamer.channelId !== me.channelId) return;
    if (streamer.socketId !== socket.id && !me.watching.includes(streamer.socketId)) return;
    if (streamer.socketId !== socket.id && !inkGrants.get(streamer.socketId)?.has(socket.id)) return;
    if (!inkLimiter.ok(socket.id)) return;
    const clear = field(payload, 'clear') === true;
    if (clear) {
      io?.to(voiceRoom(me.channelId)).emit('voice:ink', { from: socket.id, userId, streamer: streamer.socketId, clear: true });
      return;
    }
    const stroke = str(field(payload, 'id'), 32);
    const color = str(field(payload, 'color'), 9);
    const pts = field(payload, 'pts');
    if (!stroke || !color || !/^#[0-9a-fA-F]{6}$/.test(color) || !Array.isArray(pts) || pts.length > 400 || pts.length % 2) return;
    if (!pts.every((n) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 10_000)) return;
    socket.to(voiceRoom(me.channelId)).emit('voice:ink', {
      from: socket.id,
      userId,
      streamer: streamer.socketId,
      id: stroke,
      color,
      pts,
      end: field(payload, 'end') === true,
    });
  });

  // --- FPS e ping de quem está jogando (app desktop, a cada ~2 s) --------------------
  socket.on('voice:perf', (payload: unknown) => {
    const me = voice.get(socket.id);
    if (!me || !perfLimiter.ok(socket.id)) return;
    const num = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v) : null);
    const fps = num(field(payload, 'fps'), 1000);
    const ping = num(field(payload, 'ping'), 5000);
    socket.to(voiceRoom(me.channelId)).emit('voice:perf', { socketId: socket.id, fps, ping });
  });

  // --- Pedir controle da tela ------------------------------------------------------
  socket.on('voice:control-ask', (payload: unknown, ack: unknown) => {
    const reply = replyOf(ack);
    const me = voice.get(socket.id);
    const to = str(field(payload, 'to'));
    const streamer = to ? voice.get(to) : undefined;
    if (!me || !streamer || streamer.socketId === socket.id || streamer.channelId !== me.channelId) {
      return reply({ error: 'Essa pessoa não está mais na chamada.' });
    }
    if (!streamer.screen) return reply({ error: 'Essa pessoa não está transmitindo.' });
    const current = controlGrants.get(streamer.socketId);
    if (current === socket.id) return reply({ error: 'Você já está controlando essa tela.' });
    if (current) return reply({ error: 'Outra pessoa já está controlando essa tela.' });
    const key = `${socket.id}>${streamer.socketId}`;
    const now = Date.now();
    const last = controlAsks.get(key) ?? 0;
    if (now - last < CONTROL_ASK_COOLDOWN_MS) {
      return reply({ error: `Você já pediu. Espere ${Math.ceil((CONTROL_ASK_COOLDOWN_MS - (now - last)) / 1000)} s.` });
    }
    controlAsks.set(key, now);
    if (controlAsks.size > 5000) for (const [k, t] of controlAsks) if (now - t > CONTROL_ASK_COOLDOWN_MS) controlAsks.delete(k);
    io?.to(streamer.socketId).emit('voice:control-ask', { socketId: socket.id, userId });
    reply({ ok: true });
  });

  // Quem transmite responde: permite (só uma pessoa por vez) ou recusa.
  socket.on('voice:control-answer', (payload: unknown) => {
    const me = voice.get(socket.id);
    const to = str(field(payload, 'to'));
    const asker = to ? voice.get(to) : undefined;
    if (!me?.screen || !asker || asker.channelId !== me.channelId || asker.socketId === socket.id) return;
    if (field(payload, 'allow') !== true) {
      const reason = field(payload, 'reason') === 'browser' ? 'browser' : undefined;
      io?.to(asker.socketId).emit('voice:control-denied', { streamer: socket.id, reason });
      return;
    }
    const previous = controlGrants.get(socket.id);
    if (previous && previous !== asker.socketId) io?.to(previous).emit('voice:control-ended', { streamer: socket.id });
    controlGrants.set(socket.id, asker.socketId);
    io?.to(asker.socketId).emit('voice:control-granted', { streamer: socket.id });
  });

  // Encerrar: quem transmite (tira de quem estiver controlando) ou quem controla (devolve).
  socket.on('voice:control-stop', (payload: unknown) => {
    const streamer = str(field(payload, 'streamer')) ?? socket.id;
    const controller = controlGrants.get(streamer);
    if (!controller || (streamer !== socket.id && controller !== socket.id)) return;
    controlGrants.delete(streamer);
    io?.to(controller).emit('voice:control-ended', { streamer });
    io?.to(streamer).emit('voice:control-ended', { streamer });
  });

  // Mouse e teclado de quem controla, só para a tela que foi liberada para ele.
  socket.on('voice:control-input', (payload: unknown) => {
    const to = str(field(payload, 'to'));
    if (!to || controlGrants.get(to) !== socket.id || !voice.get(to)?.screen) return;
    if (!controlInputLimiter.ok(socket.id)) return;
    const e = field(payload, 'e');
    if (!e || typeof e !== 'object') return;
    if (JSON.stringify(e).length > 300) return;
    io?.to(to).emit('voice:control-input', { from: socket.id, e });
  });

  // --- Sussurro: avisa as pessoas escolhidas que estou falando só com elas.
  socket.on('voice:whisper', (payload: unknown) => {
    const me = voice.get(socket.id);
    const list = field(payload, 'targets');
    if (!me || !Array.isArray(list)) return;
    const on = field(payload, 'on') === true;
    for (const raw of list.slice(0, MAX_VOICE_PARTICIPANTS)) {
      const id = str(raw);
      const target = id ? voice.get(id) : undefined;
      if (!target || target.socketId === socket.id || target.channelId !== me.channelId) continue;
      io?.to(target.socketId).emit('voice:whisper', { from: socket.id, userId, on });
    }
  });

  // --- Celular como câmera ------------------------------------------------------------
  socket.on(
    'voice:companion',
    safe(async (payload: unknown, ack: unknown) => {
      const reply = replyOf(ack);
      const action = field(payload, 'action');
      if (action === 'leave') {
        dropCompanion(socket.id);
        return reply({ ok: true });
      }
      if (voice.has(socket.id)) return reply({ error: 'Saia da chamada neste aparelho para usá-lo como câmera.' });
      const owner = [...voice.values()].find((p) => p.userId === userId);
      if (!owner) return reply({ error: 'Entre na chamada no outro aparelho primeiro.' });
      const grants = lkGrants.get(owner.socketId);
      if (!grants) return reply({ error: 'O celular como câmera precisa do servidor de mídia (LiveKit) ligado.' });
      if (!grants.canVideo) return reply({ error: 'Seu cargo não permite usar câmera neste canal.' });
      for (const [phone, o] of companions) {
        if (o === owner.socketId && phone !== socket.id) {
          companions.delete(phone);
          io?.to(phone).emit('voice:companion-end', { reason: 'Outro aparelho virou a câmera.' });
        }
      }
      const livekit = await companionToken(owner.socketId, userId, owner.channelId);
      if (!livekit || voice.get(owner.socketId) !== owner) return reply({ error: 'A chamada no outro aparelho terminou.' });
      companions.set(socket.id, owner.socketId);
      owner.phoneCam = true;
      broadcastVoice(owner.serverId, owner.channelId);
      io?.to(owner.socketId).emit('voice:companion-on', { on: true });
      reply({ ok: true, livekit, channelId: owner.channelId, serverId: owner.serverId });
    }),
  );

  // --- Rádio da chamada --------------------------------------------------------------------
  socket.on('radio:add', (payload: unknown, ack: unknown) => {
    const reply = replyOf(ack);
    const p = voice.get(socket.id);
    if (!p) return reply({ error: 'Entre numa chamada para usar a rádio.' });
    const videoId = str(field(payload, 'videoId'), 16);
    if (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) return reply({ error: 'Link do YouTube inválido.' });
    if (!radioLimiter.ok(socket.id)) return reply({ error: 'Calma: espere um pouco para adicionar mais músicas.' });
    let s = radios.get(p.channelId);
    if (!s) {
      s = { queue: [], playing: true, position: 0, at: Date.now() };
      radios.set(p.channelId, s);
    }
    if (s.queue.length >= RADIO_MAX_QUEUE) return reply({ error: `A fila já tem ${RADIO_MAX_QUEUE} músicas.` });
    const title = str(field(payload, 'title'), 200);
    s.queue.push({ id: randomBytes(6).toString('hex'), videoId, title, duration: null, addedBy: userId });
    if (s.queue.length === 1) {
      s.position = 0;
      s.at = Date.now();
      s.playing = true;
    }
    scheduleRadio(p.channelId);
    emitRadio(p.channelId);
    reply({ ok: true, position: s.queue.length - 1 });
  });

  // Qualquer um da chamada controla: tocar/pausar, pular, tirar da fila, encerrar.
  socket.on('radio:control', (payload: unknown) => {
    const p = voice.get(socket.id);
    const s = p ? radios.get(p.channelId) : undefined;
    if (!p || !s || !s.queue.length) return;
    const action = field(payload, 'action');
    if (action === 'play' || action === 'pause') {
      s.position = radioNow(s);
      s.playing = action === 'play';
      s.at = Date.now();
    } else if (action === 'skip') {
      const id = str(field(payload, 'itemId'), 32);
      if (id && s.queue[0]?.id !== id) return; // já pulou
      return nextRadio(p.channelId);
    } else if (action === 'remove') {
      const id = str(field(payload, 'itemId'), 32);
      const i = id ? s.queue.findIndex((x) => x.id === id) : -1;
      if (i <= 0) return; // a que está tocando sai pelo "pular"
      s.queue.splice(i, 1);
    } else if (action === 'stop') {
      return endRadio(p.channelId);
    } else return;
    scheduleRadio(p.channelId);
    emitRadio(p.channelId);
  });

  // O app que abriu a música conta a duração e o título (quem chegar primeiro).
  socket.on('radio:meta', (payload: unknown) => {
    const p = voice.get(socket.id);
    const s = p ? radios.get(p.channelId) : undefined;
    const id = str(field(payload, 'itemId'), 32);
    const item = s && id ? s.queue.find((x) => x.id === id) : undefined;
    if (!p || !s || !item) return;
    let changed = false;
    const duration = Number(field(payload, 'duration'));
    if (!item.duration && Number.isFinite(duration) && duration > 0 && duration < 12 * 3600) {
      item.duration = Math.round(duration);
      changed = true;
    }
    const title = str(field(payload, 'title'), 200);
    if (title && !item.title) {
      item.title = title;
      changed = true;
    }
    if (!changed) return;
    if (s.queue[0] === item) scheduleRadio(p.channelId);
    emitRadio(p.channelId);
  });

  // Música que não abre (removida, bloqueada para embutir): pula para a próxima.
  socket.on('radio:broken', (payload: unknown) => {
    const p = voice.get(socket.id);
    const s = p ? radios.get(p.channelId) : undefined;
    const id = str(field(payload, 'itemId'), 32);
    if (!p || !s || !id || s.queue[0]?.id !== id) return;
    nextRadio(p.channelId);
  });

  socket.on('disconnect', () => {
    dropCompanion(socket.id);
    thumbLimiter.forget(socket.id);
    radioLimiter.forget(socket.id);
  });
}

/** O celular deixou de ser a câmera (encerrou, fechou o app ou caiu). */
function dropCompanion(phoneSocketId: string) {
  const owner = companions.get(phoneSocketId);
  if (!owner) return;
  companions.delete(phoneSocketId);
  const p = voice.get(owner);
  if (!p) return;
  void removeFromVoice(p.channelId, companionIdentity(owner));
  p.phoneCam = false;
  broadcastVoice(p.serverId, p.channelId);
  io?.to(owner).emit('voice:companion-on', { on: false });
}
