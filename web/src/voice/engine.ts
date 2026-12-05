/**
 * Motor de voz, câmera e transmissão de tela.
 *
 * Topologia em malha (mesh): cada participante abre um RTCPeerConnection com
 * cada um dos outros. O servidor só repassa a sinalização (SDP + ICE) via
 * Socket.IO. Funciona bem até ~8 pessoas por canal; acima disso o caminho é
 * trocar por um SFU (LiveKit, mediasoup) mantendo a mesma interface.
 *
 * Renegociação usa o padrão "perfect negotiation" do W3C, então qualquer lado
 * pode ligar câmera/tela a qualquer momento sem colisão de ofertas.
 *
 * Desempenho da transmissão: a captura é limitada ao preset escolhido
 * (resolução/FPS), cada envio tem teto de bitrate, o vídeo de tela prefere
 * H.264 (normalmente com aceleração por hardware) e o "contentHint" decide se,
 * sob aperto, o navegador sacrifica resolução (fluido) ou FPS (texto nítido).
 */
import { nativeSources, pickSource, startNativeScreen, type NativeScreen } from './nativeScreen';
import type { Socket } from 'socket.io-client';
import { can, myAccess, Perm } from '../permissions';
import { playSound, preloadSounds } from '../sounds';
import { findParticipant, toast, useApp } from '../state';
import { getSocket } from '../socket';
import { createMic, setMicFallbackHandler, type MicPipeline } from './mic';
import {
  CAMERA_ENCODING,
  SCREEN_AUDIO_ENCODING,
  presetById,
  saveDevice,
  saveNoiseMode,
  saveQuality,
  saveStreamBuffer,
  type DeviceKind,
  type NoiseMode,
  type StreamPreset,
  type StreamQuality,
  saveInputMode,
  savePttKey,
  savePttDelay,
  type InputMode,
} from './settings';
import { idleVoice, useVoice } from './store';
import { useUserAudio, userAudioOf } from './userAudio';
import { boardSound, isCustomSound, playBoardSound, useBoard } from './soundboard';
import { fromServer, parseYoutube } from './youtube';
import { activityAfterJoin, attachActivitySocket, type ActivitySession } from './activity';
import { tuneRemoteDescription } from './sdp';
import { readNetStats, type Counters, type NetStat } from './netStats';
import {
  nextBuffer,
  nextSend,
  sendEncoding,
  type BufferReading,
  type BufferState,
  type SendLevel,
  type SendState,
  type StreamBufferMode,
} from './streamBuffer';
import levelWorkletUrl from './levelWorklet.js?url';
import { addLevelSource, saveVadAuto, saveVadThreshold, VoiceGate } from './vad';
import { levelDb, newSpeakingState, SPEAK_WINDOW, updateSpeaking, type SpeakingState } from './speaking';

type Slot = 'mic' | 'cam' | 'screenVideo' | 'screenAudio';
const SLOTS: Slot[] = ['mic', 'cam', 'screenVideo', 'screenAudio'];

interface SignalData {
  description?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
}

interface Peer {
  id: string;
  pc: RTCPeerConnection;
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  settingRemoteAnswer: boolean;
  senders: Partial<Record<Slot, RTCRtpSender>>;
  streams: Map<string, MediaStream>;
  /** Faixas recebidas: transceiver -> id do stream (para achar as da transmissão de tela). */
  recv: Map<RTCRtpTransceiver, string>;
  queue: Promise<void>;
  iceTimer?: number;
  /** V5: contadores da última leitura de estatísticas */
  netCounters?: Counters;
  /** V14: folga da live dessa pessoa que estou assistindo, e os contadores da leitura anterior */
  buffer?: BufferState;
  bufferCounters?: { lost: number; received: number; freezes: number; frames: number };
  /** V14: nível da cópia da minha live que vai para essa pessoa */
  send?: SendState;
}

interface Meter {
  owner: string;
  track: MediaStreamTrack;
  source: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  data: Float32Array<ArrayBuffer>;
  speak: SpeakingState;
  /** última leitura (dB), para conferir no console em desenvolvimento */
  db: number;
}

const peers = new Map<string, Peer>();
const tracks: Partial<Record<Slot, MediaStreamTrack>> = {};
// Só em desenvolvimento: permite inspecionar as conexões pelo console (window.__voicePeers).
if (import.meta.env.DEV) (window as unknown as { __voicePeers: Map<string, Peer> }).__voicePeers = peers;
const meters = new Map<string, Meter>();
/** Faixas e streams remotos que já têm os ouvintes de mudança. */
const listened = new WeakSet<MediaStreamTrack | MediaStream>();
/** Eventos que chegam entre o envio do voice:join e a resposta do servidor. */
let pending: Array<() => void> = [];

// Containers com id estável: o outro lado identifica "câmera" x "tela" pelo id do stream.
let userContainer: MediaStream | null = null;
let screenContainer: MediaStream | null = null;
let iceServers: RTCIceServer[] = [];
let audioCtx: AudioContext | null = null;
let micPipe: MicPipeline | null = null;
let speakTimer: number | null = null;
let netTimer: number | null = null;
/** S6: última vez que esta pessoa falou (ou entrou na chamada), para o canal de ausentes. */
let lastVoiceActivity = Date.now();
/** V4: portão de voz. Mede uma cópia da faixa (a original fica muda com o portão fechado). */
let gateMeter: { track: MediaStreamTrack; source: MediaStreamAudioSourceNode; node: AudioWorkletNode } | null = null;
let gate = new VoiceGate();
const levelWorkletLoaded = new WeakSet<BaseAudioContext>();
let lastGateDb = -100;
let removeLevelSource: (() => void) | null = null;
/** O cargo permite falar neste servidor? (o servidor confirma no voice:join) */
let speakAllowed = true;

const state = () => useVoice.getState();

// ---------------------------------------------------------------------------
// Entrar / sair
// ---------------------------------------------------------------------------

export async function joinVoice(serverId: string, channelId: string) {
  if (state().status !== 'idle' && state().channelId === channelId) return;
  cancelVoiceRecovery();
  await connectVoice(serverId, channelId);
}

async function connectVoice(serverId: string, channelId: string, recovering = false) {
  preloadSounds();
  const current = state();
  if (current.status !== 'idle' && current.channelId === channelId) return;
  if (current.status !== 'idle') leaveVoice();

  const socket = getSocket();
  if (!socket?.connected) {
    toast('Sem conexão com o servidor.');
    return;
  }
  if (!navigator.mediaDevices) {
    cancelVoiceRecovery();
    toast('Seu navegador bloqueou mídia. Use HTTPS ou http://localhost.');
    return;
  }

  useVoice.setState({ ...idleVoice, status: 'connecting', reconnecting: recovering, serverId, channelId, selfId: socket.id ?? null });
  speakAllowed = canSpeakIn(serverId, channelId);
  // 48 kHz é o que o RNNoise espera e o que o WebRTC usa: evita reamostragem.
  audioCtx = new AudioContext({ sampleRate: 48_000, latencyHint: 'interactive' });
  void audioCtx.resume();
  userContainer = new MediaStream();
  screenContainer = new MediaStream();

  const ctx = audioCtx;
  const pipe = await openMic(ctx);

  // O usuário pode ter saído/trocado de canal enquanto o navegador pedia permissão.
  if (state().channelId !== channelId || state().status !== 'connecting' || audioCtx !== ctx) {
    pipe?.dispose();
    return;
  }
  if (pipe) {
    micPipe = pipe;
    tracks.mic = pipe.track;
    void setupGate(pipe.track);
    applyMicEnabled();
    if (socket.id) ensureMeter(socket.id, pipe.track);
  }
  lastVoiceActivity = Date.now();

  let res: {
    ok?: boolean;
    error?: string;
    peers?: { socketId: string }[];
    iceServers?: RTCIceServer[];
    canSpeak?: boolean;
    serverMuted?: boolean;
    serverDeafened?: boolean;
    youtube?: Parameters<typeof fromServer>[0];
    activity?: ActivitySession | null;
    serverNow?: number;
  };
  let timedOut = false;
  try {
    res = await socket.timeout(10_000).emitWithAck('voice:join', {
      channelId,
      userStreamId: userContainer.id,
      screenStreamId: screenContainer.id,
      muted: effectiveMuted(),
      deafened: state().deafened,
    });
  } catch {
    timedOut = true;
    res = { error: 'O servidor não respondeu. Tente de novo.' };
  }

  if (state().channelId !== channelId || audioCtx !== ctx) return; // saiu/trocou/reconectou durante a espera
  if (!res.ok) {
    cleanup();
    if (!timedOut) cancelVoiceRecovery(); // Recusa explícita: não insistir contra permissões/moderação.
    if (!recovering || !timedOut) toast(res.error ?? 'Não foi possível entrar no canal.');
    return;
  }

  iceServers = res.iceServers ?? [];
  if (typeof res.canSpeak === 'boolean') speakAllowed = res.canSpeak;
  applyMicEnabled();
  useVoice.setState({
    status: 'connected',
    reconnecting: false,
    selfId: socket.id ?? null,
    serverMuted: res.serverMuted === true,
    serverDeafened: res.serverDeafened === true,
    // Vídeo que já estava passando: aparece no canal, mas só abre se eu escolher.
    youtube: fromServer(res.youtube ?? null, res.serverNow ?? Date.now()),
    watchingYoutube: false,
    // Jogo que já estava aberto no canal: aparece no palco, entra quem quiser.
    activity: res.activity ?? null,
  });
  activityAfterJoin(channelId, res.activity ?? null, recovering);
  applyMicEnabled();
  // Mutar/desmutar durante o "conectando" não chegou ao servidor (o voice:join já tinha
  // saído com o estado antigo): manda o estado atual para os outros verem o certo.
  sendUpdate();
  for (const p of res.peers ?? []) createPeer(p.socketId);
  const queued = pending;
  pending = [];
  queued.forEach((fn) => fn());
  speakTimer = window.setInterval(tickSpeaking, 50);
  netTimer = window.setInterval(() => void tickNet(), 2000);
  playSound('join');
  if (res.serverDeafened) toast('Um moderador ensurdeceu você neste servidor.');
  else if (res.serverMuted) toast('Um moderador silenciou você neste servidor.');
  else if (!speakAllowed && !isAfkChannel(serverId, channelId)) {
    toast('Seu cargo não permite falar neste servidor: você entrou silenciado.');
  }
}

