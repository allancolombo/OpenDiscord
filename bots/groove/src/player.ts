/**
 * Um player por servidor: a fila, o que está tocando e o autoplay.
 *
 * Dois jeitos de tocar (GROOVE_AUDIO):
 * - "app" (padrão): o Groove não manda áudio. Ele só diz qual vídeo do YouTube toca e em que
 *   segundo; o app de cada pessoa que aceitou ouvir toca no próprio player do YouTube, pela internet
 *   dela, e se acerta por esse relógio. A música acaba pelo relógio (ou quando um player avisa, se a
 *   duração não era conhecida). Não depende do IP do servidor, que o YouTube bloqueia. Com
 *   transição (`crossfade`), a próxima começa alguns segundos antes do fim da atual e o app de quem
 *   ouve emenda as duas, uma abaixando e a outra subindo.
 * - "servidor": o áudio sai do próprio Groove pela chamada (abaixo).
 *
 * O áudio no modo servidor: o ffmpeg lê o endereço que o yt-dlp achou e devolve PCM (48 kHz, estéreo); daqui sai em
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
import { moodCard } from './moods.js';
import type { Card } from './sdk/types.js';
import type { Settings } from './store.js';
import type { Sources, Stream, Track, TrackInfo } from './sources.js';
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
/** Modo app: folga depois do fim da música pelo relógio (o player de cada um termina antes de trocar). */
const END_GRACE_MS = 1_500;
/** Modo app: um player avisou que acabou, mas o relógio ainda está longe do fim: ignora. */
const END_EARLY_S = 5;
/** Autoplay: quantas sugestões tenta até achar uma que toque fora do YouTube. */
const AUTOPLAY_TRIES = 4;
/** Modo app: transição padrão entre uma música e a próxima (segundos); 0 = troca direta. */
export const DEFAULT_CROSSFADE = 6;
export const MAX_CROSSFADE = 12;
/** Música mais curta que isso não ganha transição (cortaria muito dela). */
const CROSSFADE_MIN_TRACK_S = 30;
/** GROOVE_DEBUG=1: mostra no log quanto áudio está saindo. */
const DEBUG = !!process.env.GROOVE_DEBUG;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** "app": cada pessoa toca no próprio app; "servidor": o áudio sai do Groove pela chamada. */
export type AudioMode = 'app' | 'servidor';

export interface PlayerDeps {
  client: Client;
  audio: AudioMode;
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
  /** modo app: quem aceitou ouvir (quem pede música entra sozinho) */
  readonly audience = new Set<string>();
  /**
   * Modo app: a atual entrou por cima do fim da anterior (`from`), numa transição de `seconds`.
   * O app de quem ouve deixa a anterior terminar, abaixando, enquanto esta sobe.
   */
  fade: { from: string; seconds: number } | null = null;

  private readonly deps: PlayerDeps;
  private token = 0;
  private proc: ChildProcess | null = null;
  /** segundo da música em que o ffmpeg atual começou */
  private offset = 0;
  /** quadros (10 ms) entregues desde então */
  private frames = 0;
  private pausedAt = 0;
  /** modo app: quando (Date.now) a música estava no segundo `offset` */
  private clockAt = 0;
  private endTimer?: ReturnType<typeof setTimeout>;
  /** modo app: vídeos que não tocam fora do YouTube */
  private readonly brokenIds = new Set<string>();
  /** modo app: música sendo trocada por outra versão (vários players avisam ao mesmo tempo) */
  private fixing: string | null = null;
  /** modo app: música que o player de alguém já confirmou que toca (chave) */
  private confirmed: string | null = null;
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

  /** Segundos de transição no fim de cada música (só no modo app); 0 = troca direta. */
  get crossfade(): number {
    if (!this.app) return 0;
    const s = this.deps.settings.get(this.serverId).crossfade;
    return s ?? DEFAULT_CROSSFADE;
  }

  get channelId(): string | null {
    return this.voice?.channelId ?? null;
  }

  /** Cada pessoa toca no próprio app (o Groove só manda o relógio). */
  get app(): boolean {
    return this.deps.audio === 'app';
  }

  /** O som está saindo agora (tocando, não pausado, já com áudio; no modo app, já começou). */
  get flowing(): boolean {
    if (!this.queue.current || this.paused) return false;
    return this.app ? this.clockAt > 0 : this.frames > 0;
  }

