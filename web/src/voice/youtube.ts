/**
 * Assistir juntos (YouTube).
 *
 * O servidor guarda só o estado do vídeo do canal (qual, tocando/pausado, em que
 * segundo e quando). Cada pessoa que escolhe assistir abre o vídeo no próprio
 * player embutido e se acerta por esse estado; só quem passou o vídeo controla.
 *
 * O player é controlado por postMessage (o protocolo do player embutido do YouTube),
 * sem carregar o script do YouTube dentro do app: assim nenhum código de fora roda
 * na página que guarda o login.
 */
import { create } from 'zustand';
import { readLocal, writeLocal } from '../util';

export interface YoutubeState {
  videoId: string;
  title: string | null;
  ownerSocketId: string;
  ownerUserId: string;
  playing: boolean;
  /** segundo do vídeo no instante atLocal */
  position: number;
  /** o mesmo instante no MEU relógio (ms): o servidor manda o dele e eu converto */
  atLocal: number;
}

/** Converte o estado do servidor para o meu relógio. */
export function fromServer(
  s: { videoId: string; title: string | null; ownerSocketId: string; ownerUserId: string; playing: boolean; position: number; at: number } | null,
  serverNow: number,
): YoutubeState | null {
  if (!s) return null;
  const offset = Date.now() - serverNow;
  return {
    videoId: s.videoId,
    title: s.title,
    ownerSocketId: s.ownerSocketId,
    ownerUserId: s.ownerUserId,
    playing: s.playing,
    position: s.position,
    atLocal: s.at + offset,
  };
}

/** Em que segundo o vídeo deveria estar agora. */
export const expectedPosition = (s: YoutubeState, now = Date.now()) => s.position + (s.playing ? Math.max(0, now - s.atLocal) / 1000 : 0);

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

const ID = /^[A-Za-z0-9_-]{11}$/;

/** "90", "90s", "1m30s", "1h2m3s" → segundos. */
function parseTime(t: string | null): number {
  if (!t) return 0;
  if (/^\d+$/.test(t)) return Number(t);
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(t);
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) : 0;
}

/**
 * Aceita os links do YouTube (watch, youtu.be, shorts, embed, live, music, m.) ou o
 * id puro. Devolve o vídeo e o segundo de início (t= / start=), ou null.
 */
export function parseYoutube(input: string): { videoId: string; start: number } | null {
  const text = input.trim();
  if (ID.test(text)) return { videoId: text, start: 0 };
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
  let id: string | null = null;
  if (host === 'youtu.be') id = url.pathname.slice(1).split('/')[0] ?? null;
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (url.pathname === '/watch') id = url.searchParams.get('v');
    else {
      const m = /^\/(?:shorts|embed|live|v)\/([^/?#]+)/.exec(url.pathname);
      id = m?.[1] ?? null;
    }
  }
  if (!id || !ID.test(id)) return null;
  return { videoId: id, start: parseTime(url.searchParams.get('t') ?? url.searchParams.get('start')) };
}

export const youtubeThumb = (videoId: string) => `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
export const youtubeWatchUrl = (videoId: string) => `https://www.youtube.com/watch?v=${videoId}`;

// ---------------------------------------------------------------------------
// Volume do vídeo (só o que eu ouço)
// ---------------------------------------------------------------------------

const VOL_KEY = 'opendiscord.youtubeVolume';
export const useYoutubeVolume = create<{ volume: number }>(() => {
  const v = Number(readLocal(VOL_KEY));
  return { volume: Number.isFinite(v) && readLocal(VOL_KEY) !== null ? Math.min(100, Math.max(0, v)) : 70 };
});
export function setYoutubeVolume(volume: number) {
  useYoutubeVolume.setState({ volume });
  writeLocal(VOL_KEY, String(volume));
}

// ---------------------------------------------------------------------------
// Player embutido controlado por postMessage
// ---------------------------------------------------------------------------

export const EMBED_ORIGIN = 'https://www.youtube-nocookie.com';
const ALLOWED_ORIGINS = new Set([EMBED_ORIGIN, 'https://www.youtube.com']);

/** Estados do player: -1 não começou, 0 acabou, 1 tocando, 2 pausado, 3 carregando, 5 pronto. */
export const YT = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 } as const;

