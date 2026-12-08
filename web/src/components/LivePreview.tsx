/**
 * Prévia da live: passar o mouse no "LIVE" de alguém mostra uma miniatura da tela dela,
 * atualizada a cada poucos segundos, antes de decidir assistir.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { LoaderCircle, MonitorOff } from 'lucide-react';
import { fetchThumb } from '../voice/thumb';
import { uiZoom } from '../appearance';

const OPEN_DELAY_MS = 280;
const REFRESH_MS = 5000;

export function LivePreviewHover({ socketId, name, children }: { socketId: string; name: string; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [img, setImg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const load = async () => {
      const data = await fetchThumb(socketId);
      if (!alive) return;
      if (data) {
        setImg(data);
        setFailed(false);
      } else setFailed((f) => f || true);
    };
    void load();
    const t = window.setInterval(load, REFRESH_MS);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [open, socketId]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const show = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(true), OPEN_DELAY_MS);
  };
  const hide = () => {
    window.clearTimeout(timer.current);
    setOpen(false);
    setImg(null);
    setFailed(false);
  };

  let pos: { top: number; left: number } | null = null;
  if (open && ref.current) {
    const z = uiZoom();
    const r = ref.current.getBoundingClientRect();
    const w = 260;
    const h = 176;
    const vw = window.innerWidth / z;
    const vh = window.innerHeight / z;
    let left = r.right / z + 12;
    if (left + w > vw - 8) left = Math.max(8, r.left / z - w - 12);
    const top = Math.max(8, Math.min(r.top / z - 40, vh - h - 8));
    pos = { top, left };
  }

  return (
    <span ref={ref} className="live-preview-anchor" onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide}>
      {children}
      {open &&
        pos &&
        createPortal(
          <div className="live-preview" style={pos} role="tooltip">
            <div className="live-preview-img">
              {img ? (
                <img src={img} alt={`Tela de ${name}`} draggable={false} />
              ) : failed ? (
                <span className="live-preview-empty">
                  <MonitorOff size={22} />
                  Prévia indisponível
                </span>
              ) : (
                <LoaderCircle size={22} className="spin" />
              )}
              <span className="badge-live sm">LIVE</span>
            </div>
            <div className="live-preview-name truncate">Tela de {name} · clique para assistir</div>
          </div>,
          document.getElementById('root') ?? document.body,
        )}
    </span>
  );
}
