import { useEffect, useState } from 'react';
import { Download, Monitor, X } from 'lucide-react';
import { readLocal, writeLocal } from '../util';
import { useApp } from '../state';
import { useVoice } from '../voice/store';

/**
 * Convite para baixar o app desktop: só no navegador do Windows (nunca dentro do próprio app),
 * só se o servidor tiver o instalador publicado (/api/download) e some por 30 dias ao dispensar.
 */

export const DESKTOP_DOWNLOAD = '/api/download/windows';
const DISMISS_KEY = 'opendiscord.desktopInvite';
const DISMISS_MS = 30 * 24 * 60 * 60 * 1000;

/** Dentro do app desktop (o app marca a página; o Tauri também deixa a ponte dele). */
export function isDesktopApp(): boolean {
  return '__CONCORD_DESKTOP__' in window || '__TAURI_INTERNALS__' in window;
}

/** Navegador no Windows (fora do app desktop): aqui o app a oferecer é o nosso, não a versão web. */
export function isWindowsBrowser(): boolean {
  const ua = navigator.userAgent;
  return /Windows NT/i.test(ua) && !/Mobile|Android|Xbox/i.test(ua) && !isDesktopApp();
}

let available: Promise<boolean> | null = null;
function installerAvailable(): Promise<boolean> {
  available ??= fetch('/api/download')
    .then((r) => (r.ok ? r.json() : { windows: false }))
    .then((d: { windows?: boolean }) => !!d.windows)
    .catch(() => false);
  return available;
}

/** Mostra o convite? (Windows no navegador, instalador publicado e, se `dismissible`, não dispensado.) */
function useDesktopInvite(dismissible: boolean) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!isWindowsBrowser()) return;
    if (dismissible && Date.now() - Number(readLocal(DISMISS_KEY) ?? 0) < DISMISS_MS) return;
    let alive = true;
    void installerAvailable().then((ok) => alive && setShow(ok));
    return () => {
      alive = false;
    };
  }, [dismissible]);
  const dismiss = () => {
    writeLocal(DISMISS_KEY, String(Date.now()));
    setShow(false);
  };
  return { show, dismiss };
}

/**
 * No Windows o app para instalar é o nosso (Rust, com o ícone nos jogos). Sem o manifesto, o Chrome e
 * o Edge não oferecem "Instalar Concord" (a versão web, que não tem o ícone). No celular e nos outros
 * sistemas a versão web continua instalável.
 */
export function preferDesktopAppOnWindows() {
  if (!isWindowsBrowser()) return;
  document.querySelector('link[rel="manifest"]')?.remove();
}

/** Instalador do app para Windows disponível para este navegador (para o menu do usuário). */
export function useDesktopDownload(): boolean {
  return useDesktopInvite(false).show;
}

/** Barra no topo do app (como a de "sem conexão"). */
export function DesktopAppBar() {
  const { show, dismiss } = useDesktopInvite(true);
  if (!show) return null;
  return (
    <div className="desktop-bar" role="region" aria-label="App para Windows">
      <Monitor size={16} className="desktop-bar-icon" />
      <span className="desktop-bar-text">
        <strong>O Concord tem app para Windows.</strong> Fica na bandeja, abre com um clique e mostra um ícone flutuante
        nos jogos.
      </span>
      <a className="btn primary sm" href={DESKTOP_DOWNLOAD} download>
        <Download size={14} /> Baixar para Windows
      </a>
      <button type="button" className="icon-btn xs" onClick={dismiss} title="Agora não" aria-label="Dispensar o convite do app para Windows">
        <X size={16} />
      </button>
    </div>
  );
}

/** Link discreto embaixo do cartão de login (não some ao dispensar a barra). */
export function DesktopAppLink() {
  const { show } = useDesktopInvite(false);
  if (!show) return null;
  return (
    <a className="auth-desktop" href={DESKTOP_DOWNLOAD} download>
      <Download size={15} /> Baixar o app para Windows
    </a>
  );
}

