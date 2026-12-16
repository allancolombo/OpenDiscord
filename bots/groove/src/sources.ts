/**
 * De onde vem a música: o yt-dlp busca no YouTube, abre links (YouTube, SoundCloud), lista
 * playlists e o "Mix" de uma música (autoplay) e descobre o endereço do áudio que o ffmpeg toca.
 *
 * O yt-dlp roda como programa à parte, com os argumentos numa lista (nunca por um shell): o que a
 * pessoa digitou não vira comando. Buscas vão sempre como `ytsearchN:texto` e links depois de `--`.
 */
import { spawn } from 'node:child_process';
import { spotifyQuery, watchUrl } from './links.js';

export interface TrackInfo {
  /** chave única na fila ("yt:<id>" ou o endereço) */
  key: string;
  /** id do vídeo no YouTube (null em outros sites) */
  videoId: string | null;
  /** página da música */
  url: string;
  title: string;
  /** segundos (null = ao vivo / desconhecida) */
  duration: number | null;
  uploader: string | null;
  live: boolean;
}

export interface Track extends TrackInfo {
  requester: { id: string; name: string };
  /** veio do autoplay */
  auto?: boolean;
  /** autoplay: a música (chave) de onde saiu a sugestão */
  seed?: string;
}

/** Endereço do áudio para o ffmpeg (expira: o do YouTube vale algumas horas). */
export interface Stream {
  url: string;
  headers: Record<string, string>;
  expires: number;
  /** a partir de quando o endereço funciona (o do YouTube recusa com 403 nos primeiros ~2 s) */
  ready: number;
}

/** Quanto um endereço novo do YouTube demora para começar a funcionar. */
const FRESH_URL_MS = 2_200;

export interface SourcesOptions {
  /** caminho do yt-dlp (padrão: "yt-dlp" no PATH) */
  ytdlp: string;
  /** arquivo de cookies (formato Netscape) para quando o YouTube pede login */
  cookies?: string;
  /** argumentos extras para o yt-dlp (ex.: proxy, extractor-args) */
  extraArgs?: string[];
  /** runtime de JavaScript que o yt-dlp usa no YouTube (padrão: node) */
  jsRuntime?: string;
}

export class SourceError extends Error {}

interface YtEntry {
  id?: string;
  title?: string;
  duration?: number | null;
  uploader?: string | null;
  channel?: string | null;
  url?: string;
  webpage_url?: string;
  live_status?: string | null;
  is_live?: boolean | null;
  extractor_key?: string;
  ie_key?: string;
  http_headers?: Record<string, string>;
  entries?: YtEntry[];
}

const STREAM_TTL_MS = 30 * 60_000;
const STREAM_CACHE_MAX = 200;
const EMBED_CACHE_MAX = 2000;
const RUN_TIMEOUT_MS = 45_000;

export class Sources {
  private readonly opts: SourcesOptions;
  private readonly streams = new Map<string, Stream>();
  /** id do vídeo -> pode tocar no player incorporado (oEmbed) */
  private readonly embeds = new Map<string, boolean>();
  /** mesma música sendo resolvida por dois caminhos (tocar + adiantar a próxima): uma vez só */
  private readonly pending = new Map<string, Promise<Stream>>();

  constructor(opts: SourcesOptions) {
    this.opts = opts;
  }

  /** Busca no YouTube (rápido: só a lista, sem abrir cada vídeo). */
  async search(query: string, n = 5): Promise<TrackInfo[]> {
    const data = await this.run(['--flat-playlist', '-J', '--', `ytsearch${n}:${query}`]);
    return (data.entries ?? []).map(fromFlat).filter((t): t is TrackInfo => !!t);
  }

  /**
   * Abre uma música e já pega o endereço do áudio (uma chamada só: é o caminho mais rápido até o
   * primeiro som). `target`: link de vídeo/SoundCloud ou um texto para buscar no YouTube.
   */
  async open(target: { url: string } | { query: string }): Promise<TrackInfo> {
    const arg = 'url' in target ? target.url : `ytsearch1:${target.query}`;
    const data = await this.run(['-J', '--no-playlist', '-f', 'bestaudio/best', '--', arg]);
    const entry = data.entries ? data.entries[0] : data;
    if (!entry) throw new SourceError('Não encontrei nada com essa busca.');
    const info = fromFull(entry);
    if (entry.url) this.remember(info.key, entry);
    return info;
  }

  /** Playlist do YouTube ou do SoundCloud (até `limit` músicas). */
  async playlist(url: string, limit = 100): Promise<{ title: string; tracks: TrackInfo[] }> {
    const data = await this.run(['--flat-playlist', '-J', '--playlist-items', `1:${limit}`, '--', url]);
    const tracks = (data.entries ?? []).map(fromFlat).filter((t): t is TrackInfo => !!t);
    return { title: data.title ?? 'playlist', tracks };
  }

