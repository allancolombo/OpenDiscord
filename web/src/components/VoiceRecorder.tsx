import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, Mic, SendHorizontal, Square, Trash, X } from 'lucide-react';
import { canRecordVoice, VoiceMessageCapture, VOICE_MESSAGE_MAX_MS, type VoiceRecording } from '../voiceMessage';
import { errorMessage } from '../util';

const time = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
export function VoiceRecorder({ disabled, onSend }: { disabled: boolean; onSend(file: File): Promise<void> }) {
  const capture = useRef<VoiceMessageCapture | null>(null);
  const mounted = useRef(true);
  const [mode, setMode] = useState<'idle' | 'requesting' | 'recording' | 'stopping' | 'ready' | 'sending'>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [recording, setRecording] = useState<VoiceRecording | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const currentMode = useRef(mode);
  currentMode.current = mode;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; capture.current?.cancel(); }; }, []);
  useEffect(() => {
    if (!recording) { setUrl(null); return; }
    const local = URL.createObjectURL(recording.blob); setUrl(local);
    return () => URL.revokeObjectURL(local);
  }, [recording]);
  useEffect(() => {
    const hide = () => {
      if (!document.hidden) return;
      if (currentMode.current === 'requesting') cancel();
      else capture.current?.stop();
    };
    const leave = () => cancel();
    document.addEventListener('visibilitychange', hide); window.addEventListener('pagehide', leave);
    return () => { document.removeEventListener('visibilitychange', hide); window.removeEventListener('pagehide', leave); };
  }, []);
  useEffect(() => {
    if (disabled && mode !== 'sending') { capture.current?.cancel(); capture.current = null; setMode('idle'); setRecording(null); }
  }, [disabled, mode]);

  function cancel() { capture.current?.cancel(); capture.current = null; setRecording(null); setMode('idle'); setElapsed(0); setError(null); }
  function start() {
    setError(null); setElapsed(0); setMode('requesting');
    const current = new VoiceMessageCapture({
      recording: () => { if (mounted.current && capture.current === current) setMode('recording'); },
      ready: value => { if (mounted.current && capture.current === current) { setRecording(value); setElapsed(value.duration); setMode('ready'); } },
      tick: value => { if (mounted.current && capture.current === current) setElapsed(value); },
      error: message => { if (mounted.current && capture.current === current) { setError(message); setMode('idle'); } },
    });
    capture.current = current;
    void current.start();
  }
  async function send() {
    if (!recording || disabled || mode !== 'ready') return;
    setMode('sending'); setError(null);
    const file = new File([recording.blob], `mensagem-de-voz-${Date.now()}.${recording.extension}`, { type: recording.mime });
    try { await onSend(file); if (mounted.current) cancel(); }
    catch (err) { if (mounted.current) { setMode('ready'); setError(errorMessage(err)); } }
  }
  return <>
    <button type="button" className="composer-btn" onClick={start} disabled={disabled || mode !== 'idle' || !canRecordVoice()} aria-label="Gravar mensagem de voz" title={canRecordVoice() ? 'Gravar mensagem de voz' : 'Gravação indisponível neste navegador'}><Mic size={20} /></button>
    {(mode !== 'idle' || error) && <div className="voice-recorder" role="group" aria-label="Mensagem de voz">
      <div className="voice-recorder-head"><strong><Mic size={16} /> Mensagem de voz</strong><button type="button" className="icon-btn xs" disabled={mode === 'sending'} onClick={cancel} aria-label="Cancelar gravação"><X size={16} /></button></div>
      {mode === 'requesting' && <p role="status"><LoaderCircle size={16} className="spin" /> Autorize o microfone para começar.</p>}
      {(mode === 'recording' || mode === 'stopping') && <div className="voice-recorder-row"><span className="voice-recorder-dot" aria-hidden /><span role="status">{mode === 'stopping' ? 'Finalizando…' : 'Gravando'}</span><time>{time(elapsed)} / {time(VOICE_MESSAGE_MAX_MS)}</time><button type="button" className="btn ghost sm" disabled={mode === 'stopping'} onClick={() => { setMode('stopping'); capture.current?.stop(); }}><Square size={14} /> Parar</button></div>}
      {recording && url && <><audio src={url} controls preload="metadata" aria-label="Ouvir gravação antes de enviar" /><p className="dim small">{time(recording.duration)} · Ouça antes de enviar. O áudio ainda está só neste aparelho.</p><div className="voice-recorder-row"><button type="button" className="btn ghost sm" onClick={cancel} disabled={mode === 'sending'}><Trash size={15} /> Descartar</button><button type="button" className="btn primary sm" onClick={() => void send()} disabled={disabled || mode !== 'ready'}>{mode === 'sending' ? <LoaderCircle size={16} className="spin" /> : <SendHorizontal size={16} />} {mode === 'sending' ? 'Enviando…' : 'Enviar áudio'}</button></div></>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>}
  </>;
}