// ---------------------------------------------------------------------------
// Voltar para a chamada depois de atualizar a página (F5)
// ---------------------------------------------------------------------------

/** Guardado só na aba (sessionStorage): fechar a aba não traz a chamada de volta. */
const RESUME_KEY = 'opendiscord.resumeVoice';
/** Recarregar depois disso já não conta como "atualizar no meio da chamada". */
const RESUME_MAX_MS = 2 * 60_000;
let recovery: ResumeEntry | null = null;
let recoveryTimer: number | undefined;

interface ResumeEntry {
  serverId: string;
  channelId: string;
  muted: boolean;
  deafened: boolean;
  at: number;
}

window.addEventListener('pagehide', () => {
  const v = state();
  if (v.status === 'idle' || !v.serverId || !v.channelId) return;
  const entry: ResumeEntry = { serverId: v.serverId, channelId: v.channelId, muted: v.muted, deafened: v.deafened, at: Date.now() };
  try {
    sessionStorage.setItem(RESUME_KEY, JSON.stringify(entry));
  } catch {
    /* armazenamento bloqueado: só não volta sozinho */
  }
});

function takeResumeEntry(): ResumeEntry | null {
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(RESUME_KEY);
    sessionStorage.removeItem(RESUME_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  // Só ao recarregar a mesma aba: "duplicar aba" copia o sessionStorage e não deve roubar a chamada.
  const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  if (nav && nav.type !== 'reload') return null;
  try {
    const e = JSON.parse(raw) as ResumeEntry;
    // O bootstrap pode esperar o servidor voltar por vários minutos. A validade
    // depende de quando a recarga começou, não de quando a API voltou a responder.
    const reloadedAt = performance.timeOrigin || Date.now();
    if (!e.serverId || !e.channelId || reloadedAt - e.at > RESUME_MAX_MS) return null;
    return e;
  } catch {
    return null;
  }
}

function cancelVoiceRecovery() {
  recovery = null;
  window.clearTimeout(recoveryTimer);
  recoveryTimer = undefined;
  try {
    sessionStorage.removeItem(RESUME_KEY);
  } catch { /* armazenamento bloqueado */ }
}

function showVoiceRecovery(entry: ResumeEntry) {
  useVoice.setState({ status: 'connecting', reconnecting: true, serverId: entry.serverId, channelId: entry.channelId });
}

function scheduleVoiceRecovery(delay = 1500) {
  if (!recovery || recoveryTimer !== undefined) return;
  recoveryTimer = window.setTimeout(() => {
    recoveryTimer = undefined;
    void recoverVoice();
  }, delay);
}

async function recoverVoice() {
  const entry = recovery;
  if (!entry || !getSocket()?.connected) return; // O próximo connect retoma as tentativas.
  // Mantém alterações de mute/deafen feitas enquanto aguardava o servidor.
  const { muted, deafened } = state();
  cleanup();
  useVoice.setState({ muted, deafened });
  try {
    await connectVoice(entry.serverId, entry.channelId, true);
  } catch (err) {
    console.warn('[voice recovery]', err);
    if (recovery !== entry) return;
    cleanup();
  }
  if (recovery !== entry) return; // Saiu, mudou de canal ou houve outra queda.
  if (state().status === 'connected') {
    cancelVoiceRecovery();
    unlockAudioOnGesture();
    return;
  }
  showVoiceRecovery(entry);
  scheduleVoiceRecovery(3000);
}

/** Navegadores só liberam o áudio depois de um clique: retoma tudo no primeiro toque. */
function unlockAudioOnGesture() {
  const ctx = audioCtx;
  if (!ctx || ctx.state !== 'suspended') return;
  toast('Você voltou para a chamada. Clique em qualquer lugar para ativar o áudio.');
  const resume = () => {
    window.removeEventListener('pointerdown', resume, true);
    window.removeEventListener('keydown', resume, true);
    void audioCtx?.resume();
    window.dispatchEvent(new Event('od:audio-unlock'));
  };
  window.addEventListener('pointerdown', resume, true);
  window.addEventListener('keydown', resume, true);
}

/**
 * Depois de atualizar a página no meio de uma chamada, agenda a volta ao mesmo canal,
 * com o microfone e o áudio como estavam. Retorna true se agendou a retomada.
 */
export async function resumeVoiceAfterReload(): Promise<boolean> {
  const entry = takeResumeEntry();
  if (!entry || state().status !== 'idle') return false;
  // O voice:join revalida canal, associação e permissões no servidor.
  recovery = entry;
  useVoice.setState({ muted: entry.muted, deafened: entry.deafened });
  showVoiceRecovery(entry);
  scheduleVoiceRecovery(0);
  return true;
}

export function leaveVoice() {
  cancelVoiceRecovery();
  if (state().status === 'idle') return;
  getSocket()?.emit('voice:leave');
  cleanup();
  playSound('leave');
}

function cleanup() {
  for (const peer of peers.values()) {
    window.clearTimeout(peer.iceTimer);
    peer.pc.close();
  }
  peers.clear();
  closeAllTvPeers();
  for (const slot of SLOTS) {
    tracks[slot]?.stop();
    delete tracks[slot];
  }
  micPipe?.dispose();
  micPipe = null;
  disposeGate();
  for (const m of meters.values()) m.source.disconnect();
  meters.clear();
  pending = [];
  if (speakTimer !== null) window.clearInterval(speakTimer);
  speakTimer = null;
  if (netTimer !== null) window.clearInterval(netTimer);
  netTimer = null;
  void audioCtx?.close();
  audioCtx = null;
  userContainer = null;
  screenContainer = null;
  useVoice.setState({ ...idleVoice });
}

// ---------------------------------------------------------------------------
// Microfone e supressão de ruído
// ---------------------------------------------------------------------------

setMicFallbackHandler(() => toast('O microfone escolhido não foi encontrado; usando o padrão do sistema.'));

async function openMic(ctx: AudioContext): Promise<MicPipeline | null> {
  const wanted = state().noise;
  try {
    const pipe = await createMic(ctx, wanted, state().inputDevice);
    if (wanted === 'ai' && pipe.mode !== 'ai') {
      toast('A supressão de ruído por IA não funcionou neste navegador; usando o filtro padrão.');
    }
    useVoice.setState({ activeNoise: pipe.mode });
    return pipe;
  } catch {
    toast('Não foi possível acessar o microfone. Você entrou sem áudio.');
    return null;
  }
}

/** Troca o microfone em uso (ex.: mudou o modo de ruído) sem renegociar. */
function replaceMic(pipe: MicPipeline) {
  const old = micPipe;
  micPipe = pipe;
  setSlot('mic', pipe.track);
  old?.dispose();
  void setupGate(pipe.track);
  applyMicEnabled();
  const selfId = state().selfId;
  if (selfId) ensureMeter(selfId, pipe.track);
}

/** Reabre o microfone com as preferências atuais (modo de ruído ou dispositivo mudou). */
async function reopenMic() {
  if (state().status === 'idle' || !audioCtx || !micPipe) return;
  const ctx = audioCtx;
  const pipe = await openMic(ctx);
  if (!pipe) return;
  if (audioCtx !== ctx || state().status === 'idle') {
    pipe.dispose();
    return;
  }
  replaceMic(pipe);
}

/** S6: no canal de ausentes do servidor ninguém fala (o servidor recusa o desmutar). */
function isAfkChannel(serverId: string | null, channelId: string | null) {
  if (!serverId || !channelId) return false;
  return useApp.getState().servers.find((s) => s.id === serverId)?.afkChannelId === channelId;
}

/** Pode falar neste canal? Mesma regra do servidor: cargo com "Falar" e fora do canal de ausentes. */
function canSpeakIn(serverId: string | null, channelId: string | null) {
  return can(myAccess(serverId, channelId), Perm.SPEAK) && !isAfkChannel(serverId, channelId);
}

/** Microfone bloqueado por fora: cargo sem "Falar" ou moderação do servidor. */
const micBlocked = () => !speakAllowed || state().serverMuted || state().serverDeafened;
const effectiveMuted = () => state().muted || state().deafened || !tracks.mic || micBlocked();

/** No modo apertar para falar, o microfone só transmite com a tecla apertada (V3). */
const pttGate = () => state().inputMode !== 'ptt' || state().pttActive;

/** No modo detecção de voz, só transmite com o portão aberto (V4). */
const vadGate = () => state().inputMode !== 'voice' || !gateMeter || gate.open;

function applyMicEnabled() {
  const { muted, deafened, serverDeafened } = state();
  if (tracks.mic) tracks.mic.enabled = !muted && !deafened && !serverDeafened && !micBlocked() && pttGate() && vadGate();
}

// --- Sensibilidade de entrada (V4) -------------------------------------------------

function disposeGate() {
  if (gateMeter) {
    gateMeter.node.port.onmessage = null;
    gateMeter.source.disconnect();
    gateMeter.node.disconnect();
    gateMeter.track.stop();
  }
  gateMeter = null;
  removeLevelSource?.();
  removeLevelSource = null;
}

async function setupGate(track: MediaStreamTrack) {
  disposeGate();
  const ctx = audioCtx;
  if (!ctx) return;
  try {
    if (!levelWorkletLoaded.has(ctx)) {
      await ctx.audioWorklet.addModule(levelWorkletUrl);
      levelWorkletLoaded.add(ctx);
    }
  } catch (err) {
    console.warn('[voz] medidor do portão de voz indisponível', err);
    return;
  }
  // Trocou de microfone ou saiu enquanto carregava.
  if (audioCtx !== ctx || tracks.mic !== track) return;
  const copy = track.clone();
  copy.enabled = true;
  const source = ctx.createMediaStreamSource(new MediaStream([copy]));
  const node = new AudioWorkletNode(ctx, 'od-level', { numberOfOutputs: 0 });
  source.connect(node);
  gateMeter = { track: copy, source, node };
  gate = new VoiceGate();
  // Fim da faixa original (microfone desconectado) encerra a cópia também.
  track.addEventListener('ended', () => copy.stop());
  node.port.onmessage = (e: MessageEvent<number>) => onGateLevel(e.data);
  removeLevelSource = addLevelSource(() => {
    if (!gateMeter) return null;
    const { vadAuto, vadThreshold } = state();
    return { db: lastGateDb, threshold: gate.threshold(vadAuto, vadThreshold), open: gate.open };
  });
  applyMicEnabled();
}

function onGateLevel(db: number) {
  lastGateDb = db;
  const { vadAuto, vadThreshold } = state();
  const before = gate.open;
  gate.update(db, performance.now(), vadAuto, vadThreshold);
  if (gate.open !== before) applyMicEnabled();
}

export function setVadAuto(on: boolean) {
  saveVadAuto(on);
  useVoice.setState({ vadAuto: on });
}

export function setVadThreshold(db: number) {
  saveVadThreshold(db);
  useVoice.setState({ vadThreshold: db });
}

// --- Apertar para falar (V3) ------------------------------------------------------

let pttReleaseTimer: number | undefined;

/** A tecla foi apertada (true) ou solta (false). Soltar respeita o atraso configurado. */
export function setPushToTalk(down: boolean, immediate = false) {
  if (state().inputMode !== 'ptt') return;
  window.clearTimeout(pttReleaseTimer);
  const apply = (active: boolean) => {
    if (state().pttActive === active) return;
    useVoice.setState({ pttActive: active });
    applyMicEnabled();
    if (state().status === 'connected' && !state().muted && !state().deafened && !micBlocked()) {
      playSound(active ? 'pttOn' : 'pttOff');
    }
  };
  if (down) apply(true);
  else if (immediate || state().pttDelay <= 0) apply(false);
  else pttReleaseTimer = window.setTimeout(() => apply(false), state().pttDelay);
}

export function setInputMode(mode: InputMode) {
  saveInputMode(mode);
  window.clearTimeout(pttReleaseTimer);
  useVoice.setState({ inputMode: mode, pttActive: false });
  applyMicEnabled();
}

export function setPttKey(code: string) {
  savePttKey(code);
  useVoice.setState({ pttKey: code });
}

export function setPttDelay(ms: number) {
  savePttDelay(ms);
  useVoice.setState({ pttDelay: ms });
}

function sendUpdate() {
  if (state().status !== 'connected') return;
  const { deafened, serverDeafened, camera, screen } = state();
  getSocket()?.emit('voice:update', { muted: effectiveMuted(), deafened: deafened || serverDeafened, camera, screen });
}

export async function toggleMute() {
  const { muted, deafened, status, serverId } = state();
  // Desmutar enquanto ensurdecido também tira o ensurdecer.
  const nextMuted = deafened ? false : !muted;
  if (!nextMuted && status !== 'idle' && (state().serverMuted || state().serverDeafened)) {
    toast(state().serverDeafened ? 'Um moderador ensurdeceu você neste servidor.' : 'Um moderador silenciou você neste servidor.');
    return;
  }

  if (!nextMuted && status !== 'idle') {
    const channelId = state().channelId;
    speakAllowed = canSpeakIn(serverId, channelId);
    if (!speakAllowed) {
      // Antes o canal de ausentes passava daqui: o microfone abria, mas o servidor
      // continuava mostrando a pessoa como silenciada.
      toast(isAfkChannel(serverId, channelId) ? 'No canal de ausentes ninguém fala.' : 'Você não tem permissão para falar neste canal.');
      return;
    }
  }
  if (!nextMuted && status === 'connected' && !tracks.mic && audioCtx) {
    const pipe = await openMic(audioCtx);
    if (!pipe) return;
    replaceMic(pipe);
  }

  useVoice.setState({ muted: nextMuted, deafened: false });
  applyMicEnabled();
  sendUpdate();
  playSound(nextMuted ? 'mute' : 'unmute');
}

export function toggleDeafen() {
  if (state().serverDeafened && state().status !== 'idle') {
    toast('Um moderador ensurdeceu você neste servidor.');
    return;
  }
  const deafened = !state().deafened;
  useVoice.setState({ deafened });
  applyMicEnabled();
  sendUpdate();
  playSound(deafened ? 'deafen' : 'undeafen');
}

function requireVideoPermission(): boolean {
  if (can(myAccess(state().serverId, state().channelId), Perm.VIDEO)) return true;
  toast('Você não tem permissão para usar câmera nem transmitir a tela neste canal.');
  return false;
}

export async function setNoiseMode(mode: NoiseMode) {
  saveNoiseMode(mode);
  useVoice.setState({ noise: mode });
  await reopenMic();
}

/** Troca um dispositivo; no meio da chamada, aplica na hora sem sair. */
export async function setDevice(kind: DeviceKind, deviceId: string) {
  saveDevice(kind, deviceId);
  if (kind === 'input') {
    useVoice.setState({ inputDevice: deviceId });
    await reopenMic();
  } else if (kind === 'output') {
    useVoice.setState({ outputDevice: deviceId });
  } else {
    useVoice.setState({ cameraDevice: deviceId });
    if (state().camera) await startCamera();
  }
}

// ---------------------------------------------------------------------------
// Câmera
// ---------------------------------------------------------------------------

export async function toggleCamera() {
  if (state().status !== 'connected') return;
  if (state().camera) {
    stopCamera();
    return;
  }
  if (!requireVideoPermission()) return;
  await startCamera();
}

async function captureCamera(deviceId: string): Promise<MediaStreamTrack> {
  const video = (id: string): MediaTrackConstraints => ({
    ...(id ? { deviceId: { exact: id } } : {}),
    width: { ideal: 1280, max: 1280 },
    height: { ideal: 720, max: 720 },
    frameRate: { ideal: 30, max: 30 },
  });
  try {
    return (await navigator.mediaDevices.getUserMedia({ video: video(deviceId) })).getVideoTracks()[0]!;
  } catch (err) {
    if (!deviceId || (err as DOMException)?.name !== 'OverconstrainedError') throw err;
    toast('A câmera escolhida não foi encontrada; usando a padrão do sistema.');
    return (await navigator.mediaDevices.getUserMedia({ video: video('') })).getVideoTracks()[0]!;
  }
}

/** Liga a câmera, ou troca por outra se já estiver ligada. */
async function startCamera() {
  try {
    const track = await captureCamera(state().cameraDevice);
    if (state().status !== 'connected') {
      track.stop();
      return;
    }
    track.contentHint = 'motion';
    track.addEventListener('ended', () => {
      if (tracks.cam === track) stopCamera();
    });
    setSlot('cam', track);
    useVoice.setState({ camera: true, localCam: new MediaStream([track]) });
    sendUpdate();
  } catch {
    toast('Não foi possível acessar a câmera.');
  }
}

function stopCamera() {
  setSlot('cam', null);
  useVoice.setState({ camera: false, localCam: null });
  sendUpdate();
}

// ---------------------------------------------------------------------------
// Transmissão de tela
// ---------------------------------------------------------------------------

const screenEncoding = (p: StreamPreset): RTCRtpEncodingParameters => sendEncoding(p, 0);

/** V14: o envio da tela para uma pessoa, com o nível dela (resolução e bitrate menores se a conexão está ruim). */
const screenEncodingFor = (peer: Peer): RTCRtpEncodingParameters =>
  sendEncoding(presetById(state().quality), peer.send?.level ?? 0);

function applyScreenEncoding() {
  for (const peer of peers.values()) {
    if (peer.senders.screenVideo) void applyEncoding(peer.senders.screenVideo, screenEncodingFor(peer));
  }
}

/** Sob aperto: texto nítido segura a resolução; os outros seguram o FPS. */
const screenDegradation = (p: StreamPreset): RTCDegradationPreference =>
  p.hint === 'detail' ? 'maintain-resolution' : 'maintain-framerate';

const screenConstraints = (p: StreamPreset): MediaTrackConstraints => ({
  width: { max: p.width },
  height: { max: p.height },
  frameRate: { ideal: p.fps, max: p.fps },
});

export async function toggleScreen() {
  if (state().status !== 'connected') return;
  if (state().screen) {
    stopScreen();
    return;
  }
  if (!requireVideoPermission()) return;
  // App desktop: captura nativa (sem a barra "está compartilhando sua tela").
  const sources = await nativeSources();
  if (sources) {
    await startNative(sources);
    return;
  }
  if (!navigator.mediaDevices.getDisplayMedia) {
    toast('Este navegador não suporta transmissão de tela.');
    return;
  }
  const preset = presetById(state().quality);
  try {
    // Opções extras do Chrome: não oferecer a própria aba (evita o "espelho infinito")
    // e permitir áudio do sistema/aba. Navegadores que não conhecem ignoram.
    // restrictOwnAudio: o som do sistema não leva junto o que o próprio app toca
    // (a voz de quem está na chamada), senão as pessoas se ouvem de volta na live.
    const options = {
      video: screenConstraints(preset),
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, restrictOwnAudio: true },
      selfBrowserSurface: 'exclude',
      surfaceSwitching: 'include',
      systemAudio: 'include',
    } as DisplayMediaStreamOptions;
    const media = await navigator.mediaDevices.getDisplayMedia(options);
    const video = media.getVideoTracks()[0]!;
    const audio = media.getAudioTracks()[0] ?? null;
    if (state().status !== 'connected') {
      media.getTracks().forEach((t) => t.stop());
      return;
    }
    video.contentHint = preset.hint;
    // O usuário pode encerrar pelo botão "Parar de compartilhar" do navegador.
    video.addEventListener('ended', () => {
      if (tracks.screenVideo === video) stopScreen();
    });
    setSlot('screenVideo', video);
    setSlot('screenAudio', audio);
    // Envios já existentes (de uma transmissão anterior) recebem o preset atual.
    applyScreenEncoding();
    useVoice.setState({ screen: true, localScreen: new MediaStream([video]) });
    sendUpdate();
    playSound('streamStart');
  } catch (err) {
    if ((err as DOMException)?.name !== 'NotAllowedError') toast('Não foi possível iniciar a transmissão.');
  }
}

