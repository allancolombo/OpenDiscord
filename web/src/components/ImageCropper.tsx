/**
 * Recorte de imagem antes de enviar (foto de perfil, banner, ícone do servidor e do grupo).
 * Arrasta para posicionar e aproxima pelo controle, pela roda do mouse ou com dois dedos.
 * O que fica dentro da moldura é exatamente o que vai aparecer no app.
 */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { LoaderCircle, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import { openImage, renderCrop } from '../image';
import { cls, errorMessage } from '../util';

export type CropKind = 'avatar' | 'banner' | 'serverIcon' | 'groupIcon';

interface CropPreset {
  title: string;
  /** tamanho do arquivo final */
  width: number;
  height: number;
  /** moldura com o canto do avatar (`--avatar-radius`) ou retângulo do banner */
  shape: 'round' | 'banner';
  quality: number;
}

const PRESETS: Record<CropKind, CropPreset> = {
  avatar: { title: 'Ajustar foto de perfil', width: 256, height: 256, shape: 'round', quality: 0.9 },
  // Mesma proporção do banner no cartão de perfil (338×105), em 3× para telas de alta densidade.
  banner: { title: 'Ajustar banner', width: 1014, height: 315, shape: 'banner', quality: 0.88 },
  serverIcon: { title: 'Ajustar ícone do servidor', width: 256, height: 256, shape: 'round', quality: 0.9 },
  groupIcon: { title: 'Ajustar ícone do grupo', width: 256, height: 256, shape: 'round', quality: 0.9 },
};

/** Onde a foto fica por cima do banner no cartão (88 px a 16 px da esquerda e 57 px do topo, num banner de 338×105). */
const AVATAR_ON_BANNER = { left: 16 / 338, top: 57 / 105, size: 88 / 338 };

const MAX_ZOOM = 8;
/** A imagem mostrada na tela é reduzida até este lado; o recorte final usa a original. */
const MAX_PREVIEW_SIDE = 2048;

/**
 * Abre o recorte para `file` e devolve a imagem pronta para enviar, ou `null` se a pessoa desistir.
 * Erros de arquivo (tipo, tamanho, imagem quebrada) vêm como exceção, antes de abrir a janela.
 */
export async function cropImage(file: File, kind: CropKind): Promise<Blob | null> {
  const bitmap = await openImage(file);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    return await new Promise<Blob | null>((resolve) =>
      root.render(<Cropper bitmap={bitmap} preset={PRESETS[kind]} still={file.type === 'image/gif'} onDone={resolve} />),
    );
  } finally {
    root.unmount();
    host.remove();
    bitmap.close();
  }
}

interface Layout {
  /** área de recorte */
  sw: number;
  sh: number;
  /** moldura (o resultado), centralizada na área */
  fw: number;
  fh: number;
}

function layoutFor(width: number, preset: CropPreset): Layout {
  const pad = width < 380 ? 16 : 24;
  if (preset.shape === 'banner') {
    const fw = width - pad * 2;
    const fh = Math.round((fw * preset.height) / preset.width);
    // Sobra em cima e embaixo para ver o resto da imagem.
    return { sw: width, sh: fh + 2 * Math.max(pad, 56), fw, fh };
  }
  const fw = Math.min(width - pad * 2, 288);
  return { sw: width, sh: fw + 2 * Math.max(pad, 44), fw, fh: fw };
}

/** zoom 1 = a imagem cobre a moldura inteira; cx/cy = ponto da imagem (em px dela) no centro da moldura */
interface View {
  z: number;
  cx: number;
  cy: number;
}

