/**
 * Diagnóstico da própria live (quem transmite): mostra, em cima da imagem, por que o navegador está
 * reduzindo a qualidade (CPU ou internet), qual codificador está em uso e, no app desktop, quanto
 * tempo a captura nativa gasta por quadro. Liga e desliga pelo menu de qualidade da live.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { isDesktopApp } from './DesktopApp';
import { screenDiagnostics, type ScreenDiagnostics } from '../voice/engine';
import { formatBitrate, isSoftwareEncoder, REASON_LABEL, type OutboundLayer } from '../voice/outboundStats';
import { loadBrowserCapture, loadStreamDiag, presetById, saveBrowserCapture, saveStreamDiag } from '../voice/settings';
import { useVoice } from '../voice/store';
import { cls } from '../util';

// Estado das duas opções, compartilhado entre o menu e o quadro da live.
const listeners = new Set<() => void>();
let diagOn = loadStreamDiag();
let browserCapture = loadBrowserCapture();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
const emit = () => listeners.forEach((fn) => fn());

export const useStreamDiag = () => useSyncExternalStore(subscribe, () => diagOn);
const useBrowserCapture = () => useSyncExternalStore(subscribe, () => browserCapture);

function setDiag(on: boolean) {
  diagOn = on;
  saveStreamDiag(on);
  emit();
}

function setBrowserCapture(on: boolean) {
  browserCapture = on;
  saveBrowserCapture(on);
  emit();
}

/** Opções no menu de qualidade da própria live. */
export function StreamDiagOptions() {
  const on = useStreamDiag();
  const browser = useBrowserCapture();
  return (
    <div className="live-cam-options" role="group" aria-label="Diagnóstico da transmissão">
      <label className="live-cam-toggle">
        <input type="checkbox" checked={on} onChange={(e) => setDiag(e.target.checked)} />
        <span>
          <strong>Diagnóstico da transmissão</strong>
          <small>Mostra na sua live se a qualidade cai por causa do PC ou da internet.</small>
        </span>
      </label>
      {isDesktopApp() && (
        <label className="live-cam-toggle">
          <input type="checkbox" checked={browser} onChange={(e) => setBrowserCapture(e.target.checked)} />
          <span>
            <strong>Capturar pelo navegador (teste)</strong>
            <small>Vale na próxima transmissão. Usa a captura do navegador em vez da do app, para comparar.</small>
          </span>
        </label>
      )}
    </div>
  );
}

const CAPTURE_LABEL: Record<ScreenDiagnostics['capture'], string> = {
  app: 'captura do app',
  browser: 'captura do navegador',
  android: 'captura do Android',
};

const layerName = (l: OutboundLayer) => (l.rid ? `camada ${l.rid}` : 'envio');

/** Painel sobre a própria live, atualizado a cada segundo. */
export function StreamDiagPanel() {
  const [diag, setDiagState] = useState<ScreenDiagnostics | null>(null);
  const fps = presetById(useVoice((s) => s.quality)).fps;
  useEffect(() => {
    let alive = true;
    let prev: ScreenDiagnostics | null = null;
    const poll = async () => {
      const d = await screenDiagnostics(prev);
      if (!alive) return;
      prev = d;
      setDiagState(d);
    };
    void poll();
    const t = window.setInterval(poll, 1000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, []);
  if (!diag) return null;
  const n = diag.native;
  return (
    <div className="stream-diag" onClick={(e) => e.stopPropagation()}>
      <div className="stream-diag-head">Diagnóstico · {CAPTURE_LABEL[diag.capture]}</div>
      {diag.senders.length === 0 && <div className="stream-diag-row">Ainda sem envio (ninguém assistindo?)</div>}
      {diag.senders.map((s) => {
        const sw = isSoftwareEncoder(s.summary.encoder);
        return (
          <div key={s.id} className="stream-diag-sender">
            <div className={cls('stream-diag-row', s.summary.reason === 'cpu' && 'bad', s.summary.reason === 'bandwidth' && 'warn')}>
              {REASON_LABEL[s.summary.reason]}
              {s.summary.encoder ? ` · ${s.summary.encoder}` : ''}
              {sw === true ? ' (software)' : sw === false ? ' (placa de vídeo)' : ''}
            </div>
            {s.summary.layers.map((l) => (
              <div key={l.rid || 'single'} className={cls('stream-diag-row', !l.active && 'off')}>
                {layerName(l)}: {l.active ? `${l.height ? `${l.width}×${l.height}` : '—'} · ${l.fps} fps · ${formatBitrate(l.sentBitrate)}` : 'desligada'}
                {l.active && l.targetBitrate ? ` (alvo ${formatBitrate(l.targetBitrate)})` : ''}
                {l.active && l.reason !== 'none' ? ` · ${l.reason}` : ''}
                {l.active && (l.cpuShare > 0.01 || l.bandwidthShare > 0.01)
                  ? ` · tempo limitado: CPU ${Math.round(l.cpuShare * 100)}%, internet ${Math.round(l.bandwidthShare * 100)}%`
                  : ''}
                {l.powerEfficient !== null && l.active ? ` · ${l.powerEfficient ? 'econômico' : 'não econômico'}` : ''}
              </div>
            ))}
          </div>
        );
      })}
      {n && (
        // Captura e compressão rodam em paralelo: a mais lenta decide o FPS que o app consegue entregar.
        <div className={cls('stream-diag-row', Math.max(n.captureMs, n.encodeMs) > 1000 / fps && 'bad')}>
          app: {n.width}×{n.height} {n.format.toUpperCase()}
          {n.gpu ? ' (placa de vídeo)' : ' (CPU)'} · captura {n.captureMs.toFixed(1).replace('.', ',')} ms ·{' '}
          {n.format === 'jpeg' ? 'compressão' : 'cópia'} {n.encodeMs.toFixed(1).replace('.', ',')} ms · {Math.round(n.sentFps)} fps enviados
          {n.dropped ? ` · ${n.dropped} descartados` : ''} · página {n.decodeMs.toFixed(1).replace('.', ',')} ms, {n.pageFps} fps
        </div>
      )}
    </div>
  );
}