export interface PlayerInfo {
  ready: boolean;
  time: number;
  state: number;
  duration: number;
  title: string | null;
  /** erro do player (ex.: 101/150 = o dono do vídeo não deixa tocar fora do YouTube) */
  error: number | null;
}

/** Endereço do player: sem os controles do YouTube para quem só assiste. */
export function embedUrl(videoId: string, opts: { start: number; controls: boolean }) {
  const q = new URLSearchParams({
    enablejsapi: '1',
    origin: window.location.origin,
    autoplay: '1',
    playsinline: '1',
    rel: '0',
    modestbranding: '1',
    fs: '0',
    iv_load_policy: '3',
    controls: opts.controls ? '1' : '0',
    disablekb: opts.controls ? '0' : '1',
    start: String(Math.max(0, Math.floor(opts.start))),
  });
  return `${EMBED_ORIGIN}/embed/${videoId}?${q}`;
}

/**
 * Liga um iframe do player: escuta o que ele informa (tempo, estado, título) e manda
 * comandos. Só aceita mensagens desse iframe e da origem do YouTube.
 */
export function connectPlayer(iframe: HTMLIFrameElement, onInfo: (info: PlayerInfo) => void) {
  const info: PlayerInfo = { ready: false, time: 0, state: YT.UNSTARTED, duration: 0, title: null, error: null };
  const post = (msg: object) => {
    try {
      iframe.contentWindow?.postMessage(JSON.stringify({ ...msg, id: 1, channel: 'widget' }), EMBED_ORIGIN);
    } catch {
      /* iframe saindo da tela */
    }
  };

  const onMessage = (e: MessageEvent) => {
    if (e.source !== iframe.contentWindow || !ALLOWED_ORIGINS.has(e.origin) || typeof e.data !== 'string') return;
    let data: { event?: string; info?: Record<string, unknown> | number };
    try {
      data = JSON.parse(e.data) as typeof data;
    } catch {
      return;
    }
    if (data.event === 'onReady' || data.event === 'initialDelivery') info.ready = true;
    const i = data.info;
    if (data.event === 'onStateChange' && typeof i === 'number') info.state = i;
    if (data.event === 'onError') info.error = typeof i === 'number' ? i : 0;
    if (i && typeof i === 'object') {
      info.ready = true;
      if (typeof i.currentTime === 'number') info.time = i.currentTime;
      if (typeof i.playerState === 'number') info.state = i.playerState;
      if (typeof i.duration === 'number') info.duration = i.duration;
      const title = (i.videoData as { title?: unknown } | undefined)?.title;
      if (typeof title === 'string' && title) info.title = title;
    }
    onInfo({ ...info });
  };
  window.addEventListener('message', onMessage);

  // Pede para o player começar a mandar notícias (repete até ele responder).
  let tries = 0;
  const hello = window.setInterval(() => {
    if (info.ready || ++tries > 40) return window.clearInterval(hello);
    post({ event: 'listening' });
  }, 250);
  iframe.addEventListener('load', () => post({ event: 'listening' }));

  const command = (func: string, args: unknown[] = []) => post({ event: 'command', func, args });
  return {
    info: () => ({ ...info }),
    play: () => command('playVideo'),
    pause: () => command('pauseVideo'),
    seek: (sec: number) => command('seekTo', [Math.max(0, sec), true]),
    volume: (v: number) => {
      command('setVolume', [Math.round(v)]);
      command(v > 0 ? 'unMute' : 'mute');
    },
    dispose() {
      window.clearInterval(hello);
      window.removeEventListener('message', onMessage);
    },
  };
}

export type PlayerControl = ReturnType<typeof connectPlayer>;
