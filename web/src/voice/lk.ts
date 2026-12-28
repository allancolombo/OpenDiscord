/**
 * Transporte da chamada pelo LiveKit (SFU).
 *
 * Cada aba entra na sala do canal (identity = socket.id) e publica UMA vez cada faixa (microfone,
 * câmera, tela, som da tela); o servidor de mídia repassa para os outros. Quem transmite não paga
 * mais uma cópia por espectador: a tela sai em simulcast (camadas de qualidade) e o LiveKit entrega
 * a cada um a camada que a internet dele aguenta.
 *
 * Assinaturas são controladas aqui: voz e câmera chegam sempre; a live de alguém só chega enquanto
 * eu estiver assistindo (nem vídeo nem som da live não assistida passam pela minha rede).
 *
 * O resto do motor (engine.ts) só conhece: faixas por "slot", MediaStreams por pessoa e eventos.
 */
import {
  ConnectionState,
  DisconnectReason,
  type LocalTrackPublication,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
  Room,
  RoomEvent,
  Track,
  VideoPreset,
  type TrackPublishOptions,
} from 'livekit-client';
import type { StreamPreset } from './settings';
import { errorText, reportVoice } from './audit';

export type Slot = 'mic' | 'cam' | 'screenVideo' | 'screenAudio';

export interface RemoteStreams {
  /** voz + câmera */
  user: MediaStream;
  /** tela + som da tela (só enquanto assisto) */
  screen: MediaStream;
}

export interface LkHooks {
  /** as faixas de alguém mudaram (os objetos MediaStream continuam os mesmos) */
  remoteChanged(id: string, streams: RemoteStreams): void;
  /** chegou a voz de alguém (para o indicador de quem fala) */
  voiceTrack(id: string, track: MediaStreamTrack): void;
  /** a pessoa saiu da sala de mídia */
  remoteLeft(id: string): void;
  /** estado da conexão com o servidor de mídia */
  connection(state: 'connecting' | 'connected' | 'reconnecting' | 'disconnected'): void;
  /** caiu de vez (sem ser por mim) */
  lost(reason: string): void;
  /** o servidor mudou o que posso publicar (moderação/cargos): republicar o que for permitido */
  permissionsChanged(): void;
}

const SOURCE: Record<Slot, Track.Source> = {
  mic: Track.Source.Microphone,
  cam: Track.Source.Camera,
  screenVideo: Track.Source.ScreenShare,
  screenAudio: Track.Source.ScreenShareAudio,
};

let room: Room | null = null;
let hooks: LkHooks | null = null;
const published = new Map<Slot, { track: MediaStreamTrack; pub: LocalTrackPublication }>();
/** fila: publicar/despublicar na ordem pedida (trocas rápidas não se atropelam) */
let queue: Promise<unknown> = Promise.resolve();
const remotes = new Map<string, RemoteStreams>();
/** quem estou assistindo (identity) */
const watched = new Set<string>();
/** por quem saiu de propósito (leaveVoice): não é queda */
let leaving = false;

/** Falha ao publicar uma faixa; sem permissão do cargo ou da moderação não é erro. */
function publishFailed(r: Room, slot: Slot, track: MediaStreamTrack, err: unknown) {
  if (room !== r || track.readyState === 'ended') return;
  const p = r.localParticipant.permissions;
  const source = Track.sourceToProto(SOURCE[slot]);
  if (p && (!p.canPublish || (p.canPublishSources.length > 0 && !p.canPublishSources.includes(source)))) return;
  reportVoice('publish', `${slot}: ${errorText(err)}`);
}

const enqueue = <T>(fn: () => Promise<T>): Promise<T> => {
  const next = queue.then(fn, fn);
  queue = next.catch(() => {});
  return next;
};

/**
 * Celular como câmera: o celular entra na sala como `<socket do PC>~cam`. As faixas dele contam
 * como sendo da pessoa (o PC), e ele sair não é a pessoa saindo.
 */
const ownerOf = (identity: string) => identity.split('~')[0]!;
const isCompanion = (identity: string) => identity.includes('~');

