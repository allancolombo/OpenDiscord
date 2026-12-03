/**
 * I2: menus de contexto. Clique direito (ou toque longo no celular) em
 * mensagens, pessoas, canais e servidores abre as ações disponíveis ali.
 */
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode, type TouchEvent as ReactTouchEvent } from 'react';
import { create } from 'zustand';
import { cls } from '../util';
import { uiZoom } from '../appearance';

export type MenuEntry =
  | { label: string; icon?: ReactNode; onClick: () => void; danger?: boolean; hint?: string }
  /** Conteúdo próprio dentro do menu (ex.: o controle de volume). Não fecha o menu ao usar. */
  | { key: string; content: ReactNode }
  | 'sep'
  | null
  | false
  | undefined;

interface MenuState {
  open: {
    x: number;
    y: number;
    title?: string;
    items: Exclude<MenuEntry, null | false | undefined>[];
    /** aberto por um botão: fica colado nele (acima, se couber) e clicar nele de novo fecha */
    anchor?: HTMLElement;
  } | null;
}

export const useMenu = create<MenuState>(() => ({ open: null }));

export const closeContextMenu = () => useMenu.setState({ open: null });

/** Botão que acabou de fechar o próprio menu: o clique que vem logo depois não reabre. */
let justClosed: { el: HTMLElement; at: number } | null = null;

function cleanItems(items: MenuEntry[]) {
  const clean: Exclude<MenuEntry, null | false | undefined>[] = [];
  for (const it of items) {
    if (!it) continue;
    if (it === 'sep' && (clean.length === 0 || clean[clean.length - 1] === 'sep')) continue;
    clean.push(it);
  }
  while (clean[clean.length - 1] === 'sep') clean.pop();
  return clean;
}

/** Abre o menu na posição do clique. Entradas falsas são ignoradas; separadores repetidos somem. */
export function openContextMenu(e: { clientX: number; clientY: number; preventDefault?: () => void; stopPropagation?: () => void }, items: MenuEntry[], title?: string) {
  e.preventDefault?.();
  e.stopPropagation?.();
  const clean = cleanItems(items);
  if (clean.length === 0) return;
  useMenu.setState({ open: { x: e.clientX, y: e.clientY, title, items: clean } });
}

/**
 * Abre o menu a partir de um botão (ex.: "▾" do microfone, "…", painel de sons):
 * acima dele quando couber, senão abaixo. Clicar de novo no botão fecha.
 */
export function openMenuAt(anchor: HTMLElement, items: MenuEntry[], title?: string) {
  if (justClosed?.el === anchor && performance.now() - justClosed.at < 400) {
    justClosed = null;
    return;
  }
  const clean = cleanItems(items);
  if (clean.length === 0) return;
  const r = anchor.getBoundingClientRect();
  useMenu.setState({ open: { x: r.left, y: r.top, title, items: clean, anchor } });
}

/**
 * Props para um elemento: clique direito e toque longo (500 ms parado) abrem o menu.
 * `build` só roda na hora de abrir, então pode ler o estado atual.
 */
export function contextMenuProps(build: () => MenuEntry[], title?: string | (() => string | undefined)) {
  let timer: number | undefined;
  let start: { x: number; y: number } | null = null;
  const t = () => (typeof title === 'function' ? title() : title);
  return {
    onContextMenu: (e: ReactMouseEvent) => openContextMenu(e, build(), t()),
    onTouchStart: (e: ReactTouchEvent) => {
      const touch = e.touches[0];
      if (!touch || e.touches.length > 1) return;
      start = { x: touch.clientX, y: touch.clientY };
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (start) openContextMenu({ clientX: start.x, clientY: start.y }, build(), t());
        start = null;
      }, 500);
    },
    onTouchMove: (e: ReactTouchEvent) => {
      const touch = e.touches[0];
      if (start && touch && Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > 10) {
        window.clearTimeout(timer);
        start = null;
      }
    },
    onTouchEnd: () => {
      window.clearTimeout(timer);
      start = null;
    },
  };
}

export function ContextMenuHost() {
  const open = useMenu((s) => s.open);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [focus, setFocus] = useState(-1);

  // Mantém o menu dentro da tela.
  useLayoutEffect(() => {
    if (!open || !ref.current) return setPos(null);
    // Com a escala da interface (I4), as coordenadas do mouse estão em pixels da tela.
    const z = uiZoom();
    const r = ref.current.getBoundingClientRect();
    const x = open.x / z;
    const y = open.y / z;
    const w = r.width / z;
    const h = r.height / z;
    const vw = window.innerWidth / z;
    const vh = window.innerHeight / z;
    const left = Math.max(8, Math.min(x, vw - w - 8));
    let top: number;
    if (open.anchor) {
      const a = open.anchor.getBoundingClientRect();
      const at = a.top / z;
      const ab = a.bottom / z;
      top = at - h - 8 >= 8 ? at - h - 8 : Math.min(ab + 8, vh - h - 8);
    } else {
      top = y + h + 8 > vh ? Math.max(8, y - h) : y;
    }
    setPos({ left, top: Math.max(8, top) });
    setFocus(-1);
    ref.current.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = () => closeContextMenu();
    // Esc fecha mesmo se o foco estiver em outro lugar (ex.: a caixa de mensagem).
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    window.addEventListener('keydown', onKey, true);
    const onDown = (e: Event) => {
      if (ref.current?.contains(e.target as Node)) return;
      // Clique no próprio botão que abriu: fecha agora e o clique não reabre.
      if (open.anchor?.contains(e.target as Node)) justClosed = { el: open.anchor, at: performance.now() };
      close();
    };
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('touchstart', onDown, true);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    // Rolar a página fecha; rolar dentro do próprio menu (ex.: muitos sons) não.
    const onScroll = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    document.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('touchstart', onDown, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
      document.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

  if (!open) return null;
  // As setas percorrem só os itens clicáveis (o conteúdo próprio usa as setas para si).
  const actions = open.items.map((it, i) => (it === 'sep' || 'content' in it ? -1 : i)).filter((i) => i >= 0);
  const move = (dir: 1 | -1) => {
    const at = actions.indexOf(focus);
    const next = actions[(at + dir + actions.length) % actions.length] ?? -1;
    setFocus(next);
    (ref.current?.querySelector(`[data-i="${next}"]`) as HTMLElement | null)?.focus();
  };

  return (
    <div
      ref={ref}
      className="context-menu"
      role="menu"
      aria-label={open.title ?? 'Ações'}
      tabIndex={-1}
      style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: 'hidden' }}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          closeContextMenu();
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          move(1);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          move(-1);
        }
      }}
    >
      {open.title && <div className="context-menu-title truncate">{open.title}</div>}
      {open.items.map((it, i) =>
        it === 'sep' ? (
          <div key={i} className="menu-sep" role="separator" />
        ) : 'content' in it ? (
          <div
            key={it.key}
            className="context-menu-custom"
            // O slider usa as setas; só o Esc sobe para fechar o menu.
            onKeyDown={(e) => e.key !== 'Escape' && e.stopPropagation()}
          >
            {it.content}
          </div>
        ) : (
          <button
            key={i}
            data-i={i}
            role="menuitem"
            className={cls('context-menu-item', it.danger && 'danger')}
            onClick={() => {
              closeContextMenu();
              it.onClick();
            }}
          >
            {it.icon && <span className="context-menu-icon">{it.icon}</span>}
            <span className="truncate">{it.label}</span>
            {it.hint && <kbd className="context-menu-hint">{it.hint}</kbd>}
          </button>
        ),
      )}
    </div>
  );
}