/** Pede para alguém do mesmo canal abrir uma live. */
export function askForLive(socketId: string) {
  getSocket()?.emit('voice:ask-live', { to: socketId }, (res: { ok?: boolean; error?: string }) => {
    toast(res?.error ?? 'Pedido de live enviado.');
  });
}

let native: NativeScreen | null = null;

async function startNative(sources: Awaited<ReturnType<typeof nativeSources>> & object) {
  const source = await pickSource(sources);
  if (!source || state().status !== 'connected' || state().screen) return;
  const preset = presetById(state().quality);
  try {
    const cap = await startNativeScreen(source, { maxWidth: preset.width, maxHeight: preset.height, fps: preset.fps }, () => {
      if (native === cap) stopScreen();
    }, () => {
      toast('O áudio da transmissão não está disponível. Atualize o app e verifique se o Windows está atualizado.');
    });
    if (state().status !== 'connected') {
      cap.stop();
      return;
    }
    native = cap;
    const video = cap.track;
    video.contentHint = preset.hint;
    setSlot('screenVideo', video);
    setSlot('screenAudio', cap.audioTrack);
    applyScreenEncoding();
    useVoice.setState({ screen: true, localScreen: new MediaStream([video]) });
    sendUpdate();
    playSound('streamStart');
  } catch (err) {
    console.warn('[voz] captura nativa', err);
    toast('Não foi possível iniciar a transmissão.');
  }
}

