/**
 * Um player por servidor: a fila, o áudio tocando na chamada e o autoplay.
 *
 * O áudio: o ffmpeg lê o endereço que o yt-dlp achou e devolve PCM (48 kHz, estéreo); daqui sai em
 * quadros de 10 ms para o LiveKit, com o volume aplicado no caminho. O LiveKit segura pouco áudio
 * na fila, então pausar, pular e mudar o volume valem quase na hora. Pausar fecha o ffmpeg e
 * guarda o segundo; continuar abre de novo a partir dele (o mesmo caminho do "pular para").
 *
 * Cada vez que algo troca a música, `token` sobe: o que estava tocando percebe e para sozinho.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { AudioFrame } from '@livekit/rtc-node';
import { pickAutoplay, songKey } from './autoplay.js';
import { bold, code, formatDuration } from './format.js';
import { Queue } from './queue.js';
import type { Client } from './sdk/client.js';
import type { Settings } from './store.js';
import type { Sources, Stream, Track } from './sources.js';
import { CHANNELS, FRAME_SAMPLES, SAMPLE_RATE, VoiceConnection } from './voice.js';

export const DEFAULT_VOLUME = 100;
export const MAX_VOLUME = 200;
/** 100% do volume = este ganho: a música fica um pouco abaixo da voz de quem fala. */
const BASE_GAIN = 0.6;
const FRAME_BYTES = FRAME_SAMPLES * CHANNELS * 2;
/** Fila parada (nada tocando) por tanto tempo: sai da chamada. */
const IDLE_MS = 5 * 60_000;
/** Pausado por tanto tempo: sai da chamada. */
const PAUSED_MS = 30 * 60_000;
/** Sozinho na chamada por tanto tempo: sai. */
const ALONE_MS = 2 * 60_000;
const PLAYED_MAX = 500;
const ATTEMPTS = 3;
const RETRY_MS = 1_500;
/** Músicas seguidas que não tocaram: para a fila. */
const MAX_FAILURES = 3;
/** GROOVE_DEBUG=1: mostra no log quanto áudio está saindo. */
const DEBUG = !!process.env.GROOVE_DEBUG;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface PlayerDeps {
  client: Client;
  sources: Sources;
  settings: Settings;
  ffmpeg: string;
  /** o player acabou (saiu da chamada): quem guarda os players esquece este */
  onDestroy(serverId: string): void;
  /** algo mudou (música, pausa, fila, autoplay...): o painel da chamada atualiza */
  onChange?(serverId: string): void;
}

export class Player {
  readonly serverId: string;
  readonly queue = new Queue<Track>(500);
  /** quem votou para pular a música atual */
  readonly votes = new Set<string>();
  voice: VoiceConnection | null = null;
  /** canal de texto onde o Groove avisa o que está tocando */
  textChannelId: string;
  paused = false;
  /** próxima do autoplay, já escolhida (aparece na fila) */
  autoNext: Track | null = null;

  private readonly deps: PlayerDeps;
  private token = 0;
  private proc: ChildProcess | null = null;
  /** segundo da música em que o ffmpeg atual começou */
  private offset = 0;
  /** quadros (10 ms) entregues desde então */
  private frames = 0;
  private pausedAt = 0;
  /** músicas seguidas que não tocaram */
  private failures = 0;
  private readonly playedIds = new Set<string>();
  private readonly playedSongs = new Set<string>();
  private idleTimer?: ReturnType<typeof setTimeout>;
  private aloneTimer?: ReturnType<typeof setTimeout>;
  private destroyed = false;

  constructor(deps: PlayerDeps, serverId: string, textChannelId: string) {
    this.deps = deps;
    this.serverId = serverId;
    this.textChannelId = textChannelId;
  }

  get volume(): number {
    return this.deps.settings.get(this.serverId).volume ?? DEFAULT_VOLUME;
  }

  get autoplay(): boolean {
    return this.deps.settings.get(this.serverId).autoplay ?? true;
  }