const isScreenSource = (s: Track.Source) => s === Track.Source.ScreenShare || s === Track.Source.ScreenShareAudio;

function streamsOf(id: string): RemoteStreams {
  let s = remotes.get(id);
  if (!s) {
    s = { user: new MediaStream(), screen: new MediaStream() };
    remotes.set(id, s);
  }
  return s;
}

function wantSubscribed(participant: RemoteParticipant, pub: RemoteTrackPublication) {
  return isScreenSource(pub.source) ? watched.has(participant.identity) : true;
}

function syncSubscription(participant: RemoteParticipant, pub: RemoteTrackPublication) {
  const want = wantSubscribed(participant, pub);
  if (pub.isSubscribed !== want || (want && !pub.isDesired)) pub.setSubscribed(want);
}

function onSubscribed(track: RemoteTrack, pub: RemoteTrackPublication, participant: RemoteParticipant) {
  const id = ownerOf(participant.identity);
  const s = streamsOf(id);
  const target = isScreenSource(pub.source) ? s.screen : s.user;
  const mst = track.mediaStreamTrack;
  if (!target.getTracks().includes(mst)) target.addTrack(mst);
  if (pub.source === Track.Source.Microphone) hooks?.voiceTrack(id, mst);
  hooks?.remoteChanged(id, s);
}

function onUnsubscribed(track: RemoteTrack, _pub: RemoteTrackPublication, participant: RemoteParticipant) {
  const id = ownerOf(participant.identity);
  const s = remotes.get(id);
  if (!s) return;
  const mst = track.mediaStreamTrack;
  s.user.removeTrack(mst);
  s.screen.removeTrack(mst);
  hooks?.remoteChanged(id, s);
}

/** Entra na sala de mídia do canal. */
export async function connect(url: string, token: string, h: LkHooks): Promise<void> {
  await disconnect();
  hooks = h;
  leaving = false;
  const r = new Room({
    // O app desenha os vídeos com os próprios elementos (não usa track.attach): sem isto o
    // LiveKit acharia que ninguém está vendo e pausaria o vídeo.
    adaptiveStream: false,
    // Para de codificar camadas que ninguém está recebendo (economiza CPU de quem transmite).
    dynacast: true,
    disconnectOnPageLeave: true,
  });
  room = r;
  r.on(RoomEvent.TrackPublished, (pub, participant) => syncSubscription(participant, pub))
    .on(RoomEvent.TrackSubscribed, onSubscribed)
    .on(RoomEvent.TrackUnsubscribed, onUnsubscribed)
    .on(RoomEvent.TrackMuted, (_pub, participant) => {
      const id = ownerOf(participant.identity);
      const s = remotes.get(id);
      if (s && participant.identity !== r.localParticipant.identity) hooks?.remoteChanged(id, s);
    })
    .on(RoomEvent.TrackUnmuted, (_pub, participant) => {
      const id = ownerOf(participant.identity);
      const s = remotes.get(id);
      if (s && participant.identity !== r.localParticipant.identity) hooks?.remoteChanged(id, s);
    })
    .on(RoomEvent.ParticipantConnected, () => refreshWhisper())
    .on(RoomEvent.ParticipantDisconnected, (participant) => {
      // O celular-câmera saiu: só as faixas dele somem (já tiradas no TrackUnsubscribed).
      if (isCompanion(participant.identity)) return;
      remotes.delete(participant.identity);
      hooks?.remoteLeft(participant.identity);
    })
    // O servidor tirou uma faixa minha (moderação/cargo): esquece, para republicar quando puder.
    .on(RoomEvent.LocalTrackUnpublished, (pub) => {
      for (const [slot, v] of published) if (v.pub === pub) published.delete(slot);
    })
    .on(RoomEvent.ParticipantPermissionsChanged, (_prev, participant) => {
      if (participant === r.localParticipant) hooks?.permissionsChanged();
    })
    .on(RoomEvent.ConnectionStateChanged, (st) => {
      if (room !== r) return;
      if (st === ConnectionState.Connected) {
        refreshWhisper();
        hooks?.connection('connected');
      }
      else if (st === ConnectionState.Reconnecting || st === ConnectionState.SignalReconnecting) {
        // Só o sinal (SignalReconnecting) volta sem ninguém perceber; aqui a mídia parou.
        if (st === ConnectionState.Reconnecting) reportVoice('media_reconnecting');
        hooks?.connection('reconnecting');
      }
      else if (st === ConnectionState.Connecting) hooks?.connection('connecting');
      else hooks?.connection('disconnected');
    })
    .on(RoomEvent.TrackSubscriptionFailed, (_sid, _participant, reason) => {
      if (room === r) reportVoice('subscribe', `Não foi possível receber o áudio ou vídeo de alguém (motivo ${reason ?? 'desconhecido'}).`);
    })
    .on(RoomEvent.Disconnected, (reason) => {
      if (room !== r || leaving) return;
      if (reason !== DisconnectReason.PARTICIPANT_REMOVED && reason !== DisconnectReason.DUPLICATE_IDENTITY) {
        reportVoice('media_lost', reason === undefined ? 'sem motivo informado' : DisconnectReason[reason]);
      }
      const why =
        reason === DisconnectReason.PARTICIPANT_REMOVED
          ? 'Você saiu da chamada.'
          : reason === DisconnectReason.DUPLICATE_IDENTITY
            ? 'Você entrou na chamada em outro lugar.'
            : 'A conexão de áudio e vídeo caiu.';
      hooks?.lost(why);
    });
  hooks.connection('connecting');
  await r.connect(url, token, { autoSubscribe: false });
  if (room !== r) return;
  // Escritório: as permissões valem antes de o microfone ser publicado (ninguém longe ouve o começo).
  if (whisperTargets || audience) await applyWhisper();
  // Quem já estava na sala: assina voz e câmera (a tela só se eu já escolhi assistir).
  for (const participant of r.remoteParticipants.values()) {
    for (const pub of participant.trackPublications.values()) syncSubscription(participant, pub);
  }
}

