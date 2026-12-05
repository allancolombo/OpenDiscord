/**
 * Status e presença (U1). Cada pessoa escolhe online, ausente, não perturbe ou
 * invisível; "ausente" também liga sozinho depois de alguns minutos sem usar o app.
 */
import type { Socket } from 'socket.io-client';
import { api } from './api';
import { useApp } from './state';
import type { ChosenStatus, Presence } from './types';

export const STATUS_OPTIONS: { value: ChosenStatus; label: string; detail?: string }[] = [
  { value: 'online', label: 'Online' },
  { value: 'idle', label: 'Ausente', detail: 'Também liga sozinho depois de alguns minutos sem usar o app.' },
  { value: 'dnd', label: 'Não perturbe', detail: 'Silencia sons e notificações de mensagens.' },
  { value: 'invisible', label: 'Invisível', detail: 'Você aparece offline, mas continua usando tudo normalmente.' },
];

export const PRESENCE_LABEL: Record<Presence, string> = {
  online: 'Online',
  idle: 'Ausente',
  dnd: 'Não perturbe',
  offline: 'Offline',
};

/** Presença de alguém como os outros veem. */
export const presenceOf = (u: { online: boolean; status?: Presence }): Presence => u.status ?? (u.online ? 'online' : 'offline');

/** Minha presença: invisível aparece como offline, mas com o marcador próprio para mim. */
export function myPresence(status: ChosenStatus, idle: boolean, connected: boolean): Presence | 'invisible' {
  if (!connected) return 'offline';
  if (status === 'invisible') return 'invisible';
  if (status === 'online' && idle) return 'idle';
  return status;
}

export async function setMyStatus(status: ChosenStatus) {
  const prev = useApp.getState().myStatus;
  useApp.setState({ myStatus: status });
  try {
    await api('/me/status', { method: 'PATCH', body: { status } });
  } catch (err) {
    useApp.setState({ myStatus: prev });
    throw err;
  }
}

/** Não perturbe: sem som nem notificação de mensagem. */
export const isDoNotDisturb = () => useApp.getState().myStatus === 'dnd';

// --- Ausente automático -------------------------------------------------------

const IDLE_MS = Number(localStorage.getItem('opendiscord.idleMs')) || 5 * 60_000;
let idleTimer: number | undefined;
let watching: Socket | null = null;

function report(idle: boolean) {
  if (useApp.getState().idle === idle) return;
  useApp.setState({ idle });
  watching?.emit('presence:idle', { idle });
}

function activity() {
  report(false);
  window.clearTimeout(idleTimer);
  idleTimer = window.setTimeout(() => report(true), IDLE_MS);
}

/**
 * Conta ao servidor se o app está na tela. Escondido (outra aba, celular em outro app ou
 * bloqueado), o servidor passa a mandar push para os aparelhos com notificações ligadas.
 */
function reportVisible() {
  watching?.emit('presence:visible', { visible: !document.hidden });
}

export function watchIdle(socket: Socket) {
  watching = socket;
  // Depois de reconectar, o servidor não sabe se estávamos ausentes nem se o app está escondido.
  socket.on('connect', () => {
    if (useApp.getState().idle) socket.emit('presence:idle', { idle: true });
    if (document.hidden) socket.emit('presence:visible', { visible: false });
  });
  for (const ev of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'focus']) {
    window.addEventListener(ev, activity, { passive: true });
  }
  document.addEventListener('visibilitychange', reportVisible);
  activity();
  if (document.hidden) reportVisible();
}

export function stopIdleWatch() {
  watching = null;
  window.clearTimeout(idleTimer);
  for (const ev of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'focus']) window.removeEventListener(ev, activity);
  document.removeEventListener('visibilitychange', reportVisible);
}
