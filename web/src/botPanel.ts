/**
 * B3: painel de bot na chamada. Um bot que está na chamada (o Groove) publica o estado dele (música,
 * fila, volume...) e quem está no mesmo canal clica no quadro do bot para ver e mexer. O servidor só
 * repassa: `bot:panel` traz o estado, `bot:panel:get` pega o último ao abrir e `bot:panel:action`
 * manda uma ação (a resposta vem do bot, só para quem clicou).
 *
 * No modo "app" do Groove, o estado também é um relógio: cada pessoa que aceitou ouvir toca a música
 * no próprio player do YouTube e se acerta por ele (components/BotMusic.tsx).
 */
import type { Socket } from 'socket.io-client';
import { create } from 'zustand';
import { getSocket } from './socket';
import { useVoice } from './voice/store';

export interface PanelTrack {
  key: string;
  title: string;
  /** segundos; null = ao vivo ou desconhecida */
  duration: number | null;
  live: boolean;
  videoId: string | null;
  url: string;
  /** canal ou artista (versões antigas do bot não mandam) */
  uploader?: string | null;
  requester: { id: string; name: string };
  auto: boolean;
}

/** Transição que o botão do painel liga (segundos), a mesma que o Groove usa de padrão. */
export const DEFAULT_CROSSFADE = 6;

/** O estado do painel de música (kind "music", versão 1). */
export interface MusicPanelState {
  v: 1;
  kind: 'music';
  /** "app": cada um toca no próprio player; "servidor" (ou sem o campo): o áudio vem pela chamada */
  mode?: 'app' | 'servidor';
  /** modo app: quem está ouvindo */
  listeners?: string[];
  channelName: string;
  current: PanelTrack | null;
  paused: boolean;
  /** o som está saindo: só aí a barra anda */
  flowing: boolean;
  /** segundo da música quando o estado saiu */
  elapsed: number;
  volume: number;
  maxVolume: number;
  loop: 'off' | 'track' | 'queue';
  autoplay: boolean;
  /** modo app: segundos de transição no fim de cada música (0 = troca direta) */
  crossfade?: number;
  /** modo app: a atual entrou por cima do fim da anterior (`from`), numa transição de `seconds` */
  fade?: { from: string; seconds: number } | null;
  autoNext: PanelTrack | null;
  queue: PanelTrack[];
  queueLength: number;
  queueDuration: number;
  hasPrevious: boolean;
  djRole: boolean;
  votes: { have: number; need: number };
}

export interface PanelEntry {
  channelId: string;
  state: MusicPanelState;
  /** quando chegou (performance.now): a barra anda a partir daqui */
  receivedAt: number;
}

export interface SearchResult {
  title: string;
  duration: number | null;
  url: string;
  uploader: string | null;
  videoId: string | null;
  live: boolean;
}

export interface PanelReply {
  ok?: boolean;
  message?: string;
  /** o servidor recusou (fora da chamada, bot não respondeu...) */
  error?: string;
  results?: SearchResult[];
}

interface BotPanelStore {
  /** bot -> último estado na minha chamada */
  panels: Record<string, PanelEntry>;
  /** bot com o painel aberto */
  open: string | null;
}

export const useBotPanel = create<BotPanelStore>(() => ({ panels: {}, open: null }));

/** Só desenhamos o que conhecemos (o estado vem de um bot: confira a forma antes de usar). */
function isMusicState(s: unknown): s is MusicPanelState {
  if (!s || typeof s !== 'object') return false;
  const o = s as Partial<MusicPanelState>;
  return o.kind === 'music' && o.v === 1 && Array.isArray(o.queue) && typeof o.elapsed === 'number';
}

/** `age`: há quanto tempo (ms) o bot mandou esse estado (o guardado pelo servidor pode ser velho). */
function setPanel(botId: string, channelId: string, state: unknown, age = 0) {
  if (useVoice.getState().channelId !== channelId) return;
  const lag = typeof age === 'number' && Number.isFinite(age) ? Math.min(Math.max(0, age), 6 * 3600_000) : 0;
  useBotPanel.setState((s) => {
    const panels = { ...s.panels };
    if (isMusicState(state)) panels[botId] = { channelId, state, receivedAt: performance.now() - lag };
    else delete panels[botId];
    return { panels, open: s.open === botId && !panels[botId] ? null : s.open };
  });
}