  /** Segundo da música atual. */
  position(): number {
    if (this.paused) return this.pausedAt;
    if (this.app) {
      if (!this.clockAt) return this.offset;
      const t = this.offset + (Date.now() - this.clockAt) / 1000;
      const d = this.queue.current?.duration;
      return Math.max(0, d ? Math.min(t, d) : t);
    }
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
    clearTimeout(this.endTimer);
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
    const members = this.deps.client.voiceMembers(this.serverId, channelId);
    // Quem saiu da chamada para de ouvir (voltando, aceita de novo).
    const here = new Set(members.map((p) => p.userId));
    for (const id of this.audience) if (!here.has(id)) this.audience.delete(id);
    const people = members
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

  /**
   * Quem está ouvindo (sem bots e sem quem está ensurdecido): para a votação de pular. No modo app,
   * só quem aceitou ouvir.
   */
  listeners(): string[] {
    const channelId = this.channelId;
    if (!channelId) return [];
    const ids = this.deps.client
      .voiceMembers(this.serverId, channelId)
      .filter((p) => !p.deafened && p.userId !== this.deps.client.me.id && !this.deps.client.member(this.serverId, p.userId)?.bot)
      .map((p) => p.userId)
      .filter((id) => !this.app || this.audience.has(id));
    return [...new Set(ids)];
  }

  /** Modo app: quem aceitou ouvir e está na chamada (para o fone no quadro de cada um). */
  audienceHere(): string[] {
    const channelId = this.channelId;
    if (!this.app || !channelId) return [];
    const here = new Set(this.deps.client.voiceMembers(this.serverId, channelId).map((p) => p.userId));
    return [...this.audience].filter((id) => here.has(id));
  }

  /** Modo app: alguém aceitou ouvir (ou parou). false: neste modo todos ouvem pela chamada. */
  listen(userId: string, on: boolean): boolean {
    if (!this.app) return false;
    const before = this.audience.has(userId);
    if (on) this.audience.add(userId);
    else this.audience.delete(userId);
    if (before !== on) this.changed();
    return true;
  }

  /** Modo app: um player contou quanto a música dura (o oEmbed não diz): agora dá para saber o fim. */
  learnDuration(key: string, seconds: number): void {
    const cur = this.queue.current;
    if (!this.app || !cur || cur.key !== key || cur.live) return;
    // Abriu num player: a música toca. Zera a conta de músicas seguidas que não tocaram.
    this.failures = 0;
    this.confirmed = key;
    if (cur.duration != null || !(seconds > 0)) return;
    cur.duration = Math.round(seconds);
    this.scheduleEnd();
    this.changed();
  }

  /** Modo app: um player chegou ao fim. Vale se o relógio também está no fim (ou não sabe a duração). */
  trackEnded(key: string): void {
    const cur = this.queue.current;
    if (!this.app || !cur || cur.key !== key || this.paused || cur.live) return;
    if (cur.duration && this.position() < cur.duration - END_EARLY_S) return;
    void this.afterTrack(this.token);
  }

  /**
   * Modo app: um player não conseguiu tocar (o dono não deixa tocar fora do YouTube, removido...).
   * Se o player de outra pessoa já tocou esta música, o problema é só daquele player: não troca.
   */
  trackBroken(key: string): void {
    const cur = this.queue.current;
    if (!this.app || !cur || cur.key !== key || this.fixing === key || this.confirmed === key) return;
    void this.replaceBroken(this.token, cur);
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
    // Pausou no meio da transição: a anterior para de vez.
    this.fade = null;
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
    this.fade = null;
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

  /** A transição mudou: a música atual já acaba do jeito novo. */
  crossfadeChanged(): void {
    this.scheduleEnd();
    this.changed();
  }

  // --- Tocar --------------------------------------------------------------------------

  private changed() {
    if (!this.destroyed) this.deps.onChange?.(this.serverId);
  }

  private stopAudio() {
    this.token++;
    this.killProc();
    clearTimeout(this.endTimer);
    this.voice?.source.clearQueue();
  }

  private killProc() {
    const proc = this.proc;
    this.proc = null;
    if (proc && proc.exitCode === null) proc.kill('SIGKILL');
  }

  /** `fade`: a música entra por cima do fim da anterior (transição); sem ele, a anterior para na hora. */
  private async start(seek: number, opts: { quiet?: boolean; fade?: { from: string; seconds: number } } = {}): Promise<void> {
    const token = ++this.token;
    this.killProc();
    clearTimeout(this.endTimer);
    this.voice?.source.clearQueue();
    const track = this.queue.current;
    this.fade = track && opts.fade && opts.fade.from !== track.key ? opts.fade : null;
    if (!track || !this.voice || this.destroyed) return;
    this.paused = false;
    this.offset = seek;
    this.frames = 0;
    this.clockAt = this.app ? Date.now() : 0;
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    if (seek === 0 && !opts.quiet) {
      this.votes.clear();
      this.remember(track);
      if (this.deps.settings.get(this.serverId).announce !== false) {
        this.say(`${track.auto ? '📻 **Autoplay** · ' : ''}🎶 **Tocando** ${code(track.title)} — agora!`, {
          ...trackCard(track),
          ...(track.auto ? { anime: 'groove-amor' as const } : {}),
          playing: true,
          footer: track.auto ? '📻 Autoplay: no mesmo estilo da anterior' : `Pedida por ${track.requester.name}`,
        });
      }
    }
    this.prefetch();
    this.changed();

    if (this.app) {
      // Ninguém baixa nada: os players de cada um tocam e o relógio diz quando acaba.
      this.scheduleEnd();
      void this.verify(token, track);
      return;
    }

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

  /**
   * Modo app: a música acaba pelo relógio (cada player só acompanha). Com transição, a próxima
   * começa `crossfade` segundos antes do fim, por cima dela.
   */
  private scheduleEnd() {
    clearTimeout(this.endTimer);
    const cur = this.queue.current;
    if (!this.app || !cur || this.paused || cur.live || !cur.duration) return;
    const token = this.token;
    const left = cur.duration - this.position();
    const fade = cur.duration >= CROSSFADE_MIN_TRACK_S ? Math.min(this.crossfade, MAX_CROSSFADE) : 0;
    if (fade > 0 && left > fade) {
      this.endTimer = setTimeout(() => this.crossfadeNow(token), (left - fade) * 1000);
      return;
    }
    this.endTimer = setTimeout(() => void this.afterTrack(token), Math.max(0, left * 1000) + END_GRACE_MS);
  }

  /**
   * Modo app: faltam poucos segundos. Se já se sabe qual vem depois, ela começa agora e o app de quem
   * ouve emenda as duas (a que acaba abaixa, a nova sobe). Sem próxima, a atual só termina.
   */
  private crossfadeNow(token: number) {
    const cur = this.queue.current;
    if (token !== this.token || this.destroyed || !cur?.duration) return;
    const left = Math.max(0, cur.duration - this.position());
    if (!this.hasNext()) {
      this.endTimer = setTimeout(() => void this.afterTrack(token), left * 1000 + END_GRACE_MS);
      return;
    }
    void this.afterTrack(token, { from: cur.key, seconds: Math.max(1, Math.round(left * 10) / 10) });
  }

  /** Já se sabe qual música vem depois desta (e é outra: repetindo a mesma, ela só recomeça). */
  private hasNext(): boolean {
    if (this.queue.loop === 'track') return false;
    if (this.queue.length) return true;
    return this.queue.loop === 'off' && this.autoplay && !!this.autoNext;
  }

  /** Modo app: confere (oEmbed) se a música toca fora do YouTube antes de alguém tentar. */
  private async verify(token: number, track: Track): Promise<void> {
    if (!track.videoId) return;
    const ok = await this.deps.sources.embeddable(track.videoId);
    if (ok !== false || token !== this.token || this.queue.current !== track || this.fixing === track.key) return;
    await this.replaceBroken(token, track);
  }

  /** Modo app: a música não toca fora do YouTube. Procura outra versão; sem nenhuma, pula. */
  private async replaceBroken(token: number, track: Track): Promise<void> {
    this.fixing = track.key;
    if (track.videoId) this.brokenIds.add(track.videoId);
    let alt: TrackInfo | null = null;
    try {
      alt = await this.deps.sources.alternative(track.title, new Set(this.brokenIds));
    } catch (err) {
      console.error(`[groove] outra versão: ${(err as Error).message}`);
    }
    if (this.fixing === track.key) this.fixing = null;
    if (token !== this.token || this.queue.current !== track || this.destroyed) return;
    // Várias seguidas sem nenhum player tocar (por exemplo, o YouTube recusando o player de quem abriu
    // o app por um número de IP): para, em vez de trocar de música para sempre.
    if (++this.failures >= MAX_FAILURES) {
      this.say(
        `❌ **Nenhum player tocou** ${code(track.title)} nem as ${MAX_FAILURES - 1} anteriores. Parei a fila. ` +
          'Se nenhuma música toca para você, abra o Concord pelo endereço com nome: o YouTube costuma recusar o player em página aberta por número de IP.',
      );
      this.failures = 0;
      this.stop();
      return;
    }
    if (alt) {
      const next: Track = { ...alt, requester: track.requester, auto: track.auto, seed: track.seed };
      this.queue.current = next;
      this.remember(next);
      this.say(`⚠️ ${code(track.title)} não toca fora do YouTube. Tocando outra versão: ${code(next.title)}`);
      // Trocou no meio da transição: a anterior continua saindo, no tempo que ainda falta para ela acabar.
      const left = this.fade ? this.fade.seconds - this.position() : 0;
      const fade = this.fade && left >= 1 ? { from: this.fade.from, seconds: Math.round(left * 10) / 10 } : undefined;
      void this.start(0, { quiet: true, fade });
      return;
    }
    this.say(`❌ Pulei ${code(track.title)}: o dono não deixa tocar fora do YouTube e não achei outra versão.`);
    void this.afterTrack(token);
  }

  /** A música acabou (ou não deu para tocar): próxima, autoplay ou fim. `fade`: emenda com transição. */
  private async afterTrack(token: number, fade?: { from: string; seconds: number }): Promise<void> {
    if (token !== this.token || this.destroyed) return;
    const done = this.queue.current;
    const next = this.queue.advance(false);
    // Repetindo a mesma música: sem anunciar de novo a cada volta.
    if (next) return this.start(0, { quiet: next === done, fade });
    return this.afterLast(token, fade);
  }

  /** A fila acabou: autoplay continua no mesmo estilo; sem ele, espera e depois sai. */
  private async afterLast(token: number, fade?: { from: string; seconds: number }): Promise<void> {
    if (this.autoplay) {
      const pick = this.autoNext ?? (await this.pickAutoplay());
      if (token !== this.token || this.destroyed) return;
      if (pick && !this.queue.current && !this.queue.length) {
        this.autoNext = null;
        this.queue.add([pick]);
        this.queue.advance();
        return this.start(0, { fade });
      }
      if (!this.queue.current && !this.queue.length) this.say('📻 O autoplay não achou mais nada no mesmo estilo. Use `play` para continuar.');
    } else {
      this.say('📭 **A fila acabou.**');
    }
    this.startIdle();
    this.changed();
  }

  /**
   * Adianta o que vem depois: o áudio da próxima (no modo app, se ela toca fora do YouTube) e, com a
   * fila vazia, a escolha do autoplay.
   */
  private prefetch(): void {
    const next = this.queue.upcoming[0];
    if (next) {
      if (!this.app) void this.deps.sources.stream(next).catch(() => {});
      else if (next.videoId) void this.deps.sources.embeddable(next.videoId);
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
      if (!this.app) void this.deps.sources.stream(pick).catch(() => {});
    });
  }

  /** Escolhe uma música no mesmo estilo da última do YouTube que tocou. */
  private async pickAutoplay(): Promise<Track | null> {
    const recent = [this.queue.current, ...[...this.queue.previous].reverse()].find((t) => t?.videoId);
    if (!recent?.videoId) return null;
    try {
      const mix = await this.deps.sources.mix(recent.videoId);
      const candidates = mix.filter((t) => t.videoId).map((t) => ({ videoId: t.videoId!, title: t.title, duration: t.duration }));
      // Modo app: a sugestão precisa tocar fora do YouTube; tenta as próximas até achar uma.
      const skip = new Set([...this.playedIds, ...this.brokenIds]);
      for (let i = 0; i < AUTOPLAY_TRIES; i++) {
        const choice = pickAutoplay(candidates, skip, this.playedSongs);
        const info = choice && mix.find((t) => t.videoId === choice.videoId);
        if (!info) return null;
        if (this.app && (await this.deps.sources.embeddable(info.videoId!)) === false) {
          skip.add(info.videoId!);
          continue;
        }
        return {
          ...info,
          requester: { id: this.deps.client.me.id, name: 'Autoplay' },
          auto: true,
          seed: (this.queue.current ?? recent).key,
        };
      }
      return null;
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

  say(content: string, card?: Card): void {
    this.deps.client.send(this.textChannelId, content, { card: card ?? moodCard(content) }).catch((err: Error) => console.error(`[groove] mensagem: ${err.message}`));
  }
}

/** O começo do cartão de uma música: capa, título, canal e duração. */
export function trackCard(track: TrackInfo): Card {
  return {
    anime: 'groove-toca',
    title: track.title.slice(0, 200).trim() || 'Música',
    ...(track.uploader?.trim() ? { subtitle: track.uploader.replace(/ - Topic$/, '').slice(0, 200).trim() } : {}),
    ...(track.videoId ? { video: track.videoId } : { icon: '🎵' }),
    badge: track.live ? 'AO VIVO' : formatDuration(track.duration),
  };
}

/** Texto da música para listas: título, duração e quem pediu. */
export function describe(track: Track): string {
  return `${code(track.title, 60)} · \`${formatDuration(track.duration)}\` · ${track.auto ? '📻 autoplay' : `pedida por ${bold(track.requester.name, 32)}`}`;
}
