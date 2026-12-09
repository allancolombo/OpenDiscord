/**
 * Rabiscos na live: quem assiste (ou quem transmite) desenha por cima da transmissão e todos que
 * estão vendo aquela live veem o traço por alguns segundos. Quem assiste precisa primeiro pedir
 * e receber a autorização de quem transmite; ela acaba ao parar de assistir ou encerrar a live.
 *
 * Os pontos viajam de 0 a 10000 dentro da imagem da live (não do quadro, que muda de tamanho de
 * pessoa para pessoa): o traço cai no mesmo lugar da tela para todo mundo. Cada traço vai em
 * pedaços a cada 40 ms enquanto a pessoa desenha.
 *
 * Quem transmite pelo app desktop vê os rabiscos também por cima da própria tela (uma janela
 * transparente que fica fora da captura).
 */
import { create } from 'zustand';
import type { Socket } from 'socket.io-client';
import { getSocket } from '../socket';
import { desktopInvoke } from '../components/DesktopApp';
import { useVoice } from './store';
import { nativeCapture } from './engine';
import { toast } from '../state';
import { playSound } from '../sounds';

export interface InkAsk {
  socketId: string;
  userId: string;
  requestId: string;
}

export interface Stroke {
  key: string;
  from: string;
  color: string;
  pts: number[];
  done: boolean;
  doneAt: number | null;
}

export const INK_COLORS = ['#ff3b5c', '#ffd23f', '#3ee07a', '#38b6ff', '#ffffff'] as const;
/** Quanto tempo o traço fica inteiro depois de terminado, e quanto leva para sumir. */
const HOLD_MS = 2600;
const FADE_MS = 900;
const FLUSH_MS = 40;
const MAX_POINTS = 1200;

interface InkState {
  asks: InkAsk[];
  pending: string[];
  allowed: string[];
  allowedViewers: string[];
  /** socketId de quem transmite -> traços por cima da live dele */
  strokes: Record<string, Stroke[]>;
  /** live (socketId) em que estou com o lápis na mão */
  drawing: string | null;
  color: string;
  /** muda a cada atualização (o desenho redesenha) */
  tick: number;
}

export const useInk = create<InkState>(() => ({ asks: [], pending: [], allowed: [], allowedViewers: [], strokes: {}, drawing: null, color: INK_COLORS[0], tick: 0 }));

export function canDraw(streamer: string) {
  const v = useVoice.getState();
  return v.status === 'connected' && (streamer === v.selfId ? v.screen : !!v.watching[streamer] && useInk.getState().allowed.includes(streamer));
}

export function askInk(streamer: string) {
  const socket = getSocket();
  if (!socket?.connected || useInk.getState().pending.includes(streamer)) return;
  useInk.setState((s) => ({ pending: [...s.pending, streamer] }));
  socket.timeout(5000).emit('voice:ink-ask', { streamer }, (err: Error | null, res?: { ok?: boolean; error?: string }) => {
    if (err || !res?.ok) {
      useInk.setState((s) => ({ pending: s.pending.filter((id) => id !== streamer) }));
      toast(res?.error ?? 'Não foi possível enviar o pedido. Tente novamente.');
    } else toast('Pedido enviado. Aguarde a autorização para desenhar.');
  });
}

export function answerInk(ask: InkAsk, allow: boolean) {
  useInk.setState((s) => ({ asks: s.asks.filter((a) => a.requestId !== ask.requestId) }));
  getSocket()?.emit('voice:ink-answer', { to: ask.socketId, requestId: ask.requestId, allow });
}

export function revokeInk(from: string) {
  getSocket()?.emit('voice:ink-revoke', { from });
}

let seq = 0;
let current: { streamer: string; id: string; stroke: Stroke; unsent: number[] } | null = null;
let flushTimer: number | undefined;
let pruneTimer: number | undefined;

export const strokeAlpha = (s: Stroke, now = Date.now()) => {
  if (!s.done || s.doneAt === null) return 1;
  const age = now - s.doneAt - HOLD_MS;
  return age <= 0 ? 1 : Math.max(0, 1 - age / FADE_MS);
};

function touch() {
  useInk.setState((s) => ({ tick: s.tick + 1 }));
  ensurePrune();
  void pushDesktop();
}

function upsert(streamer: string, key: string, from: string, color: string, pts: number[], end: boolean) {
  const list = useInk.getState().strokes[streamer] ?? [];
  let st = list.find((x) => x.key === key);
  if (!st) {
    st = { key, from, color, pts: [], done: false, doneAt: null };
    useInk.setState((s) => ({ strokes: { ...s.strokes, [streamer]: [...(s.strokes[streamer] ?? []), st!].slice(-60) } }));
  }
  if (st.pts.length < MAX_POINTS * 2) st.pts.push(...pts);
  if (end && !st.done) {
    st.done = true;
    st.doneAt = Date.now();
  }
  touch();
}