  get channelId(): string | null {
    return this.voice?.channelId ?? null;
  }

  /** O som está saindo agora (tocando, não pausado, já com áudio). */
  get flowing(): boolean {
    return !!this.queue.current && !this.paused && this.frames > 0;
  }

  /** Segundo da música atual. */
  position(): number {
    if (this.paused) return this.pausedAt;
    const queued = this.voice?.source.queuedDuration ?? 0;
    return Math.max(0, this.offset + this.frames / 100 - queued / 1000);
  }

  // --- Chamada ------------------------------------------------------------------------

  async connect(channelId: string): Promise<void> {
    if (this.voice) {
      if (this.voice.channelId !== channelId) await this.voice.move(channelId);
      return;
    }
    const voice = new VoiceConnection(this.deps.client, this.serverId, channelId);
    // A cada entrada (e volta depois de cair) o painel da chamada recebe o estado.
    voice.on('joined', () => this.changed());
    await voice.connect();
    voice.on('closed', (reason) => void this.destroy(reason ? `📭 ${reason}` : null));
    this.voice = voice;
    this.startIdle();
  }

  /** Sai da chamada e esquece a fila. `message`: aviso no canal de texto. */
  async destroy(message: string | null = null): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;
    this.token++;
    this.killProc();
    clearTimeout(this.idleTimer);
    clearTimeout(this.aloneTimer);
    this.queue.reset();
    this.autoNext = null;
    const voice = this.voice;
    this.voice = null;
    await voice?.close(null, false);
    this.deps.onDestroy(this.serverId);
    if (message) this.say(message);
  }

  /** Quem está na chamada mudou: sozinho por um tempo, sai. */
  checkAlone(): void {
    const channelId = this.channelId;
    if (!channelId) return;
    const people = this.deps.client
      .voiceMembers(this.serverId, channelId)
      .filter((p) => p.userId !== this.deps.client.me.id && !this.deps.client.member(this.serverId, p.userId)?.bot);
    if (people.length > 0) {
      clearTimeout(this.aloneTimer);
      this.aloneTimer = undefined;
      return;
    }
    if (this.aloneTimer) return;
    this.aloneTimer = setTimeout(() => {
      const name = this.deps.client.channel(channelId)?.name ?? 'a chamada';
      void this.destroy(`👋 Saí de ${bold(name)} porque fiquei sozinho.`);
    }, ALONE_MS);
  }

  /** Quem está ouvindo (sem bots e sem quem está ensurdecido): para a votação de pular. */
  listeners(): string[] {
    const channelId = this.channelId;
    if (!channelId) return [];
    const ids = this.deps.client
      .voiceMembers(this.serverId, channelId)
      .filter((p) => !p.deafened && p.userId !== this.deps.client.me.id && !this.deps.client.member(this.serverId, p.userId)?.bot)
      .map((p) => p.userId);
    return [...new Set(ids)];
  }

  // --- Fila ---------------------------------------------------------------------------

  /**
   * Põe na fila e começa se nada estiver tocando. `top`: logo depois da atual; `skip`: toca já.
   * Devolve quantas entraram e se a primeira começou a tocar agora.
   */
  enqueue(tracks: Track[], opts: { top?: boolean; skip?: boolean } = {}): { added: number; startedNow: boolean } {
    const added = this.queue.add(tracks, opts.top || opts.skip);
    if (!added) return { added, startedNow: false };
    // A próxima do autoplay só vale com a fila vazia.
    this.autoNext = null;
    if (!this.queue.current) {
      this.queue.advance();
      void this.start(0);
      return { added, startedNow: true };
    }
    if (opts.skip) {
      this.skip();
      return { added, startedNow: true };
    }
    this.prefetch();
    return { added, startedNow: false };
  }

  /** Pula a atual. */
  skip(): void {
    if (!this.queue.current) return;
    this.paused = false;
    const next = this.queue.advance(true);
    if (next) {
      void this.start(0);
      return;
    }
    this.stopAudio();
    void this.afterLast(this.token);
  }

  /** Volta para a anterior. */
  back(): Track | null {
    const prev = this.queue.back();
    if (prev) void this.start(0);
    return prev;
  }

  skipTo(n: number): Track | null {
    const t = this.queue.skipTo(n);
    if (t) void this.start(0);
    return t;
  }

  pause(): boolean {
    if (!this.queue.current || this.paused || this.queue.current.live) return false;
    this.pausedAt = this.position();
    this.paused = true;
    this.stopAudio();
    this.startIdle(PAUSED_MS);
    this.changed();
    return true;
  }

  resume(): boolean {
    if (!this.paused || !this.queue.current) return false;
    void this.start(this.pausedAt, { quiet: true });
    return true;
  }

  /** Vai para o segundo `seconds` da atual. false: não dá (ao vivo ou fora da música). */
  seek(seconds: number): boolean {
    const cur = this.queue.current;
    if (!cur || cur.live) return false;
    const target = Math.max(0, cur.duration ? Math.min(seconds, cur.duration - 1) : seconds);
    if (this.paused) {
      this.pausedAt = target;
      this.changed();
    } else void this.start(target, { quiet: true });
    return true;
  }

  /** Para de tocar e esvazia a fila (continua na chamada). */
  stop(): void {
    this.queue.reset();
    this.autoNext = null;
    this.paused = false;
    this.stopAudio();
    this.startIdle();
    this.changed();
  }

  setVolume(volume: number): void {
    this.deps.settings.set(this.serverId, { volume });
    this.changed();
  }

  /** O autoplay mudou: escolhe a próxima agora (ou esquece a escolhida). */
  autoplayChanged(): void {
    if (!this.autoplay) this.autoNext = null;
    else this.prefetch();
  }

  // --- Tocar --------------------------------------------------------------------------

  private changed() {
    if (!this.destroyed) this.deps.onChange?.(this.serverId);
  }

  private stopAudio() {
    this.token++;
    this.killProc();
    this.voice?.source.clearQueue();
  }

  private killProc() {
    const proc = this.proc;
    this.proc = null;
    if (proc && proc.exitCode === null) proc.kill('SIGKILL');
  }

  private async start(seek: number, opts: { quiet?: boolean } = {}): Promise<void> {
    const token = ++this.token;
    this.killProc();
    this.voice?.source.clearQueue();
    const track = this.queue.current;
    if (!track || !this.voice || this.destroyed) return;
    this.paused = false;
    this.offset = seek;
    this.frames = 0;
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    if (seek === 0 && !opts.quiet) {
      this.votes.clear();
      this.remember(track);
      if (this.deps.settings.get(this.serverId).announce !== false) {
        this.say(`${track.auto ? '📻 **Autoplay** · ' : ''}🎶 **Tocando** ${code(track.title)} — agora!`);
      }
    }
    this.prefetch();
    this.changed();

    // Três tentativas: o endereço pode ainda não valer (403 logo depois de gerado), ter vencido ou
    // a conexão cair no meio. A última pede um endereço novo.
    let playedAny = false;
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      if (attempt > 0) {
        await sleep(RETRY_MS);
        if (token !== this.token) return;
      }
      let stream: Stream;
      try {
        stream = await this.deps.sources.stream(track, attempt === ATTEMPTS - 1);
      } catch (err) {
        if (token !== this.token) return;
        this.say(`❌ Pulei ${code(track.title)}: ${(err as Error).message}`);
        return this.afterTrack(token);
      }
      if (token !== this.token) return;
      if (stream.ready > Date.now()) await sleep(stream.ready - Date.now());
      if (token !== this.token) return;
      const ok = await this.pump(token, stream, this.offset);
      if (token !== this.token) return;
      if (this.frames > 0) playedAny = true;
      if (ok) break;
      // Recomeça de onde parou.
      this.offset += this.frames / 100;
      this.frames = 0;
    }
    if (!playedAny) {
      // Várias seguidas sem tocar (YouTube bloqueando, sem internet): para, em vez de emendar
      // falhas para sempre pelo autoplay.
      if (++this.failures >= MAX_FAILURES) {
        this.say(`❌ Não consegui tocar ${code(track.title)} nem as ${MAX_FAILURES - 1} anteriores. Parei a fila: tente de novo daqui a pouco.`);
        this.failures = 0;
        this.stop();
        return;
      }
      this.say(`❌ Não consegui tocar ${code(track.title)}. Indo para a próxima.`);
      return this.afterTrack(token);
    }
    this.failures = 0;
    if (token !== this.token) return;
    await this.voice?.source.waitForPlayout().catch(() => {});
    if (token !== this.token) return;
    return this.afterTrack(token);
  }

  /** Lê o ffmpeg e entrega ao LiveKit. true = a música acabou bem. */
  private pump(token: number, stream: Stream, seek: number): Promise<boolean> {
    const args = ['-hide_banner', '-loglevel', 'error', '-nostdin'];
    if (/^https?:/i.test(stream.url)) {
      args.push('-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_on_network_error', '1', '-reconnect_delay_max', '5');
      const headers = Object.entries(stream.headers)
        .map(([k, v]) => `${k}: ${v}\r\n`)
        .join('');
      if (headers) args.push('-headers', headers);
    }
    if (seek > 0) args.push('-ss', seek.toFixed(2));
    args.push('-i', stream.url, '-vn', '-ac', String(CHANNELS), '-ar', String(SAMPLE_RATE), '-f', 's16le', 'pipe:1');
    const proc = spawn(this.deps.ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    this.proc = proc;
    let stderr = '';
    proc.stderr.on('data', (d: Buffer) => {
      if (stderr.length < 4000) stderr += d.toString();
    });
    const exited = new Promise<number | null>((resolve) => {
      proc.on('close', (codeNum) => resolve(codeNum));
      proc.on('error', (err) => {
        stderr += err.message;
        resolve(-1);
      });
    });

    return (async () => {
      const source = this.voice?.source;
      if (!source) return false;
      let pending: Buffer = Buffer.alloc(0);
      try {
        outer: for await (const chunk of proc.stdout as AsyncIterable<Buffer>) {
          if (token !== this.token) break;
          pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
          let off = 0;
          while (pending.length - off >= FRAME_BYTES) {
            const frame = AudioFrame.create(SAMPLE_RATE, CHANNELS, FRAME_SAMPLES);
            const gain = (this.volume / 100) * BASE_GAIN;
            const data = frame.data;
            for (let i = 0; i < FRAME_SAMPLES * CHANNELS; i++) {
              const s = Math.round(pending.readInt16LE(off + i * 2) * gain);
              data[i] = s > 32767 ? 32767 : s < -32768 ? -32768 : s;
            }
            off += FRAME_BYTES;
            await source.captureFrame(frame);
            if (token !== this.token) break outer;
            this.frames++;
            // O som começou a sair: o painel começa a andar a barra daqui.
            if (this.frames === 1) this.changed();
            if (DEBUG && this.frames % 500 === 0) {
              let peak = 0;
              for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]!));
              console.log(`[groove] áudio: ${(this.offset + this.frames / 100).toFixed(1)}s · pico ${peak} · na fila ${source.queuedDuration} ms`);
            }
          }
          pending = pending.subarray(off);
        }
      } catch (err) {
        if (token === this.token) console.error(`[groove] áudio: ${(err as Error).message}`);
      }
      if (token !== this.token) {
        if (proc.exitCode === null) proc.kill('SIGKILL');
        return true;
      }
      const exitCode = await exited;
      if (exitCode !== 0 && stderr.trim()) console.error(`[groove] ffmpeg (${exitCode}): ${stderr.trim().split('\n').slice(-2).join(' | ')}`);
      return exitCode === 0 && this.frames > 0;
    })();
  }

  /** A música acabou (ou não deu para tocar): próxima, autoplay ou fim. */
  private async afterTrack(token: number): Promise<void> {
    if (token !== this.token || this.destroyed) return;
    const done = this.queue.current;
    const next = this.queue.advance(false);
    // Repetindo a mesma música: sem anunciar de novo a cada volta.
    if (next) return this.start(0, { quiet: next === done });
    return this.afterLast(token);
  }

  /** A fila acabou: autoplay continua no mesmo estilo; sem ele, espera e depois sai. */
  private async afterLast(token: number): Promise<void> {
    if (this.autoplay) {
      const pick = this.autoNext ?? (await this.pickAutoplay());
      if (token !== this.token || this.destroyed) return;
      if (pick && !this.queue.current && !this.queue.length) {
        this.autoNext = null;
        this.queue.add([pick]);
        this.queue.advance();
        return this.start(0);
      }
      if (!this.queue.current && !this.queue.length) this.say('📻 O autoplay não achou mais nada no mesmo estilo. Use `play` para continuar.');
    } else {
      this.say('📭 **A fila acabou.**');
    }
    this.startIdle();
    this.changed();
  }

  /** Adianta o que vem depois: o áudio da próxima e, com a fila vazia, a escolha do autoplay. */
  private prefetch(): void {
    const next = this.queue.upcoming[0];
    if (next) {
      void this.deps.sources.stream(next).catch(() => {});
      return;
    }
    if (!this.autoplay || this.queue.loop !== 'off' || !this.queue.current) return;
    const seed = this.queue.current;
    if (this.autoNext && this.autoNext.seed === seed.key) return;
    const token = this.token;
    void this.pickAutoplay().then((pick) => {
      // A fila pode ter mudado enquanto escolhia.
      if (!pick || this.destroyed || this.queue.current !== seed || this.queue.length || token !== this.token) return;
      this.autoNext = pick;
      this.changed();
      void this.deps.sources.stream(pick).catch(() => {});
    });
  }

  /** Escolhe uma música no mesmo estilo da última do YouTube que tocou. */
  private async pickAutoplay(): Promise<Track | null> {
    const recent = [this.queue.current, ...[...this.queue.previous].reverse()].find((t) => t?.videoId);
    if (!recent?.videoId) return null;
    try {
      const mix = await this.deps.sources.mix(recent.videoId);
      const choice = pickAutoplay(
        mix.filter((t) => t.videoId).map((t) => ({ videoId: t.videoId!, title: t.title, duration: t.duration })),
        this.playedIds,
        this.playedSongs,
      );
      const info = choice && mix.find((t) => t.videoId === choice.videoId);
      if (!info) return null;
      return {
        ...info,
        requester: { id: this.deps.client.me.id, name: 'Autoplay' },
        auto: true,
        seed: (this.queue.current ?? recent).key,
      };
    } catch (err) {
      console.error(`[groove] autoplay: ${(err as Error).message}`);
      return null;
    }
  }

  private remember(track: Track) {
    if (this.playedIds.size > PLAYED_MAX) this.playedIds.clear();
    if (this.playedSongs.size > PLAYED_MAX) this.playedSongs.clear();
    if (track.videoId) this.playedIds.add(track.videoId);
    const key = songKey(track.title);
    if (key) this.playedSongs.add(key);
  }

  private startIdle(ms = IDLE_MS) {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (this.queue.current && !this.paused) return;
      const minutes = Math.round(ms / 60_000);
      void this.destroy(`👋 Saí da chamada depois de ${minutes} minutos ${this.paused ? 'pausado' : 'sem tocar nada'}.`);
    }, ms);
  }

  say(content: string): void {
    this.deps.client.send(this.textChannelId, content).catch((err: Error) => console.error(`[groove] mensagem: ${err.message}`));
  }
}

/** Texto da música para listas: título, duração e quem pediu. */
export function describe(track: Track): string {
  return `${code(track.title, 60)} · \`${formatDuration(track.duration)}\` · ${track.auto ? '📻 autoplay' : `pedida por ${bold(track.requester.name, 32)}`}`;
}
