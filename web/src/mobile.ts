/**
 * Celular (I1): em tela estreita aparece um painel por vez.
 *   nav      barra de servidores + lista de canais (ou conversas)
 *   main     o canal aberto
 *   members  lista de membros, por cima do canal
 * Os painéis mudam por toque (abrir um canal vai para `main`), pelo botão de menu
 * no cabeçalho, por gesto de deslizar e pelo botão "voltar" do aparelho.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { useApp } from './state';

export type MobilePane = 'nav' | 'main' | 'members';

// Em pé (largura) ou deitado (pouca altura numa tela de toque). Mesmas condições do CSS.
const QUERY = '(max-width: 760px), (max-height: 520px) and (pointer: coarse)';
const mql = typeof window !== 'undefined' ? window.matchMedia(QUERY) : null;

export const isMobile = () => !!mql?.matches;

export function useIsMobile() {
  return useSyncExternalStore(
    (cb) => {
      mql?.addEventListener('change', cb);
      return () => mql?.removeEventListener('change', cb);
    },
    isMobile,
  );
}

const DEPTH: Record<MobilePane, number> = { nav: 0, main: 1, members: 2 };

/**
 * Muda o painel. Ao ir "para dentro" empilha uma entrada no histórico, para o botão
 * voltar do celular (ou do navegador) voltar um painel em vez de sair do app.
 */
export function showPane(pane: MobilePane) {
  const current = useApp.getState().mobilePane;
  if (current === pane) return;
  if (isMobile() && DEPTH[pane] > DEPTH[current]) {
    for (let d = DEPTH[current] + 1; d <= DEPTH[pane]; d++) history.pushState({ odPane: d }, '');
  } else if (isMobile() && DEPTH[pane] < DEPTH[current] && (history.state as { odPane?: number } | null)?.odPane) {
    // Volta pelo histórico; o popstate aplica o painel.
    history.go(DEPTH[pane] - DEPTH[current]);
    return;
  }
  useApp.setState({ mobilePane: pane });
}

const PANE_AT: MobilePane[] = ['nav', 'main', 'members'];

/** Botão voltar e gestos de deslizar. Usado uma vez, no Shell. */
export function useMobileNavigation(canShowMembers: boolean) {
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const depth = (e.state as { odPane?: number } | null)?.odPane ?? 0;
      useApp.setState({ mobilePane: PANE_AT[Math.min(depth, 2)]! });
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    let start: { x: number; y: number; t: number } | null = null;
    const onStart = (e: TouchEvent) => {
      if (!isMobile() || e.touches.length !== 1) return (start = null);
      // Não briga com áreas que rolam na horizontal nem com controles deslizantes.
      const el = e.target as HTMLElement;
      if (el.closest('input[type=range], .no-swipe, textarea')) return (start = null);
      start = { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY, t: Date.now() };
    };
    const onEnd = (e: TouchEvent) => {
      if (!start) return;
      const t = e.changedTouches[0]!;
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      const quick = Date.now() - start.t < 600;
      start = null;
      if (!quick || Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      const pane = useApp.getState().mobilePane;
      if (dx > 0) {
        if (pane === 'members') showPane('main');
        else if (pane === 'main') showPane('nav');
      } else {
        if (pane === 'nav') showPane('main');
        else if (pane === 'main' && canShowMembers) showPane('members');
      }
    };
    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchend', onEnd, { passive: true });
    return () => {
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchend', onEnd);
    };
  }, [canShowMembers]);
}

// --- Instalar como app (PWA) -------------------------------------------------------

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let installEvent: InstallPromptEvent | null = null;
const installListeners = new Set<() => void>();
const notifyInstall = () => installListeners.forEach((l) => l());

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    // Guarda o convite do navegador para oferecer "Instalar app" no menu.
    e.preventDefault();
    installEvent = e as InstallPromptEvent;
    notifyInstall();
  });
  window.addEventListener('appinstalled', () => {
    installEvent = null;
    notifyInstall();
  });
}

/** O navegador permite instalar agora (Chrome, Edge, Android). */
export function useCanInstall() {
  return useSyncExternalStore(
    (cb) => {
      installListeners.add(cb);
      return () => installListeners.delete(cb);
    },
    () => !!installEvent,
  );
}

export async function installApp() {
  const ev = installEvent;
  if (!ev) return;
  installEvent = null;
  notifyInstall();
  await ev.prompt();
}

/**
 * Service worker: cache do app e notificações push. Em desenvolvimento vai como /sw.js?dev, que só
 * cuida das notificações (o cache atrapalharia o recarregamento do Vite).
 */
export function registerServiceWorker(dev = false) {
  if (!('serviceWorker' in navigator)) return;
  const register = () =>
    navigator.serviceWorker
      .register(dev ? '/sw.js?dev' : '/sw.js', { updateViaCache: 'none' })
      .catch((err) => console.warn('service worker:', err));
  if (document.readyState === 'complete') void register();
  else window.addEventListener('load', () => void register());
}
