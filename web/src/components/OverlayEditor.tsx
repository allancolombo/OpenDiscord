/**
 * Configurações > App desktop: a sobreposição nos jogos. A pessoa arrasta cada parte numa miniatura da
 * tela do jogo aqui mesmo, ou abre a tela de arrumar por cima do jogo (overlay_edit.rs). As duas
 * mexem no mesmo lugar gravado no app.
 */
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { BellRing, Eye, EyeOff, LoaderCircle, Move, Music2, Radio, RotateCcw, Users } from 'lucide-react';
import { toast } from '../state';
import { cls, errorMessage } from '../util';
import { comboFor, formatCombo, useShortcutBindings } from '../shortcuts';
import { desktopOverlay, OVERLAY_POSITIONS, OVERLAY_SIZES, type OverlayLayout, type OverlayPart, type OverlaySettings, type OverlaySpot } from './DesktopApp';
import { Logo } from './Logo';
import './OverlayEditor.css';

/** O mesmo padrão do app (overlay_layout.rs). */
const STANDARD: OverlayLayout = {
  call: { on: true, x: 0, y: 0.5, scale: 1 },
  music: { on: true, x: 0, y: 0.3, scale: 1 },
  live: { on: true, x: 1, y: 0.3, scale: 1 },
  toasts: { on: true, x: 1, y: 1, scale: 1 },
};

const SCALES = [
  { value: 0.8, letter: 'P', label: 'Pequeno' },
  { value: 1, letter: 'M', label: 'Médio' },
  { value: 1.3, letter: 'G', label: 'Grande' },
];

const PARTS: { id: OverlayPart; label: string; what: string; icon: typeof Users }[] = [
  { id: 'call', label: 'Chamada', what: 'Quem está na chamada e quem fala. Fora dela, o ícone do Concord.', icon: Users },
  { id: 'live', label: 'Live', what: 'A live de quem está na chamada. Na sua, o tempo no ar e quem assiste.', icon: Radio },
  { id: 'music', label: 'Música', what: 'O que você está ouvindo no Groove.', icon: Music2 },
  { id: 'toasts', label: 'Avisos', what: 'Quando um amigo abre um jogo ou começa uma live.', icon: BellRing },
];

const SNAP = 0.035;
const clamp = (v: number) => Math.min(1, Math.max(0, v));
/** Gruda nas bordas e no meio. */
const snap = (v: number) => [0, 0.5, 1].find((t) => Math.abs(t - v) <= SNAP) ?? v;

export function OverlaySettingsPanel() {
  const [settings, setSettings] = useState<OverlaySettings | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    desktopOverlay.get().then(setSettings, () => setFailed(true));
    return desktopOverlay.onChange(setSettings);
  }, []);

  const change = (next: Partial<OverlaySettings>) => {
    if (!settings) return;
    const wanted = { ...settings, ...next };
    setSettings(wanted);
    desktopOverlay.set(wanted).then(setSettings, (err) => {
      setSettings(settings);
      toast(errorMessage(err));
    });
  };

  if (failed) {
    return (
      <div className="field">
        <span>Sobreposição nos jogos</span>
        <p className="field-note">Esta versão do app não tem a sobreposição. Baixe a versão nova do Concord para Windows.</p>
      </div>
    );
  }
  if (!settings) {
    return (
      <div className="field">
        <LoaderCircle size={18} className="spin dim" />
      </div>
    );
  }
  return (
    <div className="field">
      <span>Sobreposição nos jogos</span>
      <label className="switch-row">
        <input type="checkbox" checked={settings.enabled} onChange={(e) => change({ enabled: e.target.checked })} />
        <span>
          <strong>Mostrar o Concord por cima dos jogos</strong>
          <small>
            Aparece quando um jogo está em tela cheia. O mouse passa direto para o jogo. Navegador, vídeo e programas de trabalho não contam como
            jogo.
          </small>
        </span>
      </label>
      <div className={cls('overlay-options', !settings.enabled && 'disabled')}>
        {settings.layout ? (
          <OverlayLayoutEditor
            layout={settings.layout}
            disabled={!settings.enabled}
            onPreview={(layout) => setSettings({ ...settings, layout })}
            onSave={(layout) => change({ layout })}
          />
        ) : (
          <OldPositions settings={settings} change={change} />
        )}
        <div className="overlay-option">
          <span className="overlay-option-title">Tamanho do ícone, fora de chamada</span>
          <div className="overlay-sizes" role="radiogroup" aria-label="Tamanho do ícone">
            {OVERLAY_SIZES.map((size) => (
              <button
                key={size}
                type="button"
                role="radio"
                aria-checked={settings.size === size}
                className={cls('overlay-size', settings.size === size && 'active')}
                disabled={!settings.enabled}
                onClick={() => change({ size })}
              >
                <span className="overlay-size-stage">
                  <span className="overlay-preview" style={{ width: size, height: size }}>
                    <Logo size={Math.round(size * 0.62)} original />
                  </span>
                </span>
                <span className="overlay-size-label">{size} px</span>
              </button>
            ))}
          </div>
        </div>
      </div>
      <p className="field-note">Também liga e desliga pelo ícone do Concord na bandeja.</p>
    </div>
  );
}

