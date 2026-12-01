/**
 * I2: menus de contexto. Clique direito (ou toque longo no celular) em
 * mensagens, pessoas, canais e servidores abre as ações disponíveis ali.
 */
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode, type TouchEvent as ReactTouchEvent } from 'react';
import { create } from 'zustand';
import { cls } from '../util';

export type MenuEntry =
  | { label: string; icon?: ReactNode; onClick: () => void; danger?: boolean; hint?: string }
  /** Conteúdo próprio dentro do menu (ex.: o controle de volume). Não fecha o menu ao usar. */
  | { key: string; content: ReactNode }
  | 'sep'
  | null
  | false
  | undefined;

interface MenuState {
  open: { x: number; y: number; title?: string; items: Exclude<MenuEntry, null | false | undefined>[] } | null;
}

const useMenu = create<MenuState>(() => ({ open: null }));

export const closeContextMenu = () => useMenu.setState({ open: null });

/** Abre o menu na posição do clique. Entradas falsas são ignoradas; separadores repetidos somem. */
export function openContextMenu(e: { clientX: number; clientY: number; preventDefault?: () => void; stopPropagation?: () => void }, items: MenuEntry[], title?: string) {
  e.preventDefault?.();
  e.stopPropagation?.();
  const clean: Exclude<MenuEntry, null | false | undefined>[] = [];
  for (const it of items) {
    if (!it) continue;
    if (it === 'sep' && (clean.length === 0 || clean[clean.length - 1] === 'sep')) continue;
    clean.push(it);
  }
  while (clean[clean.length - 1] === 'sep') clean.pop();
  if (clean.length === 0) return;
  useMenu.setState({ open: { x: e.clientX, y: e.clientY, title, items: clean } });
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
    const r = ref.current.getBoundingClientRect();
    const left = Math.max(8, Math.min(open.x, window.innerWidth - r.width - 8));
    const top = open.y + r.height + 8 > window.innerHeight ? Math.max(8, open.y - r.height) : open.y;
    setPos({ left, top });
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
      if (!ref.current?.contains(e.target as Node)) close();
    };
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('touchstart', onDown, true);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    document.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('touchstart', onDown, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
      document.removeEventListener('scroll', close, true);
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
      style={pos ? { left: pos.left, top: pos.top } : { left: open.x, top: open.y, visibility: 'hidden' }}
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
