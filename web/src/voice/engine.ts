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
 */
import type { Socket } from 'socket.io-client';
import { findParticipant, toast } from '../state';
import { getSocket } from '../socket';
import { idleVoice, useVoice } from './store';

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
  queue: Promise<void>;
  iceTimer?: number;
}

interface Meter {
  owner: string;
  track: MediaStreamTrack;
  source: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  data: Uint8Array<ArrayBuffer>;
  lastLoud: number;
}

const peers = new Map<string, Peer>();
const tracks: Partial<Record<Slot, MediaStreamTrack>> = {};
// Só em desenvolvimento: permite inspecionar as conexões pelo console (window.__voicePeers).
if (import.meta.env.DEV) (window as unknown as { __voicePeers: Map<string, Peer> }).__voicePeers = peers;
const meters = new Map<string, Meter>();
/** Eventos que chegam entre o envio do voice:join e a resposta do servidor. */
let pending: Array<() => void> = [];

// Containers com id estável: o outro lado identifica "câmera" x "tela" pelo id do stream.
let userContainer: MediaStream | null = null;
let screenContainer: MediaStream | null = null;
let iceServers: RTCIceServer[] = [];
let audioCtx: AudioContext | null = null;
let speakTimer: number | null = null;

const MIC_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

const state = () => useVoice.getState();

// ---------------------------------------------------------------------------
// Entrar / sair
// ---------------------------------------------------------------------------

export async function joinVoice(serverId: string, channelId: string) {
  const current = state();
  if (current.status !== 'idle' && current.channelId === channelId) return;
  if (current.status !== 'idle') leaveVoice();

  const socket = getSocket();
  if (!socket?.connected) {
    toast('Sem conexão com o servidor.');
    return;
  }
  if (!navigator.mediaDevices) {
    toast('Seu navegador bloqueou mídia. Use HTTPS ou http://localhost.');
    return;
  }

  useVoice.setState({ ...idleVoice, status: 'connecting', serverId, channelId, selfId: socket.id ?? null });
  audioCtx = new AudioContext();
  void audioCtx.resume();
  userContainer = new MediaStream();
  screenContainer = new MediaStream();

  try {
    const mic = await navigator.mediaDevices.getUserMedia({ audio: MIC_CONSTRAINTS });
    tracks.mic = mic.getAudioTracks()[0];
  } catch {
    toast('Não foi possível acessar o microfone. Você entrou sem áudio.');
  }

  // O usuário pode ter saído/trocado de canal enquanto o navegador pedia permissão.
  if (state().channelId !== channelId || state().status !== 'connecting') {
    tracks.mic?.stop();
    delete tracks.mic;
    return;
  }

  applyMicEnabled();
  if (tracks.mic && socket.id) ensureMeter(socket.id, tracks.mic);

  let res: { ok?: boolean; error?: string; peers?: { socketId: string }[]; iceServers?: RTCIceServer[] };
  try {
    res = await socket.timeout(10_000).emitWithAck('voice:join', {
      channelId,
      userStreamId: userContainer.id,
      screenStreamId: screenContainer.id,
      muted: effectiveMuted(),
      deafened: state().deafened,
    });
  } catch {
    res = { error: 'O servidor não respondeu. Tente de novo.' };
  }

  if (state().channelId !== channelId) return; // saiu durante a espera
  if (!res.ok) {
    cleanup();
    toast(res.error ?? 'Não foi possível entrar no canal.');
    return;
  }

  iceServers = res.iceServers ?? [];
  useVoice.setState({ status: 'connected', selfId: socket.id ?? null });
  for (const p of res.peers ?? []) createPeer(p.socketId);
  const queued = pending;
  pending = [];
  queued.forEach((fn) => fn());
  speakTimer = window.setInterval(tickSpeaking, 100);
}

export function leaveVoice() {
  if (state().status === 'idle') return;
  getSocket()?.emit('voice:leave');
  cleanup();
}

function cleanup() {
  for (const peer of peers.values()) {
    window.clearTimeout(peer.iceTimer);
    peer.pc.close();
  }
  peers.clear();
  for (const slot of SLOTS) {
    tracks[slot]?.stop();
    delete tracks[slot];
  }
  for (const m of meters.values()) m.source.disconnect();
  meters.clear();
  pending = [];
  if (speakTimer !== null) window.clearInterval(speakTimer);
  speakTimer = null;
  void audioCtx?.close();
  audioCtx = null;
  userContainer = null;
  screenContainer = null;
  useVoice.setState({ ...idleVoice });
}

