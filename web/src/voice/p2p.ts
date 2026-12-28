/**
 * Chamada em malha P2P (modo antigo, escolhido pelo superadmin em Comunidades › Admin).
 *
 * Cada participante abre um RTCPeerConnection com cada um dos outros e o servidor só repassa a
 * sinalização (voice:signal). É o mesmo protocolo dos apps até 0.1.184, então quem ainda não
 * atualizou fala com quem já atualizou. Renegociação pelo "perfect negotiation" do W3C.
 *
 * O motor (engine.ts) continua dono das faixas, dos medidores e do estado; aqui ficam só as conexões.
 */
import { reportVoice } from './audit';
import { tuneRemoteDescription } from './sdp';

export type Slot = 'mic' | 'cam' | 'screenVideo' | 'screenAudio';
const SLOTS: Slot[] = ['mic', 'cam', 'screenVideo', 'screenAudio'];

export interface SignalData {
  description?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
}

export interface P2pDeps {
  selfId(): string;
  track(slot: Slot): MediaStreamTrack | undefined;
  /** stream "voz + câmera" ou "tela" em que a faixa vai (os outros separam por ele) */
  container(slot: Slot): MediaStream | null;
  encoding(slot: Slot): RTCRtpEncodingParameters | null;
  preferScreenCodecs(t: RTCRtpTransceiver): void;
  applyEncoding(sender: RTCRtpSender, enc: RTCRtpEncodingParameters): Promise<void>;
  /** ids dos streams que a pessoa anunciou no voice:join */
  streamIds(id: string): { user?: string | null; screen?: string | null };
  watching(id: string): boolean;
  signal(to: string, data: SignalData): void;
  remoteChanged(id: string, view: { user: MediaStream | null; screen: MediaStream | null }): void;
  voiceTrack(id: string, track: MediaStreamTrack): void;
  connection(id: string, st: RTCPeerConnectionState): void;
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
  /** faixas recebidas: transceiver -> id do stream (para achar as da live) */
  recv: Map<RTCRtpTransceiver, string>;
  queue: Promise<void>;
  iceTimer?: number;
}

const peers = new Map<string, Peer>();
const listened = new WeakSet<MediaStreamTrack | MediaStream>();
let deps: P2pDeps | null = null;
let iceServers: RTCIceServer[] = [];

export const active = () => deps !== null;

export function start(d: P2pDeps, ice: RTCIceServer[]) {
  stop();
  deps = d;
  iceServers = ice;
}

export function stop() {
  for (const peer of peers.values()) {
    window.clearTimeout(peer.iceTimer);
    peer.pc.close();
  }
  peers.clear();
  deps = null;
}

export const remoteIds = () => [...peers.keys()];
export const pcOf = (id: string) => peers.get(id)?.pc;

function addSender(peer: Peer, slot: Slot, track: MediaStreamTrack, container: MediaStream): RTCRtpSender {
  const encoding = deps!.encoding(slot);
  if (!encoding) return peer.pc.addTrack(track, container);
  // Vídeo usa addTransceiver para já nascer com teto de bitrate/FPS.
  const t = peer.pc.addTransceiver(track, { direction: 'sendonly', streams: [container], sendEncodings: [encoding] });
  if (slot === 'screenVideo') deps!.preferScreenCodecs(t);
  return t.sender;
}

