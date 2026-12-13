/**
 * I2: menus de contexto. Clique direito (ou toque longo no celular) em
 * mensagens, pessoas, canais e servidores abre as ações disponíveis ali.
 *
 * Além das ações simples, o menu tem o que o Discord usa no menu de pessoas:
 * caixas de seleção à direita (que não fecham o menu) e submenus com seta.
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
  type TouchEvent as ReactTouchEvent,
} from 'react';
import { create } from 'zustand';
import { Check, ChevronRight } from 'lucide-react';
import { cls } from '../util';
import { uiZoom } from '../appearance';
import { placeMenu } from '../menuPlacement';

export interface MenuAction {
  label: string;
  icon?: ReactNode;
  onClick?: () => void;
  danger?: boolean;
  hint?: string;
  disabled?: boolean;
  /**
   * Caixa de seleção à direita. É um hook (ex.: `() => useVoice((s) => s.muted)`): o item
   * acompanha o estado enquanto o menu está aberto, e clicar não fecha o menu.
   */
  useChecked?: () => boolean;
  /** Submenu que abre ao passar o mouse, ao clicar ou com a seta para a direita. */
  submenu?: MenuEntry[];
}

export type MenuEntry =
  | MenuAction
  /** Conteúdo próprio dentro do menu (ex.: o controle de volume). Não fecha o menu ao usar. */
  | { key: string; content: ReactNode }
  | 'sep'
  | null
  | false
  | undefined;

type CleanEntry = Exclude<MenuEntry, null | false | undefined>;

interface MenuState {
  open: {
    /** muda a cada abertura: o menu novo nasce do zero (os itens usam hooks) */
    id: number;
    x: number;
    y: number;
    title?: string;
    /** o título só vai para leitores de tela (menu de pessoas, como no Discord) */
    hideTitle?: boolean;
    items: CleanEntry[];
    /** aberto por um botão: fica colado nele (acima, se couber) e clicar nele de novo fecha */
    anchor?: HTMLElement;
  } | null;
}

export const useMenu = create<MenuState>(() => ({ open: null }));

export const closeContextMenu = () => useMenu.setState({ open: null });

let openCount = 0;

/** Botão que acabou de fechar o próprio menu: o clique que vem logo depois não reabre. */
let justClosed: { el: HTMLElement; at: number } | null = null;

function cleanItems(items: MenuEntry[]) {
  const clean: CleanEntry[] = [];
  for (const it of items) {
    if (!it) continue;
    if (it === 'sep' && (clean.length === 0 || clean[clean.length - 1] === 'sep')) continue;
    // Submenu sem nada dentro não aparece.
    if (it !== 'sep' && 'label' in it && it.submenu && cleanItems(it.submenu).length === 0) continue;
    clean.push(it);
  }
  while (clean[clean.length - 1] === 'sep') clean.pop();
  return clean;
}

export interface MenuOptions {
  hideTitle?: boolean;
}

/** Abre o menu na posição do clique. Entradas falsas são ignoradas; separadores repetidos somem. */
export function openContextMenu(
  e: { clientX: number; clientY: number; preventDefault?: () => void; stopPropagation?: () => void },
  items: MenuEntry[],
  title?: string,
  opts: MenuOptions = {},
) {
  e.preventDefault?.();
  e.stopPropagation?.();
  const clean = cleanItems(items);
  if (clean.length === 0) return;
  useMenu.setState({ open: { id: ++openCount, x: e.clientX, y: e.clientY, title, hideTitle: opts.hideTitle, items: clean } });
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
  useMenu.setState({ open: { id: ++openCount, x: r.left, y: r.top, title, items: clean, anchor } });
}

/**
 * Props para um elemento: clique direito e toque longo (500 ms parado) abrem o menu.
 * `build` só roda na hora de abrir, então pode ler o estado atual.
 */
