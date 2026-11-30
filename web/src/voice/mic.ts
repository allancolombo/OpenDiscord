/**
 * Captura do microfone com supressão de ruído.
 *
 * - "ai": RNNoise (rede neural, WebAssembly) rodando num AudioWorklet:
 *   microfone -> RNNoise -> faixa processada que vai para a chamada.
 * - "standard": supressor embutido do navegador (WebRTC).
 * - "off": sem supressão.
 *
 * Cancelamento de eco e ganho automático ficam ligados em todos os modos.
 */
import { loadRnnoise, RnnoiseWorkletNode } from '@sapphi-red/web-noise-suppressor';
import rnnoiseWorkletUrl from '@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url';
import rnnoiseWasmUrl from '@sapphi-red/web-noise-suppressor/rnnoise.wasm?url';
import rnnoiseSimdWasmUrl from '@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url';
import type { NoiseMode } from './settings';

export interface MicPipeline {
  /** faixa enviada na chamada (já processada) */
  track: MediaStreamTrack;
  /** modo efetivamente em uso (pode cair de "ai" para "standard" se a IA falhar) */
  mode: NoiseMode;
  dispose(): void;
}

let wasmBinary: Promise<ArrayBuffer> | null = null;
const workletLoaded = new WeakSet<BaseAudioContext>();

/** Chamado quando o microfone escolhido não existe mais e o padrão foi usado no lugar. */
let onDeviceFallback: (() => void) | null = null;
export const setMicFallbackHandler = (fn: () => void) => {
  onDeviceFallback = fn;
};

async function captureRaw(browserNoiseSuppression: boolean, deviceId: string): Promise<MediaStreamTrack> {
  const constraints = (id: string): MediaTrackConstraints => ({
    ...(id ? { deviceId: { exact: id } } : {}),
    echoCancellation: true,
    autoGainControl: true,
    noiseSuppression: browserNoiseSuppression,
    channelCount: 1,
    sampleRate: 48_000,
  });
  try {
    const media = await navigator.mediaDevices.getUserMedia({ audio: constraints(deviceId) });
    return media.getAudioTracks()[0]!;
  } catch (err) {
    // Microfone escolhido sumiu (desconectado): cai para o padrão do sistema.
    if (!deviceId || (err as DOMException)?.name !== 'OverconstrainedError') throw err;
    const media = await navigator.mediaDevices.getUserMedia({ audio: constraints('') });
    onDeviceFallback?.();
    return media.getAudioTracks()[0]!;
  }
}

/** O AudioContext precisa estar a 48 kHz (exigência do RNNoise). */
export async function createMic(ctx: AudioContext, mode: NoiseMode, deviceId = ''): Promise<MicPipeline> {
  if (mode !== 'ai') {
    const raw = await captureRaw(mode === 'standard', deviceId);
    return { track: raw, mode, dispose: () => raw.stop() };
  }

  // Na IA o filtro do navegador fica desligado: os dois juntos deixam a voz metálica.
  const raw = await captureRaw(false, deviceId);
  try {
    wasmBinary ??= loadRnnoise({ url: rnnoiseWasmUrl, simdUrl: rnnoiseSimdWasmUrl });
    const binary = await wasmBinary;
    if (!workletLoaded.has(ctx)) {
      await ctx.audioWorklet.addModule(rnnoiseWorkletUrl);
      workletLoaded.add(ctx);
    }
    const source = ctx.createMediaStreamSource(new MediaStream([raw]));
    const rnnoise = new RnnoiseWorkletNode(ctx, { maxChannels: 1, wasmBinary: binary });
    const destination = ctx.createMediaStreamDestination();
    source.connect(rnnoise).connect(destination);
    const track = destination.stream.getAudioTracks()[0]!;
    // Se o microfone for desconectado, a faixa processada também "acaba".
    raw.addEventListener('ended', () => track.stop());
    return {
      track,
      mode: 'ai',
      dispose() {
        source.disconnect();
        rnnoise.disconnect();
        rnnoise.destroy();
        track.stop();
        raw.stop();
      },
    };
  } catch (err) {
    console.warn('[voz] RNNoise indisponível, usando o filtro do navegador', err);
    wasmBinary = null;
    raw.stop();
    const fallback = await captureRaw(true, deviceId);
    return { track: fallback, mode: 'standard', dispose: () => fallback.stop() };
  }
}
