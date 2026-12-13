/** Ponte do APK Android. O host só aceita mensagens da página principal de origens autorizadas. */
interface MobileBridge { postMessage(message: string): void; onmessage: ((event: { data: string }) => void) | null }
export interface AudioRoute { id: string; label: string; selected: boolean }
type Reply = { id?: string; event?: string; ok?: boolean; error?: string; payload?: unknown };
const bridge = () => (window as unknown as { ConcordMobile?: MobileBridge }).ConcordMobile;
export const hasAndroidMedia = () => typeof window !== 'undefined' && !!bridge()?.postMessage;
export const canShareScreen = () => hasAndroidMedia() || !!(window as unknown as { __CONCORD_DESKTOP__?: boolean }).__CONCORD_DESKTOP__ || !!navigator.mediaDevices?.getDisplayMedia;
export const screenShareHint = () => canShareScreen() ? 'Compartilhar a tela' : 'Transmissão de tela requer o app Android atualizado ou um navegador compatível';

let sequence = 0;
const pending = new Map<string, { resolve(value: unknown): void; reject(error: Error): void; timer: number }>();
let listening: MobileBridge | undefined;
function listen(app: MobileBridge) {
  if (listening === app) return;
  listening = app;
  app.onmessage = (event) => {
    let message: Reply;
    try { message = JSON.parse(event.data); } catch { return; }
    if (message.event) {
      window.dispatchEvent(new CustomEvent(`concord:${message.event}`, { detail: message.payload }));
      return;
    }
    const call = message.id ? pending.get(message.id) : undefined;
    if (!call) return;
    pending.delete(message.id!);
    window.clearTimeout(call.timer);
    if (message.ok) call.resolve(message.payload);
    else call.reject(new Error(message.error ?? 'O Android não conseguiu concluir a operação.'));
  };
}
export function androidRequest<T>(type: string, payload: object = {}, timeout = 10_000): Promise<T> {
  const app = bridge();
  if (!app) return Promise.reject(new Error('Atualize o app Android para usar este recurso.'));
  listen(app);
  const id = `mobile-${++sequence}`;
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      pending.delete(id);
      reject(new Error('O Android não respondeu. Tente novamente.'));
    }, timeout);
    pending.set(id, { resolve: value => resolve(value as T), reject, timer });
    try { app.postMessage(JSON.stringify({ id, type, ...payload })); }
    catch { window.clearTimeout(timer); pending.delete(id); reject(new Error('Não foi possível falar com o app Android.')); }
  });
}

let activeStop: (() => void) | null = null;
export function stopAndroidScreen() { activeStop?.(); }

/** MediaProjection entrega JPEGs locais, convertidos em uma trilha normal para LiveKit/P2P. */
export async function startAndroidScreen(onEnded: () => void): Promise<{ track: MediaStreamTrack; audioTrack: null; stop(): void }> {
  if (activeStop) throw new Error('Já existe uma solicitação de transmissão em andamento.');
  const session = `screen-${Date.now()}-${++sequence}`;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx || !canvas.captureStream) throw new Error('A WebView não suporta captura de vídeo. Atualize o Android System WebView.');
  let stopped = false;
  let stream: MediaStream | null = null;
  let busy = false;
  let latest: { jpeg: string; width: number; height: number } | null = null;
  let firstFrame: (() => void) | null = null;
  let rejectFrame: ((error: Error) => void) | null = null;
  let frameTimer: number | undefined;
  const ready = new Promise<void>((resolve, reject) => { firstFrame = resolve; rejectFrame = reject; });
  // Evita rejeição não observada enquanto o diálogo do Android está aberto.
  void ready.catch(() => {});
  const stop = () => {
    if (stopped) return;
    stopped = true;
    window.clearTimeout(frameTimer);
    window.removeEventListener('concord:screen-frame', onFrame);
    window.removeEventListener('concord:screen-ended', onStop);
    window.removeEventListener('pagehide', stop);
    latest = null;
    stream?.getTracks().forEach(track => track.stop());
    if (activeStop === stop) activeStop = null;
    rejectFrame?.(new Error('Transmissão cancelada.'));
    void androidRequest('screen:stop', { session }).catch(() => {});
  };
  const onStop = (event: Event) => {
    const detail = (event as CustomEvent).detail;
    if (detail?.session !== session) return;
    stop();
    onEnded();
  };
  const draw = async (frame: { jpeg: string; width: number; height: number }) => {
    busy = true;
    try {
      const bytes = Uint8Array.from(atob(frame.jpeg), c => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
      try {
        if (!stopped) {
          if (canvas.width !== frame.width || canvas.height !== frame.height) { canvas.width = frame.width; canvas.height = frame.height; }
          ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
          firstFrame?.(); firstFrame = null;
        }
      } finally { bitmap.close(); }
    } catch { /* um quadro perdido não interrompe a transmissão */ }
    finally {
      busy = false;
      if (latest && !stopped) { const next = latest; latest = null; void draw(next); }
    }
  };
  const onFrame = (event: Event) => {
    const detail = (event as CustomEvent).detail;
    if (stopped || detail?.session !== session || typeof detail.jpeg !== 'string' || detail.jpeg.length > 2_000_000 ||
        !Number.isInteger(detail.width) || !Number.isInteger(detail.height) || detail.width < 1 || detail.height < 1 || detail.width > 1280 || detail.height > 1280) return;
    if (busy) latest = detail; else void draw(detail);
  };
  activeStop = stop;
  window.addEventListener('concord:screen-frame', onFrame);
  window.addEventListener('concord:screen-ended', onStop);
  window.addEventListener('pagehide', stop);
  try {
    await androidRequest('screen:start', { session }, 120_000);
    if (stopped) throw new Error('Transmissão cancelada.');
    frameTimer = window.setTimeout(() => rejectFrame?.(new Error('Nenhum quadro recebido do Android. Tente novamente.')), 10_000);
    await ready;
    window.clearTimeout(frameTimer);
    stream = canvas.captureStream(15);
    const track = stream.getVideoTracks()[0];
    if (!track) throw new Error('A WebView não criou a trilha da tela.');
    track.addEventListener('ended', () => { stop(); onEnded(); }, { once: true });
    return { track, audioTrack: null, stop };
  } catch (error) { stop(); throw error; }
}
