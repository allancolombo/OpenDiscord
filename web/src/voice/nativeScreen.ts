/**
 * Transmissão de tela pelo app desktop (captura nativa em Rust, sem a barra "está compartilhando
 * sua tela" do navegador). O app manda cada quadro por um WebSocket local; aqui eles viram uma
 * trilha de vídeo normal. O áudio PCM vem por outro WebSocket e também segue na chamada.
 *
 * Formato do quadro: NV12 cru (o app reduz e converte na placa de vídeo; vira VideoFrame direto,
 * sem compressão no meio) quando esta página consegue montar o vídeo assim; senão, ou com o app
 * antigo, JPEG.
 */
import { desktopInvoke, isDesktopApp } from '../components/DesktopApp';
import { openScreenPicker, type CaptureSource } from '../components/ScreenPicker';
import { startNativeAudio, type NativeAudio } from './nativeAudio';
import { errorText, reportVoice } from './audit';
import type { NativeCaptureStats } from './outboundStats';

type Source = CaptureSource;
interface Started {
  url: string;
  width: number;
  height: number;
  audio_url?: string | null;
  audio_error?: string | null;
  /** app antigo não manda: JPEG */
  format?: 'nv12' | 'jpeg';
  gpu?: boolean;
}

export interface NativeScreen {
  track: MediaStreamTrack;
  audioTrack: MediaStreamTrack | null;
  stop: () => void;
  /** Números do caminho nativo para o diagnóstico (null até o app mandar o primeiro relatório). */
  stats?: () => NativeCaptureStats | null;
}