export function contextMenuProps(build: () => MenuEntry[], title?: string | (() => string | undefined), opts: MenuOptions = {}) {
  let timer: number | undefined;
  let start: { x: number; y: number } | null = null;
  const t = () => (typeof title === 'function' ? title() : title);
  return {
    onContextMenu: (e: ReactMouseEvent) => openContextMenu(e, build(), t(), opts),
    onTouchStart: (e: ReactTouchEvent) => {
      const touch = e.touches[0];
      if (!touch || e.touches.length > 1) return;
      start = { x: touch.clientX, y: touch.clientY };
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (start) openContextMenu({ clientX: start.x, clientY: start.y }, build(), t(), opts);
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
  const [pos, setPos] = useState<Placement | null>(null);

  // Mantém o menu dentro da tela.
  useLayoutEffect(() => {
    if (!open || !ref.current) return setPos(null);
    const place = () => {
      const el = ref.current;
      if (!el) return;
      const z = uiZoom();
      const viewport = window.visualViewport;
      const bounds = { left: (viewport?.offsetLeft ?? 0) / z, top: (viewport?.offsetTop ?? 0) / z,
        width: (viewport?.width ?? window.innerWidth) / z, height: (viewport?.height ?? window.innerHeight) / z };
      const r = el.getBoundingClientRect();
      const a = open.anchor?.getBoundingClientRect();
      setPos({ id: open.id, ...placeMenu(open.x / z, open.y / z, r.width / z, el.scrollHeight, bounds,
        a ? { top: a.top / z, bottom: a.bottom / z } : undefined) });
    };
    place();
    window.addEventListener('resize', place);
    window.visualViewport?.addEventListener('resize', place);
    window.visualViewport?.addEventListener('scroll', place);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    observer?.observe(ref.current);
    return () => {
      window.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('scroll', place);
      observer?.disconnect();
    };
  }, [open]);

  // O foco só entra depois de posicionar: escondido (visibility: hidden), o menu não aceita foco
  // e as setas do teclado não funcionavam.
  useLayoutEffect(() => {
    if (pos && !ref.current?.contains(document.activeElement)) ref.current?.focus({ preventScroll: true });
  }, [pos?.id]);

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
      // O submenu fica dentro do menu na página: clicar nele não fecha.
      if (ref.current?.contains(e.target as Node)) return;
      // Clique no próprio botão que abriu: fecha agora e o clique não reabre.
      if (open.anchor?.contains(e.target as Node)) justClosed = { el: open.anchor, at: performance.now() };
      close();
    };
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('touchstart', onDown, true);
    // Rolar a página fecha; rolar dentro do próprio menu (ex.: muitos sons, muitos cargos) não.
    const onScroll = (e: Event) => {
      // Abrir o teclado pode rolar o documento para revelar o campo. Não desmonta o formulário.
      if (ref.current?.contains(document.activeElement) && document.activeElement?.matches('input,textarea,[contenteditable="true"]')) return;
      if (!ref.current?.contains(e.target as Node)) close();
    };
    document.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('touchstart', onDown, true);
      document.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

  if (!open) return null;
  return (
    <MenuPanel
      key={open.id}
      panelRef={ref}
      items={open.items}
      title={open.title}
      hideTitle={open.hideTitle}
      // A posição do menu anterior não vale para este: ele é medido escondido e sem limite de altura.
      style={placementStyle(pos?.id === open.id ? pos : null)}
    />
  );
}

interface Placement {
  /** menu que foi medido (o principal); o submenu não precisa */
  id?: number;
  left: number;
  top: number;
  maxHeight?: number;
}

const placementStyle = (pos: Placement | null): CSSProperties =>
  pos
    ? { left: pos.left, top: pos.top, ...(pos.maxHeight ? { maxHeight: pos.maxHeight, overflowY: 'auto' } : {}) }
    : { left: 0, top: 0, visibility: 'hidden' };

/**
 * Uma lista do menu (o menu principal ou um submenu): setas para cima e para baixo
 * percorrem os itens, seta para a direita abre o submenu e para a esquerda volta.
 */
function MenuPanel({
  items,
  title,
  hideTitle,
  panelRef,
  style,
  className,
  onBack,
  onPointerEnter,
}: {
  items: CleanEntry[];
  title?: string;
  hideTitle?: boolean;
  panelRef: RefObject<HTMLDivElement | null>;
  style: CSSProperties;
  className?: string;
  /** só nos submenus: volta para o item que abriu */
  onBack?: () => void;
  onPointerEnter?: () => void;
}) {
  const [sub, setSub] = useState<{ index: number; keyboard: boolean } | null>(null);
  const switchTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(switchTimer.current), []);

  // As setas percorrem só os itens clicáveis (o conteúdo próprio usa as setas para si).
  const actions = items.map((it, i) => (it === 'sep' || 'content' in it || it.disabled ? -1 : i)).filter((i) => i >= 0);
  const focusItem = (i: number) => (panelRef.current?.querySelector(`:scope > [data-i="${i}"]`) as HTMLElement | null)?.focus();
  /** item focado desta lista (lido da página: teclas seguidas não esperam o React desenhar) */
  const focused = () => {
    const a = document.activeElement as HTMLElement | null;
    return a?.parentElement === panelRef.current && a?.dataset.i ? Number(a.dataset.i) : -1;
  };
  const move = (dir: 1 | -1) => {
    const at = actions.indexOf(focused());
    const next = at < 0 ? (dir === 1 ? actions[0] : actions[actions.length - 1]) : actions[(at + dir + actions.length) % actions.length];
    if (next !== undefined) focusItem(next);
  };
  const entryAt = (i: number) => {
    const it = items[i];
    return it && it !== 'sep' && 'label' in it ? it : null;
  };

  // Passar o mouse num item com submenu abre na hora; trocar de item espera um pouco,
  // para dar tempo de levar o mouse na diagonal até o submenu.
  const hover = (i: number) => {
    window.clearTimeout(switchTimer.current);
    const hasSub = !!entryAt(i)?.submenu;
    if (!sub) {
      if (hasSub) setSub({ index: i, keyboard: false });
      return;
    }
    if (sub.index === i) return;
    switchTimer.current = window.setTimeout(() => setSub(hasSub ? { index: i, keyboard: false } : null), 160);
  };

  const subEntry = sub ? entryAt(sub.index) : null;
  const subItems = subEntry?.submenu ? cleanItems(subEntry.submenu) : null;

  return (
    <div
      ref={panelRef}
      className={cls('context-menu', className)}
      role="menu"
      aria-label={title ?? 'Ações'}
      tabIndex={-1}
      style={style}
      onContextMenu={(e) => e.preventDefault()}
      onPointerEnter={onPointerEnter}
      // Rolar o menu deixaria o submenu longe do item: fecha.
      onScroll={(e) => e.target === e.currentTarget && sub && setSub(null)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          closeContextMenu();
          return;
        }
        // O submenu fica dentro deste menu na página: as teclas dele não sobem para cá.
        if (e.key === 'ArrowDown') move(1);
        else if (e.key === 'ArrowUp') move(-1);
        else if (e.key === 'ArrowRight' && entryAt(focused())?.submenu) setSub({ index: focused(), keyboard: true });
        else if (e.key === 'ArrowLeft' && onBack) onBack();
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {title && !hideTitle && <div className="context-menu-title truncate">{title}</div>}
      {items.map((it, i) =>
        it === 'sep' ? (
          <div key={i} className="menu-sep" role="separator" />
        ) : 'content' in it ? (
          <div
            key={it.key}
            className="context-menu-custom"
            // O slider usa as setas; só o Esc sobe para fechar o menu.
            onKeyDown={(e) => e.key !== 'Escape' && e.stopPropagation()}
            onPointerEnter={() => hover(-1)}
          >
            {it.content}
          </div>
        ) : it.useChecked ? (
          <CheckItem key={i} it={it} i={i} onHover={hover} />
        ) : (
          <button
            key={i}
            type="button"
            data-i={i}
            role="menuitem"
            disabled={it.disabled}
            aria-haspopup={it.submenu ? 'menu' : undefined}
            aria-expanded={it.submenu ? sub?.index === i : undefined}
            className={cls('context-menu-item', it.danger && 'danger', sub?.index === i && 'sub-open')}
            onPointerEnter={() => hover(i)}
            onClick={() => {
              if (it.submenu) {
                window.clearTimeout(switchTimer.current);
                setSub(sub?.index === i ? null : { index: i, keyboard: false });
                return;
              }
              closeContextMenu();
              it.onClick?.();
            }}
          >
            {it.icon && <span className="context-menu-icon">{it.icon}</span>}
            <span className="truncate">{it.label}</span>
            {it.hint && <kbd className="context-menu-hint">{it.hint}</kbd>}
            {it.submenu && <ChevronRight size={16} className="context-menu-chevron" aria-hidden />}
          </button>
        ),
      )}
      {sub && subItems && (
        <SubMenu
          key={sub.index}
          parentRef={panelRef}
          index={sub.index}
          items={subItems}
          title={subEntry?.label}
          keyboard={sub.keyboard}
          onEnter={() => window.clearTimeout(switchTimer.current)}
          onBack={() => {
            const at = sub.index;
            setSub(null);
            focusItem(at);
          }}
        />
      )}
    </div>
  );
}

