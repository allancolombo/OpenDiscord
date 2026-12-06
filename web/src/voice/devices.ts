import { rmsDb } from './vad';
import { createFxChain, NO_FX, type VoiceFx } from './voiceFx';
import { effectiveFx } from './fxAccess';
import { useCallback, useEffect, useState } from 'react';

export interface DeviceLists {
  input: MediaDeviceInfo[];
  output: MediaDeviceInfo[];
  camera: MediaDeviceInfo[];
  /** o navegador ainda não deu permissão: os nomes vêm vazios */
  needsPermission: boolean;
}

const EMPTY: DeviceLists = { input: [], output: [], camera: [], needsPermission: false };

/** O navegador deixa escolher a saída de áudio? (Chrome/Edge sim; Safari e Firefox antigos não) */
export const canPickOutput = () => typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;

export async function listDevices(): Promise<DeviceLists> {
  if (!navigator.mediaDevices?.enumerateDevices) return EMPTY;
  const all = await navigator.mediaDevices.enumerateDevices();
  // Os ids "default"/"communications" são apelidos do padrão: a opção "Padrão do sistema" já cobre.
  const real = (kind: MediaDeviceKind) =>
    all.filter((d) => d.kind === kind && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications');
  return {
    input: real('audioinput'),
    output: real('audiooutput'),
    camera: real('videoinput'),
    needsPermission: all.some((d) => !d.label),
  };
}

/** Lista de dispositivos que se atualiza quando algo é conectado ou removido. */
export function useDevices() {
  const [lists, setLists] = useState<DeviceLists>(EMPTY);
  const refresh = useCallback(() => void listDevices().then(setLists), []);
  useEffect(() => {
    refresh();
    navigator.mediaDevices?.addEventListener('devicechange', refresh);
    return () => navigator.mediaDevices?.removeEventListener('devicechange', refresh);
  }, [refresh]);

  const requestPermission = useCallback(async () => {
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true, video: true }).catch(() =>
        navigator.mediaDevices.getUserMedia({ audio: true }),
      );
      media.getTracks().forEach((t) => t.stop());
    } catch {
      /* recusou: a lista continua sem nomes */
    }
    refresh();
  }, [refresh]);

  return { ...lists, refresh, requestPermission };
}

export const deviceLabel = (d: MediaDeviceInfo, i: number, fallback: string) => d.label || `${fallback} ${i + 1}`;

/** Aplica a saída escolhida num <audio>/<video> (sem efeito onde não há suporte). */
export function applySink(el: HTMLMediaElement, deviceId: string) {
  const sink = el as HTMLMediaElement & { setSinkId?: (id: string) => Promise<void>; sinkId?: string };
  if (!sink.setSinkId || sink.sinkId === deviceId) return;
  void sink.setSinkId(deviceId).catch((err) => console.warn('[voz] saída de áudio', err));
}

// ---------------------------------------------------------------------------
// Teste de microfone
// ---------------------------------------------------------------------------

export interface MicTest {
  /** 0..1 */
  level(): number;
  /** nível em dB (V4) */
  db(): number;
  setMonitor(on: boolean): void;
  /** modificador de voz: "Ouvir meu áudio" já sai com ele */
  setFx(fx: VoiceFx): void;
  stop(): void;
}

export async function startMicTest(inputId: string, outputId: string, voiceFx: VoiceFx = NO_FX): Promise<MicTest> {
  const audio: MediaTrackConstraints = inputId ? { deviceId: { exact: inputId } } : {};
  let media: MediaStream;
  try {
    media = await navigator.mediaDevices.getUserMedia({ audio });
  } catch (err) {
    if (!inputId) throw err;
    media = await navigator.mediaDevices.getUserMedia({ audio: true });
  }
  const ctx = new AudioContext();
  void ctx.resume();
  const source = ctx.createMediaStreamSource(media);
  // Passa pelo modificador de voz (sem efeito, só deixa passar): o nível e o retorno são os da chamada.
  const fx = await createFxChain(ctx, effectiveFx(voiceFx));
  source.connect(fx.input);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  fx.output.connect(analyser);
  const destination = ctx.createMediaStreamDestination();
  fx.output.connect(destination);
  const data = new Float32Array(analyser.fftSize);

  // Retorno pelo <audio> (e não pelo AudioContext) para respeitar a saída escolhida.
  const el = new Audio();
  el.srcObject = destination.stream;
  el.muted = true;
  applySink(el, outputId);
  void el.play().catch(() => {});

  return {
    level() {
      analyser.getFloatTimeDomainData(data);
      let sum = 0;
      for (const v of data) sum += v * v;
      const rms = Math.sqrt(sum / data.length);
      // Escala em dB, de -60 dB (silêncio) a 0 dB.
      const db = 20 * Math.log10(Math.max(rms, 1e-6));
      return Math.min(1, Math.max(0, (db + 60) / 60));
    },
    db() {
      analyser.getFloatTimeDomainData(data);
      return rmsDb(data);
    },
    setMonitor(on) {
      el.muted = !on;
    },
    setFx(next) {
      fx.set(effectiveFx(next));
    },
    stop() {
      el.pause();
      el.srcObject = null;
      source.disconnect();
      fx.dispose();
      media.getTracks().forEach((t) => t.stop());
      void ctx.close();
    },
  };
}
