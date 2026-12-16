import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { isMobile } from '../mobile';
import { useApp } from '../state';
import type { VoiceParticipant } from '../types';
import { cls } from '../util';
import { MemberProfile, type ProfileFrame } from './ServerSettings';

/**
 * Cartão de perfil de quem está na chamada (lista do canal ou quadro), aberto ao clicar no nome: o
 * mesmo cartão da lista de membros (volume da pessoa, a live dela e "Conversar com @nome" no
 * rodapé), num balão ao lado do nome. No celular ele sobe por baixo da tela.
 */
export function VoiceUserPopover({
  anchor,
  participant: p,
  serverId,
  onClose,
}: {
  /** elemento clicado: o balão abre ao lado dele, e clicar nele de novo fecha */
  anchor: HTMLElement;
  participant: VoiceParticipant;
  serverId: string;
  onClose: () => void;
}) {
  const frame = useCallback<ProfileFrame>((props) => <ProfilePopout anchor={anchor} onClose={onClose} {...props} />, [anchor, onClose]);
  return <MemberProfile compact serverId={serverId} userId={p.userId} frame={frame} onDone={onClose} />;
}

function ProfilePopout({
  anchor,
  onClose,
  title,
  hideTitle,
  className,
  style,
  children,
  pending = false,
}: {
  anchor: HTMLElement;
  onClose: () => void;
  title: string;
  hideTitle: boolean;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
  pending?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [sheet, setSheet] = useState(isMobile);
  const modalOpen = useApp((s) => !!s.modal);

  // Ao lado do nome; se não couber à direita, à esquerda. Sempre dentro da tela, inclusive quando o
  // cartão cresce (o perfil chega depois). Na tela estreita fica preso embaixo (o CSS posiciona).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => {
      if (!anchor.isConnected) return onClose();
      const narrow = isMobile();
      setSheet(narrow);
      if (narrow) return;
      const a = anchor.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const right = a.right + 8;
      let left = right + r.width + 8 <= window.innerWidth ? right : a.left - r.width - 8;
      left = Math.max(8, Math.min(left, window.innerWidth - r.width - 8));
      const top = Math.max(8, Math.min(a.top, window.innerHeight - r.height - 8));
      setPos((cur) => (cur && cur.left === left && cur.top === top ? cur : { left, top }));
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    // A tela mudou de tamanho (inclusive o teclado do celular abrindo): reposiciona, sem fechar.
    window.addEventListener('resize', place);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [anchor, onClose]);

  // O foco entra no cartão assim que ele aparece (invisível, antes de posicionado, não recebe foco):
  // quem abriu pelo teclado continua dali. Esc devolve ao nome.
  const focused = useRef(false);
  // Só aparece com o perfil e as imagens prontos (ou passado o limite): não cresce depois de aberto.
  const visible = !pending && (sheet || !!pos);
  useEffect(() => {
    if (!visible || focused.current) return;
    focused.current = true;
    ref.current?.focus({ preventScroll: true });
  }, [visible]);

  useEffect(() => {
    // Menus abertos pelo "…" do cartão ficam fora dele na página, mas fazem parte dele.
    const inside = (t: EventTarget | null) =>
      t instanceof Node && (ref.current?.contains(t) || anchor.contains(t) || (t instanceof Element && !!t.closest('.context-menu')));
    const onDown = (e: Event) => {
      if (!inside(e.target)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      onClose();
      if (ref.current?.contains(document.activeElement)) anchor.focus({ preventScroll: true });
    };
    // Só fecha se o que rolou levou o nome junto (no celular o cartão não acompanha o nome).
    const onScroll = (e: Event) => {
      if (isMobile() || inside(e.target)) return;
      const t = e.target;
      if (t === document || (t instanceof Node && t.contains(anchor))) onClose();
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    document.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('scroll', onScroll, true);
    };
  }, [anchor, onClose]);

  // Abriu um modal por cima (perfil completo, insígnias…): o balão sai.
  useEffect(() => {
    if (modalOpen) onClose();
  }, [modalOpen, onClose]);

  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
  return createPortal(
    <>
      {sheet && !pending && <div className="profile-popout-backdrop" aria-hidden />}
      <div
        ref={ref}
        className={cls('profile-popout', className, sheet && 'sheet', pending && 'pf-pending')}
        role="dialog"
        aria-label={title}
        tabIndex={-1}
        style={{ ...style, ...(sheet ? {} : (pos ?? { left: 0, top: 0, visibility: 'hidden' })) }}
        // O balão fica dentro do quadro/lista na árvore do React: cliques, toque longo e botão
        // direito aqui não chegam ao quadro (destacar) nem ao menu da pessoa.
        onClick={stop}
        onContextMenu={stop}
        onTouchStart={stop}
        onTouchEnd={stop}
      >
        <button type="button" className="icon-btn modal-close" onClick={onClose} aria-label="Fechar">
          <X size={20} />
        </button>
        {!hideTitle && <h2 className="profile-popout-title">{title}</h2>}
        {children}
      </div>
    </>,
    document.body,
  );
}