// ---------------------------------------------------------------------------
// Controles locais
// ---------------------------------------------------------------------------

const effectiveMuted = () => state().muted || state().deafened || !tracks.mic;

function applyMicEnabled() {
  const { muted, deafened } = state();
  if (tracks.mic) tracks.mic.enabled = !muted && !deafened;
}

function sendUpdate() {
  if (state().status !== 'connected') return;
  const { deafened, camera, screen } = state();
  getSocket()?.emit('voice:update', { muted: effectiveMuted(), deafened, camera, screen });
}

export async function toggleMute() {
  const { muted, deafened, status } = state();
  // Desmutar enquanto ensurdecido também tira o ensurdecer.
  const nextMuted = deafened ? false : !muted;

  if (!nextMuted && status === 'connected' && !tracks.mic) {
    try {
      const mic = await navigator.mediaDevices.getUserMedia({ audio: MIC_CONSTRAINTS });
      const track = mic.getAudioTracks()[0]!;
      setSlot('mic', track);
      const selfId = state().selfId;
      if (selfId) ensureMeter(selfId, track);
    } catch {
      toast('Microfone indisponível.');
      return;
    }
  }

  useVoice.setState({ muted: nextMuted, deafened: false });
  applyMicEnabled();
  sendUpdate();
}

export function toggleDeafen() {
  useVoice.setState({ deafened: !state().deafened });
  applyMicEnabled();
  sendUpdate();
}

export async function toggleCamera() {
  if (state().status !== 'connected') return;
  if (state().camera) {
    stopCamera();
    return;
  }
  try {
    const media = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
    });
    const track = media.getVideoTracks()[0]!;
    if (state().status !== 'connected') {
      track.stop();
      return;
    }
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

export async function toggleScreen() {
  if (state().status !== 'connected') return;
  if (state().screen) {
    stopScreen();
    return;
  }
  if (!navigator.mediaDevices.getDisplayMedia) {
    toast('Este navegador não suporta transmissão de tela.');
    return;
  }
  try {
    const media = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 30, max: 60 } },
      audio: true,
    });
    const video = media.getVideoTracks()[0]!;
    const audio = media.getAudioTracks()[0] ?? null;
    if (state().status !== 'connected') {
      media.getTracks().forEach((t) => t.stop());
      return;
    }
    // O usuário pode encerrar pelo botão "Parar de compartilhar" do navegador.
    video.addEventListener('ended', () => {
      if (tracks.screenVideo === video) stopScreen();
    });
    setSlot('screenVideo', video);
    setSlot('screenAudio', audio);
    useVoice.setState({ screen: true, localScreen: new MediaStream([video]) });
    sendUpdate();
  } catch (err) {
    if ((err as DOMException)?.name !== 'NotAllowedError') toast('Não foi possível iniciar a transmissão.');
  }
}

function stopScreen() {
  setSlot('screenVideo', null);
  setSlot('screenAudio', null);
  const { focus, selfId } = state();
  useVoice.setState({
    screen: false,
    localScreen: null,
    focus: focus === `${selfId}:screen` ? null : focus,
  });
  sendUpdate();
}