/** Sai da sala de mídia (as faixas locais continuam com quem as criou). */
export async function disconnect() {
  const r = room;
  room = null;
  published.clear();
  remotes.clear();
  watched.clear();
  whisperTargets = null;
  queue = Promise.resolve();
  if (!r) return;
  leaving = true;
  r.removeAllListeners();
  await r.disconnect(false).catch(() => {});
}

export const connected = () => room?.state === ConnectionState.Connected;

/** Opções de envio de cada faixa. */
export interface PublishOpts {
  /** teto do microfone (qualidade do canal, S6) */
  micBitrate?: number;
  /** preset da live (resolução, FPS, bitrate, nitidez x fluidez) */
  preset?: StreamPreset;
}

function publishOptions(slot: Slot, o: PublishOpts): TrackPublishOptions {
  const source = SOURCE[slot];
  if (slot === 'mic') {
    // dtx: não manda nada no silêncio; red: redundância contra perda de pacotes.
    return { source, name: 'mic', dtx: true, red: true, audioPreset: { maxBitrate: o.micBitrate ?? 64_000, priority: 'high' }, stopMicTrackOnMute: false };
  }
  if (slot === 'screenAudio') {
    return { source, name: 'screen-audio', dtx: false, red: false, audioPreset: { maxBitrate: 192_000 } };
  }
  if (slot === 'cam') {
    return { source, name: 'cam', simulcast: true, videoEncoding: { maxBitrate: 1_000_000, maxFramerate: 30 }, videoCodec: 'vp8' };
  }
  const p = o.preset!;
  const sharp = p.hint === 'detail';
  // Uma camada só de reserva (360p) abaixo da principal: quem tem internet fraca recebe ela, sem
  // pesar para os outros. Antes eram duas (720p e 360p), e a tela era codificada três vezes: com o
  // codificador por software (OpenH264) isso saturava a CPU de quem transmite e a live caía para
  // 240p a 15 fps para todo mundo. A de 360p a 15 fps custa pouco.
  const layers: VideoPreset[] = [new VideoPreset(640, 360, 600_000, Math.min(15, p.fps))];
  return {
    source,
    name: 'screen',
    simulcast: true,
    screenShareEncoding: { maxBitrate: p.maxBitrate, maxFramerate: p.fps, priority: 'high' },
    screenShareSimulcastLayers: layers,
    // Fluido: H.264 (codificação por hardware na maioria das máquinas). Texto nítido: VP9 (letras finas).
    videoCodec: sharp ? 'vp9' : 'h264',
    // Sob aperto: texto nítido segura a resolução; os outros cedem um pouco dos dois. Com
    // maintain-framerate, a CPU apertada derrubava a resolução até 240p para manter o FPS.
    degradationPreference: sharp ? 'maintain-resolution' : 'balanced',
  };
}