  /** "Mix" do YouTube a partir de uma música: sugestões no mesmo estilo (autoplay). */
  async mix(videoId: string, limit = 25): Promise<TrackInfo[]> {
    const url = `${watchUrl(videoId)}&list=RD${videoId}`;
    const data = await this.run(['--flat-playlist', '-J', '--playlist-items', `1:${limit}`, '--', url]);
    return (data.entries ?? []).map(fromFlat).filter((t): t is TrackInfo => !!t && t.videoId !== videoId);
  }

  /** Endereço do áudio (guardado por um tempo: adiantar a próxima deixa a troca sem espera). */
  async stream(track: TrackInfo, fresh = false): Promise<Stream> {
    const cached = this.streams.get(track.key);
    if (!fresh && cached && cached.expires - Date.now() > 10 * 60_000) return cached;
    const running = this.pending.get(track.key);
    if (running) return running;
    const job = this.run(['-J', '--no-playlist', '-f', 'bestaudio/best', '--', track.url])
      .then((data) => {
        if (!data.url) throw new SourceError('Não achei o áudio dessa música.');
        return this.remember(track.key, data);
      })
      .finally(() => this.pending.delete(track.key));
    this.pending.set(track.key, job);
    return job;
  }

  /**
   * Um vídeo do YouTube pelo id, sem abrir o vídeo (modo "app": quem toca é o player de cada
   * pessoa). Usa o oEmbed, a mesma consulta que os sites fazem para incorporar um vídeo: não passa
   * pelo bloqueio de robôs e já diz se o vídeo pode tocar fora do YouTube. Não traz a duração (o
   * primeiro app que abre a música conta).
   */
  async lookup(videoId: string): Promise<TrackInfo> {
    const res = await this.oembed(videoId);
    if (res.status === 401 || res.status === 403) {
      throw new SourceError('Esse vídeo é privado ou o dono não deixa tocar fora do YouTube.');
    }
    if (res.status !== 200 || !res.data) throw new SourceError('Esse vídeo não está disponível.');
    return {
      key: `yt:${videoId}`,
      videoId,
      url: watchUrl(videoId),
      title: res.data.title || videoId,
      duration: null,
      uploader: res.data.author_name || null,
      live: false,
    };
  }

  /** O vídeo pode tocar no player incorporado? null = não deu para saber (segue como se pudesse). */
  async embeddable(videoId: string): Promise<boolean | null> {
    const known = this.embeds.get(videoId);
    if (known !== undefined) return known;
    const res = await this.oembed(videoId);
    if (res.status === 0) return null;
    const ok = res.status === 200;
    this.embeds.set(videoId, ok);
    while (this.embeds.size > EMBED_CACHE_MAX) this.embeds.delete(this.embeds.keys().next().value!);
    return ok;
  }

  /**
   * Outra versão da mesma música que toque fora do YouTube (o vídeo oficial às vezes não deixa):
   * busca pelo título e fica com a primeira que não está em `exclude` e passa no oEmbed.
   */
  async alternative(title: string, exclude: Set<string>): Promise<TrackInfo | null> {
    const results = await this.search(title, 6);
    for (const r of results) {
      if (!r.videoId || exclude.has(r.videoId) || r.live) continue;
      if ((await this.embeddable(r.videoId)) === false) {
        exclude.add(r.videoId);
        continue;
      }
      return r;
    }
    return null;
  }