export function addPeer(remoteId: string) {
  const d = deps;
  if (!d || peers.has(remoteId) || remoteId === d.selfId()) return;
  const pc = new RTCPeerConnection({ iceServers });
  const peer: Peer = {
    id: remoteId,
    pc,
    polite: d.selfId() < remoteId,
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
    if (candidate) d.signal(remoteId, { candidate: candidate.toJSON() });
  };
  pc.onnegotiationneeded = () => void negotiate(peer);
  pc.ontrack = ({ track, streams, transceiver }) => {
    const stream = streams[0] ?? new MediaStream([track]);
    peer.streams.set(stream.id, stream);
    peer.recv.set(transceiver, stream.id);
    if (track.kind === 'audio' && stream.id !== d.streamIds(remoteId).screen) d.voiceTrack(remoteId, track);
    const refresh = () => publish(peer);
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
    publish(peer);
    syncWatch(peer);
  };
  // Cada negociação pode recriar os parâmetros de envio: reaplica os do microfone e da tela.
  pc.onsignalingstatechange = () => {
    if (pc.signalingState === 'stable') applyEncodings(peer);
  };
  pc.onconnectionstatechange = () => {
    if (peers.get(remoteId) !== peer) return;
    const st = pc.connectionState;
    d.connection(remoteId, st);
    if (st === 'connected') {
      window.clearTimeout(peer.iceTimer);
      applyEncodings(peer);
    } else if (st === 'failed') {
      reportVoice('peer_failed', 'A conexão direta com outra pessoa da chamada falhou.');
      pc.restartIce();
    } else if (st === 'disconnected') armIceWatchdog(peer, 5_000);
  };

  for (const slot of SLOTS) {
    const track = d.track(slot);
    const container = d.container(slot);
    if (track && container) peer.senders[slot] = addSender(peer, slot, track, container);
  }
  d.connection(remoteId, pc.connectionState);
  armIceWatchdog(peer, 10_000);
}

export function removePeer(remoteId: string) {
  const peer = peers.get(remoteId);
  if (!peer) return;
  window.clearTimeout(peer.iceTimer);
  peer.pc.close();
  peers.delete(remoteId);
}

async function negotiate(peer: Peer) {
  if (peer.pc.signalingState !== 'stable') return;
  try {
    peer.makingOffer = true;
    await peer.pc.setLocalDescription();
    if (peer.pc.localDescription) deps?.signal(peer.id, { description: peer.pc.localDescription.toJSON() });
  } catch (err) {
    console.warn('[voz p2p] negociação', err);
    if (peers.get(peer.id) === peer) reportVoice('negotiation', err);
  } finally {
    peer.makingOffer = false;
  }
}

/** Se a conexão não fechar (ou cair) no prazo, reinicia o ICE em vez de ficar preso em "conectando". */
function armIceWatchdog(peer: Peer, ms: number) {
  window.clearTimeout(peer.iceTimer);
  peer.iceTimer = window.setTimeout(() => {
    if (peers.get(peer.id) !== peer) return;
    const st = peer.pc.connectionState;
    if (st === 'connected' || st === 'closed') return;
    if (peer.pc.remoteDescription) peer.pc.restartIce();
    armIceWatchdog(peer, 10_000);
  }, ms);
}

export function handleSignal(from: string, data: SignalData) {
  addPeer(from);
  const peer = peers.get(from);
  if (!peer) return;
  // Em fila para manter a ordem oferta -> resposta -> candidatos.
  peer.queue = peer.queue.then(async () => {
    const pc = peer.pc;
    try {
      if (data.description) {
        const description = data.description;
        const readyForOffer = !peer.makingOffer && (pc.signalingState === 'stable' || peer.settingRemoteAnswer);
        const offerCollision = description.type === 'offer' && !readyForOffer;
        peer.ignoreOffer = !peer.polite && offerCollision;
        if (peer.ignoreOffer) return;
        peer.settingRemoteAnswer = description.type === 'answer';
        // Bitrate inicial alto no vídeo: sem isso a transmissão fica presa em ~2,5 Mbps e 540p.
        await pc.setRemoteDescription(tuneRemoteDescription(description));
        peer.settingRemoteAnswer = false;
        if (description.type === 'offer') {
          await pc.setLocalDescription();
          if (pc.localDescription) deps?.signal(from, { description: pc.localDescription.toJSON() });
        }
      } else if (data.candidate) {
        try {
          await pc.addIceCandidate(data.candidate);
        } catch (err) {
          if (!peer.ignoreOffer) console.warn('[voz p2p] candidato ICE', err);
        }
      }
    } catch (err) {
      console.warn('[voz p2p] sinalização', err);
      if (peers.get(peer.id) === peer) reportVoice('negotiation', err);
    }
  });
}

