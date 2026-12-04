/**
 * App para Windows: um jogo por link que o site não deixa abrir num <iframe> (X-Frame-Options,
 * frame-ancestors; o Poki, por exemplo) abre numa segunda página do app, por cima do quadro da
 * atividade (desktop/src-tauri/src/game_view.rs). Para o site é uma página comum, então ele abre.
 *
 * Daqui o app fica sabendo onde está o quadro (rolar, redimensionar, trocar o destaque, janelinha
 * no canto) e quando esconder o jogo: algo desta página por cima dele (uma janela, um menu) ou o
 * quadro pequeno demais. A página do jogo fica sempre por cima desta, então sem esconder ela
 * cobriria o que abre aqui.
 */
import { create } from 'zustand';
import { desktopInvoke, isDesktopApp } from '../components/DesktopApp';

/** O app sabe abrir o jogo assim? Os apps de antes desta versão não sabem: neles o jogo abre fora. */
export const useGameView = create<{ supported: boolean }>(() => ({ supported: false }));

if (isDesktopApp()) {
  // Também fecha um jogo que tenha ficado aberto de antes de a página recarregar.
  desktopInvoke('game_view_close').then(
    () => useGameView.setState({ supported: true }),
    () => {},
  );
}

type Bounds = { x: number; y: number; width: number; height: number };

/** Menor área em que vale mostrar o jogo (px da página). */
const MIN_SIDE = 40;
/** De quanto em quanto tempo conferir se algo cobre o jogo (ms). */
const COVER_CHECK_MS = 120;

/** Margem dos pontos conferidos: os cantos do quadro são arredondados (o clique ali cai no palco). */
const COVER_INSET = 16;

/**
 * Algo da página está por cima da área? Confere uma grade de pontos dentro dela. Avisos passivos
 * (role="status": o aviso de baixo, "Insígnia nova!") não contam: o jogo não some no meio da partida
 * por causa deles. Janelas, menus e balões que a pessoa abre contam.
 */
function covered(area: HTMLElement, r: DOMRect): boolean {
  const inset = Math.min(COVER_INSET, r.width / 4, r.height / 4);
  for (let i = 0; i < 5; i++) {
    for (let j = 0; j < 4; j++) {
      const x = r.left + inset + ((r.width - 2 * inset) * i) / 4;
      const y = r.top + inset + ((r.height - 2 * inset) * j) / 3;
      const el = document.elementFromPoint(x, y);
      if (el && el !== area && !area.contains(el) && !el.closest('[role="status"]')) return true;
    }
  }
  return false;
}

/** Quantas vezes o jogo foi posto numa área (só a última pode fechar o jogo). */
let attached = 0;

export type GameView = {
  /** O teclado vai para o jogo (ao entrar em tela cheia). */
  focus(): void;
  /** Fecha o jogo e para de acompanhar a área. */
  stop(): void;
};

/**
 * Abre o jogo por cima de `area` e o mantém lá. `hidden()`: esconder agora (ex.: quadro pequeno).
 * `onFail`: o app não conseguiu abrir (aí o jogo fica numa janela à parte, como no navegador).
 */
export function attachGameView(area: HTMLElement, url: string, opts: { hidden: () => boolean; onFail: () => void }): GameView {
  const me = ++attached;
  let state: 'idle' | 'opening' | 'open' | 'stopped' = 'idle';
  /** O que o app mostra agora: posição ou 'hidden'. */
  let sent = '';
  let wantFocus = false;
  let isCovered = false;
  let checkedAt = -Infinity;
  let raf = 0;
  const close = () => void desktopInvoke('game_view_close').catch(() => {});

  const tick = (now: number) => {
    raf = requestAnimationFrame(tick);
    const r = area.getBoundingClientRect();
    const usable = area.isConnected && !opts.hidden() && r.width >= MIN_SIDE && r.height >= MIN_SIDE;
    if (!usable) isCovered = false;
    else if (now - checkedAt >= COVER_CHECK_MS) {
      checkedAt = now;
      isCovered = covered(area, r);
    }
    // A página mede em px da página; o app posiciona em px da tela.
    const d = window.devicePixelRatio || 1;
    const bounds: Bounds | null =
      usable && !isCovered ? { x: r.left * d, y: r.top * d, width: r.width * d, height: r.height * d } : null;
    const key = bounds
      ? [bounds.x, bounds.y, bounds.width, bounds.height].map(Math.round).join('|')
      : 'hidden';

    if (state === 'idle') {
      // Abre só quando dá para mostrar (no lugar certo desde o começo).
      if (!bounds) return;
      state = 'opening';
      desktopInvoke('game_view_open', { url, bounds }).then(
        () => {
          if (state === 'stopped') {
            if (me === attached) close();
            return;
          }
          state = 'open';
          sent = key;
        },
        () => {
          if (state === 'stopped') return;
          state = 'stopped';
          cancelAnimationFrame(raf);
          opts.onFail();
        },
      );
      return;
    }
    if (state !== 'open' || (key === sent && !(wantFocus && bounds))) return;
    const focus = wantFocus && !!bounds;
    if (focus) wantFocus = false;
    sent = key;
    void desktopInvoke('game_view_place', { bounds, focus }).catch(() => {});
  };
  raf = requestAnimationFrame(tick);

  return {
    focus: () => {
      wantFocus = true;
    },
    stop: () => {
      if (state === 'stopped') return;
      state = 'stopped';
      cancelAnimationFrame(raf);
      // Se outro quadro já pôs o jogo dele, o app já trocou um pelo outro: não fecha o novo.
      if (me === attached) close();
    },
  };
}
