/**
 * Escolher o que transmitir no app desktop: aplicativos (janelas) ou telas inteiras, com
 * miniatura, e a qualidade da transmissão. Abre pelo `pickSource()` (voice/nativeScreen).
 */
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { AppWindow, Monitor, MonitorUp, RefreshCw, X } from 'lucide-react';
import { STREAM_PRESETS } from '../voice/settings';
import { useVoice } from '../voice/store';
import { setStreamQuality } from '../voice/engine';
import { cls } from '../util';

export interface CaptureSource {
  id: string;
  kind: 'screen' | 'window';
  name: string;
  width: number;
  height: number;
  primary: boolean;
  thumb: string | null;
  icon: string | null;
}

interface PickerState {
  open: { sources: CaptureSource[]; reload: () => Promise<CaptureSource[] | null>; resolve: (s: CaptureSource | null) => void } | null;
}
const usePicker = create<PickerState>(() => ({ open: null }));

export function openScreenPicker(sources: CaptureSource[], reload: () => Promise<CaptureSource[] | null>): Promise<CaptureSource | null> {
  return new Promise((resolve) => usePicker.setState({ open: { sources, reload, resolve } }));
}

type Tab = 'window' | 'screen';

export function ScreenPicker() {
  const open = usePicker((s) => s.open);
  const quality = useVoice((s) => s.quality);
  const [tab, setTab] = useState<Tab>('window');
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const hasWindows = open.sources.some((s) => s.kind === 'window');
    setTab(hasWindows ? 'window' : 'screen');
    setSelected(null);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open?.resolve]);

  if (!open) return null;
  const close = (s: CaptureSource | null) => {
    open.resolve(s);
    usePicker.setState({ open: null });
  };
  const list = open.sources.filter((s) => s.kind === tab);
  const chosen = open.sources.find((s) => s.id === selected) ?? null;
  const refresh = async () => {
    setBusy(true);
    const fresh = await open.reload();
    setBusy(false);
    if (fresh) usePicker.setState({ open: { ...open, sources: fresh } });
  };
  const count = (k: Tab) => open.sources.filter((s) => s.kind === k).length;

  return (
    <div className="modal-backdrop sp-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close(null)}>
      <div className="sp" role="dialog" aria-modal aria-label="Transmitir tela">
        <header className="sp-head">
          <span className="sp-head-icon"><MonitorUp size={20} /></span>
          <div className="sp-head-text">
            <h2>Transmitir tela</h2>
            <p>Escolha um aplicativo ou uma tela inteira.</p>
          </div>
          <button type="button" className="sp-icon-btn" onClick={() => void refresh()} title="Atualizar a lista" aria-label="Atualizar a lista" disabled={busy}>
            <RefreshCw size={16} className={cls(busy && 'spin')} />
          </button>
          <button type="button" className="sp-icon-btn" onClick={() => close(null)} title="Fechar" aria-label="Fechar">
            <X size={18} />
          </button>
        </header>

        <nav className="sp-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'window'} className={cls('sp-tab', tab === 'window' && 'active')} onClick={() => setTab('window')}>
            <AppWindow size={15} /> Aplicativos <span className="sp-count">{count('window')}</span>
          </button>
          <button type="button" role="tab" aria-selected={tab === 'screen'} className={cls('sp-tab', tab === 'screen' && 'active')} onClick={() => setTab('screen')}>
            <Monitor size={15} /> Telas <span className="sp-count">{count('screen')}</span>
          </button>
        </nav>

        <div className="sp-grid">
          {list.length === 0 && <p className="sp-empty">Nenhum aplicativo aberto para transmitir.</p>}
          {list.map((s) => (
            <button
              key={s.id}
              type="button"
              className={cls('sp-item', selected === s.id && 'selected')}
              onClick={() => setSelected(s.id)}
              onDoubleClick={() => close(s)}
              title={s.name}
            >
              <span className="sp-thumb">
                {s.thumb ? <img src={s.thumb} alt="" draggable={false} /> : s.kind === 'screen' ? <Monitor size={32} /> : <AppWindow size={32} />}
                {s.primary && <span className="sp-badge">Principal</span>}
              </span>
              <span className="sp-label">
                {s.icon ? <img className="sp-app-icon" src={s.icon} alt="" /> : s.kind === 'screen' ? <Monitor size={14} /> : <AppWindow size={14} />}
                <span className="truncate">{s.name}</span>
                <span className="sp-res">{s.width}×{s.height}</span>
              </span>
            </button>
          ))}
        </div>

        <footer className="sp-foot">
          <div className="sp-quality" role="radiogroup" aria-label="Qualidade">
            {STREAM_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={quality === p.id}
                className={cls('sp-chip', quality === p.id && 'active')}
                onClick={() => void setStreamQuality(p.id)}
                title={p.detail}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className="sp-actions">
            <button type="button" className="btn ghost" onClick={() => close(null)}>
              Cancelar
            </button>
            <button type="button" className="btn primary" disabled={!chosen} onClick={() => close(chosen)}>
              <MonitorUp size={16} /> Transmitir
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