function OverlayLayoutEditor({
  layout,
  disabled,
  onPreview,
  onSave,
}: {
  layout: OverlayLayout;
  disabled: boolean;
  /** enquanto arrasta: só na tela */
  onPreview: (layout: OverlayLayout) => void;
  onSave: (layout: OverlayLayout) => void;
}) {
  const screen = useRef<HTMLDivElement>(null);
  const grab = useRef<{ dx: number; dy: number } | null>(null);
  const [dragging, setDragging] = useState<OverlayPart | null>(null);
  const [glide, setGlide] = useState(false);
  useShortcutBindings();
  const combo = comboFor('overlayEdit');

  const moved = (part: OverlayPart, next: Partial<OverlaySpot>): OverlayLayout => ({ ...layout, [part]: { ...layout[part], ...next } });

  const down = (e: PointerEvent<HTMLElement>) => {
    if (disabled || e.button) return;
    const box = e.currentTarget.getBoundingClientRect();
    grab.current = { dx: e.clientX - box.left, dy: e.clientY - box.top };
    e.currentTarget.setPointerCapture(e.pointerId);
    setGlide(false);
    setDragging(e.currentTarget.dataset.part as OverlayPart);
  };
  const move = (e: PointerEvent<HTMLElement>) => {
    if (!grab.current || !dragging || !screen.current) return;
    // Tudo em fração: vale com qualquer escala da interface.
    const area = screen.current.getBoundingClientRect();
    const box = e.currentTarget.getBoundingClientRect();
    const at = (pointer: number, offset: number, start: number, room: number) => snap(clamp((pointer - offset - start) / Math.max(1, room)));
    onPreview(
      moved(dragging, {
        x: at(e.clientX, grab.current.dx, area.left, area.width - box.width),
        y: at(e.clientY, grab.current.dy, area.top, area.height - box.height),
      }),
    );
  };
  const up = () => {
    if (!grab.current) return;
    grab.current = null;
    setDragging(null);
    onSave(layout);
  };
  const key = (part: OverlayPart) => (e: KeyboardEvent) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!step || disabled) return;
    e.preventDefault();
    const k = e.shiftKey ? 0.1 : 0.02;
    onSave(moved(part, { x: clamp(layout[part].x + step[0]! * k), y: clamp(layout[part].y + step[1]! * k) }));
  };

  return (
    <>
      <div className="overlay-option">
        <span className="overlay-option-title">Onde cada coisa fica</span>
        <div className={cls('ov-screen', glide && 'glide')}>
          <span className="ov-scene" aria-hidden />
          <div className="ov-area" ref={screen}>
            {dragging && layout[dragging].x === 0.5 && <i className="ov-guide v" />}
            {dragging && layout[dragging].y === 0.5 && <i className="ov-guide h" />}
            {PARTS.map(({ id, label }) => {
              const spot = layout[id];
              const style = { '--x': spot.x, '--y': spot.y, '--k': spot.scale } as CSSProperties;
              return (
                <button
                  key={id}
                  type="button"
                  data-part={id}
                  className={cls('ov-part', `is-${id}`, spot.x > 0.5 && 'right', !spot.on && 'off', dragging === id && 'drag')}
                  style={style}
                  disabled={disabled}
                  aria-label={`${label}: arraste ou use as setas para mudar de lugar`}
                  onPointerDown={down}
                  onPointerMove={move}
                  onPointerUp={up}
                  onPointerCancel={up}
                  onKeyDown={key(id)}
                >
                  <PartArt part={id} />
                </button>
              );
            })}
          </div>
        </div>
        <small className="overlay-option-note">Arraste cada parte. Os tamanhos aqui são aproximados.</small>
        <div className="ov-actions">
          <button
            type="button"
            className="btn primary sm"
            disabled={disabled}
            onClick={() => desktopOverlay.edit().catch((err) => toast(errorMessage(err)))}
          >
            <Move size={15} /> Arrumar por cima do jogo
          </button>
          <button
            type="button"
            className="btn sm"
            disabled={disabled}
            onClick={() => {
              setGlide(true);
              onSave(STANDARD);
            }}
          >
            <RotateCcw size={15} /> Voltar ao padrão
          </button>
        </div>
        {combo && (
          <small className="overlay-option-note">
            Dentro do jogo, <kbd>{formatCombo(combo)}</kbd> abre a tela de arrumar. Se o jogo minimizar, use o modo janela sem borda.
          </small>
        )}
      </div>
      <ul className="ov-list" aria-label="Partes da sobreposição">
        {PARTS.map(({ id, label, what, icon: Icon }) => {
          const spot = layout[id];
          return (
            <li key={id} className={cls('ov-row', !spot.on && 'off')}>
              <Icon size={18} className="ov-row-icon" aria-hidden />
              <span className="ov-row-text">
                <strong>{label}</strong>
                <small>{what}</small>
              </span>
              <span className="ov-scales" role="radiogroup" aria-label={`Tamanho: ${label}`}>
                {SCALES.map((s) => (
                  <button
                    key={s.value}
                    type="button"
                    role="radio"
                    aria-checked={spot.scale === s.value}
                    aria-label={s.label}
                    title={s.label}
                    className={cls(spot.scale === s.value && 'active')}
                    disabled={disabled || !spot.on}
                    onClick={() => onSave(moved(id, { scale: s.value }))}
                  >
                    {s.letter}
                  </button>
                ))}
              </span>
              <button
                type="button"
                className="icon-btn"
                aria-pressed={spot.on}
                aria-label={`${spot.on ? 'Esconder' : 'Mostrar'}: ${label}`}
                title={spot.on ? 'Esconder' : 'Mostrar'}
                disabled={disabled}
                onClick={() => onSave(moved(id, { on: !spot.on }))}
              >
                {spot.on ? <Eye size={18} /> : <EyeOff size={18} />}
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** Desenho simples de cada parte na miniatura. */
function PartArt({ part }: { part: OverlayPart }) {
  if (part === 'call') {
    return (
      <span className="ov-art call" aria-hidden>
        {[0, 1, 2].map((i) => (
          <span key={i} className={cls('ov-person', i === 0 && 'on')}>
            <i />
            <b />
          </span>
        ))}
      </span>
    );
  }
  if (part === 'live') {
    return (
      <span className="ov-art live" aria-hidden>
        <em>LIVE</em>
        <Radio size={16} />
      </span>
    );
  }
  if (part === 'music') {
    return (
      <span className="ov-art music" aria-hidden>
        <Music2 size={13} />
        <b />
      </span>
    );
  }
  return (
    <span className="ov-art toasts" aria-hidden>
      <i />
      <b />
    </span>
  );
}

/** App ainda sem os lugares livres: só a chamada, em 8 pontos da tela. */
function OldPositions({ settings, change }: { settings: OverlaySettings; change: (next: Partial<OverlaySettings>) => void }) {
  return (
    <div className="overlay-option">
      <span className="overlay-option-title">Posição na tela do jogo</span>
      <div className="overlay-screen" role="radiogroup" aria-label="Posição do ícone na tela do jogo">
        <span className="overlay-screen-label" aria-hidden>
          tela do jogo
        </span>
        {OVERLAY_POSITIONS.map((p) => (
          <button
            key={p.id}
            type="button"
            role="radio"
            aria-checked={settings.position === p.id}
            aria-label={p.label}
            title={p.label}
            className={cls('overlay-spot', `at-${p.id}`, settings.position === p.id && 'active')}
            disabled={!settings.enabled}
            onClick={() => change({ position: p.id })}
          >
            {settings.position === p.id && <Logo size={11} original />}
          </button>
        ))}
      </div>
      <small className="overlay-option-note">
        {OVERLAY_POSITIONS.find((p) => p.id === settings.position)?.label}. Para arrastar cada parte, atualize o app para Windows.
      </small>
    </div>
  );
}
