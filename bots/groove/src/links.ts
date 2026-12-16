/**
 * O que a pessoa pediu no `!play`: uma busca ou um link. Só abrimos links do YouTube (e YouTube
 * Music), SoundCloud e músicas do Spotify (que viram uma busca no YouTube): qualquer outro endereço
 * é recusado, para o bot não sair abrindo páginas que alguém mandou. Sem dependências (os testes
 * importam este arquivo direto).
 */

export type Request =
  | { kind: 'search'; query: string }
  | { kind: 'video'; videoId: string; url: string }
  | { kind: 'playlist'; url: string }
  | { kind: 'soundcloud'; url: string }
  | { kind: 'spotify'; url: string }
  | { kind: 'unsupported'; reason: string };

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const LIST_ID = /^[A-Za-z0-9_-]{2,64}$/;
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com']);
const SOUNDCLOUD_HOSTS = new Set(['soundcloud.com', 'www.soundcloud.com', 'm.soundcloud.com', 'on.soundcloud.com']);

export const watchUrl = (videoId: string) => `https://www.youtube.com/watch?v=${videoId}`;

/** Lê o pedido. Texto que não é link vira busca. */
export function classify(input: string): Request {
  const text = input.trim().replace(/^<(.+)>$/, '$1');
  if (!/^https?:\/\//i.test(text)) return { kind: 'search', query: text };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { kind: 'unsupported', reason: 'Esse link não parece um endereço válido.' };
  }
  const host = url.hostname.toLowerCase();

  if (host === 'youtu.be') {
    const id = url.pathname.slice(1).split('/')[0] ?? '';
    return VIDEO_ID.test(id) ? { kind: 'video', videoId: id, url: watchUrl(id) } : notFound();
  }
  if (YOUTUBE_HOSTS.has(host)) {
    const v = url.searchParams.get('v');
    if (url.pathname === '/watch' && v && VIDEO_ID.test(v)) return { kind: 'video', videoId: v, url: watchUrl(v) };
    const short = /^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})(?:\/|$)/.exec(url.pathname);
    if (short) return { kind: 'video', videoId: short[1]!, url: watchUrl(short[1]!) };
    const list = url.searchParams.get('list');
    if (url.pathname === '/playlist' && list && LIST_ID.test(list)) {
      return { kind: 'playlist', url: `https://www.youtube.com/playlist?list=${list}` };
    }
    return notFound();
  }
  if (SOUNDCLOUD_HOSTS.has(host)) {
    url.search = '';
    url.hash = '';
    return { kind: 'soundcloud', url: url.toString() };
  }
  if (host === 'open.spotify.com') {
    const m = /^\/(?:intl-[a-z-]+\/)?(track|album|playlist|artist)\/([A-Za-z0-9]{10,40})/.exec(url.pathname);
    if (m?.[1] === 'track') return { kind: 'spotify', url: `https://open.spotify.com/track/${m[2]}` };
    return { kind: 'unsupported', reason: 'Do Spotify eu abro só músicas (não playlists, álbuns nem artistas).' };
  }
  return { kind: 'unsupported', reason: 'Só toco links do YouTube, YouTube Music, SoundCloud e músicas do Spotify.' };
}

const notFound = (): Request => ({ kind: 'unsupported', reason: 'Não achei um vídeo ou playlist nesse link do YouTube.' });

/**
 * Busca a partir da página de uma música do Spotify: título (og:title) e o primeiro artista
 * (og:description começa com "Artista, Outro · Álbum · Música · 2013").
 */
export function spotifyQuery(html: string): string | null {
  const meta = (prop: string) => {
    const m = new RegExp(`<meta property="${prop}" content="([^"]*)"`).exec(html);
    return m ? decodeEntities(m[1]!).trim() : '';
  };
  const title = meta('og:title');
  if (!title) return null;
  const artist = meta('og:description').split(' · ')[0]?.split(',')[0]?.trim() ?? '';
  return artist ? `${artist} - ${title}` : title;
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
