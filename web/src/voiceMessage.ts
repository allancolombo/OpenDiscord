/** Captura local. Nada é enviado antes de a pessoa ouvir e confirmar o envio. */
export const VOICE_MESSAGE_MAX_MS = 3 * 60_000;
export const VOICE_MESSAGE_MAX_BYTES = 5 * 1024 * 1024;
const FORMATS = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'];
export const canRecordVoice = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
export interface VoiceRecording {
  blob: Blob;
  mime: string;
  extension: string;
  duration: number;
}
export interface RecordingEvents {
  recording(): void;
  ready(result: VoiceRecording): void;
  error(message: string): void;
  tick(milliseconds: number): void;
}

export class VoiceMessageCapture {
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private bytes = 0;
  private cancelled = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private startedAt = 0;
  private elapsed = 0;
  private stopping = false;
  private requesting = false;
  private events: RecordingEvents;
  constructor(events: RecordingEvents) { this.events = events; }

  async start() {
    if (this.cancelled || this.requesting || this.recorder || this.stream) return;
    if (!canRecordVoice()) { this.events.error('Este navegador não permite gravar áudio. Use o app atualizado ou um navegador com acesso ao microfone.'); return; }
    try {
      this.requesting = true;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false });
      if (this.cancelled) { stream.getTracks().forEach(track => track.stop()); return; }
      this.stream = stream;
      const mimeType = FORMATS.find(type => MediaRecorder.isTypeSupported?.(type));
      const recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 64_000 });
      this.recorder = recorder;
      recorder.ondataavailable = event => {
        if (this.cancelled || !event.data.size) return;
        this.chunks.push(event.data);
        this.bytes += event.data.size;
        if (this.bytes > VOICE_MESSAGE_MAX_BYTES) this.fail('A gravação ficou grande demais. Grave uma mensagem mais curta.');
      };
      recorder.onerror = () => this.fail('Não foi possível gravar. Confira se o microfone está disponível e tente novamente.');
      recorder.onstop = () => {
        this.release();
        if (this.cancelled) return;
        const mime = (recorder.mimeType || this.chunks[0]?.type || 'audio/webm').split(';')[0]!;
        const blob = new Blob(this.chunks, { type: mime });
        this.chunks = [];
        if (!blob.size) { this.fail('Nenhum áudio foi gravado. Tente novamente.'); return; }
        this.events.ready({ blob, mime, extension: mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm', duration: this.elapsed });
      };
      for (const track of stream.getAudioTracks()) track.addEventListener('ended', () => this.stop(), { once: true });
      this.startedAt = performance.now();
      recorder.start(1000);
      this.events.recording();
      this.timer = setInterval(() => {
        this.elapsed = Math.max(0, performance.now() - this.startedAt);
        this.events.tick(Math.min(this.elapsed, VOICE_MESSAGE_MAX_MS));
        if (this.elapsed >= VOICE_MESSAGE_MAX_MS) this.stop();
      }, 250);
    } catch (error) {
      if (this.cancelled) return;
      const name = error instanceof Error ? error.name : '';
      this.fail(name === 'NotAllowedError' || name === 'SecurityError'
        ? 'O microfone não foi autorizado. Permita o acesso para gravar sua mensagem.'
        : name === 'NotFoundError' ? 'Nenhum microfone foi encontrado.' : 'Não foi possível abrir o microfone. Confira se ele está disponível.');
    }
  }

  stop() {
    if (this.cancelled || this.stopping || !this.recorder || this.recorder.state === 'inactive') return;
    this.stopping = true;
    this.elapsed = Math.max(0, performance.now() - this.startedAt);
    this.clearTimer();
    try { this.recorder.stop(); } catch { this.fail('Não foi possível finalizar a gravação. Tente novamente.'); }
    // O último bloco é entregue pelo gravador; o microfone pode ser liberado imediatamente.
    this.release();
  }
  cancel() {
    if (this.cancelled) return;
    this.cancelled = true;
    try { if (this.recorder?.state !== 'inactive') this.recorder?.stop(); } catch { /* já encerrado */ }
    this.chunks = [];
    this.release();
  }
  private clearTimer() { if (this.timer !== null) clearInterval(this.timer); this.timer = null; }
  private release() {
    this.clearTimer();
    const stream = this.stream; this.stream = null;
    stream?.getTracks().forEach(track => track.stop());
  }
  private fail(message: string) { this.cancel(); this.events.error(message); }
}