/**
 * Coloca (ou tira, com null) a faixa de um slot na chamada. Mesma faixa: nada. Faixa nova no
 * microfone: troca sem republicar (sem buraco no áudio).
 */
export function setTrack(slot: Slot, track: MediaStreamTrack | null, o: PublishOpts = {}): Promise<void> {
  return enqueue(async () => {
    const r = room;
    if (!r) return;
    const cur = published.get(slot);
    if (cur && cur.track === track) return;
    if (cur && track && slot === 'mic' && cur.pub.track) {
      try {
        await cur.pub.track.replaceTrack(track, true);
      } catch (err) {
        console.warn('[voz] troca do microfone', err);
        publishFailed(r, slot, track, err);
        return;
      }
      published.set(slot, { track, pub: cur.pub });
      return;
    }
    if (cur) {
      published.delete(slot);
      await r.localParticipant.unpublishTrack(cur.track, false).catch((e) => console.warn('[voz] unpublish', slot, e));
    }
    if (!track || track.readyState === 'ended' || room !== r) return;
    try {
      const pub = await r.localParticipant.publishTrack(track, publishOptions(slot, o));
      if (room !== r) return;
      published.set(slot, { track, pub });
      refreshWhisper();
    } catch (err) {
      // Sem permissão (moderação/cargo) ou faixa encerrada no meio: fica fora até poder.
      console.warn('[voz] publish', slot, err);
      publishFailed(r, slot, track, err);
    }
  });
}

/** Republica a faixa com outras opções (ex.: trocou o preset da live no meio). */
export function republish(slot: Slot, o: PublishOpts): Promise<void> {
  const cur = published.get(slot);
  if (!cur) return Promise.resolve();
  const track = cur.track;
  return enqueue(async () => {
    const r = room;
    const now = published.get(slot);
    if (!r || !now || now.track !== track) return;
    published.delete(slot);
    await r.localParticipant.unpublishTrack(track, false).catch(() => {});
    if (track.readyState === 'ended') return;
    try {
      const pub = await r.localParticipant.publishTrack(track, publishOptions(slot, o));
      if (room === r) published.set(slot, { track, pub });
    } catch (err) {
      console.warn('[voz] republish', slot, err);
      publishFailed(r, slot, track, err);
    }
  });
}

/** Teto do microfone mudou (qualidade do canal): aplica direto no envio. */
export async function setMicBitrate(bps: number) {
  const sender = published.get('mic')?.pub.track?.sender;
  if (!sender) return;
  try {
    const params = sender.getParameters();
    if (!params.encodings?.length) return;
    params.encodings[0] = { ...params.encodings[0], maxBitrate: bps };
    await sender.setParameters(params);
  } catch (err) {
    console.warn('[voz] bitrate do microfone', err);
  }
}

export const isPublished = (slot: Slot) => published.has(slot);

/** Envio da minha tela no LiveKit (todas as camadas do simulcast saem por ele). */
export const screenSender = (): RTCRtpSender | undefined => published.get('screenVideo')?.pub.track?.sender;

/** Começa ou para de receber a live de alguém. */
export function setWatched(id: string, on: boolean) {
  if (on) watched.add(id);
  else watched.delete(id);
  const participant = room?.remoteParticipants.get(id);
  if (!participant) return;
  for (const pub of participant.trackPublications.values()) syncSubscription(participant, pub);
}