/** Some com os traços que já apagaram. */
function ensurePrune() {
  if (pruneTimer !== undefined) return;
  pruneTimer = window.setInterval(() => {
    const now = Date.now();
    const next: Record<string, Stroke[]> = {};
    let any = false;
    let changed = false;
    for (const [id, list] of Object.entries(useInk.getState().strokes)) {
      const keep = list.filter((s) => strokeAlpha(s, now) > 0);
      if (keep.length !== list.length) changed = true;
      if (keep.length) {
        next[id] = keep;
        any = true;
      }
    }
    // Traço fazendo fade: redesenha para a opacidade cair aos poucos.
    useInk.setState((s) => ({ strokes: changed ? next : s.strokes, tick: s.tick + 1 }));
    void pushDesktop();
    if (!any) {
      window.clearInterval(pruneTimer);
      pruneTimer = undefined;
    }
  }, 60);
}

function flush() {
  flushTimer = undefined;
  if (!current) return;
  const c = current;
  if (!canDraw(c.streamer)) {
    current = null;
    return;
  }
  const pts = c.unsent.splice(0);
  if (!pts.length && !c.stroke.done) return;
  getSocket()?.emit('voice:ink', { streamer: c.streamer, id: c.id, color: c.stroke.color, pts, end: c.stroke.done });
  if (c.stroke.done) current = null;
}

function scheduleFlush() {
  if (flushTimer === undefined) flushTimer = window.setTimeout(flush, FLUSH_MS);
}

const q = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 10_000);

/** Começa um traço (x e y de 0 a 1 dentro da imagem da live). */
export function beginStroke(streamer: string, x: number, y: number) {
  if (!canDraw(streamer)) return;
  if (current) endStroke();
  const selfId = useVoice.getState().selfId ?? 'eu';
  const id = `${Date.now().toString(36)}${(++seq).toString(36)}`;
  const color = useInk.getState().color;
  const stroke: Stroke = { key: `${selfId}:${id}`, from: selfId, color, pts: [q(x), q(y)], done: false, doneAt: null };
  current = { streamer, id, stroke, unsent: [q(x), q(y)] };
  useInk.setState((s) => ({ strokes: { ...s.strokes, [streamer]: [...(s.strokes[streamer] ?? []), stroke].slice(-60) } }));
  touch();
  scheduleFlush();
}

export function extendStroke(x: number, y: number) {
  const c = current;
  if (!c || !canDraw(c.streamer) || c.stroke.pts.length >= MAX_POINTS * 2) return;
  const px = q(x);
  const py = q(y);
  const n = c.stroke.pts.length;
  // Pontos muito colados não acrescentam nada ao desenho.
  if (Math.abs(c.stroke.pts[n - 2]! - px) + Math.abs(c.stroke.pts[n - 1]! - py) < 12) return;
  c.stroke.pts.push(px, py);
  c.unsent.push(px, py);
  // O servidor aceita até 200 pontos por pedaço.
  if (c.unsent.length >= 380) flush();
  touch();
  scheduleFlush();
}

export function endStroke() {
  const c = current;
  if (!c) return;
  c.stroke.done = true;
  c.stroke.doneAt = Date.now();
  window.clearTimeout(flushTimer);
  flush();
  touch();
}

/** Liga ou desliga o lápis numa live (só uma por vez). */
export function setDrawing(streamer: string | null) {
  if (streamer && !canDraw(streamer)) return;
  if (current) endStroke();
  useInk.setState({ drawing: streamer });
}

export const setInkColor = (color: string) => useInk.setState({ color });

/** Apaga os meus traços dessa live (para todos). */
export function clearMyInk(streamer: string) {
  const selfId = useVoice.getState().selfId;
  getSocket()?.emit('voice:ink', { streamer, clear: true });
  useInk.setState((s) => ({ strokes: { ...s.strokes, [streamer]: (s.strokes[streamer] ?? []).filter((x) => x.from !== selfId) } }));
  touch();
}