function Cropper({
  bitmap,
  preset,
  still,
  onDone,
}: {
  bitmap: ImageBitmap;
  preset: CropPreset;
  still: boolean;
  onDone: (blob: Blob | null) => void;
}) {
  const iw = bitmap.width;
  const ih = bitmap.height;
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [view, setView] = useState<View>({ z: 1, cx: iw / 2, cy: ih / 2 });
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Cópia para os eventos de ponteiro, que chegam mais rápido que a renderização.
  const live = useRef({ view, layout });
  live.current = { view, layout };
  const pointers = useRef(new Map<number, { x: number; y: number }>());

  // Cópia reduzida só para mostrar (fotos de celular passam fácil de 4000 px).
  const k = Math.min(1, MAX_PREVIEW_SIDE / Math.max(iw, ih));
  const dw = Math.max(1, Math.round(iw * k));
  const dh = Math.max(1, Math.round(ih * k));
  useLayoutEffect(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, dw, dh);
  }, [bitmap, dw, dh]);

  // A moldura acompanha a largura da janela (no celular a janela ocupa a tela toda).
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => setLayout(layoutFor(el.clientWidth, preset));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [preset]);

  const scaleOf = (l: Layout, z: number) => Math.max(l.fw / iw, l.fh / ih) * z;

  /** Mantém a moldura sempre coberta pela imagem. */
  const clamp = (v: View, l: Layout): View => {
    const z = Math.min(MAX_ZOOM, Math.max(1, v.z));
    const s = scaleOf(l, z);
    const hx = Math.min(iw / 2, l.fw / (2 * s));
    const hy = Math.min(ih / 2, l.fh / (2 * s));
    return { z, cx: Math.min(iw - hx, Math.max(hx, v.cx)), cy: Math.min(ih - hy, Math.max(hy, v.cy)) };
  };

  const update = (fn: (v: View, l: Layout) => View) => {
    const { view: v, layout: l } = live.current;
    if (!l) return;
    const next = clamp(fn(v, l), l);
    live.current = { view: next, layout: l };
    setView(next);
  };

  /** Move a imagem `dx`,`dy` px na tela (como arrastar). */
  const pan = (dx: number, dy: number) =>
    update((v, l) => {
      const s = scaleOf(l, v.z);
      return { ...v, cx: v.cx - dx / s, cy: v.cy - dy / s };
    });

  /** Zoom mantendo parado o ponto da imagem que está em (px, py) da área. */
  const zoomAt = (z: number, px?: number, py?: number) =>
    update((v, l) => {
      const ox = (px ?? l.sw / 2) - l.sw / 2;
      const oy = (py ?? l.sh / 2) - l.sh / 2;
      const s = scaleOf(l, v.z);
      const nz = Math.min(MAX_ZOOM, Math.max(1, z));
      const ns = scaleOf(l, nz);
      return { z: nz, cx: v.cx + ox / s - ox / ns, cy: v.cy + oy / s - oy / ns };
    });

  // Roda do mouse (e pinça do touchpad): precisa de listener não passivo para não rolar a página.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const { view: v } = live.current;
      zoomAt(v.z * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Esc fecha só o recorte (a janela do perfil por trás continua aberta).
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      if (!busy) onDone(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [busy, onDone]);

  useEffect(() => stageRef.current?.focus({ preventScroll: true }), []);

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    setDragging(true);
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    const map = pointers.current;
    const prev = map.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    if (map.size === 1) {
      map.set(e.pointerId, cur);
      pan(cur.x - prev.x, cur.y - prev.y);
      return;
    }
    // Dois dedos: aproxima pela distância e move pelo ponto do meio.
    const [a, b] = [...map.values()];
    const before = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
    map.set(e.pointerId, cur);
    const [c, d] = [...map.values()];
    const after = { d: Math.hypot(c.x - d.x, c.y - d.y), mx: (c.x + d.x) / 2, my: (c.y + d.y) / 2 };
    const r = e.currentTarget.getBoundingClientRect();
    pan(after.mx - before.mx, after.my - before.my);
    if (before.d > 0) zoomAt(live.current.view.z * (after.d / before.d), after.mx - r.left, after.my - r.top);
  }

  function onPointerUp(e: PointerEvent<HTMLDivElement>) {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size === 0) setDragging(false);
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const step = e.shiftKey ? 40 : 10;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    if (moves[e.key]) pan(...moves[e.key]);
    // Pelo caractere e pela tecla física, para funcionar em qualquer layout de teclado.
    else if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') zoomAt(view.z * 1.15);
    else if (e.key === '-' || e.code === 'NumpadSubtract') zoomAt(view.z / 1.15);
    else if (e.key === '0') reset();
    else if (e.key === 'Enter') void apply();
    else return;
    e.preventDefault();
  }

  const reset = () => update(() => ({ z: 1, cx: iw / 2, cy: ih / 2 }));

  async function apply() {
    const l = live.current.layout;
    if (!l || busy) return;
    const v = live.current.view;
    const s = scaleOf(l, v.z);
    const w = l.fw / s;
    const h = l.fh / s;
    setBusy(true);
    setError(null);
    try {
      onDone(await renderCrop(bitmap, { x: v.cx - w / 2, y: v.cy - h / 2, w, h }, preset.width, preset.height, preset.quality));
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  // Controle de zoom em escala logarítmica: cada passo aproxima na mesma proporção.
  const slider = Math.round((Math.log(view.z) / Math.log(MAX_ZOOM)) * 100);
  const s = layout ? scaleOf(layout, view.z) : 0;

  return (
    // Clicar fora não fecha: um arrasto que escapa da área perderia o ajuste. Fecha por Cancelar ou Esc.
    <div className="modal-backdrop cropper-backdrop">
      <div className="modal cropper" role="dialog" aria-modal aria-label={preset.title}>
        <h2>{preset.title}</h2>
        <p className="cropper-hint">
          Arraste para escolher o que aparece e use o zoom para aproximar.
          {preset.shape === 'banner' && ' A parte tracejada fica atrás da sua foto no cartão.'}
          {still && ' O GIF vira imagem parada.'}
        </p>
        <div
          ref={stageRef}
          className={cls('cropper-stage', dragging && 'dragging')}
          style={{ height: layout?.sh }}
          tabIndex={0}
          role="application"
          aria-label="Área de recorte. Setas movem a imagem; + e - mudam o zoom; Enter aplica."
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onKeyDown={onKeyDown}
        >
          <canvas
            ref={canvasRef}
            width={dw}
            height={dh}
            style={{
              visibility: layout ? 'visible' : 'hidden',
              transform: layout
                ? `translate(${layout.sw / 2 - view.cx * s}px, ${layout.sh / 2 - view.cy * s}px) scale(${s / k})`
                : undefined,
            }}
          />
          {layout && (
            <div
              className={cls('cropper-frame', preset.shape === 'round' && 'round')}
              style={{ left: (layout.sw - layout.fw) / 2, top: (layout.sh - layout.fh) / 2, width: layout.fw, height: layout.fh }}
            >
              {preset.shape === 'banner' && (
                <span
                  className="cropper-avatar-ghost"
                  style={{
                    left: `${AVATAR_ON_BANNER.left * 100}%`,
                    top: `${AVATAR_ON_BANNER.top * 100}%`,
                    width: `${AVATAR_ON_BANNER.size * 100}%`,
                  }}
                />
              )}
            </div>
          )}
        </div>
        <div className="cropper-zoom">
          <button type="button" className="icon-btn" aria-label="Afastar" onClick={() => zoomAt(view.z / 1.25)} disabled={view.z <= 1}>
            <ZoomOut size={18} />
          </button>
          <input
            type="range"
            min={0}
            max={100}
            value={slider}
            aria-label="Zoom"
            aria-valuetext={`${view.z.toFixed(1)}×`}
            onChange={(e) => zoomAt(MAX_ZOOM ** (Number(e.target.value) / 100))}
          />
          <button type="button" className="icon-btn" aria-label="Aproximar" onClick={() => zoomAt(view.z * 1.25)} disabled={view.z >= MAX_ZOOM}>
            <ZoomIn size={18} />
          </button>
          <button type="button" className="icon-btn" aria-label="Voltar ao início" title="Voltar ao início" onClick={reset}>
            <RotateCcw size={17} />
          </button>
        </div>
        {error && <div className="form-error">{error}</div>}
        <div className="cropper-actions">
          <button type="button" className="btn ghost" onClick={() => onDone(null)} disabled={busy}>
            Cancelar
          </button>
          <button type="button" className="btn primary" onClick={() => void apply()} disabled={busy || !layout}>
            {busy && <LoaderCircle size={16} className="spin" />} Aplicar
          </button>
        </div>
      </div>
    </div>
  );
}