function publish(peer: Peer) {
  if (!deps || peers.get(peer.id) !== peer) return;
  const ids = deps.streamIds(peer.id);
  const all = [...peer.streams.values()];
  const screen = all.find((s) => s.id === ids.screen) ?? null;
  const user = all.find((s) => s.id === ids.user) ?? all.find((s) => s.id !== ids.screen) ?? null;
  const live = (s: MediaStream | null) => (s && s.getTracks().length ? s : null);
  deps.remoteChanged(peer.id, { user: live(user), screen: live(screen) });
}

/**
 * Recebe ou não a live de uma pessoa, conforme eu esteja assistindo: em "inactive" quem transmite
 * para de enviar para mim (vídeo e som), o que poupa a banda dos dois lados.
 */
function syncWatch(peer: Peer) {
  const screenId = deps?.streamIds(peer.id).screen;
  if (!deps || !screenId) return;
  const watch = deps.watching(peer.id);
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
      console.warn('[voz p2p] direção da transmissão', err);
    }
  }
}

/** Depois de mudar quem estou assistindo ou os streams anunciados. */
export function syncAll() {
  for (const peer of peers.values()) {
    syncWatch(peer);
    publish(peer);
  }
}

/** Troca a faixa de um "slot" em todas as conexões (a primeira vez cria o envio e renegocia). */
export function setTrack(slot: Slot, track: MediaStreamTrack | null) {
  if (!deps) return;
  const container = deps.container(slot);
  for (const peer of peers.values()) {
    const sender = peer.senders[slot];
    if (sender) void sender.replaceTrack(track).catch((e) => console.warn('[voz p2p] replaceTrack', e));
    else if (track && container) peer.senders[slot] = addSender(peer, slot, track, container);
  }
}

function applyEncodings(peer: Peer) {
  if (!deps) return;
  for (const slot of ['mic', 'screenVideo'] as const) {
    const sender = peer.senders[slot];
    const enc = deps.encoding(slot);
    if (sender && enc && deps.track(slot)) void deps.applyEncoding(sender, enc);
  }
}

/** Reaplica bitrate/FPS do microfone e da tela em todas as conexões. */
export function refreshEncodings() {
  for (const peer of peers.values()) applyEncodings(peer);
}

/** Texto nítido usa outro codec: renegocia a tela para trocar sem parar a transmissão. */
export function renegotiateScreen() {
  for (const peer of peers.values()) {
    const t = peer.pc.getTransceivers().find((x) => x.sender === peer.senders.screenVideo);
    if (!t) continue;
    deps?.preferScreenCodecs(t);
    void negotiate(peer);
  }
}

/** Envios da minha tela, um por pessoa (diagnóstico de quem transmite). */
export function screenSenders(): { id: string; sender: RTCRtpSender }[] {
  const out: { id: string; sender: RTCRtpSender }[] = [];
  for (const peer of peers.values()) if (peer.senders.screenVideo?.track) out.push({ id: peer.id, sender: peer.senders.screenVideo });
  return out;
}

/** Receptores da live dessa pessoa, se estou assistindo (a voz não entra: a conversa segue sem atraso). */
export function watchedScreenReceivers(id: string): RTCRtpReceiver[] {
  const peer = peers.get(id);
  const screenId = peer && deps?.streamIds(id).screen;
  if (!peer || !screenId || !deps!.watching(id)) return [];
  const out: RTCRtpReceiver[] = [];
  for (const [t, streamId] of peer.recv) {
    if (streamId === screenId && (t.currentDirection === 'recvonly' || t.currentDirection === 'sendrecv')) out.push(t.receiver);
  }
  return out;
}

/** Sussurro (modo P2P): o microfone só vai para essas pessoas; null volta a ir para todos. */
let micOnly: string[] | null = null;
export function setMicOnlyFor(ids: string[] | null) {
  micOnly = ids;
  if (!deps) return;
  const mic = deps.track('mic') ?? null;
  for (const peer of peers.values()) {
    const sender = peer.senders.mic;
    if (!sender) continue;
    const want = !micOnly || micOnly.includes(peer.id) ? mic : null;
    if (sender.track !== want) void sender.replaceTrack(want).catch((e) => console.warn('[voz p2p] sussurro', e));
  }
}