  private async oembed(videoId: string): Promise<{ status: number; data: { title?: string; author_name?: string } | null }> {
    const url = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watchUrl(videoId))}`;
    try {
      const res = await fetch(url, { headers: { 'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8' }, signal: AbortSignal.timeout(10_000) });
      if (res.status !== 200) return { status: res.status, data: null };
      return { status: 200, data: (await res.json()) as { title?: string; author_name?: string } };
    } catch {
      return { status: 0, data: null };
    }
  }

  /** Link do Spotify -> texto para buscar no YouTube ("Artista - Música"). */
  async spotify(url: string): Promise<string> {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Groove)', 'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8' },
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);
    const query = res?.ok ? spotifyQuery(await res.text()) : null;
    if (!query) throw new SourceError('Não consegui ler essa música do Spotify.');
    return query;
  }

  private remember(key: string, entry: YtEntry): Stream {
    const expireParam = entry.url ? Number(new URL(entry.url).searchParams.get('expire')) : 0;
    const stream: Stream = {
      url: entry.url!,
      headers: entry.http_headers ?? {},
      expires: expireParam > 0 ? expireParam * 1000 : Date.now() + STREAM_TTL_MS,
      ready: Date.now() + (/googlevideo\.com\//.test(entry.url!) ? FRESH_URL_MS : 0),
    };
    this.streams.delete(key);
    this.streams.set(key, stream);
    while (this.streams.size > STREAM_CACHE_MAX) this.streams.delete(this.streams.keys().next().value!);
    return stream;
  }

  private run(args: string[]): Promise<YtEntry> {
    const base = ['--no-warnings', '--no-progress', '--ignore-config', '--socket-timeout', '15'];
    if (this.opts.jsRuntime !== 'none') base.push('--js-runtimes', this.opts.jsRuntime || 'node');
    if (this.opts.cookies) base.push('--cookies', this.opts.cookies);
    const full = [...base, ...(this.opts.extraArgs ?? []), ...args];
    return new Promise((resolve, reject) => {
      const proc = spawn(this.opts.ytdlp, full, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      const out: Buffer[] = [];
      let err = '';
      const timer = setTimeout(() => proc.kill('SIGKILL'), RUN_TIMEOUT_MS);
      proc.stdout.on('data', (d: Buffer) => out.push(d));
      proc.stderr.on('data', (d: Buffer) => {
        if (err.length < 8000) err += d.toString();
      });
      proc.on('error', (e) => {
        clearTimeout(timer);
        reject(new SourceError(`Não consegui rodar o yt-dlp (${e.message}).`));
      });
      proc.on('close', (code) => {
        clearTimeout(timer);
        const text = Buffer.concat(out).toString();
        if (code === 0 && text.trim()) {
          try {
            resolve(JSON.parse(text) as YtEntry);
            return;
          } catch {
            /* cai no erro abaixo */
          }
        }
        if (err.trim()) console.error(`[groove] yt-dlp: ${err.trim().split('\n').slice(-3).join(' | ')}`);
        reject(new SourceError(friendly(err, code)));
      });
    });
  }
}

/** Mensagem que a pessoa entende para o erro do yt-dlp. */
export function friendly(stderr: string, code: number | null): string {
  if (code === null) return 'O YouTube demorou demais para responder. Tente de novo.';
  if (/confirm you.?re not a bot|Sign in to confirm|cookies/i.test(stderr)) {
    return 'O YouTube está pedindo login para o servidor do bot (bloqueio de robôs). Quem cuida do Groove precisa configurar os cookies (veja o README).';
  }
  if (/confirm your age|age.restricted|inappropriate for some users/i.test(stderr)) return 'Esse vídeo tem restrição de idade.';
  if (/Private video|private/i.test(stderr)) return 'Esse vídeo é privado.';
  if (/copyright/i.test(stderr)) return 'Esse vídeo foi bloqueado por direitos autorais.';
  if (/not available in your country|geo.?restrict/i.test(stderr)) return 'Esse vídeo não está disponível no país do servidor do bot.';
  if (/Video unavailable|not available|does not exist|404/i.test(stderr)) return 'Esse vídeo não está disponível.';
  if (/Unsupported URL/i.test(stderr)) return 'Não consigo abrir esse link.';
  return 'Não consegui abrir essa música.';
}

function isLive(e: YtEntry): boolean {
  return e.is_live === true || e.live_status === 'is_live';
}

/** Item de lista (busca, playlist, mix): pode vir sem duração e sem página completa. */
function fromFlat(e: YtEntry): TrackInfo | null {
  const youtube = (e.ie_key ?? e.extractor_key ?? '').toLowerCase().startsWith('youtube');
  if (youtube && e.id && /^[\w-]{11}$/.test(e.id)) {
    if (e.title === '[Private video]' || e.title === '[Deleted video]') return null;
    return {
      key: `yt:${e.id}`,
      videoId: e.id,
      url: watchUrl(e.id),
      title: e.title ?? e.id,
      duration: typeof e.duration === 'number' ? e.duration : null,
      uploader: e.channel ?? e.uploader ?? null,
      live: isLive(e),
    };
  }
  const url = e.webpage_url ?? e.url;
  if (!url || !/^https:\/\/(www\.|m\.)?soundcloud\.com\//.test(url)) return null;
  return { key: url, videoId: null, url, title: e.title ?? url, duration: e.duration ?? null, uploader: e.uploader ?? null, live: false };
}

/** Vídeo aberto por inteiro (`-J` sem `--flat-playlist`). */
function fromFull(e: YtEntry): TrackInfo {
  const youtube = (e.extractor_key ?? '').toLowerCase().startsWith('youtube') && !!e.id;
  const url = youtube ? watchUrl(e.id!) : (e.webpage_url ?? e.url ?? '');
  return {
    key: youtube ? `yt:${e.id}` : url,
    videoId: youtube ? e.id! : null,
    url,
    title: e.title ?? url,
    duration: typeof e.duration === 'number' && !isLive(e) ? e.duration : null,
    uploader: e.channel ?? e.uploader ?? null,
    live: isLive(e),
  };
}
