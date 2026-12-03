/**
 * Transmissão de tela pelo app desktop (captura nativa em Rust, sem a barra "está compartilhando
 * sua tela" do navegador). O app manda cada quadro em JPEG por um WebSocket local; aqui eles viram
 * uma trilha de vídeo normal, que segue para a chamada como a do getDisplayMedia.
 */
import { desktopInvoke, isDesktopApp } from '../components/DesktopApp';
import { openScreenPicker, type CaptureSource } from '../components/ScreenPicker';

type Source = CaptureSource;
interface Started { url: string; width: number; height: number }

export interface NativeScreen {
  track: MediaStreamTrack;
  stop: () => void;
}

const inDesktop = () => isDesktopApp() && typeof (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ === 'object';

/** Telas para escolher; null = app antigo (sem captura nativa) ou fora do app. */
export async function nativeSources(): Promise<Source[] | null> {
  if (!inDesktop()) return null;
  try {
    const list = await desktopInvoke<Source[]>('capture_sources');
    return list.length ? list : null;
  } catch {
    return null;
  }
}

/** Janela de escolha (aplicativos e telas, com miniatura); null = desistiu. */
export function pickSource(list: Source[]): Promise<Source | null> {
  return openScreenPicker(list, nativeSources);
}

type Generator = MediaStreamTrack & { writable: WritableStream<VideoFrame> };
type GeneratorCtor = new (init: { kind: 'video' }) => Generator;

export async function startNativeScreen(
  source: Source,
  opts: { maxWidth: number; maxHeight: number; fps: number },
  onEnded: () => void,
): Promise<NativeScreen> {
  const started = await desktopInvoke<Started>('capture_start', {
    args: { sourceId: source.id, maxWidth: opts.maxWidth, maxHeight: opts.maxHeight, fps: opts.fps },
  });
  const ws = new WebSocket(started.url);
  ws.binaryType = 'arraybuffer';

  // Chrome/Edge (o app usa o motor do Edge): gerador de trilha; senão, um canvas.
  const Gen = (window as unknown as { MediaStreamTrackGenerator?: GeneratorCtor }).MediaStreamTrackGenerator;
  let track: MediaStreamTrack;
  let draw: (bitmap: ImageBitmap) => Promise<void>;
  if (Gen && typeof VideoFrame !== 'undefined') {
    const gen = new Gen({ kind: 'video' });
    const writer = gen.writable.getWriter();
    track = gen;
    draw = async (bitmap) => {
      const frame = new VideoFrame(bitmap, { timestamp: Math.round(performance.now() * 1000) });
      try {
        await writer.write(frame);
      } finally {
        frame.close();
      }
    };
  } else {
    const canvas = document.createElement('canvas');
    canvas.width = started.width;
    canvas.height = started.height;
    const ctx = canvas.getContext('2d')!;
    track = canvas.captureStream(opts.fps).getVideoTracks()[0]!;
    draw = async (bitmap) => ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  }

  let ended = false;
  const finish = () => {
    if (ended) return;
    ended = true;
    try {
      ws.close();
    } catch {
      // já fechado
    }
    void desktopInvoke('capture_stop').catch(() => {});
    track.stop();
  };

  // Decodifica um quadro por vez; se chegar outro enquanto isso, fica só o mais novo.
  let busy = false;
  let pending: ArrayBuffer | null = null;
  const pump = async (data: ArrayBuffer) => {
    busy = true;
    try {
      const bitmap = await createImageBitmap(new Blob([data], { type: 'image/jpeg' }));
      try {
        if (!ended) await draw(bitmap);
      } finally {
        bitmap.close();
      }
    } catch (err) {
      console.warn('[tela] quadro', err);
    }
    busy = false;
    if (pending && !ended) {
      const next = pending;
      pending = null;
      void pump(next);
    }
  };
  ws.onmessage = (e) => {
    if (busy) pending = e.data as ArrayBuffer;
    else void pump(e.data as ArrayBuffer);
  };

  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error('Não foi possível ligar a captura da tela.'));
  });
  ws.onerror = null;
  ws.onclose = () => {
    if (ended) return;
    finish();
    onEnded();
  };
  return { track, stop: finish };
}
