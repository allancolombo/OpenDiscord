/**
 * Rabiscos na live: quem assiste (ou quem transmite) desenha por cima da transmissão e todos que
 * estão vendo aquela live veem o traço por alguns segundos.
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
  /** socketId de quem transmite -> traços por cima da live dele */
  strokes: Record<string, Stroke[]>;
  /** live (socketId) em que estou com o lápis na mão */
  drawing: string | null;
  color: string;
  /** muda a cada atualização (o desenho redesenha) */
  tick: number;
}

export const useInk = create<InkState>(() => ({ strokes: {}, drawing: null, color: INK_COLORS[0], tick: 0 }));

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
  if (!c || c.stroke.pts.length >= MAX_POINTS * 2) return;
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
      useInk.setState({ strokes: {}, drawing: null });
      void pushDesktop();
    } else if (!s.screen && prev.screen) void pushDesktop();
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
