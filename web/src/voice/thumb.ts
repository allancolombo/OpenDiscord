/**
 * Prévia da live ao passar o mouse no "LIVE" da lista de canais.
 *
 * Quem olha não recebe a live (ela só chega a quem escolhe assistir). Em vez disso, o servidor
 * pede a quem transmite uma miniatura da tela (um JPEG pequeno, tirado na hora) e guarda por uns
 * segundos: várias pessoas olhando ao mesmo tempo custam um pedido só.
 */
import type { Socket } from 'socket.io-client';
import { getSocket } from '../socket';
import { screenTrack } from './engine';

const THUMB_WIDTH = 360;

/** Tira uma foto pequena da minha transmissão (null se não estou transmitindo). */
async function captureThumb(): Promise<string | null> {
  const track = screenTrack();
  if (!track || track.readyState !== 'live') return null;
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = new MediaStream([track]);
  try {
    await video.play();
    // Espera o primeiro quadro (até 1,5 s).
    const start = performance.now();
    while (!video.videoWidth && performance.now() - start < 1500) await new Promise((r) => setTimeout(r, 50));
    if (!video.videoWidth) return null;
    const scale = Math.min(1, THUMB_WIDTH / video.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.62);
  } catch {
    return null;
  } finally {
    video.pause();
    video.srcObject = null;
  }
}

export function attachThumbSocket(socket: Socket) {
  socket.on('voice:thumb-req', (ack?: (data: string | null) => void) => {
    if (typeof ack !== 'function') return;
    void captureThumb().then(ack, () => ack(null));
  });
}

/** Pede a miniatura da live de alguém (socketId de quem transmite). */
export async function fetchThumb(socketId: string): Promise<string | null> {
  const socket = getSocket();
  if (!socket?.connected) return null;
  try {
    const res = (await socket.timeout(5000).emitWithAck('voice:thumb', { socketId })) as { ok?: boolean; data?: string };
    return res.ok && res.data ? res.data : null;
  } catch {
    return null;
  }
}
