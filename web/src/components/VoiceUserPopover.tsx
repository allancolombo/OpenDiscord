import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Eye, EyeOff, User as UserIcon } from 'lucide-react';
import { watchStream } from '../actions';
import { DM_SERVER, openModal } from '../state';
import type { Member, VoiceParticipant } from '../types';
import { setWatching } from '../voice/engine';
import { useVoice } from '../voice/store';
import { Avatar } from './Avatar';
import { UserVolumeControls } from './UserVolume';

/**
 * Balão que abre ao clicar no nome de alguém da chamada (lista do canal ou quadro):
 * volume da pessoa e, se ela estiver ao vivo, assistir à live e o volume dela.
 */
export function VoiceUserPopover({
  anchor,
  participant: p,
  member,
  serverId,
  channelId,
  onClose,
}: {
  /** elemento clicado: o balão abre ao lado dele, e clicar nele de novo fecha */
  anchor: HTMLElement;
  participant: VoiceParticipant;
  member?: Member;
  serverId: string;
  channelId: string;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const watching = useVoice((s) => !!s.watching[p.socketId]);
  const name = member?.displayName ?? 'Usuário';

  // Ao lado do nome; se não couber à direita, à esquerda. Sempre dentro da tela,
  // inclusive quando o balão cresce (ex.: aparece "Restaurar padrão" ou o volume da live).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => {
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
    return () => ro.disconnect();
  }, [anchor]);

  useEffect(() => {
    const inside = (t: EventTarget | null) => t instanceof Node && (ref.current?.contains(t) || anchor.contains(t));
    const onDown = (e: Event) => {
      if (!inside(e.target)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onScroll = (e: Event) => {
      if (!inside(e.target)) onClose();
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onClose);
    document.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onClose);
      document.removeEventListener('scroll', onScroll, true);
    };
  }, [anchor, onClose]);

  return createPortal(
    <div
      ref={ref}
      className="voice-pop"
      role="dialog"
      aria-label={`Volume e opções de ${name}`}
      style={pos ?? { left: 0, top: 0, visibility: 'hidden' }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="voice-pop-head">
        <Avatar user={member} size={32} />
        <strong className="truncate">{name}</strong>
      </div>
      <UserVolumeControls userId={p.userId} />
      {p.screen && (
        <div className="voice-pop-live">
          {watching ? (
            <>
              <UserVolumeControls userId={p.userId} kind="stream" />
              <button type="button" className="btn ghost sm" onClick={() => setWatching(p.socketId, false)}>
                <EyeOff size={15} /> Parar de assistir
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn primary sm"
              onClick={() => {
                watchStream(serverId, channelId, p.socketId);
                onClose();
              }}
            >
              <Eye size={15} /> Assistir transmissão
            </button>
          )}
        </div>
      )}
      {serverId !== DM_SERVER && (
        <button
          type="button"
          className="btn ghost sm"
          onClick={() => {
            onClose();
            openModal({ type: 'member', serverId, userId: p.userId });
          }}
        >
          <UserIcon size={15} /> Ver perfil
        </button>
      )}
    </div>,
    document.body,
  );
}
