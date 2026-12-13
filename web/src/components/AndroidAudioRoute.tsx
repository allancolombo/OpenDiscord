import { useEffect, useState } from 'react';
import { Smartphone, Volume2 } from 'lucide-react';
import { androidRequest, hasAndroidMedia, type AudioRoute } from '../voice/androidMedia';
import { toast } from '../state';
import { errorMessage } from '../util';

/** Só aparece no APK que possui a ponte: navegadores não podem trocar o roteamento do Android. */
export function AndroidAudioRouteButton({ compact = false }: { compact?: boolean }) {
  const [routes, setRoutes] = useState<AudioRoute[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!hasAndroidMedia()) return;
    const refresh = () => void androidRequest<AudioRoute[]>('audio:routes').then(setRoutes).catch(() => {});
    const update = (event: Event) => setRoutes((event as CustomEvent<AudioRoute[]>).detail);
    window.addEventListener('concord:audio-routes', update);
    window.addEventListener('focus', refresh);
    refresh();
    return () => { window.removeEventListener('concord:audio-routes', update); window.removeEventListener('focus', refresh); };
  }, []);
  if (!hasAndroidMedia()) return null;
  const selected = routes.find(r => r.selected);
  async function cycle() {
    setBusy(true);
    try {
      const current = await androidRequest<AudioRoute[]>('audio:routes');
      const at = current.findIndex(r => r.selected);
      const next = current[(at + 1) % current.length];
      if (!next) throw new Error('Nenhuma saída de áudio disponível.');
      const result = await androidRequest<AudioRoute[]>('audio:select', { route: next.id });
      setRoutes(result);
      toast(`Saída de áudio solicitada: ${next.label}`);
    } catch (error) { toast(errorMessage(error)); }
    finally { setBusy(false); }
  }
  const label = `Saída de áudio: ${selected?.label ?? 'padrão do Android'}. Toque para alternar.`;
  return <button type="button" className={compact ? 'pill-btn' : 'call-btn'} disabled={busy} onClick={() => void cycle()} title={label} aria-label={label}>
    {selected?.id === 'speaker' ? <Volume2 size={compact ? 18 : 22} /> : <Smartphone size={compact ? 18 : 22} />}
  </button>;
}
