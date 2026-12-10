import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Volume2 } from 'lucide-react';
import { api } from '../api';
import { useApp } from '../state';
import type { ServerDetails, ServerSummary } from '../types';
import { Avatar } from './Avatar';

/** Tempo com o mouse parado em cima antes do cartão abrir (ms). */
const OPEN_DELAY = 350;
/** Quantos rostos aparecem por canal antes de virar "+N". */
const MAX_FACES = 8;

const loading = new Set<string>();

/** Busca os dados do servidor em silêncio (sem aviso de erro): é só um cartão de passar o mouse. */
function ensureDetails(serverId: string) {
  if (useApp.getState().details[serverId] || loading.has(serverId)) return;
  loading.add(serverId);
  api<ServerDetails>(`/servers/${serverId}`)
    .then((d) => useApp.setState((s) => (s.details[serverId] ? s : { details: { ...s.details, [serverId]: d } })))
    .catch(() => {})
    .finally(() => loading.delete(serverId));
}

/**
 * Cartão que abre ao lado do ícone do servidor na barra da esquerda: quantas pessoas estão online
 * e quem está em cada canal de voz. Um só para a barra toda; `peekProps(server)` vai em cada ícone.
 */
export function useServerPeek() {
  const [open, setOpen] = useState<{ server: ServerSummary; anchor: DOMRect } | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const close = () => {
    window.clearTimeout(timer.current);
    setOpen(null);
  };

  const peekProps = (server: ServerSummary) => ({
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => {
      // Só com mouse: no toque o cartão atrapalharia o clique.
      if (!window.matchMedia('(hover: hover)').matches) return;
      const el = e.currentTarget;
      ensureDetails(server.id);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setOpen({ server, anchor: el.getBoundingClientRect() }), OPEN_DELAY);
    },
    onMouseLeave: close,
    onMouseDown: close,
  });

  const card = open ? createPortal(<PeekCard server={open.server} anchor={open.anchor} />, document.body) : null;
  return { peekProps, closePeek: close, card };
}

function PeekCard({ server, anchor }: { server: ServerSummary; anchor: DOMRect }) {
  const d = useApp((s) => s.details[server.id]);
  const top = Math.max(8, Math.min(anchor.top + anchor.height / 2, window.innerHeight - 8));

  let body: ReactNode;
  if (!d) {
    body = <div className="peek-muted">Carregando…</div>;
  } else {
    const online = d.members.filter((m) => m.online).length;
    const byId = new Map(d.members.map((m) => [m.id, m]));
    const calls = d.channels
      .filter((c) => c.type === 'voice' && (d.voice[c.id]?.length ?? 0) > 0)
      .map((c) => ({ channel: c, people: d.voice[c.id]! }));
    const inCall = calls.reduce((n, c) => n + c.people.length, 0);
    body = (
      <>
        <div className="peek-stats">
          <span><i className="peek-dot online" /> {online} online</span>
          <span><i className="peek-dot" /> {d.members.length} membros</span>
        </div>
        {calls.length === 0 ? (
          <div className="peek-muted">Ninguém em chamada agora.</div>
        ) : (
          <>
            <div className="peek-title">{inCall === 1 ? '1 pessoa em chamada' : `${inCall} pessoas em chamada`}</div>
            {calls.map(({ channel, people }) => (
              <div key={channel.id} className="peek-call">
                <div className="peek-channel">
                  <Volume2 size={13} /> {channel.name}
                </div>
                <div className="peek-people">
                  {people.slice(0, MAX_FACES).map((p) => {
                    const m = byId.get(p.userId);
                    return (
                      <span key={p.socketId} className="peek-person">
                        <Avatar user={m} size={20} />
                        <span>{m?.nickname ?? m?.displayName ?? 'Alguém'}</span>
                      </span>
                    );
                  })}
                  {people.length > MAX_FACES && <span className="peek-muted">+{people.length - MAX_FACES}</span>}
                </div>
              </div>
            ))}
          </>
        )}
      </>
    );
  }

  return (
    <div className="server-peek" role="tooltip" style={{ top, left: anchor.right + 10 }}>
      <div className="peek-name">{server.name}</div>
      {body}
    </div>
  );
}