export function attachBotPanelSocket(socket: Socket) {
  socket.on('bot:panel', ({ botId, channelId, state, age }: { botId: string; channelId: string; state: unknown; age?: number }) => {
    setPanel(botId, channelId, state, age);
  });
}

/** Bots que já pedi o estado nesta chamada (pede uma vez por bot). */
const asked = new Set<string>();

// Trocou de canal ou saiu da chamada: os painéis eram da chamada anterior.
useVoice.subscribe((s, prev) => {
  if (s.channelId !== prev.channelId) {
    asked.clear();
    useBotPanel.setState({ panels: {}, open: null });
  }
});

/** Um bot está na minha chamada: pega o último estado dele (se ele tiver painel). */
export function ensureBotPanel(botId: string) {
  const channelId = useVoice.getState().channelId;
  const socket = getSocket();
  if (!channelId || !socket || asked.has(botId)) return;
  asked.add(botId);
  socket
    .timeout(8000)
    .emitWithAck('bot:panel:get', { botId })
    .then((r: { state?: unknown; age?: number }) => {
      if (r?.state) setPanel(botId, channelId, r.state, r.age);
    })
    .catch(() => asked.delete(botId));
}

export function openBotPanel(botId: string | null) {
  useBotPanel.setState({ open: botId });
}

/** Manda uma ação ao bot (pausar, pular, volume, tocar...). */
export async function botPanelAction(botId: string, action: string, args?: Record<string, unknown>): Promise<PanelReply> {
  const socket = getSocket();
  if (!socket) return { error: 'Sem conexão com o servidor.' };
  try {
    return (await socket.timeout(25_000).emitWithAck('bot:panel:action', { botId, action, args: args ?? null })) as PanelReply;
  } catch {
    return { error: 'O bot não respondeu.' };
  }
}

/** Segundo da música agora: o que o bot mandou mais o tempo desde que chegou (se está tocando). */
export function elapsedNow(entry: PanelEntry, now = performance.now()): number {
  const { state } = entry;
  let t = state.elapsed;
  if (state.flowing && !state.paused) t += (now - entry.receivedAt) / 1000;
  const d = state.current?.duration;
  return d ? Math.min(t, d) : t;
}

/**
 * Quanto da transição já passou (0 a 1), pelo relógio do bot: igual para todo mundo. 1 = a música
 * não entrou numa transição, ou ela já acabou.
 */
export function fadeProgress(entry: PanelEntry, now = performance.now()): number {
  const f = entry.state.fade;
  if (!f || !(f.seconds > 0) || entry.state.paused) return 1;
  return Math.min(1, Math.max(0, elapsedNow(entry, now) / f.seconds));
}

/** Modo app com música: cada pessoa toca no próprio player. */
export const isAppMusic = (entry: PanelEntry | undefined): entry is PanelEntry =>
  !!entry && entry.state.mode === 'app' && !!entry.state.current;

/** Bot de música no modo app tocando na minha chamada (o primeiro, se houver mais de um). */
export function useAppMusicBot(): string | null {
  return useBotPanel((s) => Object.keys(s.panels).find((id) => isAppMusic(s.panels[id])) ?? null);
}

/** A pessoa está ouvindo a música de algum bot na minha chamada (o fone no quadro dela). */
export function useListening(userId: string | undefined): boolean {
  return useBotPanel((s) => !!userId && Object.values(s.panels).some((e) => isAppMusic(e) && !!e.state.listeners?.includes(userId)));
}

/** "3:05", "1:02:05"; null = ao vivo. */
export function formatTime(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return 'AO VIVO';
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

/** Miniatura do YouTube (só ids de vídeo válidos). */
export const trackThumb = (videoId: string | null, size: 'mq' | 'hq' = 'mq') =>
  videoId && /^[\w-]{11}$/.test(videoId) ? `https://i.ytimg.com/vi/${videoId}/${size}default.jpg` : null;
