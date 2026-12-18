/**
 * Música do perfil (Turbo): o que dá para ler do link sem ir à internet. Aceita os mesmos links de
 * música que o Groove (bots/groove/src/links.ts), menos o SoundCloud: YouTube, YouTube Music e músicas
 * do Spotify. Sem dependências (os testes importam este arquivo direto).
 */

/** Quanto dura o trecho que toca quando alguém abre o perfil (s). */
export const MUSIC_SNIPPET_S = 30;
/** Música mais longa que aceitamos para escolher o trecho (s): 4 h. */
export const MAX_MUSIC_S = 4 * 3600;

export type MusicLink =
  | { kind: 'youtube'; videoId: string; start: number; url: string }
  | { kind: 'spotify'; trackId: string; url: string }
  | { kind: 'invalid'; reason: string };

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const SPOTIFY_ID = /^[A-Za-z0-9]{10,40}$/;
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com']);

export const youtubeUrl = (videoId: string) => `https://www.youtube.com/watch?v=${videoId}`;
export const spotifyUrl = (trackId: string) => `https://open.spotify.com/track/${trackId}`;

/** "90", "90s", "1m30s", "1h2m3s" → segundos (0 se não der para ler). */
function parseTime(t: string | null): number {
  if (!t) return 0;
  if (/^\d+$/.test(t)) return Number(t);
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(t);
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) : 0;
}

const NOT_MUSIC = 'Cole o link de uma música do YouTube, do YouTube Music ou do Spotify.';

/** Lê o link que a pessoa colou. Qualquer outro endereço é recusado (o servidor não abre páginas soltas). */
export function parseMusicLink(input: string): MusicLink {
  const text = input.trim().replace(/^<(.+)>$/, '$1');
  const uri = /^spotify:track:([A-Za-z0-9]{10,40})$/.exec(text);
  if (uri) return { kind: 'spotify', trackId: uri[1]!, url: spotifyUrl(uri[1]!) };
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return { kind: 'invalid', reason: NOT_MUSIC };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { kind: 'invalid', reason: NOT_MUSIC };
  const host = url.hostname.toLowerCase();
  const start = Math.min(parseTime(url.searchParams.get('t') ?? url.searchParams.get('start')), MAX_MUSIC_S);

  if (host === 'youtu.be') {
    const id = url.pathname.slice(1).split('/')[0] ?? '';
    return VIDEO_ID.test(id) ? { kind: 'youtube', videoId: id, start, url: youtubeUrl(id) } : { kind: 'invalid', reason: 'Esse link do YouTube não tem um vídeo.' };
  }
  if (YOUTUBE_HOSTS.has(host)) {
    const v = url.searchParams.get('v');
    const path = /^\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})(?:\/|$)/.exec(url.pathname)?.[1];
    const id = url.pathname === '/watch' && v ? v : path;
    if (id && VIDEO_ID.test(id)) return { kind: 'youtube', videoId: id, start, url: youtubeUrl(id) };
    if (url.searchParams.get('list')) return { kind: 'invalid', reason: 'Escolha uma música só, não uma playlist.' };
    return { kind: 'invalid', reason: 'Esse link do YouTube não tem um vídeo.' };
  }
  if (host === 'open.spotify.com') {
    const m = /^\/(?:intl-[a-z-]+\/)?(track|album|playlist|artist|episode|show)\/([A-Za-z0-9]+)/.exec(url.pathname);
    if (m?.[1] === 'track' && SPOTIFY_ID.test(m[2]!)) return { kind: 'spotify', trackId: m[2]!, url: spotifyUrl(m[2]!) };
    return { kind: 'invalid', reason: 'Do Spotify, cole o link de uma música (não de playlist, álbum, artista ou podcast).' };
  }
  if (host === 'spotify.link' || host === 'spotify.app.link') {
    return { kind: 'invalid', reason: 'Abra esse link no Spotify e copie o link da música (o que começa com open.spotify.com/track).' };
  }
  return { kind: 'invalid', reason: NOT_MUSIC };
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** Todas as <meta> da página: property ou name → content (a primeira de cada). */
function metaTags(html: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const attr = (name: string) => new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i').exec(tag)?.[1];
    const key = attr('property') ?? attr('name');
    const content = attr('content');
    if (key && content !== undefined && !out.has(key.toLowerCase())) out.set(key.toLowerCase(), decodeEntities(content).trim());
  }
  return out;
}

/**
 * Página de uma música do Spotify → título, artista e duração (s). A página traz og:title (a música),
 * music:musician_description (o artista) e music:duration; sem esses, o artista vem do começo do
 * og:description ("Artista · Álbum · Música · Ano").
 */
export function spotifyMeta(html: string): { title: string; artist: string | null; duration: number | null } | null {
  const meta = metaTags(html);
  const title = meta.get('og:title') ?? '';
  if (!title) return null;
  const desc = meta.get('og:description') ?? '';
  const fromDesc = desc.includes(' · ') ? desc.split(' · ')[0]!.split(',')[0]!.trim() : '';
  const artist = (meta.get('music:musician_description') ?? '').split(',')[0]!.trim() || fromDesc || null;
  const seconds = Number(meta.get('music:duration'));
  return { title: title.slice(0, 200), artist: artist?.slice(0, 120) ?? null, duration: Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : null };
}

/** Nome do canal como artista: tira o " - Topic" dos canais automáticos e o "VEVO" do fim. */
export function cleanArtist(name: string | null | undefined): string | null {
  const s = (name ?? '').replace(/\s+-\s+(Topic|Tema)$/i, '').replace(/VEVO$/, '').trim();
  return s ? s.slice(0, 120) : null;
}

export interface YoutubeCandidate {
  videoId: string;
  title: string;
  duration: number | null;
  channel: string | null;
  live: boolean;
}

/**
 * Resultados da busca no YouTube na ordem de tentar: sem transmissões ao vivo e, com a duração da
 * música do Spotify, primeiro os vídeos com duração parecida (até 15 s de diferença), na ordem da busca.
 */
export function rankCandidates(list: YoutubeCandidate[], durationHint: number | null): YoutubeCandidate[] {
  const ok = list.filter((c) => !c.live && VIDEO_ID.test(c.videoId));
  if (!durationHint) return ok;
  const close = (c: YoutubeCandidate) => c.duration !== null && Math.abs(c.duration - durationHint) <= 15;
  return [...ok.filter(close), ...ok.filter((c) => !close(c))];
}

/** Onde o trecho começa: inteiro, de 0 até a duração menos o trecho (se a duração for conhecida). */
export function clampStart(start: number, duration: number | null): number {
  const s = Math.max(0, Math.min(Math.floor(Number.isFinite(start) ? start : 0), MAX_MUSIC_S));
  return duration ? Math.min(s, Math.max(0, duration - MUSIC_SNIPPET_S)) : s;
}