function stopScreen() {
  if (native) {
    const cap = native;
    native = null;
    cap.stop();
  }
  const wasStreaming = state().screen;
  // A próxima live começa na qualidade cheia para todo mundo.
  for (const peer of peers.values()) peer.send = undefined;
  closeAllTvPeers();
  setSlot('screenVideo', null);
  setSlot('screenAudio', null);
  const { focus, selfId } = state();
  useVoice.setState({
    screen: false,
    localScreen: null,
    hideOwnScreen: false,
    focus: focus === `${selfId}:screen` ? null : focus,
  });
  sendUpdate();
  if (wasStreaming) playSound('streamStop');
}

/** Muda a qualidade; se estiver transmitindo, aplica na hora (sem reiniciar a transmissão). */
export async function setStreamQuality(quality: StreamQuality) {
  saveQuality(quality);
  useVoice.setState({ quality });
  const video = tracks.screenVideo;
  if (!video) return;
  const preset = presetById(quality);
  const hintChanged = video.contentHint !== preset.hint;
  video.contentHint = preset.hint;
  try {
    await video.applyConstraints(screenConstraints(preset));
  } catch (err) {
    console.warn('[voz] applyConstraints', err);
  }
  applyScreenEncoding();
  // Texto nítido usa outro codec: renegocia para trocar sem parar a transmissão.
  if (hintChanged) {
    for (const peer of peers.values()) {
      const t = peer.pc.getTransceivers().find((x) => x.sender === peer.senders.screenVideo);
      if (t) {
        preferScreenCodecs(t, preset);
        void negotiate(peer);
      }
    }
    for (const tv of tvPeers.values()) {
      const t = tv.pc.getTransceivers().find((x) => x.sender === tv.senders.screenVideo);
      if (t) {
        preferScreenCodecs(t, preset);
        void negotiateTv(tv);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Envio de faixas
// ---------------------------------------------------------------------------

const containerFor = (slot: Slot) => (slot === 'mic' || slot === 'cam' ? userContainer : screenContainer);

function encodingFor(slot: Slot): RTCRtpEncodingParameters | null {
  if (slot === 'cam') return CAMERA_ENCODING;
  if (slot === 'screenVideo') return screenEncoding(presetById(state().quality));
  if (slot === 'screenAudio') return SCREEN_AUDIO_ENCODING;
  return null;
}

/**
 * Ordem de codecs da transmissão de tela:
 * - fluido/equilibrado: H.264 (costuma ter codificação por hardware, pouca CPU e latência),
 *   com os perfis mais altos primeiro (mais qualidade no mesmo bitrate);
 * - texto nítido: VP9, que preserva letras finas bem melhor no mesmo bitrate.
 * Só entram codecs que este navegador consegue codificar.
 */
function preferScreenCodecs(transceiver: RTCRtpTransceiver, preset: StreamPreset) {
  if (typeof transceiver.setCodecPreferences !== 'function') return;
  const caps = RTCRtpReceiver.getCapabilities?.('video');
  if (!caps) return;
  const send = RTCRtpSender.getCapabilities?.('video')?.codecs;
  const order = preset.hint === 'detail' ? ['video/VP9', 'video/H264', 'video/VP8'] : ['video/H264', 'video/VP9', 'video/VP8'];
  const profile = (c: RTCRtpCodec) => {
    const id = /profile-level-id=([0-9a-f]{2})/i.exec(c.sdpFmtpLine ?? '')?.[1]?.toLowerCase();
    return id === '64' ? 0 : id === '4d' ? 1 : 2;
  };
  const rank = (c: RTCRtpCodec) => {
    const i = order.indexOf(c.mimeType);
    return (i === -1 ? order.length : i) * 10 + (c.mimeType === 'video/H264' ? profile(c) : 0);
  };
  const canSend = (c: RTCRtpCodec) =>
    !send || !order.includes(c.mimeType) || send.some((x) => x.mimeType === c.mimeType && (x.sdpFmtpLine ?? '') === (c.sdpFmtpLine ?? ''));
  try {
    transceiver.setCodecPreferences([...caps.codecs].filter(canSend).sort((a, b) => rank(a) - rank(b)));
  } catch (err) {
    console.warn('[voz] setCodecPreferences', err);
  }
}

function addSender(peer: Peer, slot: Slot, track: MediaStreamTrack, container: MediaStream): RTCRtpSender {
  const encoding = encodingFor(slot);
  if (!encoding) return peer.pc.addTrack(track, container);
  // Vídeo usa addTransceiver para já nascer com teto de bitrate/FPS.
  const transceiver = peer.pc.addTransceiver(track, {
    direction: 'sendonly',
    streams: [container],
    sendEncodings: [encoding],
  });
  if (slot === 'screenVideo') preferScreenCodecs(transceiver, presetById(state().quality));
  return transceiver.sender;
}

async function applyEncoding(sender: RTCRtpSender, encoding: RTCRtpEncodingParameters) {
  try {
    const params = sender.getParameters();
    // Antes da primeira negociação a lista pode vir vazia; aí vale o sendEncodings inicial.
    if (!params.encodings?.length) return;
    params.encodings[0] = { ...params.encodings[0], ...encoding };
    if (sender.track && sender.track === tracks.screenVideo) params.degradationPreference = screenDegradation(presetById(state().quality));
    await sender.setParameters(params);
  } catch (err) {
    console.warn('[voz] setParameters', err);
  }
}

/**
 * Envio do microfone: teto de bitrate da qualidade escolhida no canal (S6, 64 kbps
 * quando não há canal) e prioridade alta, para a voz não perder banda para a
 * câmera ou a transmissão de tela quando a internet aperta.
 */
function micEncoding(): RTCRtpEncodingParameters {
  const s = state();
  const bitrate = s.serverId && s.channelId
    ? useApp.getState().details[s.serverId]?.channels.find((c) => c.id === s.channelId)?.bitrate
    : undefined;
  return { maxBitrate: bitrate ?? 64_000, priority: 'high', networkPriority: 'high' };
}

// Mudou a qualidade do canal durante a chamada: aplica sem renegociar.
let appliedBitrate: number | undefined;
useApp.subscribe(() => {
  if (state().status === 'idle') return;
  const enc = micEncoding();
  if (enc.maxBitrate === appliedBitrate) return;
  appliedBitrate = enc.maxBitrate;
  applyEncodingToAll('mic', enc);
});

/** S6: ficou tempo demais sem falar: vai sozinho para o canal de ausentes do servidor. */
function checkAfk() {
  const s = state();
  if (s.status !== 'connected' || !s.serverId || !s.channelId) return;
  const server = useApp.getState().servers.find((x) => x.id === s.serverId);
  const afk = server?.afkChannelId;
  if (!afk || afk === s.channelId) return;
  const timeout = (server.afkTimeout ?? 300) * 1000;
  if (Date.now() - lastVoiceActivity < timeout) return;
  lastVoiceActivity = Date.now();
  const serverId = s.serverId;
  const from = s.channelId;
  useApp.setState((a) =>
    a.activeChannelByServer[serverId] === from ? { activeChannelByServer: { ...a.activeChannelByServer, [serverId]: afk } } : a,
  );
  void joinVoice(serverId, afk).then(() => {
    const minutes = Math.round(timeout / 60000);
    toast(`Você foi para o canal de ausentes por ficar ${minutes} ${minutes === 1 ? 'minuto' : 'minutos'} sem falar.`);
  });
}

if (import.meta.env.DEV) {
  // Só para os testes: finge que a pessoa está calada há muito tempo.
  (window as unknown as { __odVoice?: object }).__odVoice = {
    expireAfk: () => (lastVoiceActivity = 0),
    gateDb: () => lastGateDb,
    // Indicador de quem fala: último nível lido de cada faixa e se o verde está aceso.
    // No console: setInterval(() => console.table(__odVoice.speakLevels()), 500)
    speakLevels: () =>
      [...meters.values()].map((m) => {
        const p = findParticipant(m.owner);
        const name = p && useApp.getState().details[p.serverId]?.members.find((x) => x.id === p.userId)?.displayName;
        return {
          quem: m.owner === state().selfId ? 'eu' : (name ?? m.owner),
          db: Math.round(m.db),
          verde: m.speak.on,
          faixaLigada: m.track.enabled,
          audio: audioCtx?.state ?? 'sem contexto',
        };
      }),
  };
}

function applyEncodingToAll(slot: Slot, encoding: RTCRtpEncodingParameters) {
  for (const peer of peers.values()) {
    const sender = peer.senders[slot];
    if (sender) void applyEncoding(sender, encoding);
  }
  if (slot === 'screenVideo' || slot === 'screenAudio') {
    for (const tv of tvPeers.values()) {
      const sender = tv.senders[slot];
      if (sender) void applyEncoding(sender, encoding);
    }
  }
}

/**
 * Troca a faixa de um "slot" em todas as conexões. A primeira vez cria o envio
 * (gera renegociação); depois usa replaceTrack, que não precisa renegociar.
 */
function setSlot(slot: Slot, track: MediaStreamTrack | null) {
  const old = tracks[slot];
  if (old && old !== track) old.stop();
  if (track) tracks[slot] = track;
  else delete tracks[slot];

  const container = containerFor(slot);
  for (const peer of peers.values()) {
    const sender = peer.senders[slot];
    if (sender) void sender.replaceTrack(track).catch((e) => console.warn('[voz] replaceTrack', e));
    else if (track && container) peer.senders[slot] = addSender(peer, slot, track, container);
  }
  // Modo TV: as TVs recebem só a tela e o som da live.
  if (slot === 'screenVideo' || slot === 'screenAudio') {
    for (const tv of tvPeers.values()) {
      const sender = tv.senders[slot];
      if (sender) void sender.replaceTrack(track).catch((e) => console.warn('[voz] replaceTrack (TV)', e));
      else if (track) addTvSender(tv, slot, track);
    }
  }
}

// ---------------------------------------------------------------------------
// Conexões P2P
// ---------------------------------------------------------------------------

function signal(to: string, data: SignalData) {
  getSocket()?.emit('voice:signal', { to, data });
}

function createPeer(remoteId: string): Peer {
  const existing = peers.get(remoteId);
  if (existing) return existing;

  const selfId = state().selfId ?? getSocket()?.id ?? '';
  const pc = new RTCPeerConnection({ iceServers });
  const peer: Peer = {
    id: remoteId,
    pc,
    polite: selfId < remoteId,
    makingOffer: false,
    ignoreOffer: false,
    settingRemoteAnswer: false,
    senders: {},
    streams: new Map(),
    recv: new Map(),
    queue: Promise.resolve(),
  };
  peers.set(remoteId, peer);

  pc.onicecandidate = ({ candidate }) => {
    if (candidate) signal(remoteId, { candidate: candidate.toJSON() });
  };

  pc.onnegotiationneeded = () => void negotiate(peer);

  pc.ontrack = ({ track, streams, transceiver }) => {
    const stream = streams[0] ?? new MediaStream([track]);
    peer.streams.set(stream.id, stream);
    peer.recv.set(transceiver, stream.id);
    if (track.kind === 'audio' && stream.id !== findParticipant(remoteId)?.screenStreamId) {
      ensureMeter(remoteId, track);
    }
    // Voltar a assistir uma live dispara ontrack de novo para a mesma faixa: ouvintes uma vez só.
    const refresh = () => publishRemote(peer);
    if (!listened.has(track)) {
      listened.add(track);
      track.addEventListener('unmute', refresh);
      track.addEventListener('mute', refresh);
      track.addEventListener('ended', refresh);
    }
    if (!listened.has(stream)) {
      listened.add(stream);
      stream.addEventListener('removetrack', refresh);
    }
    publishRemote(peer);
    // Live que não estou assistindo: recusa já na resposta desta negociação.
    syncWatch(peer);
  };

  // Cada negociação concluída pode recriar os parâmetros de envio: reaplica os do microfone e da tela.
  pc.onsignalingstatechange = () => {
    if (pc.signalingState !== 'stable') return;
    if (peer.senders.mic) void applyEncoding(peer.senders.mic, micEncoding());
    if (peer.senders.screenVideo && tracks.screenVideo) void applyEncoding(peer.senders.screenVideo, screenEncodingFor(peer));
  };

  pc.onconnectionstatechange = () => {
    if (peers.get(remoteId) !== peer) return;
    useVoice.setState((s) => ({ connStates: { ...s.connStates, [remoteId]: pc.connectionState } }));
    const st = pc.connectionState;
    if (st === 'connected') {
      window.clearTimeout(peer.iceTimer);
      // S6: qualidade do áudio definida no canal.
      if (peer.senders.mic) void applyEncoding(peer.senders.mic, micEncoding());
    }
    else if (st === 'failed') restartIce(peer);
    else if (st === 'disconnected') armIceWatchdog(peer, 5_000);
  };

  for (const slot of SLOTS) {
    const track = tracks[slot];
    const container = containerFor(slot);
    if (track && container) peer.senders[slot] = addSender(peer, slot, track, container);
  }
  useVoice.setState((s) => ({ connStates: { ...s.connStates, [remoteId]: pc.connectionState } }));
  armIceWatchdog(peer, 10_000);
  return peer;
}

async function negotiate(peer: Peer) {
  if (peer.pc.signalingState !== 'stable') return;
  try {
    peer.makingOffer = true;
    await peer.pc.setLocalDescription();
    if (peer.pc.localDescription) signal(peer.id, { description: peer.pc.localDescription.toJSON() });
  } catch (err) {
    console.warn('[voz] negociação', err);
  } finally {
    peer.makingOffer = false;
  }
}

/**
 * Se a conexão não fechar (ou cair) dentro do prazo, reinicia o ICE: gera novas
 * credenciais e uma nova rodada de candidatos, em vez de ficar preso em "conectando".
 */
function armIceWatchdog(peer: Peer, ms: number) {
  window.clearTimeout(peer.iceTimer);
  peer.iceTimer = window.setTimeout(() => {
    if (peers.get(peer.id) !== peer) return;
    const st = peer.pc.connectionState;
    if (st === 'connected' || st === 'closed') return;
    // Sem descrição remota ainda não houve negociação (ninguém tem mídia): só espera mais.
    if (peer.pc.remoteDescription) restartIce(peer);
    armIceWatchdog(peer, 10_000);
  }, ms);
}

function restartIce(peer: Peer) {
  console.info('[voz] reiniciando ICE com', peer.id);
  peer.pc.restartIce();
}

// ---------------------------------------------------------------------------
// Modo TV: TVs que assistem à minha live sem entrar na chamada
// ---------------------------------------------------------------------------

/**
 * Cada TV tem a própria conexão, só de envio, com a tela e o som da live (nem microfone
 * nem câmera). Este lado sempre faz a oferta e a TV só responde: não há colisão de ofertas.
 */
interface TvPeer {
  id: string;
  userId: string;
  pc: RTCPeerConnection;
  senders: Partial<Record<'screenVideo' | 'screenAudio', RTCRtpSender>>;
  queue: Promise<void>;
}

const tvPeers = new Map<string, TvPeer>();

/** Nome de quem está assistindo pela TV (como aparece no servidor da chamada). */
export function tvViewerName(userId: string): string {
  const app = useApp.getState();
  if (app.me?.id === userId) return app.me.displayName || app.me.username;
  const m = app.details[state().serverId ?? '']?.members.find((x) => x.id === userId);
  if (m) return m.nickname || m.displayName || m.username;
  for (const d of Object.values(app.details)) {
    const other = d.members.find((x) => x.id === userId);
    if (other) return other.globalName || other.displayName || other.username;
  }
  return 'Alguém';
}

function addTvSender(tv: TvPeer, slot: 'screenVideo' | 'screenAudio', track: MediaStreamTrack) {
  const container = screenContainer ?? new MediaStream();
  const transceiver = tv.pc.addTransceiver(track, {
    direction: 'sendonly',
    streams: [container],
    sendEncodings: [encodingFor(slot) ?? {}],
  });
  if (slot === 'screenVideo') preferScreenCodecs(transceiver, presetById(state().quality));
  tv.senders[slot] = transceiver.sender;
}

async function negotiateTv(tv: TvPeer) {
  if (tv.pc.signalingState !== 'stable') return;
  try {
    await tv.pc.setLocalDescription();
    if (tv.pc.localDescription) signal(tv.id, { description: tv.pc.localDescription.toJSON() });
  } catch (err) {
    console.warn('[voz] negociação com a TV', err);
  }
}

function openTvPeer(socketId: string, userId: string) {
  if (tvPeers.has(socketId)) return;
  const video = tracks.screenVideo;
  if (!video) return;
  const pc = new RTCPeerConnection({ iceServers });
  const tv: TvPeer = { id: socketId, userId, pc, senders: {}, queue: Promise.resolve() };
  tvPeers.set(socketId, tv);
  pc.onicecandidate = ({ candidate }) => {
    if (candidate) signal(socketId, { candidate: candidate.toJSON() });
  };
  pc.onnegotiationneeded = () => void negotiateTv(tv);
  pc.onsignalingstatechange = () => {
    if (pc.signalingState !== 'stable') return;
    if (tv.senders.screenVideo && tracks.screenVideo) void applyEncoding(tv.senders.screenVideo, screenEncoding(presetById(state().quality)));
  };
  pc.onconnectionstatechange = () => {
    if (tvPeers.get(socketId) !== tv) return;
    if (pc.connectionState === 'failed') pc.restartIce();
  };
  addTvSender(tv, 'screenVideo', video);
  if (tracks.screenAudio) addTvSender(tv, 'screenAudio', tracks.screenAudio);
  useVoice.setState((s) => ({ tvViewers: { ...s.tvViewers, [socketId]: userId } }));
}

function handleTvSignal(tv: TvPeer, data: SignalData) {
  tv.queue = tv.queue.then(async () => {
    const pc = tv.pc;
    try {
      if (data.description) {
        // A TV só responde às minhas ofertas.
        if (data.description.type !== 'answer' || pc.signalingState !== 'have-local-offer') return;
        await pc.setRemoteDescription(tuneRemoteDescription(data.description));
      } else if (data.candidate) {
        await pc.addIceCandidate(data.candidate).catch((err) => console.warn('[voz] candidato ICE (TV)', err));
      }
    } catch (err) {
      console.warn('[voz] sinalização com a TV', err);
    }
  });
}

function closeTvPeer(socketId: string) {
  const tv = tvPeers.get(socketId);
  if (!tv) return;
  tv.pc.close();
  tvPeers.delete(socketId);
  useVoice.setState((s) => {
    const tvViewers = { ...s.tvViewers };
    delete tvViewers[socketId];
    return { tvViewers };
  });
}

function closeAllTvPeers() {
  for (const id of [...tvPeers.keys()]) closeTvPeer(id);
}

// ---------------------------------------------------------------------------
// Assistir transmissões
// ---------------------------------------------------------------------------

/**
 * Recebe ou não a transmissão de tela de uma pessoa, conforme eu esteja assistindo.
 * Muda a direção das faixas da live: em "inactive" quem transmite para de enviar
 * para mim (vídeo e áudio), o que poupa a banda dos dois lados. A mudança gera uma
 * renegociação, que o perfect negotiation resolve sozinho.
 */
function syncWatch(peer: Peer) {
  const screenId = findParticipant(peer.id)?.screenStreamId;
  if (!screenId) return;
  const watch = !!state().watching[peer.id];
  const mine = new Set(Object.values(peer.senders));
  for (const [t, streamId] of peer.recv) {
    if (streamId !== screenId) continue;
    if (t.currentDirection === 'stopped' || t.direction === 'stopped') {
      peer.recv.delete(t);
      continue;
    }
    // O navegador pode reaproveitar o transceiver para enviar o meu microfone: não corta o envio.
    const sending = mine.has(t.sender);
    const want: RTCRtpTransceiverDirection = sending ? (watch ? 'sendrecv' : 'sendonly') : watch ? 'recvonly' : 'inactive';
    if (t.direction === want) continue;
    try {
      t.direction = want;
    } catch (err) {
      console.warn('[voz] direção da transmissão', err);
    }
  }
}

/** Começa ou para de assistir a transmissão de alguém da chamada. Ao começar, a live fica em destaque. */
export function setWatching(socketId: string, on: boolean) {
  useVoice.setState((s) => {
    const watching = { ...s.watching };
    if (on) watching[socketId] = true;
    else delete watching[socketId];
    const tile = `${socketId}:screen`;
    return { watching, focus: on ? tile : s.focus === tile ? null : s.focus };
  });
  const peer = peers.get(socketId);
  if (peer) syncWatch(peer);
}

/**
 * Quem transmite para de ver (ou volta a ver) a prévia da própria live. Só some daqui: a
 * transmissão continua indo para quem assiste.
 */
export function setWatchingOwnScreen(on: boolean) {
  useVoice.setState((s) => {
    const tile = `${s.selfId}:screen`;
    return { hideOwnScreen: !on, focus: on ? tile : s.focus === tile ? null : s.focus };
  });
}

// A live acabou: deixa de "assistir" (a próxima começa fechada de novo). E aplica a
// escolha em faixas que chegaram antes de o app saber de quem era a transmissão.
useApp.subscribe(() => {
  if (state().status === 'idle') return;
  const { watching, focus } = state();
  const ended = Object.keys(watching).filter((id) => !findParticipant(id)?.screen);
  if (ended.length) {
    const next = { ...watching };
    for (const id of ended) delete next[id];
    useVoice.setState({ watching: next, focus: ended.some((id) => focus === `${id}:screen`) ? null : focus });
  }
  for (const peer of peers.values()) syncWatch(peer);
});

// Conta para o servidor quais lives estou assistindo (o olhinho com quem está vendo cada uma).
// Vai quando a lista muda e quando a chamada conecta (dá para escolher a live antes de entrar).
let sentWatching = '';
useVoice.subscribe((s, prev) => {
  if (s.status !== 'connected') {
    sentWatching = '';
    return;
  }
  if (s.watching === prev.watching && prev.status === 'connected') return;
  const list = Object.keys(s.watching).sort();
  const key = list.join(',');
  if (key === sentWatching) return;
  sentWatching = key;
  getSocket()?.emit('voice:watch', { watching: list });
});

function publishRemote(peer: Peer) {
  if (!peers.has(peer.id)) return;
  useVoice.setState((s) => ({
    remotes: { ...s.remotes, [peer.id]: { streams: [...peer.streams.values()] } },
    version: s.version + 1,
  }));
}

function closePeer(remoteId: string) {
  const peer = peers.get(remoteId);
  if (!peer) return;
  window.clearTimeout(peer.iceTimer);
  peer.pc.close();
  peers.delete(remoteId);
  for (const [key, m] of meters) {
    if (m.owner === remoteId) {
      m.source.disconnect();
      meters.delete(key);
    }
  }
  useVoice.setState((s) => {
    const remotes = { ...s.remotes };
    const connStates = { ...s.connStates };
    const speaking = { ...s.speaking };
    const net = { ...s.net };
    const watching = { ...s.watching };
    delete watching[remoteId];
    delete net[remoteId];
    delete remotes[remoteId];
    delete connStates[remoteId];
    delete speaking[remoteId];
    const focus = s.focus?.startsWith(`${remoteId}:`) ? null : s.focus;
    return { remotes, connStates, speaking, net, watching, focus, version: s.version + 1 };
  });
}

function handleSignal(from: string, data: SignalData) {
  const peer = createPeer(from);
  // Processa em fila para manter a ordem oferta -> resposta -> candidatos.
  peer.queue = peer.queue.then(async () => {
    const pc = peer.pc;
    try {
      if (data.description) {
        const description = data.description;
        const readyForOffer =
          !peer.makingOffer && (pc.signalingState === 'stable' || peer.settingRemoteAnswer);
        const offerCollision = description.type === 'offer' && !readyForOffer;
        peer.ignoreOffer = !peer.polite && offerCollision;
        if (peer.ignoreOffer) return;

        peer.settingRemoteAnswer = description.type === 'answer';
        // Bitrate inicial alto no vídeo: sem isso a transmissão fica presa em ~2,5 Mbps e 540p.
        await pc.setRemoteDescription(tuneRemoteDescription(description));
        peer.settingRemoteAnswer = false;

        if (description.type === 'offer') {
          await pc.setLocalDescription();
          if (pc.localDescription) signal(from, { description: pc.localDescription.toJSON() });
        }
      } else if (data.candidate) {
        try {
          await pc.addIceCandidate(data.candidate);
        } catch (err) {
          if (!peer.ignoreOffer) console.warn('[voz] candidato ICE', err);
        }
      }
    } catch (err) {
      console.warn('[voz] sinalização', err);
    }
  });
}

/**
 * Resolução, FPS e codec que estão chegando de verdade de uma faixa de vídeo remota,
 * mais os bytes recebidos até agora (o quadro tira o bitrate da diferença entre leituras).
 */
export async function inboundVideoStats(
  socketId: string,
  track: MediaStreamTrack,
): Promise<{ width: number; height: number; fps: number; codec: string; bytes: number; at: number } | null> {
  const peer = peers.get(socketId);
  if (!peer) return null;
  try {
    const report = await peer.pc.getStats(track);
    let inbound: Record<string, unknown> | undefined;
    report.forEach((s: Record<string, unknown>) => {
      if (s.type === 'inbound-rtp' && s.kind === 'video') inbound = s;
    });
    if (!inbound) return null;
    let codec = '';
    if (typeof inbound.codecId === 'string') {
      const c = report.get(inbound.codecId) as { mimeType?: string } | undefined;
      codec = c?.mimeType?.replace('video/', '') ?? '';
    }
    return {
      width: Number(inbound.frameWidth ?? 0),
      height: Number(inbound.frameHeight ?? 0),
      fps: Math.round(Number(inbound.framesPerSecond ?? 0)),
      codec,
      bytes: Number(inbound.bytesReceived ?? 0),
      at: Number(inbound.timestamp ?? performance.now()),
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Qualidade da conexão (V5)
// ---------------------------------------------------------------------------

async function tickNet() {
  const net: Record<string, NetStat> = {};
  const buffers: Record<string, number> = {};
  const sendLevels: Record<string, number> = {};
  const now = Date.now();
  await Promise.all(
    [...peers.values()].map(async (peer) => {
      if (peer.pc.connectionState !== 'connected') return;
      try {
        const report = await peer.pc.getStats();
        const { stat, counters } = readNetStats(report, peer.netCounters);
        peer.netCounters = counters;
        net[peer.id] = stat;
        const target = tuneWatchBuffer(peer, report, stat, now);
        if (target !== null) buffers[peer.id] = target;
        const level = await tuneSend(peer, stat.rtt);
        if (level > 0) sendLevels[peer.id] = level;
      } catch {
        /* conexão fechou no meio da leitura */
      }
    }),
  );
  if (state().status === 'idle') return;
  useVoice.setState({ net, buffers, sendLevels });
}

// ---------------------------------------------------------------------------
// Live em internet instável (V14, regras em streamBuffer.ts)
// ---------------------------------------------------------------------------

/** Os dois nomes que o Chromium já teve para a folga (o padrão e o antigo, em segundos). */
type BufferedReceiver = { jitterBufferTarget?: number | null; playoutDelayHint?: number | null };

/** Folga pedida ao navegador, em ms (null = a dele). undefined: navegador sem suporte. */
function receiverBuffer(receiver: RTCRtpReceiver): number | null | undefined {
  const r = receiver as unknown as BufferedReceiver;
  if ('jitterBufferTarget' in r) return r.jitterBufferTarget ?? null;
  // Chromium antigo: só o playoutDelayHint, em segundos.
  if ('playoutDelayHint' in r) return r.playoutDelayHint == null ? null : Math.round(r.playoutDelayHint * 1000);
  return undefined;
}

function setReceiverBuffer(receiver: RTCRtpReceiver, ms: number | null) {
  const r = receiver as unknown as BufferedReceiver;
  try {
    if ('jitterBufferTarget' in r) r.jitterBufferTarget = ms;
    else if ('playoutDelayHint' in r) r.playoutDelayHint = ms === null ? null : ms / 1000;
  } catch (err) {
    console.warn('[voz] folga da live', err);
  }
}

/** Vídeo e som da live dessa pessoa, se estou assistindo. A voz dela não entra: a conversa continua sem atraso. */
function watchedScreenReceivers(peer: Peer): RTCRtpReceiver[] {
  const screenId = findParticipant(peer.id)?.screenStreamId;
  if (!screenId || !state().watching[peer.id]) return [];
  const out: RTCRtpReceiver[] = [];
  for (const [t, streamId] of peer.recv) {
    if (streamId !== screenId) continue;
    if (t.currentDirection === 'recvonly' || t.currentDirection === 'sendrecv') out.push(t.receiver);
  }
  return out;
}

/** Quem assiste: recalcula a folga da live dessa pessoa e aplica no vídeo e no som. Devolve a folga (ms) ou null. */
function tuneWatchBuffer(peer: Peer, report: RTCStatsReport, net: NetStat, now: number): number | null {
  const receivers = watchedScreenReceivers(peer);
  const video = receivers.find((r) => r.track.kind === 'video');
  if (!video || !receivers.some((r) => receiverBuffer(r) !== undefined)) {
    peer.buffer = undefined;
    peer.bufferCounters = undefined;
    return null;
  }
  let inbound: Record<string, unknown> | undefined;
  report.forEach((s: Record<string, unknown>) => {
    if (s.type === 'inbound-rtp' && s.kind === 'video' && s.trackIdentifier === video.track.id) inbound = s;
  });
  if (!inbound) return peer.buffer?.target ?? null;
  const lost = Number(inbound.packetsLost ?? 0);
  const received = Number(inbound.packetsReceived ?? 0);
  const freezes = Number(inbound.freezeCount ?? 0);
  const frames = Number(inbound.framesReceived ?? 0);
  const prev = peer.bufferCounters;
  peer.bufferCounters = { lost, received, freezes, frames };
  const dLost = prev ? Math.max(0, lost - prev.lost) : 0;
  const dReceived = prev ? Math.max(0, received - prev.received) : 0;
  const dFrames = prev ? Math.max(0, frames - prev.frames) : 0;
  const reading: BufferReading = {
    rtt: net.rtt,
    // Variação de atraso da rede lida no áudio (pacotes pequenos e regulares). A do vídeo vem
    // inflada pelo tamanho dos quadros: os pacotes de um quadro grande chegam espalhados.
    jitter: net.jitter,
    loss: dLost + dReceived > 0 ? (dLost / (dLost + dReceived)) * 100 : 0,
    freezes: prev ? Math.max(0, freezes - prev.freezes) : 0,
    fps: Number(inbound.framesPerSecond ?? 0),
    packetsPerFrame: dFrames > 0 ? (dLost + dReceived) / dFrames : 0,
  };
  peer.buffer = nextBuffer(state().streamBuffer, reading, peer.buffer ?? null, now) ?? undefined;
  const want = peer.buffer?.target ?? null;
  for (const r of receivers) {
    const current = receiverBuffer(r);
    if (current === undefined) continue;
    const differs = want === null ? current !== null : current === null || Math.abs(current - want) >= 10;
    if (differs) setReceiverBuffer(r, want);
  }
  return want;
}

/**
 * Quem transmite: ajusta a cópia da live que vai para essa pessoa pela perda e pelo ping que ela
 * relata. Devolve o nível (0 = qualidade cheia).
 */
async function tuneSend(peer: Peer, rtt: number | null): Promise<SendLevel> {
  const sender = peer.senders.screenVideo;
  const live = !!sender && !!tracks.screenVideo && sender.track === tracks.screenVideo;
  const t = live ? peer.pc.getTransceivers().find((x) => x.sender === sender) : undefined;
  if (!sender || !live || (t?.currentDirection !== 'sendonly' && t?.currentDirection !== 'sendrecv')) {
    // Não está assistindo (ou a live acabou): da próxima vez começa na qualidade cheia.
    const had = peer.send?.level ?? 0;
    peer.send = undefined;
    if (had && sender && live) await applyEncoding(sender, screenEncodingFor(peer));
    return 0;
  }
  const remote = { loss: 0, rtt: null as number | null };
  (await sender.getStats()).forEach((s: Record<string, unknown>) => {
    if (s.type !== 'remote-inbound-rtp' || s.kind !== 'video') return;
    remote.loss = Math.max(remote.loss, Number(s.fractionLost ?? 0) * 100);
    if (typeof s.roundTripTime === 'number') remote.rtt = Math.round(s.roundTripTime * 1000);
  });
  const before = peer.send?.level ?? 0;
  peer.send = nextSend({ rtt: rtt ?? remote.rtt, loss: remote.loss }, peer.send ?? null);
  if (peer.send.level !== before) await applyEncoding(sender, screenEncodingFor(peer));
  return peer.send.level;
}

/** V14: folga da live quando eu assisto. Vale na hora. */
export function setStreamBuffer(mode: StreamBufferMode) {
  saveStreamBuffer(mode);
  useVoice.setState({ streamBuffer: mode });
  for (const peer of peers.values()) peer.buffer = undefined;
  if (state().status !== 'idle') void tickNet();
}

// ---------------------------------------------------------------------------
// Indicador de quem está falando
// ---------------------------------------------------------------------------

function ensureMeter(owner: string, track: MediaStreamTrack) {
  if (!audioCtx) return;
  const key = `${owner}:${track.id}`;
  if (meters.has(key)) return;
  const source = audioCtx.createMediaStreamSource(new MediaStream([track]));
  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = SPEAK_WINDOW;
  source.connect(analyser);
  meters.set(key, { owner, track, source, analyser, data: new Float32Array(SPEAK_WINDOW), speak: newSpeakingState(), db: -120 });
}

/**
 * Só acende como "falando" quem eu de fato ouço: nada de verde para quem aparece
 * mutado/ensurdecido na chamada, nem para quem eu silenciei ou deixei com volume 0.
 * (A própria pessoa já não acende mutada: a faixa dela fica desligada.)
 */
function audibleToMe(socketId: string, selfId: string | undefined) {
  if (socketId === selfId) return true;
  const p = findParticipant(socketId);
  if (!p) return true;
  if (p.muted || p.deafened || p.serverMuted || p.serverDeafened) return false;
  const ua = userAudioOf(useUserAudio.getState(), p.userId);
  return !ua.muted && ua.volume > 0;
}

let lastResumeTry = 0;

function tickSpeaking() {
  const now = performance.now();
  const loud: Record<string, boolean> = {};
  const selfId = getSocket()?.id;
  // Contexto parado (sem clique depois de recarregar, o sistema tomou o áudio): o medidor
  // repetiria para sempre o último trecho lido. Ninguém acende até ele voltar a rodar.
  const ctx = audioCtx;
  const running = ctx?.state === 'running';
  if (ctx && !running && ctx.state !== 'closed' && navigator.userActivation?.hasBeenActive !== false && now - lastResumeTry > 2000) {
    lastResumeTry = now;
    void ctx.resume().catch(() => {});
  }
  for (const [key, m] of meters) {
    if (m.track.readyState === 'ended') {
      m.source.disconnect();
      meters.delete(key);
      continue;
    }
    let db = -120;
    if (running) {
      m.analyser.getFloatTimeDomainData(m.data);
      db = levelDb(m.data);
    }
    m.db = db;
    // Minha faixa desligada (mutado, tecla solta, portão de voz fechado) apaga na hora.
    if (updateSpeaking(m.speak, db, now, m.track.enabled) && audibleToMe(m.owner, selfId)) loud[m.owner] = true;
  }
  if (selfId && loud[selfId]) lastVoiceActivity = Date.now();
  checkAfk();
  const prev = state().speaking;
  const changed =
    Object.keys(prev).length !== Object.keys(loud).length || Object.keys(loud).some((k) => !prev[k]);
  if (changed) useVoice.setState({ speaking: loud });
}

// ---------------------------------------------------------------------------
// Eventos do socket
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Assistir juntos (YouTube)
// ---------------------------------------------------------------------------

/** Tile do vídeo no palco da chamada. */
export const YOUTUBE_TILE = 'youtube';

/** Passa um vídeo do YouTube para o canal (link ou id). Volta false se não deu (o motivo vira aviso). */
export async function startYoutube(input: string): Promise<boolean> {
  const parsed = parseYoutube(input);
  if (!parsed) {
    toast('Não reconheci esse link. Cole o endereço de um vídeo do YouTube.');
    return false;
  }
  const socket = getSocket();
  if (state().status !== 'connected' || !socket?.connected) {
    toast('Entre numa chamada para passar um vídeo.');
    return false;
  }
  if (!requireVideoPermission()) return false;
  try {
    const res = (await socket.timeout(8000).emitWithAck('yt:start', parsed)) as { ok?: boolean; error?: string };
    if (res.ok) return true;
    toast(res.error ?? 'Não foi possível passar o vídeo.');
  } catch {
    toast('O servidor não respondeu. Tente de novo.');
  }
  return false;
}

/** Só quem passou o vídeo: tocar/pausar, pular para um segundo, informar o título. */
export function youtubeControl(patch: { playing?: boolean; position?: number; title?: string }) {
  getSocket()?.emit('yt:control', patch);
}

export function stopYoutube() {
  getSocket()?.emit('yt:stop');
}

/** Abrir ou fechar o vídeo para mim (os outros não são afetados). Ao abrir, fica em destaque. */
export function setWatchingYoutube(on: boolean) {
  useVoice.setState((s) => ({
    watchingYoutube: on && !!s.youtube,
    focus: on ? YOUTUBE_TILE : s.focus === YOUTUBE_TILE ? null : s.focus,
  }));
}

/** Mostra por uns segundos o emoji do som em quem tocou (quadro e lista do canal). */
let effectSeq = 0;
function showEffect(socketId: string, emoji: string) {
  const key = ++effectSeq;
  useVoice.setState((s) => ({ effects: { ...s.effects, [socketId]: { emoji, key } } }));
  window.setTimeout(() => {
    useVoice.setState((s) => {
      if (s.effects[socketId]?.key !== key) return s;
      const effects = { ...s.effects };
      delete effects[socketId];
      return { effects };
    });
  }, 2600);
}

function whenConnected(fn: () => void) {
  const { status } = state();
  if (status === 'connected') fn();
  else if (status === 'connecting') pending.push(fn);
}

export function attachVoiceSocket(socket: Socket) {
  socket.on('connect', () => scheduleVoiceRecovery(0));
  attachActivitySocket(socket);
  socket.on('voice:peer-joined', ({ socketId }: { socketId: string }) => {
    whenConnected(() => {
      createPeer(socketId);
      playSound('peerJoin');
    });
  });
  socket.on('voice:peer-left', ({ socketId }: { socketId: string }) => {
    if (!peers.has(socketId)) return;
    closePeer(socketId);
    playSound('peerLeave');
  });
  // Um moderador mudou os cargos no meio da chamada.
  socket.on('voice:revoke', ({ speak, video }: { speak?: boolean; video?: boolean }) => {
    if (state().status === 'idle') return;
    if (speak) {
      speakAllowed = false;
      useVoice.setState({ muted: true });
      applyMicEnabled();
      toast('Sua permissão de falar foi removida: microfone silenciado.');
    }
    if (video) {
      if (state().camera) stopCamera();
      if (state().screen) stopScreen();
      toast('Sua permissão de vídeo foi removida: câmera e transmissão encerradas.');
    }
  });
  socket.on('voice:moderation', ({ serverMuted, serverDeafened }: { serverMuted: boolean; serverDeafened: boolean }) => {
    if (state().status === 'idle') return;
    const before = state();
    useVoice.setState({ serverMuted, serverDeafened });
    applyMicEnabled();
    // O servidor marca "silenciado" ao aplicar a moderação, mas não sabe se a pessoa
    // estava mutada por conta própria. Ao tirar a moderação, devolve o estado real;
    // sem isso ela continuava aparecendo silenciada para todos.
    sendUpdate();
    if (serverDeafened && !before.serverDeafened) {
      playSound('deafen');
      toast('Um moderador ensurdeceu você neste servidor.');
    } else if (!serverDeafened && before.serverDeafened) {
      playSound('undeafen');
      toast('Um moderador tirou seu ensurdecimento.');
    } else if (serverMuted && !before.serverMuted) {
      playSound('mute');
      toast('Um moderador silenciou você neste servidor.');
    } else if (!serverMuted && before.serverMuted) {
      playSound('unmute');
      toast('Um moderador tirou seu silenciamento.');
    }
  });
  socket.on('voice:move', ({ serverId, channelId }: { serverId: string; channelId: string }) => {
    const from = state().channelId;
    if (state().status === 'idle' || state().serverId !== serverId || !from || from === channelId) return;
    // Quem estava olhando o canal antigo passa a ver o novo.
    useApp.setState((s) =>
      s.activeChannelByServer[serverId] === from
        ? { activeChannelByServer: { ...s.activeChannelByServer, [serverId]: channelId } }
        : s,
    );
    void joinVoice(serverId, channelId).then(() => {
      const name = useApp.getState().details[serverId]?.channels.find((c) => c.id === channelId)?.name;
      if (state().channelId === channelId) toast(`Um moderador moveu você para ${name ?? 'outro canal'}.`);
    });
  });
  // Assistir juntos: o vídeo do canal começou, mudou (tocar/pausar/pular) ou acabou.
  socket.on(
    'yt:state',
    ({ channelId, session, serverNow }: { channelId: string; session: Parameters<typeof fromServer>[0]; serverNow: number }) => {
      if (state().status === 'idle' || state().channelId !== channelId) return;
      const next = fromServer(session, serverNow);
      const prev = state().youtube;
      const sameSession = !!next && !!prev && prev.ownerSocketId === next.ownerSocketId;
      const mine = !!next && next.ownerSocketId === state().selfId;
      // Quem passou começa vendo; os outros escolhem. Trocar de vídeo mantém quem já via.
      const watching = !next ? false : sameSession ? state().watchingYoutube : mine;
      useVoice.setState((s) => ({
        youtube: next,
        watchingYoutube: watching,
        focus: watching && !s.watchingYoutube ? YOUTUBE_TILE : !next && s.focus === YOUTUBE_TILE ? null : s.focus,
      }));
      if (!prev && next && !mine) playSound('streamStart');
    },
  );
  // Alguém da chamada pediu para eu transmitir a tela.
  socket.on('voice:live-request', ({ userId }: { socketId: string; userId: string }) => {
    if (state().status !== 'connected' || state().screen) return;
    const u = useApp.getState().details[state().serverId ?? '']?.members.find((m) => m.id === userId);
    const name = u?.nickname || u?.displayName || u?.username || 'Alguém';
    toast(`📺 ${name} pediu para você abrir uma live. Use o botão de transmitir tela.`);
    playSound('streamStart');
  });
  // Painel de sons: alguém da chamada (ou eu) tocou um efeito.
  socket.on('voice:sound', ({ socketId, userId, soundId }: { socketId: string; userId: string; soundId: string }) => {
    if (state().status !== 'connected' || typeof soundId !== 'string') return;
    // Padrão (sintetizado) ou enviado ao servidor (tem emoji e volume próprios).
    const custom = isCustomSound(soundId)
      ? useApp.getState().details[state().serverId ?? '']?.sounds?.find((s) => s.id === soundId)
      : undefined;
    const builtin = custom ? undefined : boardSound(soundId);
    if (!builtin && !isCustomSound(soundId)) return;
    const ua = userAudioOf(useUserAudio.getState(), userId);
    // Silenciei essa pessoa: nem o som nem o efeito.
    if (ua.muted) return;
    if (!state().deafened && !state().serverDeafened) {
      playBoardSound(soundId, useBoard.getState().volume * ua.volume * (custom?.volume ?? 1));
    }
    showEffect(socketId, builtin?.emoji ?? custom?.emoji ?? '🔊');
  });
  socket.on('voice:signal', ({ from, data }: { from: string; data: SignalData }) => {
    if (!from || !data) return;
    // Resposta de uma TV que assiste à minha live (não é alguém da chamada).
    const tv = tvPeers.get(from);
    if (tv) {
      handleTvSignal(tv, data);
      return;
    }
    whenConnected(() => handleSignal(from, data));
  });
  // Modo TV: uma TV começou (ou parou) de assistir à minha live.
  socket.on('voice:tv-viewer', ({ socketId, userId, on }: { socketId: string; userId: string | null; on: boolean }) => {
    if (!socketId) return;
    if (!on) {
      closeTvPeer(socketId);
      return;
    }
    if (state().status !== 'connected' || !state().screen || !userId) return;
    const isNew = !tvPeers.has(socketId);
    openTvPeer(socketId, userId);
    if (!isNew) return;
    playSound('viewerJoin');
    toast(userId === useApp.getState().me?.id ? '📺 Sua TV está assistindo à sua transmissão.' : `📺 ${tvViewerName(userId)} está te assistindo pela TV.`);
  });
  socket.on('voice:kicked', ({ reason }: { reason: string }) => {
    cancelVoiceRecovery();
    if (state().status === 'idle') return;
    cleanup();
    playSound('disconnect');
    toast(reason);
  });
  socket.on('disconnect', (reason) => {
    if (state().status === 'idle') return;
    const { serverId, channelId, muted, deafened } = state();
    cancelVoiceRecovery();
    cleanup();
    // Desconexão explícita não é uma interrupção de rede recuperável.
    if (reason === 'io client disconnect' || reason === 'io server disconnect' || !serverId || !channelId) return;
    recovery = { serverId, channelId, muted, deafened, at: Date.now() };
    showVoiceRecovery(recovery);
    toast('Conexão interrompida. Vamos reconectar você à chamada automaticamente.');
  });
}