/** Relatório que o app manda uma vez por segundo, em texto, pelo mesmo WebSocket dos quadros. */
interface AppReport { type: 'stats'; captureMs: number; encodeMs: number; sentFps: number; dropped: number; width: number; height: number; format: string; gpu?: boolean }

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
  onAudioError: (why: string) => void,
): Promise<NativeScreen> {
  // Chrome/Edge (o app usa o motor do Edge): gerador de trilha; senão, um canvas.
  const Gen = (window as unknown as { MediaStreamTrackGenerator?: GeneratorCtor }).MediaStreamTrackGenerator;
  const canGenerate = !!Gen && typeof VideoFrame !== 'undefined';
  const started = await desktopInvoke<Started>('capture_start', {
    // raw: o app pode mandar NV12 cru (só dá para montar o vídeo assim com o gerador de trilha).
    args: { sourceId: source.id, maxWidth: opts.maxWidth, maxHeight: opts.maxHeight, fps: opts.fps, raw: canGenerate },
  });
  const nv12 = started.format === 'nv12' && canGenerate;
  const ws = new WebSocket(started.url);
  ws.binaryType = 'arraybuffer';

  let track: MediaStreamTrack;
  let draw: (bitmap: ImageBitmap) => Promise<void>;
  /** só no NV12: grava o quadro cru direto na trilha */
  let writeRaw: ((data: ArrayBuffer) => Promise<void>) | null = null;
  if (canGenerate) {
    const gen = new Gen!({ kind: 'video' });
    const writer = gen.writable.getWriter();
    track = gen;
    const write = async (frame: VideoFrame) => {
      try {
        await writer.write(frame);
      } finally {
        frame.close();
      }
    };
    draw = (bitmap) => write(new VideoFrame(bitmap, { timestamp: Math.round(performance.now() * 1000) }));
    if (nv12) {
      const size = started.width * started.height * 1.5;
      writeRaw = async (data) => {
        if (data.byteLength !== size) throw new Error(`quadro NV12 com ${data.byteLength} bytes`);
        await write(
          new VideoFrame(data, {
            format: 'NV12',
            codedWidth: started.width,
            codedHeight: started.height,
            timestamp: Math.round(performance.now() * 1000),
            // O app converte em BT.709 com faixa de vídeo (16–235).
            colorSpace: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false },
          }),
        );
      };
    }
  } else {
    const canvas = document.createElement('canvas');
    canvas.width = started.width;
    canvas.height = started.height;
    const ctx = canvas.getContext('2d')!;
    track = canvas.captureStream(opts.fps).getVideoTracks()[0]!;
    draw = async (bitmap) => ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  }

  let ended = false;
  let ready = false;
  let audio: NativeAudio | null = null;
  const finish = () => {
    if (ended) return;
    ended = true;
    audio?.stop();
    try {
      ws.close();
    } catch {
      // já fechado
    }
    void desktopInvoke('capture_stop').catch(() => {});
    track.stop();
  };

  // Diagnóstico: o relatório do app e o tempo que a página leva para virar cada quadro em vídeo.
  // A página soma os quadros entre dois relatórios do app (um por segundo) e fecha a média junto.
  let report: AppReport | null = null;
  let sumMs = 0;
  let frames = 0;
  let decodeMs = 0;
  let pageFps = 0;
  let windowStart = performance.now();
  const countFrame = (ms: number) => {
    sumMs += ms;
    frames += 1;
  };
  const onReport = (text: string) => {
    try {
      const r = JSON.parse(text) as AppReport;
      if (r?.type !== 'stats') return;
      report = r;
    } catch {
      return;
    }
    const now = performance.now();
    pageFps = Math.round((frames * 1000) / Math.max(1, now - windowStart));
    decodeMs = frames ? Math.round((sumMs / frames) * 10) / 10 : 0;
    sumMs = 0;
    frames = 0;
    windowStart = now;
  };
  const stats = (): NativeCaptureStats | null =>
    report
      ? {
          captureMs: report.captureMs,
          encodeMs: report.encodeMs,
          sentFps: report.sentFps,
          dropped: report.dropped,
          width: report.width,
          height: report.height,
          format: report.format,
          gpu: !!report.gpu,
          decodeMs,
          pageFps,
        }
      : null;

  // Decodifica um quadro por vez; se chegar outro enquanto isso, fica só o mais novo.
  let frameFailed = false;
  let busy = false;
  let pending: ArrayBuffer | null = null;
  const pump = async (data: ArrayBuffer) => {
    busy = true;
    try {
      const t0 = performance.now();
      if (writeRaw) {
        if (!ended) await writeRaw(data);
        countFrame(performance.now() - t0);
      } else {
        const bitmap = await createImageBitmap(new Blob([data], { type: 'image/jpeg' }));
        try {
          if (!ended) await draw(bitmap);
          countFrame(performance.now() - t0);
        } finally {
          bitmap.close();
        }
      }
    } catch (err) {
      console.warn('[tela] quadro', err);
      // Um aviso por transmissão: a falha costuma se repetir em todos os quadros.
      if (!ended && !frameFailed) reportVoice('screen_frame', err);
      frameFailed = true;
    }
    busy = false;
    if (pending && !ended) {
      const next = pending;
      pending = null;
      void pump(next);
    }
  };
  ws.onmessage = (e) => {
    if (typeof e.data === 'string') {
      onReport(e.data);
      return;
    }
    if (busy) pending = e.data as ArrayBuffer;
    else void pump(e.data as ArrayBuffer);
  };

  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => fail(), 8000);
      const fail = () => {
        window.clearTimeout(timeout);
        reject(new Error('Não foi possível ligar a captura da tela.'));
      };
      ws.onopen = () => { window.clearTimeout(timeout); resolve(); };
      ws.onerror = fail;
      ws.onclose = fail;
    });
  } catch (error) {
    finish();
    throw error;
  }
  ws.onerror = null;
  ws.onclose = () => {
    if (ended) return;
    finish();
    if (ready) onEnded();
  };
  if (started.audio_url) {
    try {
      audio = await startNativeAudio(started.audio_url, () => onAudioError('O áudio da tela parou no meio da transmissão.'));
      if (ended) audio.stop();
    } catch (error) {
      console.warn('[tela] áudio', error);
      if (!ended) onAudioError(errorText(error));
    }
  } else {
    console.warn('[tela] áudio indisponível', started.audio_error ?? 'Atualize o aplicativo desktop.');
    onAudioError(started.audio_error ?? 'O app não ofereceu o áudio da tela (versão antiga).');
  }
  if (ended) throw new Error('A captura foi encerrada durante a inicialização.');
  ready = true;
  return { track, audioTrack: audio?.track ?? null, stop: finish, stats };
}