/**
 * Troca a faixa de um "slot" em todas as conexões. A primeira vez usa addTrack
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
    else if (track && container) peer.senders[slot] = peer.pc.addTrack(track, container);
  }
}

const containerFor = (slot: Slot) => (slot === 'mic' || slot === 'cam' ? userContainer : screenContainer);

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
    queue: Promise.resolve(),
  };
  peers.set(remoteId, peer);

  pc.onicecandidate = ({ candidate }) => {
    if (candidate) signal(remoteId, { candidate: candidate.toJSON() });
  };

  pc.onnegotiationneeded = async () => {
    try {
      peer.makingOffer = true;
      await pc.setLocalDescription();
      if (pc.localDescription) signal(remoteId, { description: pc.localDescription.toJSON() });
    } catch (err) {
      console.warn('[voz] negociação', err);
    } finally {
      peer.makingOffer = false;
    }
  };

  pc.ontrack = ({ track, streams }) => {
    const stream = streams[0] ?? new MediaStream([track]);
    peer.streams.set(stream.id, stream);
    if (track.kind === 'audio' && stream.id !== findParticipant(remoteId)?.screenStreamId) {
      ensureMeter(remoteId, track);
    }
    const refresh = () => publishRemote(peer);
    track.addEventListener('unmute', refresh);
    track.addEventListener('mute', refresh);
    track.addEventListener('ended', refresh);
    stream.addEventListener('removetrack', refresh);
    publishRemote(peer);
  };

  pc.onconnectionstatechange = () => {
    if (peers.get(remoteId) !== peer) return;
    useVoice.setState((s) => ({ connStates: { ...s.connStates, [remoteId]: pc.connectionState } }));
    const st = pc.connectionState;
    if (st === 'connected') window.clearTimeout(peer.iceTimer);
    else if (st === 'failed') restartIce(peer);
    else if (st === 'disconnected') armIceWatchdog(peer, 5_000);
  };

  for (const slot of SLOTS) {
    const track = tracks[slot];
    const container = containerFor(slot);
    if (track && container) peer.senders[slot] = pc.addTrack(track, container);
  }
  useVoice.setState((s) => ({ connStates: { ...s.connStates, [remoteId]: pc.connectionState } }));
  armIceWatchdog(peer, 10_000);
  return peer;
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
    delete remotes[remoteId];
    delete connStates[remoteId];
    delete speaking[remoteId];
    const focus = s.focus?.startsWith(`${remoteId}:`) ? null : s.focus;
    return { remotes, connStates, speaking, focus, version: s.version + 1 };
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
        await pc.setRemoteDescription(description);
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

// ---------------------------------------------------------------------------
// Indicador de quem está falando
// ---------------------------------------------------------------------------

function ensureMeter(owner: string, track: MediaStreamTrack) {
  if (!audioCtx) return;
  const key = `${owner}:${track.id}`;
  if (meters.has(key)) return;
  const source = audioCtx.createMediaStreamSource(new MediaStream([track]));
  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = 512;
  source.connect(analyser);
  meters.set(key, { owner, track, source, analyser, data: new Uint8Array(analyser.fftSize), lastLoud: 0 });
}

function tickSpeaking() {
  const now = performance.now();
  const loud: Record<string, boolean> = {};
  for (const [key, m] of meters) {
    if (m.track.readyState === 'ended') {
      m.source.disconnect();
      meters.delete(key);
      continue;
    }
    m.analyser.getByteTimeDomainData(m.data);
    let sum = 0;
    for (const v of m.data) {
      const x = (v - 128) / 128;
      sum += x * x;
    }
    const rms = Math.sqrt(sum / m.data.length);
    if (rms > 0.03 && m.track.enabled) m.lastLoud = now;
    if (now - m.lastLoud < 300) loud[m.owner] = true;
  }
  const prev = state().speaking;
  const changed =
    Object.keys(prev).length !== Object.keys(loud).length || Object.keys(loud).some((k) => !prev[k]);
  if (changed) useVoice.setState({ speaking: loud });
}

// ---------------------------------------------------------------------------
// Eventos do socket
// ---------------------------------------------------------------------------

function whenConnected(fn: () => void) {
  const { status } = state();
  if (status === 'connected') fn();
  else if (status === 'connecting') pending.push(fn);
}

export function attachVoiceSocket(socket: Socket) {
  socket.on('voice:peer-joined', ({ socketId }: { socketId: string }) => {
    whenConnected(() => createPeer(socketId));
  });
  socket.on('voice:peer-left', ({ socketId }: { socketId: string }) => {
    closePeer(socketId);
  });
  socket.on('voice:signal', ({ from, data }: { from: string; data: SignalData }) => {
    if (!from || !data) return;
    whenConnected(() => handleSignal(from, data));
  });
  socket.on('voice:kicked', ({ reason }: { reason: string }) => {
    if (state().status === 'idle') return;
    cleanup();
    toast(reason);
  });
  socket.on('disconnect', () => {
    if (state().status === 'idle') return;
    cleanup();
    toast('A conexão caiu e você saiu da chamada.');
  });
}
