/**
 * Olhinho com quantas pessoas estão assistindo uma live; no hover (ou ao focar/tocar),
 * a lista com o nome de cada uma.
 */
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Eye, Tv } from 'lucide-react';
import type { Member, VoiceParticipant } from '../types';
import { uiZoom } from '../appearance';
import { cls } from '../util';
import { Avatar } from './Avatar';

/** Nomes mostrados no balão; o resto vira "e mais N". */
const MAX_NAMES = 15;

/** Quem está assistindo a live deste socket (na ordem em que entrou na chamada). */
export function streamViewers(participants: VoiceParticipant[], streamerSocketId: string): VoiceParticipant[] {
  return participants.filter((p) => p.socketId !== streamerSocketId && p.watching?.includes(streamerSocketId));
}

/** De quem esta pessoa está assistindo a live agora (só quem ainda está ao vivo na mesma chamada). */
export function watchedStreamers(participants: VoiceParticipant[], viewer: VoiceParticipant): VoiceParticipant[] {
  const ids = viewer.watching ?? [];
  if (!ids.length) return [];
  return participants.filter((p) => p.screen && p.socketId !== viewer.socketId && ids.includes(p.socketId));
}

export function StreamViewers({
  streamer,
  participants,
  members,
  selfId,
  variant = 'tile',
}: {
  streamer: VoiceParticipant;
  participants: VoiceParticipant[];
  members: Map<string, Member>;
  /** socket desta aba: aparece como "(você)" na lista */
  selfId?: string | null;
  /** tile: em cima da live; list: na lista do canal, ao lado do AO VIVO */
  variant?: 'tile' | 'list';
}) {
  const viewers = streamViewers(participants, streamer.socketId);
  /** Modo TV: contas assistindo por uma TV, fora da chamada. */
  const tvs = streamer.tvWatchers ?? [];
  const ref = useRef<HTMLSpanElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<CSSProperties | null>(null);

  // Balão no #root (fora do quadro, que corta o que passa da borda), abaixo do olhinho;
  // se não couber, acima. Com a escala da interface, converte as medidas da tela.
  useLayoutEffect(() => {
    if (!open || viewers.length + tvs.length === 0) {
      setPos(null);
      // Todo mundo parou de assistir com o balão aberto: o olhinho some sem o mouse sair dele.
      if (open) setOpen(false);
      return;
    }
    const el = ref.current;
    const pop = popRef.current;
    if (!el || !pop) return;
    const z = uiZoom();
    const a = el.getBoundingClientRect();
    const m = pop.getBoundingClientRect();
    const w = m.width / z;
    const h = m.height / z;
    const vw = window.innerWidth / z;
    const vh = window.innerHeight / z;
    const below = a.bottom / z + 6;
    const top = below + h + 8 <= vh ? below : Math.max(8, a.top / z - h - 6);
    const left = Math.max(8, Math.min(a.left / z, vw - w - 8));
    setPos({ top, left });
  }, [open, viewers.length, tvs.length]);

  if (viewers.length + tvs.length === 0) return null;
  const count = viewers.length + tvs.length;
  const label = `${count} ${count === 1 ? 'pessoa assistindo' : 'pessoas assistindo'}`;

  return (
    <span
      ref={ref}
      className={cls('stream-viewers', variant)}
      tabIndex={0}
      aria-label={label}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      // Não destaca o quadro nem abre o menu da pessoa na lista.
      onClick={(e) => e.stopPropagation()}
    >
      <Eye size={variant === 'tile' ? 14 : 13} aria-hidden />
      <span>{count}</span>
      {open &&
        createPortal(
          <div ref={popRef} className="viewers-pop" role="tooltip" style={pos ?? { top: 0, left: 0, visibility: 'hidden' }}>
            <div className="viewers-pop-title">
              <Eye size={13} aria-hidden /> {label}
            </div>
            <ul>
              {viewers.slice(0, MAX_NAMES).map((p) => {
                const m = members.get(p.userId);
                return (
                  <li key={p.socketId}>
                    <Avatar user={m} size={20} />
                    <span className="truncate">
                      {m?.displayName ?? 'Usuário'}
                      {p.socketId === selfId && <span className="dim"> (você)</span>}
                    </span>
                  </li>
                );
              })}
              {tvs.slice(0, Math.max(0, MAX_NAMES - viewers.length)).map((userId, i) => {
                const m = members.get(userId);
                return (
                  <li key={`tv:${userId}:${i}`}>
                    <Avatar user={m} size={20} />
                    <span className="truncate">
                      {m?.displayName ?? 'Usuário'}
                      <span className="dim"> · pela TV</span>
                    </span>
                    <Tv size={13} className="dim" aria-label="pela TV" />
                  </li>
                );
              })}
            </ul>
            {count > MAX_NAMES && (
              <div className="viewers-pop-more dim">
                e mais {count - MAX_NAMES} {count - MAX_NAMES === 1 ? 'pessoa' : 'pessoas'}
              </div>
            )}
          </div>,
          document.getElementById('root') ?? document.body,
        )}
    </span>
  );
}
