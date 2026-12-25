/**
 * Celular (I1): em tela estreita aparece um painel por vez.
 *   nav      barra de servidores + lista de canais (ou conversas)
 *   main     o canal aberto
 *   members  lista de membros, por cima do canal
 * Os painéis mudam por toque (abrir um canal vai para `main`), pelo botão de menu
 * no cabeçalho, puxando com o dedo (o painel acompanha) e pelo botão "voltar" do aparelho.
 * Puxar uma mensagem para a esquerda responde a ela.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { calm, zoomOf } from './motion';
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
  if (!settling) document.querySelector('.app')?.removeAttribute('data-still');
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
      if (!settling) document.querySelector('.app')?.removeAttribute('data-still');
      const depth = (e.state as { odPane?: number } | null)?.odPane ?? 0;
      useApp.setState({ mobilePane: PANE_AT[Math.min(depth, 2)]! });
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => wireSwipes(canShowMembers), [canShowMembers]);
}

// --- Puxar com o dedo ---------------------------------------------------------------

/** O dedo já terminou o movimento: a troca de painel que vem agora não anima de novo (`data-still`). */
let settling = false;

/** Áreas com gesto próprio, ou por cima do app: o dedo ali não puxa painel. */
const OWN_GESTURE =
  'input, textarea, select, video, .no-swipe, .table-stage, .office-stage, .cropper-stage, .modal-backdrop, .viewer-backdrop, .context-menu, .emoji-picker, .composer-picker, .badge-notice, .toast';
/** Distância (px) que a mensagem anda até valer como resposta. */
const REPLY_AT = 58;

interface Pull {
  /** Move o que acompanha o dedo. */
  move(dx: number): void;
  /** Soltou: `fast` é a velocidade em px/ms, com sinal. */
  end(dx: number, fast: number): void;
  cancel(): void;
}

function scrollsSideways(el: Element | null) {
  for (let x = el; x && x !== document.body; x = x.parentElement) {
    if (x.scrollWidth > x.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(x).overflowX)) return true;
  }
  return false;
}