/** Faixas recebidas de alguém (para estatísticas). */
export function remoteTracks(id: string): { source: Track.Source; track: RemoteTrack }[] {
  const participant = room?.remoteParticipants.get(id);
  if (!participant) return [];
  const out: { source: Track.Source; track: RemoteTrack }[] = [];
  for (const pub of participant.trackPublications.values()) if (pub.track) out.push({ source: pub.source, track: pub.track });
  return out;
}

export const remoteIds = (): string[] => (room ? [...room.remoteParticipants.keys()] : []);

export function findRemoteTrack(id: string, mst: MediaStreamTrack): RemoteTrack | undefined {
  return remoteTracks(id).find((t) => t.track.mediaStreamTrack === mst)?.track;
}

export { Track };

/**
 * Sussurro: enquanto `targets` não for null, só essas pessoas recebem o meu microfone (as outras
 * continuam recebendo câmera e tela). O LiveKit impõe isso no servidor de mídia.
 */
let whisperTargets: string[] | null = null;
export async function setWhisper(targets: string[] | null) {
  whisperTargets = targets;
  await applyWhisper();
}

/**
 * Voz no escritório: enquanto não for null, só essas pessoas (ids de usuário) recebem qualquer
 * faixa minha (voz, câmera, tela). Quem está longe ou do outro lado da porta não recebe nada, e o
 * LiveKit impõe isso no servidor de mídia: nem um app alterado consegue ouvir.
 */
let audience: Set<string> | null = null;
export async function setAudience(userIds: string[] | null) {
  const next = userIds ? new Set(userIds) : null;
  if (sameSet(next, audience)) return;
  audience = next;
  await applyWhisper();
}
/**
 * Voz por distância da mesa de RPG: enquanto não for null, só essas pessoas (ids de usuário) recebem o meu
 * microfone. Câmera e tela continuam para todos.
 */
let micAudience: Set<string> | null = null;
export async function setMicAudience(userIds: string[] | null) {
  const next = userIds ? new Set(userIds) : null;
  if (sameSet(next, micAudience)) return;
  micAudience = next;
  await applyWhisper();
}
const sameSet = (a: Set<string> | null, b: Set<string> | null) => (a === null || b === null ? a === b : a.size === b.size && [...a].every((x) => b.has(x)));

/** Usuário dono de uma identity da sala (vem no metadata do token; o celular-câmera leva o do dono). */
function userOf(participant: RemoteParticipant): string | null {
  try {
    const m = JSON.parse(participant.metadata || '{}') as { userId?: unknown };
    return typeof m.userId === 'string' ? m.userId : null;
  } catch {
    return null;
  }
}

async function applyWhisper() {
  const r = room;
  // Ainda ligando: ao conectar, as permissões são refeitas.
  if (!r || !connected()) return;
  const lp = r.localParticipant;
  try {
    if (!whisperTargets && !audience && !micAudience) {
      lp.setTrackSubscriptionPermissions(true);
      return;
    }
    const otherSids = [...published.entries()].filter(([slot]) => slot !== 'mic').map(([, v]) => v.pub.trackSid).filter((x): x is string => !!x);
    const perms = [...r.remoteParticipants.values()].map((participant) => {
      const identity = participant.identity;
      const user = userOf(participant);
      if (audience && (!user || !audience.has(user))) return { participantIdentity: identity, allowAll: false, allowedTrackSids: [] };
      const far = micAudience && !(user && micAudience.has(user));
      if (far || (whisperTargets && !whisperTargets.includes(ownerOf(identity)))) {
        return { participantIdentity: identity, allowAll: false, allowedTrackSids: otherSids };
      }
      return { participantIdentity: identity, allowAll: true };
    });
    lp.setTrackSubscriptionPermissions(false, perms);
  } catch (err) {
    console.warn('[voz] permissões de quem recebe', err);
  }
}

/** Alguém entrou no meio do sussurro (ou do escritório): refaz as permissões (sem isso ele não receberia nada). */
export function refreshWhisper() {
  if (whisperTargets || audience || micAudience) void applyWhisper();
}
