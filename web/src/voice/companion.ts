/**
 * Celular como câmera: um segundo aparelho da mesma conta (o celular, pelo app ou pelo navegador)
 * vira a câmera da pessoa na chamada que está aberta no PC.
 *
 * O celular não entra na chamada (não ouve nem fala): o servidor dá a ele uma entrada no LiveKit
 * só para publicar a câmera, com o nome `<socket do PC>~cam`. Os apps juntam essa câmera à
 * pessoa, como se fosse a webcam do PC.
 */
import { create } from 'zustand';
import { Room, RoomEvent, Track, type LocalTrackPublication } from 'livekit-client';
import type { Socket } from 'socket.io-client';
import { getSocket } from '../socket';
import { toast } from '../state';
import { reportVoice } from './audit';

type Facing = 'user' | 'environment';

interface CompanionState {
  active: boolean;
  starting: boolean;
  facing: Facing;
  preview: MediaStream | null;
}

export const useCompanion = create<CompanionState>(() => ({ active: false, starting: false, facing: 'environment', preview: null }));

let room: Room | null = null;
let track: MediaStreamTrack | null = null;
let pub: LocalTrackPublication | null = null;

async function openCamera(facing: Facing): Promise<MediaStreamTrack> {
  const media = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } },
  });
  const t = media.getVideoTracks()[0]!;
  t.contentHint = 'motion';
  return t;
}

/** Começa a mandar a câmera deste aparelho para a chamada aberta no outro. */
export async function startCompanion() {
  const socket = getSocket();
  if (!socket?.connected || useCompanion.getState().starting || room) return;
  if (!navigator.mediaDevices?.getUserMedia) {
    toast('Este navegador não deixa usar a câmera.');
    return;
  }
  useCompanion.setState({ starting: true });
  let res: { ok?: boolean; error?: string; livekit?: { url: string; token: string } };
  try {
    res = (await socket.timeout(10_000).emitWithAck('voice:companion', { action: 'join' })) as typeof res;
  } catch {
    res = { error: 'O servidor não respondeu. Tente de novo.' };
  }
  if (!res.ok || !res.livekit) {
    useCompanion.setState({ starting: false });
    toast(res.error ?? 'Não foi possível usar este aparelho como câmera.');
    return;
  }
  const facing = useCompanion.getState().facing;
  try {
    track = await openCamera(facing);
  } catch (err) {
    reportVoice('companion', err);
    useCompanion.setState({ starting: false });
    socket.emit('voice:companion', { action: 'leave' });
    toast('Não foi possível abrir a câmera deste aparelho.');
    return;
  }
  const r = new Room({ adaptiveStream: false, dynacast: true, disconnectOnPageLeave: true });
  room = r;
  r.on(RoomEvent.Disconnected, () => {
    if (room !== r) return;
    reportVoice('companion', 'A conexão da câmera do celular caiu.');
    void stopCompanion('A conexão da câmera caiu.');
  });
  try {
    await r.connect(res.livekit.url, res.livekit.token, { autoSubscribe: false });
    pub = await r.localParticipant.publishTrack(track, {
      source: Track.Source.Camera,
      name: 'cam',
      simulcast: true,
      videoEncoding: { maxBitrate: 1_200_000, maxFramerate: 30 },
      videoCodec: 'vp8',
    });
  } catch (err) {
    console.warn('[câmera do celular]', err);
    if (room === r) reportVoice('companion', err);
    await stopCompanion('Não foi possível mandar a câmera para a chamada.');
    return;
  }
  useCompanion.setState({ active: true, starting: false, preview: new MediaStream([track]) });
  // Tela apagada no celular para a câmera: avisa para deixar o app aberto.
  toast('📷 Pronto: este aparelho é a sua câmera na chamada. Deixe o app aberto na frente.');
}

/** Troca entre a câmera da frente e a de trás. */
export async function flipCompanion() {
  if (!room || !pub?.track) return;
  const facing: Facing = useCompanion.getState().facing === 'user' ? 'environment' : 'user';
  try {
    const next = await openCamera(facing);
    const old = track;
    await pub.track.replaceTrack(next, true);
    track = next;
    old?.stop();
    useCompanion.setState({ facing, preview: new MediaStream([next]) });
  } catch {
    toast('Não foi possível trocar de câmera.');
  }
}

export async function stopCompanion(reason?: string) {
  const r = room;
  room = null;
  pub = null;
  track?.stop();
  track = null;
  useCompanion.setState({ active: false, starting: false, preview: null });
  getSocket()?.emit('voice:companion', { action: 'leave' });
  if (r) {
    r.removeAllListeners();
    await r.disconnect().catch(() => {});
  }
  if (reason) toast(reason);
}

export function attachCompanionSocket(socket: Socket) {
  socket.on('voice:companion-end', ({ reason }: { reason?: string }) => {
    if (room || useCompanion.getState().active) void stopCompanion(reason ?? 'A câmera foi encerrada.');
  });
  socket.on('disconnect', () => {
    if (room) void stopCompanion('A conexão caiu: a câmera foi encerrada.');
  });
}