const glideTo = (el: HTMLElement, from: string, to: string) =>
  el.animate({ translate: [from, to] }, { duration: calm() ? 0 : 200, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', fill: 'forwards' });

/** Puxa um painel. `parts` diz onde cada parte fica quando o painel de destino está `p` aberto (0 a 1). */
function pullPane(app: HTMLElement, name: 'nav' | 'members', to: MobilePane, sign: 1 | -1, size: number, parts: [HTMLElement, (p: number) => string][]): Pull {
  app.removeAttribute('data-still');
  app.dataset.pull = name;
  const at = (dx: number) => Math.max(0, Math.min(1, (dx * sign) / size));
  const place = (p: number) => parts.forEach(([el, where]) => (el.style.translate = where(p)));
  const clean = (runs: Animation[] = []) => {
    delete app.dataset.pull;
    for (const [el] of parts) el.style.translate = '';
    for (const r of runs) r.cancel();
  };
  place(0);
  const finish = (dx: number, open: boolean) => {
    const from = at(dx);
    const runs = parts.map(([el, where]) => glideTo(el, where(from), where(open ? 1 : 0)));
    // Até a troca terminar, o painel não volta a fazer a entrada dele.
    app.dataset.still = '';
    let done = false;
    const after = () => {
      if (done) return;
      done = true;
      if (!open) return clean(runs);
      settling = true;
      const end = () => {
        off();
        window.clearTimeout(limit);
        settling = false;
        // O React já trocou `data-pane` quando este quadro começa.
        requestAnimationFrame(() => clean(runs));
      };
      const off = useApp.subscribe((s) => s.mobilePane === to && end());
      const limit = window.setTimeout(end, 500);
      showPane(to);
    };
    runs[0]?.finished.then(after, after);
    window.setTimeout(after, 320);
  };
  return {
    move: (dx) => place(at(dx)),
    end: (dx, fast) => finish(dx, fast * sign > 0.35 || (at(dx) > 0.4 && fast * sign > -0.2)),
    cancel: () => clean(),
  };
}

/** Puxa a mensagem para responder: passou do ponto, a seta acende e o celular dá um toque. */
function pullReply(msg: HTMLElement, reply: HTMLElement): Pull {
  const mark = document.createElement('span');
  mark.className = 'swipe-reply';
  mark.ariaHidden = 'true';
  mark.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>';
  msg.append(mark);
  const zoom = zoomOf(msg);
  let armed = false;
  let shown = 0;
  // Depois do ponto, a mensagem pesa: quase não anda mais.
  const heavy = (dx: number) => Math.min(0, dx > -REPLY_AT ? dx : -REPLY_AT - (-dx - REPLY_AT) * 0.18);
  const back = () => {
    const run = glideTo(msg, `${shown}px 0`, '0 0');
    msg.style.translate = '';
    const clean = () => {
      run.cancel();
      mark.remove();
    };
    run.finished.then(clean, () => mark.remove());
  };
  return {
    move(dx) {
      shown = heavy(dx / zoom);
      msg.style.translate = `${shown}px 0`;
      mark.style.opacity = String(Math.min(1, -shown / REPLY_AT));
      const now = shown <= -REPLY_AT;
      if (now === armed) return;
      armed = now;
      mark.toggleAttribute('data-armed', armed);
      if (armed) navigator.vibrate?.(8);
    },
    end() {
      back();
      if (armed) reply.click();
    },
    cancel: back,
  };
}

/** Decide, no primeiro movimento de lado, o que o dedo está puxando. */
function startPull(target: Element, right: boolean, canShowMembers: boolean): Pull | null {
  const app = document.querySelector<HTMLElement>('.app');
  const part = (name: string) => app?.querySelector<HTMLElement>(`:scope > ${name}`) ?? null;
  const [main, rail, side, members, shade] = [part('.main'), part('.rail'), part('.sidebar'), part('.members'), part('.mobile-backdrop')];
  if (!app || !main || !rail || !side) return null;
  const pane = useApp.getState().mobilePane;
  // O dedo anda em pixels da tela; os painéis, em pixels do app (que pode estar com zoom).
  const width = app.getBoundingClientRect().width;
  const panel = Math.min(300 * zoomOf(app), width * 0.85);
  const under = (p: number) => `${(p - 1) * app.clientWidth * 0.22}px 0`;
  if (pane === 'main' && right) return pullPane(app, 'nav', 'nav', 1, width, [[main, (p) => `${p * 100}% 0`], [rail, under], [side, under]]);
  if (pane === 'nav' && !right) return pullPane(app, 'nav', 'main', -1, width, [[main, (p) => `${(1 - p) * 100}% 0`], [rail, (p) => under(1 - p)], [side, (p) => under(1 - p)]]);
  if (pane === 'main') {
    const msg = target.closest<HTMLElement>('.msg');
    const reply = msg?.querySelector<HTMLElement>('[data-reply]');
    if (msg && reply) return pullReply(msg, reply);
    if (!canShowMembers) return null;
    if (members) return pullPane(app, 'members', 'members', -1, panel, [[members, (p) => `${(1 - p) * 100}% 0`]]);
    return { move: () => undefined, end: (dx) => void (dx < -60 && showPane('members')), cancel: () => undefined };
  }
  if (pane === 'members' && right) {
    if (!members) return { move: () => undefined, end: (dx) => void (dx > 60 && showPane('main')), cancel: () => undefined };
    const pull = pullPane(app, 'members', 'main', 1, panel, [[members, (p) => `${p * 100}% 0`]]);
    return { ...pull, move: (dx) => (pull.move(dx), shade && (shade.style.opacity = String(1 - Math.min(1, Math.max(0, dx) / panel)))), end: (dx, fast) => (shade && (shade.style.opacity = ''), pull.end(dx, fast)) };
  }
  return null;
}

function wireSwipes(canShowMembers: boolean) {
  let start: { x: number; y: number; target: Element } | null = null;
  let pull: Pull | null = null;
  let last = { x: 0, t: 0, fast: 0 };

  const drop = () => {
    pull?.cancel();
    pull = null;
    start = null;
  };
  const onStart = (e: TouchEvent) => {
    if (pull || e.touches.length !== 1) return drop();
    const target = e.target instanceof Element ? e.target : null;
    start = null;
    // Não briga com áreas que rolam para os lados, controles deslizantes, texto sendo selecionado nem painel ainda em movimento.
    if (!isMobile() || !target || settling || document.querySelector('.app[data-pull]') || target.closest(OWN_GESTURE) || scrollsSideways(target) || !getSelection()?.isCollapsed) return;
    start = { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY, target };
  };
  const onMove = (e: TouchEvent) => {
    if (!start) return;
    const { clientX: x, clientY: y } = e.touches[0]!;
    let dx = x - start.x;
    if (!pull) {
      if (Math.hypot(dx, y - start.y) < 12) return;
      if (Math.abs(dx) < Math.abs(y - start.y) * 1.4) return void (start = null);
      pull = startPull(start.target, dx > 0, canShowMembers);
      if (!pull) return void (start = null);
      // Conta a partir daqui, para o painel não pular os primeiros pixels.
      start.x = x;
      last = { x, t: performance.now(), fast: 0 };
      dx = 0;
    }
    const now = performance.now();
    if (now > last.t) last = { x, t: now, fast: last.fast * 0.4 + ((x - last.x) / (now - last.t)) * 0.6 };
    pull.move(dx);
  };
  const onEnd = (e: TouchEvent) => {
    // Parou antes de soltar: a velocidade de antes não conta.
    if (pull && start) pull.end(e.changedTouches[0]!.clientX - start.x, performance.now() - last.t > 90 ? 0 : last.fast);
    pull = null;
    start = null;
  };
  window.addEventListener('touchstart', onStart, { passive: true });
  window.addEventListener('touchmove', onMove, { passive: true });
  window.addEventListener('touchend', onEnd, { passive: true });
  window.addEventListener('touchcancel', drop, { passive: true });
  return () => {
    drop();
    window.removeEventListener('touchstart', onStart);
    window.removeEventListener('touchmove', onMove);
    window.removeEventListener('touchend', onEnd);
    window.removeEventListener('touchcancel', drop);
  };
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
