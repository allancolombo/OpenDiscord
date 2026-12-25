/**
 * Quem está ao vivo na chamada: passar o mouse na linha da pessoa abre um cartão com a miniatura da
 * tela (atualizada a cada poucos segundos), o jogo dela e o botão para assistir ou parar de assistir.
 * O mouse pode ir até o cartão sem ele sumir. No toque e no teclado, os mesmos botões ficam no
 * perfil da pessoa (Enter ou clique na linha) e no LIVE.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Eye, EyeOff, LoaderCircle, MonitorOff } from 'lucide-react';
import { fetchThumb } from '../voice/thumb';
import { uiZoom } from '../appearance';
import { useActivity, GameCard } from './GameActivity';
import './LivePreview.css';

const OPEN_DELAY_MS = 280;
/** Tempo para o mouse atravessar da linha até o cartão. */
const CLOSE_DELAY_MS = 180;
const REFRESH_MS = 5000;

/** Miniatura da tela de quem transmite; `failed` = não veio nenhuma ainda. */
function useThumb(socketId: string) {
  const [img, setImg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    setImg(null);
    setFailed(false);
    const load = async () => {
      const data = await fetchThumb(socketId);
      if (!alive) return;
      if (data) setImg(data);
      setFailed(!data);
    };
    void load();
    const t = window.setInterval(load, REFRESH_MS);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [socketId]);
  return { img, failed };
}

export interface StreamPeek {
  socketId: string;
  el: HTMLElement;
}

/** Abre e fecha o cartão com um pequeno atraso. Um por canal: só uma pessoa por vez. */
export function useStreamPeek() {
  const [peek, setPeek] = useState<StreamPeek | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const close = useCallback(() => {
    window.clearTimeout(timer.current);
    setPeek(null);
  }, []);
  const keep = useCallback(() => window.clearTimeout(timer.current), []);
  const leave = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setPeek(null), CLOSE_DELAY_MS);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const rowProps = (socketId: string) => ({
    onPointerEnter: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType !== 'mouse' || e.buttons) return;
      const el = e.currentTarget;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setPeek({ socketId, el }), OPEN_DELAY_MS);
    },
    onPointerLeave: leave,
  });
  return { peek, rowProps, keep, leave, close };
}

export function StreamPeekCard({
  peek,
  userId,
  name,
  watching,
  joins,
  onWatch,
  onStop,
  keep,
  leave,
  close,
}: {
  peek: StreamPeek;
  userId: string;
  name: string;
  watching: boolean;
  /** ainda não estou nesta chamada: assistir também entra nela */
  joins: boolean;
  onWatch: () => void;
  onStop: () => void;
  keep: () => void;
  leave: () => void;
  close: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const { img, failed } = useThumb(peek.socketId);
  const activity = useActivity(userId);

  // Ao lado da linha; se não couber, do outro lado. Sempre dentro da tela, inclusive quando o cartão cresce.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => {
      if (!peek.el.isConnected) return close();
      const z = uiZoom();
      const a = peek.el.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const [w, h] = [r.width / z, r.height / z];
      const [vw, vh] = [window.innerWidth / z, window.innerHeight / z];
      let left = a.right / z + 8;
      if (left + w > vw - 8) left = Math.max(8, a.left / z - w - 8);
      const top = Math.max(8, Math.min(a.top / z - 12, vh - h - 8));
      setPos((cur) => (cur && cur.left === left && cur.top === top ? cur : { top, left }));
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    const onScroll = (e: Event) => {
      if (!(e.target instanceof Node && el.contains(e.target)) && e.target instanceof Node && e.target.contains(peek.el)) close();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('keydown', onKey);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [peek.el, close]);

  const act = watching ? onStop : onWatch;
  return createPortal(
    <div
      ref={ref}
      className="live-preview"
      style={pos ?? { top: 0, left: 0, visibility: 'hidden' }}
      role="group"
      aria-label={`Transmissão de ${name}`}
      onPointerEnter={keep}
      onPointerLeave={leave}
      // O cartão é filho do canal na árvore do React: o clique não pode chegar a ele.
      onClick={(e) => e.stopPropagation()}
    >
      <button type="button" className="live-preview-img" onClick={act} tabIndex={-1} aria-hidden>
        {img ? (
          <img src={img} alt="" draggable={false} />
        ) : failed ? (
          <span className="live-preview-empty">
            <MonitorOff size={22} />
            Prévia indisponível
          </span>
        ) : (
          <LoaderCircle size={22} className="spin" />
        )}
        <span className="badge-live sm">LIVE</span>
      </button>
      <div className="live-preview-name truncate">Tela de {name}</div>
      <button type="button" className={watching ? 'btn ghost sm' : 'btn primary sm'} onClick={act}>
        {watching ? <EyeOff size={15} aria-hidden /> : <Eye size={15} aria-hidden />}
        {watching ? 'Parar de assistir' : 'Assistir transmissão'}
      </button>
      {joins && !watching && <div className="live-preview-note">Você entra na chamada para assistir.</div>}
      {activity && (
        <div className="live-preview-game">
          <GameCard activity={activity} userId={userId} />
        </div>
      )}
    </div>,
    document.getElementById('root') ?? document.body,
  );
}
