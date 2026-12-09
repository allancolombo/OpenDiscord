/**
 * Rabiscos por cima do quadro da live: desenha os traços de todos e, com o lápis ligado, deixa
 * desenhar com o mouse (ou o dedo). O lápis fica no canto do quadro.
 */
import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { Eraser, Pencil, X } from 'lucide-react';
import { cls } from '../util';
import { askInk, beginStroke, clearMyInk, endStroke, extendStroke, INK_COLORS, setDrawing, setInkColor, strokeAlpha, useInk } from '../voice/ink';

/** Onde a imagem da live fica dentro do quadro (o vídeo usa "contain": pode sobrar faixa preta). */
export function videoContentRect(box: HTMLElement): DOMRect | null {
  const video = box.querySelector('video');
  const r = (video ?? box).getBoundingClientRect();
  if (!video || !video.videoWidth || !video.videoHeight) return r;
  const scale = Math.min(r.width / video.videoWidth, r.height / video.videoHeight);
  const w = video.videoWidth * scale;
  const h = video.videoHeight * scale;
  return new DOMRect(r.left + (r.width - w) / 2, r.top + (r.height - h) / 2, w, h);
}

export function InkLayer({ streamer, isSelf }: { streamer: string; isSelf: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useInk((s) => s.drawing === streamer);
  const color = useInk((s) => s.color);
  const allowed = useInk((s) => s.allowed.includes(streamer));
  const pending = useInk((s) => s.pending.includes(streamer));
  const label = drawing ? 'Parar de rabiscar' : pending ? 'Aguardando autorização para desenhar' : isSelf || allowed ? 'Rabiscar na live' : 'Pedir permissão para desenhar';
  const pointer = useRef<number | null>(null);

  // Redesenha a cada mudança nos traços (e enquanto algum some aos poucos).
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let frame = 0;
    const draw = () => {
      frame = 0;
      const box = canvas.parentElement;
      if (!box) return;
      const rect = canvas.getBoundingClientRect();
      const d = window.devicePixelRatio || 1;
      const w = Math.max(1, Math.round(rect.width * d));
      const h = Math.max(1, Math.round(rect.height * d));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const g = canvas.getContext('2d');
      if (!g) return;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, w, h);
      const strokes = useInk.getState().strokes[streamer] ?? [];
      if (!strokes.length) return;
      const content = videoContentRect(box);
      if (!content) return;
      const ox = (content.left - rect.left) * d;
      const oy = (content.top - rect.top) * d;
      const cw = content.width * d;
      const ch = content.height * d;
      const k = Math.max(1, Math.min(cw, ch) / 540);
      const now = Date.now();
      for (const s of strokes) {
        const p = s.pts;
        if (p.length < 2) continue;
        g.globalAlpha = strokeAlpha(s, now);
        g.strokeStyle = s.color;
        g.lineWidth = 5 * k;
        g.lineCap = 'round';
        g.lineJoin = 'round';
        g.shadowColor = 'rgba(0,0,0,.5)';
        g.shadowBlur = 3 * k;
        g.beginPath();
        g.moveTo(ox + (p[0]! / 1e4) * cw, oy + (p[1]! / 1e4) * ch);
        if (p.length === 2) g.lineTo(ox + (p[0]! / 1e4) * cw + 0.1, oy + (p[1]! / 1e4) * ch);
        for (let i = 2; i < p.length; i += 2) g.lineTo(ox + (p[i]! / 1e4) * cw, oy + (p[i + 1]! / 1e4) * ch);
        g.stroke();
      }
    };
    const request = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };
    request();
    const unsub = useInk.subscribe(request);
    const ro = new ResizeObserver(request);
    ro.observe(canvas);
    return () => {
      unsub();
      ro.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [streamer]);

  // Saiu do quadro (parou de assistir, live acabou): solta o lápis.
  useEffect(() => () => {
    if (useInk.getState().drawing === streamer) setDrawing(null);
  }, [streamer]);

  const pos = (e: ReactPointerEvent) => {
    const box = canvasRef.current?.parentElement;
    const c = box ? videoContentRect(box) : null;
    if (!c || !c.width || !c.height) return null;
    return { x: (e.clientX - c.left) / c.width, y: (e.clientY - c.top) / c.height };
  };

  return (
    <>
      <canvas
        ref={canvasRef}
        className={cls('ink-canvas', drawing && 'active')}
        onClick={(e) => drawing && e.stopPropagation()}
        onPointerDown={(e) => {
          if (!drawing || e.button !== 0) return;
          e.stopPropagation();
          e.preventDefault();
          const p = pos(e);
          if (!p) return;
          pointer.current = e.pointerId;
          e.currentTarget.setPointerCapture(e.pointerId);
          beginStroke(streamer, p.x, p.y);
        }}
        onPointerMove={(e) => {
          if (pointer.current !== e.pointerId) return;
          const p = pos(e);
          if (p) extendStroke(p.x, p.y);
        }}
        onPointerUp={(e) => {
          if (pointer.current !== e.pointerId) return;
          pointer.current = null;
          endStroke();
        }}
        onPointerCancel={() => {
          pointer.current = null;
          endStroke();
        }}
      />
      <div className={cls('ink-tools', (drawing || pending) && 'open')} onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className={cls('ink-btn', drawing && 'active', pending && 'pending')}
          onClick={() => isSelf || allowed ? setDrawing(drawing ? null : streamer) : askInk(streamer)}
          disabled={pending}
          title={label}
          aria-pressed={drawing}
          aria-label={label}
        >
          {drawing ? <X size={15} /> : <Pencil size={15} />}
          {pending && <span>Aguardando autorização</span>}
        </button>
        {drawing && (
          <>
            {INK_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                className={cls('ink-color', color === c && 'active')}
                style={{ background: c }}
                onClick={() => setInkColor(c)}
                aria-label={`Cor ${c}`}
                aria-pressed={color === c}
              />
            ))}
            <button type="button" className="ink-btn" onClick={() => clearMyInk(streamer)} title="Apagar os meus rabiscos" aria-label="Apagar os meus rabiscos">
              <Eraser size={15} />
            </button>
          </>
        )}
      </div>
    </>
  );
}
