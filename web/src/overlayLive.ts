/**
 * App desktop: a live da chamada por cima do jogo. Mostra a de quem eu assisto (imagem ao vivo), a de
 * outra pessoa (a miniatura que a lista de canais já usa) ou, se só eu transmito, o tempo no ar e quem
 * assiste. A imagem só é gerada enquanto o cartão está à vista: o app responde a cada quadro.
 */
import { useApp } from './state';
import { useVoice } from './voice/store';
import { fetchThumb } from './voice/thumb';
import { desktopInvoke } from './components/DesktopApp';

export interface OverlayLive {
  /** socket de quem transmite */
  who: string;
  name: string;
  game: string | null;
  avatar: string | null;
  color: string | null;
  viewers: number;
  /** quantas outras lives estão abertas na chamada */
  more: number;
  mine: boolean;
  since: number | null;
  calm: boolean;
}

/** A pessoa pediu menos movimento (vale também com a janela do Concord escondida atrás do jogo). */
export const overlayCalm = () =>
  document.documentElement.hasAttribute('data-reduce-motion') || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function currentLive(thumb: (url: string | null | undefined) => string | null): OverlayLive | null {
  const v = useVoice.getState();
  if (v.status !== 'connected' || !v.serverId || !v.channelId) return null;
  const app = useApp.getState();
  const d = app.details[v.serverId];
  const list = d?.voice[v.channelId] ?? [];
  const others = list.filter((p) => p.screen && p.socketId !== v.selfId);
  const live = others.find((p) => v.watching[p.socketId]) ?? others[0] ?? list.find((p) => p.screen && p.socketId === v.selfId);
  if (!live) return null;
  const m = d!.members.find((x) => x.id === live.userId);
  return {
    who: live.socketId,
    name: m?.displayName ?? 'Alguém',
    game: app.activities[live.userId]?.name ?? null,
    avatar: thumb(m?.avatarUrl),
    color: m?.avatarColor ?? null,
    viewers: list.filter((p) => p.socketId !== live.socketId && (p.watching ?? []).includes(live.socketId)).length,
    more: Math.max(0, others.length - 1),
    mine: live.socketId === v.selfId,
    since: live.screenSince ?? null,
    calm: overlayCalm(),
  };
}

const FRAME_WIDTH = 384;
const FRAME_MS = 100;
/** Sem assistir, só a miniatura: a mesma folga do cartão da lista de canais. */
const THUMB_MS = 5000;
/** O cartão não está à vista (sem jogo na frente): só pergunta de novo de vez em quando. */
const HIDDEN_MS = 1500;

type FrameReader = ReadableStreamDefaultReader<VideoFrame>;
type TrackProcessor = new (init: { track: MediaStreamTrack; maxBufferSize?: number }) => { readable: ReadableStream<VideoFrame> };

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** O último quadro que chegou, em JPEG pequeno (data:). */
async function shrink(frame: VideoFrame, canvas: OffscreenCanvas): Promise<string> {
  const height = Math.max(1, Math.round((FRAME_WIDTH * frame.displayHeight) / Math.max(1, frame.displayWidth)));
  if (canvas.width !== FRAME_WIDTH || canvas.height !== height) {
    canvas.width = FRAME_WIDTH;
    canvas.height = height;
  }
  canvas.getContext('2d')!.drawImage(frame, 0, 0, FRAME_WIDTH, height);
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.6 });
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

let turn = 0;
let running: string | null = null;
/** Solta a imagem de agora (um `read` parado numa tela que não muda termina aqui). */
let drop = () => {};

/** Liga (ou troca, ou para) a imagem do cartão. Chamado a cada mudança da chamada. */
export function pumpLive(live: OverlayLive | null) {
  const who = live && !live.mine ? live.who : null;
  if (who === running) return;
  running = who;
  turn++;
  drop();
  if (who) void pump(who, turn);
}

async function pump(who: string, mine: number) {
  const canvas = new OffscreenCanvas(FRAME_WIDTH, 216);
  let reader: FrameReader | null = null;
  let track: MediaStreamTrack | null = null;
  const release = () => {
    void reader?.cancel().catch(() => {});
    track?.stop();
    reader = null;
    track = null;
  };
  drop = release;
  let source: MediaStreamTrack | undefined;
  try {
    while (mine === turn) {
      // Rejeita numa versão antiga do app, sem o cartão: para de vez.
      if (!(await desktopInvoke<boolean>('overlay_live_frame', { who, image: null }))) {
        release();
        source = undefined;
        await wait(HIDDEN_MS);
        continue;
      }
      const now = useVoice.getState().watching[who] ? useVoice.getState().remotes[who]?.screen?.getVideoTracks()[0] : undefined;
      if (now !== source) {
        release();
        source = now;
        const Processor = (window as unknown as { MediaStreamTrackProcessor?: TrackProcessor }).MediaStreamTrackProcessor;
        if (now && now.readyState === 'live' && Processor) {
          // Uma cópia: parar aqui não pode parar a live que está na tela.
          track = now.clone();
          reader = new Processor({ track, maxBufferSize: 1 }).readable.getReader();
        }
      }
      let image: string | null = null;
      if (reader) {
        const started = performance.now();
        const got = await (reader as FrameReader).read();
        if (got.done) {
          release();
          source = undefined;
          await wait(FRAME_MS);
          continue;
        }
        try {
          image = await shrink(got.value, canvas);
        } finally {
          got.value.close();
        }
        if (mine !== turn) break;
        await desktopInvoke('overlay_live_frame', { who, image });
        await wait(Math.max(10, FRAME_MS - (performance.now() - started)));
      } else {
        image = await fetchThumb(who);
        if (mine !== turn) break;
        if (image) await desktopInvoke('overlay_live_frame', { who, image });
        // Começou a assistir no meio da espera: troca para a imagem ao vivo sem demorar.
        for (let t = 0; t < THUMB_MS && mine === turn && !useVoice.getState().watching[who]; t += 250) await wait(250);
        if (useVoice.getState().watching[who]) await wait(250);
      }
    }
  } catch {
    // versão antiga do app, ou a live acabou no meio
  } finally {
    release();
  }
}
