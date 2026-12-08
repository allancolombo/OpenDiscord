/**
 * Pedir controle da tela: quem assiste a uma live pede o mouse e o teclado de quem transmite.
 *
 * Quem transmite precisa estar no app desktop (é ele que transforma os gestos em cliques e teclas
 * de verdade, só dentro da área transmitida). Aceita ou recusa num aviso na chamada, vê quem está
 * controlando e para quando quiser. Uma pessoa por vez; acaba sozinho quando a live acaba.
 *
 * Os gestos viajam pelo servidor, que só repassa de quem foi liberado para quem liberou.
 * Posições vão de 0 a 10000 dentro da imagem da live.
 */
import { create } from 'zustand';
import type { Socket } from 'socket.io-client';
import { getSocket } from '../socket';
import { playSound } from '../sounds';
import { toast, useApp } from '../state';
import { desktopInvoke } from '../components/DesktopApp';
import { useVoice } from './store';
import { nativeCapture } from './engine';

export interface ControlAsk {
  socketId: string;
  userId: string;
  at: number;
}

interface ControlState {
  /** pedidos esperando minha resposta (eu transmito) */
  asks: ControlAsk[];
  /** quem está controlando a minha tela (socketId) */
  controlledBy: string | null;
  /** a tela de quem eu estou controlando (socketId) */
  controlling: string | null;
}

export const useControl = create<ControlState>(() => ({ asks: [], controlledBy: null, controlling: null }));

function nameOf(userId: string) {
  const v = useVoice.getState();
  const app = useApp.getState();
  const m = app.details[v.serverId ?? '']?.members.find((x) => x.id === userId);
  return m?.nickname || m?.displayName || m?.username || 'Alguém';
}

/** Pede o controle da tela de alguém que está transmitindo. */
export function askControl(streamer: string) {
  getSocket()?.emit('voice:control-ask', { to: streamer }, (res: { ok?: boolean; error?: string }) => {
    toast(res?.error ?? 'Pedido enviado. Espere a pessoa aceitar.');
  });
}

/** Respondo a um pedido de controle da minha tela. */
export function answerControl(ask: ControlAsk, allow: boolean) {
  useControl.setState((s) => ({ asks: s.asks.filter((a) => a.socketId !== ask.socketId) }));
  if (allow && !nativeCapture()) {
    toast('O controle da tela só funciona transmitindo pelo app desktop do Concord.');
    getSocket()?.emit('voice:control-answer', { to: ask.socketId, allow: false, reason: 'browser' });
    return;
  }
  getSocket()?.emit('voice:control-answer', { to: ask.socketId, allow });
  if (allow) {
    useControl.setState({ controlledBy: ask.socketId });
    toast(`🖱️ ${nameOf(ask.userId)} está controlando a sua tela. Clique em "Parar controle" para tirar.`);
  }
}

/** Encerra o controle: quem transmite tira, ou quem controla devolve. */
export function stopControl() {
  const { controlledBy, controlling } = useControl.getState();
  if (controlledBy) {
    getSocket()?.emit('voice:control-stop', {});
    release();
    useControl.setState({ controlledBy: null });
  }
  if (controlling) {
    getSocket()?.emit('voice:control-stop', { streamer: controlling });
    useControl.setState({ controlling: null });
  }
}

function release() {
  void desktopInvoke('remote_release').catch(() => {});
}

// --- Quem controla: manda os gestos -------------------------------------------------------------

export type ControlInput =
  | { t: 'move'; x: number; y: number }
  | { t: 'down' | 'up'; b: number; x: number; y: number }
  | { t: 'wheel'; dy: number }
  | { t: 'key'; code: string; down: boolean };

let lastMove = 0;
let pendingMove: ControlInput | null = null;
let moveTimer: number | undefined;

export function sendControl(e: ControlInput) {
  const to = useControl.getState().controlling;
  if (!to) return;
  const socket = getSocket();
  if (e.t === 'move') {
    // Até ~60 movimentos por segundo; o último sempre chega.
    const now = performance.now();
    if (now - lastMove < 16) {
      pendingMove = e;
      if (moveTimer === undefined) {
        moveTimer = window.setTimeout(() => {
          moveTimer = undefined;
          if (pendingMove) sendControl(pendingMove);
          pendingMove = null;
        }, 16);
      }
      return;
    }
    lastMove = now;
  }
  socket?.emit('voice:control-input', { to, e });
}

export function attachControlSocket(socket: Socket) {
  // Eu transmito: alguém pediu o controle.
  socket.on('voice:control-ask', ({ socketId, userId }: { socketId: string; userId: string }) => {
    const v = useVoice.getState();
    if (v.status !== 'connected' || !v.screen || !socketId) return;
    useControl.setState((s) => ({ asks: [...s.asks.filter((a) => a.socketId !== socketId), { socketId, userId, at: Date.now() }] }));
    playSound('streamStart');
  });
  // Eu pedi: a pessoa aceitou ou recusou.
  socket.on('voice:control-granted', ({ streamer }: { streamer: string }) => {
    useControl.setState({ controlling: streamer });
    toast('🖱️ Você está controlando a tela. Clique na live e use o mouse e o teclado; "Soltar controle" devolve.');
  });
  socket.on('voice:control-denied', ({ reason }: { streamer: string; reason?: string }) => {
    toast(reason === 'browser' ? 'Essa pessoa não está transmitindo pelo app desktop: o controle da tela só funciona por ele.' : 'A pessoa recusou o controle da tela.');
  });
  socket.on('voice:control-ended', ({ streamer }: { streamer: string }) => {
    const s = useControl.getState();
    if (s.controlling === streamer) {
      useControl.setState({ controlling: null });
      toast('O controle da tela acabou.');
    }
    if (s.controlledBy && streamer === useVoice.getState().selfId) {
      release();
      useControl.setState({ controlledBy: null });
      toast('Ninguém mais está controlando a sua tela.');
    }
  });
  // Eu transmito e liberei: os gestos de quem controla viram cliques e teclas aqui.
  socket.on('voice:control-input', ({ from, e }: { from: string; e: ControlInput }) => {
    if (useControl.getState().controlledBy !== from || !nativeCapture()) return;
    void desktopInvoke('remote_input', { input: e }).catch(() => {});
  });
  // Saí da chamada ou parei a live: acaba tudo.
  useVoice.subscribe((s, prev) => {
    if ((s.status === 'idle' && prev.status !== 'idle') || (!s.screen && prev.screen)) {
      if (useControl.getState().controlledBy) release();
      useControl.setState({ asks: [], controlledBy: null, ...(s.status === 'idle' ? { controlling: null } : {}) });
    }
  });
}