// ---------------------------------------------------------------------------
// Ponte com o app desktop (comandos do Tauri liberados só para a página do servidor)
// ---------------------------------------------------------------------------

/** Onde o ícone fica no monitor do jogo (mesmos nomes do app, em overlay.rs). */
export const OVERLAY_POSITIONS = [
  { id: 'top-left', label: 'Em cima, à esquerda' },
  { id: 'top', label: 'Em cima, no meio' },
  { id: 'top-right', label: 'Em cima, à direita' },
  { id: 'left', label: 'Na lateral esquerda, no meio' },
  { id: 'right', label: 'Na lateral direita, no meio' },
  { id: 'bottom-left', label: 'Embaixo, à esquerda' },
  { id: 'bottom', label: 'Embaixo, no meio' },
  { id: 'bottom-right', label: 'Embaixo, à direita' },
] as const;
export type OverlayPosition = (typeof OVERLAY_POSITIONS)[number]['id'];

/** Ícone flutuante nos jogos: liga/desliga, lado do ícone em px e posição. */
export type OverlaySettings = { enabled: boolean; size: number; position: OverlayPosition };
export const OVERLAY_SIZES = [24, 36, 48, 72] as const;

type TauriInternals = { invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T> };

function desktopInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const tauri = (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;
  if (typeof tauri?.invoke !== 'function') return Promise.reject(new Error('Fora do app desktop.'));
  return tauri.invoke<T>(cmd, args);
}

export const desktopOverlay = {
  // Versões do app sem posição: fica no meio da lateral esquerda, como antes.
  get: () => desktopInvoke<OverlaySettings>('overlay_settings').then((s) => ({ ...s, position: s.position ?? 'left' })),
  set: (settings: OverlaySettings) => desktopInvoke<OverlaySettings>('set_overlay_settings', { settings }),
};

// ---------------------------------------------------------------------------
// Chamada no ícone flutuante: quem está na chamada e quem fala (estilo Discord)
// ---------------------------------------------------------------------------

type OverlayCall = {
  channel: string;
  members: { name: string; avatar: string | null; color: string | null; speaking: boolean; muted: boolean; deafened: boolean }[];
};

function currentCall(): OverlayCall | null {
  const v = useVoice.getState();
  if (v.status !== 'connected' || !v.serverId || !v.channelId) return null;
  const d = useApp.getState().details[v.serverId];
  const list = d?.voice[v.channelId] ?? [];
  if (!list.length) return null;
  const members = new Map(d!.members.map((m) => [m.id, m]));
  const abs = (u: string | null | undefined) => (u ? new URL(u, location.origin).href : null);
  return {
    channel: d!.channels.find((c) => c.id === v.channelId)?.name ?? '',
    members: list.map((p) => {
      const m = members.get(p.userId);
      return {
        name: m?.displayName ?? 'Usuário',
        avatar: abs(m?.avatarUrl),
        color: m?.avatarColor ?? null,
        speaking: !!v.speaking[p.socketId],
        muted: p.muted || p.serverMuted,
        deafened: p.deafened || p.serverDeafened,
      };
    }),
  };
}

/** Só no app desktop: manda a chamada atual para o ícone flutuante a cada mudança. Devolve o "parar". */
export function syncOverlayCall(): () => void {
  if (!isDesktopApp()) return () => {};
  let last = '';
  let pending = false;
  const send = () => {
    pending = false;
    const call = currentCall();
    const json = JSON.stringify(call);
    if (json === last) return;
    last = json;
    // Versões antigas do app não têm o comando: ignora.
    desktopInvoke('set_overlay_call', { call }).catch(() => {});
  };
  const schedule = () => {
    if (pending) return;
    pending = true;
    queueMicrotask(send);
  };
  const offVoice = useVoice.subscribe(schedule);
  const offApp = useApp.subscribe(schedule);
  schedule();
  return () => {
    offVoice();
    offApp();
    desktopInvoke('set_overlay_call', { call: null }).catch(() => {});
  };
}
