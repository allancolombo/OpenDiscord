/**
 * Captura do microfone com supressão de ruído.
 *
 * - "ai": RNNoise (rede neural, WebAssembly) rodando num AudioWorklet:
 *   microfone -> RNNoise -> faixa processada que vai para a chamada.
 * - "standard": supressor embutido do navegador (WebRTC).
 * - "off": sem supressão.
 *
 * Cancelamento de eco fica ligado em todos os modos; o ganho automático, só fora da IA.
 *
 * Modificador de voz (voiceFx.ts): entra no fim, depois da supressão de ruído. Na IA ele fica sempre
 * no caminho (sem efeito, só deixa passar), então trocar de efeito não refaz o microfone; nos outros
 * modos só entra quando há efeito ligado.
 */
import { loadRnnoise, RnnoiseWorkletNode } from '@sapphi-red/web-noise-suppressor';
import rnnoiseWorkletUrl from '@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url';
import rnnoiseWasmUrl from '@sapphi-red/web-noise-suppressor/rnnoise.wasm?url';
import rnnoiseSimdWasmUrl from '@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url';
import { reportVoice } from './audit';
import type { NoiseMode } from './settings';
import { createFxChain, fxActive, NO_FX, type VoiceFx, type VoiceFxChain } from './voiceFx';

const noiseGateUrl = new URL('./noiseGate.worklet.js', import.meta.url).href;

export interface MicPipeline {
  /** faixa enviada na chamada (já processada) */
  track: MediaStreamTrack;
  /** modo efetivamente em uso (pode cair de "ai" para "standard" se a IA falhar) */
  mode: NoiseMode;
  /** modificador de voz no caminho (null: a faixa sai sem passar por ele) */
  fx: VoiceFxChain | null;
  dispose(): void;
}

/** Só o modificador de voz por cima do microfone (modos sem a IA). */
async function withFx(ctx: AudioContext, raw: MediaStreamTrack, mode: NoiseMode, voiceFx: VoiceFx): Promise<MicPipeline> {
  const source = ctx.createMediaStreamSource(new MediaStream([raw]));
  const fx = await createFxChain(ctx, voiceFx);
  const destination = ctx.createMediaStreamDestination();
  source.connect(fx.input);
  fx.output.connect(destination);
  const track = destination.stream.getAudioTracks()[0]!;
  raw.addEventListener('ended', () => track.stop());
  return {
    track,
    mode,
    fx,
    dispose() {
      source.disconnect();
      fx.dispose();
      track.stop();
      raw.stop();
    },
  };
}

let wasmBinary: Promise<ArrayBuffer> | null = null;
const workletLoaded = new WeakSet<BaseAudioContext>();

/** Chamado quando o microfone escolhido não existe mais e o padrão foi usado no lugar. */
let onDeviceFallback: (() => void) | null = null;
export const setMicFallbackHandler = (fn: () => void) => {
  onDeviceFallback = fn;
};

async function captureRaw(browserNoiseSuppression: boolean, deviceId: string, autoGain = true): Promise<MediaStreamTrack> {
  const constraints = (id: string): MediaTrackConstraints => ({
    ...(id ? { deviceId: { exact: id } } : {}),
    echoCancellation: true,
    autoGainControl: autoGain,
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
export async function createMic(ctx: AudioContext, mode: NoiseMode, deviceId = '', voiceFx: VoiceFx = NO_FX): Promise<MicPipeline> {
  if (mode !== 'ai') {
    const raw = await captureRaw(mode === 'standard', deviceId);
    if (fxActive(voiceFx)) return withFx(ctx, raw, mode, voiceFx);
    return { track: raw, mode, fx: null, dispose: () => raw.stop() };
  }

  // Na IA o filtro do navegador fica desligado: os dois juntos deixam a voz metálica.
  // Ganho automático também desligado: no silêncio ele aumenta o volume e traz para frente as
  // vozes do fundo (TV, outra pessoa, jogo), que o RNNoise deixa passar por serem voz.
  const raw = await captureRaw(false, deviceId, false);
  try {
    wasmBinary ??= loadRnnoise({ url: rnnoiseWasmUrl, simdUrl: rnnoiseSimdWasmUrl });
    const binary = await wasmBinary;
    if (!workletLoaded.has(ctx)) {
      await ctx.audioWorklet.addModule(rnnoiseWorkletUrl);
      await ctx.audioWorklet.addModule(noiseGateUrl);
      workletLoaded.add(ctx);
    }
    const source = ctx.createMediaStreamSource(new MediaStream([raw]));
    const rnnoise = new RnnoiseWorkletNode(ctx, { maxChannels: 1, wasmBinary: binary });
    // Corta o grave abaixo de 90 Hz (zumbido, mesa, ventilador) antes da IA.
    const highpass = ctx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 90;
    const gate = new AudioWorkletNode(ctx, 'noise-gate', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    // Sem o ganho automático do navegador, um ganho fixo leve compensa o volume.
    const makeup = ctx.createGain();
    makeup.gain.value = 1.6;
    const fx = await createFxChain(ctx, voiceFx);
    const destination = ctx.createMediaStreamDestination();
    source.connect(highpass).connect(rnnoise).connect(gate).connect(makeup).connect(fx.input);
    fx.output.connect(destination);
    const track = destination.stream.getAudioTracks()[0]!;
    // Se o microfone for desconectado, a faixa processada também "acaba".
    raw.addEventListener('ended', () => track.stop());
    return {
      track,
      mode: 'ai',
      fx,
      dispose() {
        source.disconnect();
        highpass.disconnect();
        rnnoise.disconnect();
        gate.disconnect();
        makeup.disconnect();
        fx.dispose();
        rnnoise.destroy();
        track.stop();
        raw.stop();
      },
    };
  } catch (err) {
    console.warn('[voz] RNNoise indisponível, usando o filtro do navegador', err);
    if (ctx.state !== 'closed') reportVoice('mic_noise', err);
    wasmBinary = null;
    raw.stop();
    const fallback = await captureRaw(true, deviceId);
    if (fxActive(voiceFx)) return withFx(ctx, fallback, 'standard', voiceFx);
    return { track: fallback, mode: 'standard', fx: null, dispose: () => fallback.stop() };
  }
}