export function attachInkSocket(socket: Socket) {
  socket.on('voice:ink-ask', (ask: InkAsk) => {
    const v = useVoice.getState();
    if (v.status !== 'connected' || !v.screen) return;
    useInk.setState((s) => ({ asks: [...s.asks.filter((a) => a.socketId !== ask.socketId), ask] }));
    playSound('streamStart');
  });
  socket.on('voice:ink-granted', ({ streamer, from }: { streamer: string; from: string }) => {
    const v = useVoice.getState();
    if (v.status !== 'connected') return;
    if (streamer === v.selfId && v.screen) {
      useInk.setState((s) => ({ allowedViewers: [...new Set([...s.allowedViewers, from])], asks: s.asks.filter((a) => a.socketId !== from) }));
    } else if (from === v.selfId && v.watching[streamer]) {
      useInk.setState((s) => ({ allowed: [...new Set([...s.allowed, streamer])], pending: s.pending.filter((id) => id !== streamer) }));
      setDrawing(streamer);
      toast('Permissão concedida. Você já pode desenhar nesta live.');
    }
  });
  socket.on('voice:ink-ended', ({ streamer, from }: { streamer: string; from: string }) => {
    const v = useVoice.getState();
    if (from === v.selfId) {
      if (current?.streamer === streamer) current = null;
      useInk.setState((s) => ({
        allowed: s.allowed.filter((id) => id !== streamer),
        pending: s.pending.filter((id) => id !== streamer),
        drawing: s.drawing === streamer ? null : s.drawing,
        strokes: { ...s.strokes, [streamer]: (s.strokes[streamer] ?? []).filter((st) => st.from !== from) },
      }));
      toast('A permissão para desenhar foi encerrada ou o pedido não foi aceito.');
    }
    if (streamer === v.selfId) useInk.setState((s) => ({ asks: s.asks.filter((a) => a.socketId !== from), allowedViewers: s.allowedViewers.filter((id) => id !== from) }));
    touch();
  });
  const reset = () => {
    current = null;
    window.clearTimeout(flushTimer);
    flushTimer = undefined;
    useInk.setState({ strokes: {}, drawing: null, asks: [], pending: [], allowed: [], allowedViewers: [] });
    void pushDesktop();
  };
  socket.on('disconnect', reset);
  socket.on(
    'voice:ink',
    (m: { from: string; streamer: string; id?: string; color?: string; pts?: number[]; end?: boolean; clear?: boolean }) => {
      const v = useVoice.getState();
      if (v.status !== 'connected' || !m?.streamer || !m.from || m.from === v.selfId) return;
      if (m.clear) {
        useInk.setState((s) => ({ strokes: { ...s.strokes, [m.streamer]: (s.strokes[m.streamer] ?? []).filter((x) => x.from !== m.from) } }));
        touch();
        return;
      }
      // Só desenha nas lives que estou vendo (ou na minha).
      if (m.streamer !== v.selfId && !v.watching[m.streamer]) return;
      if (!m.id || !m.color || !Array.isArray(m.pts)) return;
      upsert(m.streamer, `${m.from}:${m.id}`, m.from, m.color, m.pts, !!m.end);
    },
  );
  // Saiu da chamada ou a live acabou: limpa.
  useVoice.subscribe((s, prev) => {
    if (s.status === 'idle' && prev.status !== 'idle') {
      reset();
    } else {
      if (!s.screen && prev.screen) {
        useInk.setState({ asks: [], allowedViewers: [] });
        if (s.selfId) useInk.setState((ink) => ({ strokes: { ...ink.strokes, [s.selfId!]: [] } }));
        void pushDesktop();
      }
      if (s.watching !== prev.watching) {
        useInk.setState((ink) => ({ allowed: ink.allowed.filter((id) => s.watching[id]), pending: ink.pending.filter((id) => s.watching[id]) }));
      }
      const drawing = useInk.getState().drawing;
      if (drawing && !canDraw(drawing)) {
        current = null;
        useInk.setState({ drawing: null });
      }
    }
  });
}

// --- Por cima da minha tela (app desktop) ------------------------------------------------------

let lastPush = 0;
let pushTimer: number | undefined;
let desktopShown = false;

async function pushDesktop() {
  const v = useVoice.getState();
  if (!nativeCapture()) {
    if (desktopShown) {
      desktopShown = false;
      void desktopInvoke('ink_clear').catch(() => {});
    }
    return;
  }
  const now = Date.now();
  if (now - lastPush < 33) {
    if (pushTimer === undefined) pushTimer = window.setTimeout(() => ((pushTimer = undefined), void pushDesktop()), 34);
    return;
  }
  lastPush = now;
  const mine = (v.selfId && useInk.getState().strokes[v.selfId]) || [];
  const strokes = mine
    .map((s) => ({ color: s.color, alpha: strokeAlpha(s, now), width: 5, pts: s.pts }))
    .filter((s) => s.alpha > 0 && s.pts.length >= 2);
  if (!strokes.length) {
    if (!desktopShown) return;
    desktopShown = false;
    void desktopInvoke('ink_clear').catch(() => {});
    return;
  }
  desktopShown = true;
  void desktopInvoke('ink_draw', { strokes }).catch(() => {});
}