/** Item com caixa de seleção: acompanha o estado (hook) e não fecha o menu ao clicar. */
function CheckItem({ it, i, onHover }: { it: MenuAction; i: number; onHover: (i: number) => void }) {
  const checked = it.useChecked!();
  return (
    <button
      type="button"
      data-i={i}
      role="menuitemcheckbox"
      aria-checked={checked}
      disabled={it.disabled}
      className={cls('context-menu-item', 'checkable', it.danger && 'danger')}
      onPointerEnter={() => onHover(i)}
      onClick={() => it.onClick?.()}
    >
      {it.icon && <span className="context-menu-icon">{it.icon}</span>}
      <span className="truncate">{it.label}</span>
      <span className={cls('menu-checkbox', checked && 'on')} aria-hidden>
        {checked && <Check size={14} strokeWidth={3} />}
      </span>
    </button>
  );
}

/** Submenu ao lado do item (à direita; à esquerda se não couber). */
function SubMenu({
  parentRef,
  index,
  items,
  title,
  keyboard,
  onEnter,
  onBack,
}: {
  parentRef: RefObject<HTMLDivElement | null>;
  index: number;
  items: CleanEntry[];
  title?: string;
  keyboard: boolean;
  onEnter: () => void;
  onBack: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<Placement | null>(null);

  useLayoutEffect(() => {
    const parent = parentRef.current;
    const item = parent?.querySelector(`:scope > [data-i="${index}"]`);
    if (!parent || !item || !ref.current) return;
    const z = uiZoom();
    const p = parent.getBoundingClientRect();
    const a = item.getBoundingClientRect();
    const r = ref.current.getBoundingClientRect();
    const w = r.width / z;
    const vw = window.innerWidth / z;
    const vh = window.innerHeight / z;
    const maxHeight = r.height / z > vh - 16 ? vh - 16 : undefined;
    const h = maxHeight ?? r.height / z;
    let left = p.right / z + 4;
    if (left + w > vw - 8) left = Math.max(8, p.left / z - w - 4);
    // Alinha o primeiro item do submenu com o item que o abriu (6 px = margem interna do menu).
    const top = Math.max(8, Math.min(a.top / z - 6, vh - h - 8));
    setPos({ left, top, maxHeight });
  }, [parentRef, index]);

  // Aberto pelo teclado (seta para a direita): o foco vai para o primeiro item, já posicionado.
  useLayoutEffect(() => {
    if (!pos || !keyboard || !ref.current) return;
    const first = ref.current.querySelector(':scope > [data-i]:not(:disabled)') as HTMLElement | null;
    (first ?? ref.current).focus();
  }, [pos, keyboard]);

  return (
    <MenuPanel
      panelRef={ref}
      items={items}
      title={title}
      hideTitle
      className="context-submenu"
      style={placementStyle(pos)}
      onBack={onBack}
      onPointerEnter={onEnter}
    />
  );
}
