/**
 * Modificador de voz: efeito e tom aplicados no microfone antes de ir para a chamada.
 *
 * Fica depois da supressão de ruído (a IA limpa a voz natural, onde funciona melhor) e antes do
 * envio, então todo mundo na chamada ouve a voz já modificada. O tom roda num processador próprio
 * (pitchShift.worklet.js); os efeitos usam os nós prontos do navegador (filtros, distorção, atraso,
 * osciladores), que quase não pesam.
 */
import pitchWorkletUrl from './pitchShift.worklet.js?url';
import { readLocal, writeLocal } from '../util';

export type VoiceEffect = 'none' | 'robot' | 'radio' | 'phone' | 'cave' | 'alien' | 'growl';

export interface VoiceFx {
  effect: VoiceEffect;
  /** semitons, de PITCH_MIN a PITCH_MAX; 0 = tom natural */
  pitch: number;
}

export const VOICE_EFFECTS: { id: VoiceEffect; label: string; detail: string }[] = [
  { id: 'none', label: 'Nenhum', detail: 'Sua voz como ela é.' },
  { id: 'robot', label: 'Robô', detail: 'Metálica e vibrando, de máquina.' },
  { id: 'radio', label: 'Rádio', detail: 'Rádio comunicador, estreita e um pouco distorcida.' },
  { id: 'phone', label: 'Telefone', detail: 'Abafada, como numa ligação antiga.' },
  { id: 'cave', label: 'Caverna', detail: 'Eco longo de um lugar grande e vazio.' },
  { id: 'alien', label: 'Alienígena', detail: 'Tremida, de outro planeta.' },
  { id: 'growl', label: 'Monstro', detail: 'Rasgada e cheia, com um rosnado por baixo.' },
];

export const PITCH_MIN = -12;
export const PITCH_MAX = 12;
export const NO_FX: VoiceFx = { effect: 'none', pitch: 0 };

/** Tem algum efeito ligado? Sem nenhum, o microfone nem passa pelo modificador. */
export const fxActive = (fx: VoiceFx) => fx.effect !== 'none' || fx.pitch !== 0;

/** "Natural", "+3", "−5". */
export const pitchLabel = (st: number) => (st === 0 ? 'Natural' : `${st > 0 ? '+' : '−'}${Math.abs(st)}`);

// ---------------------------------------------------------------------------
// Preferência (salva no navegador)
// ---------------------------------------------------------------------------

const FX_KEY = 'opendiscord.voiceFx';
const clampPitch = (n: number) => Math.max(PITCH_MIN, Math.min(PITCH_MAX, Math.round(n)));

export function loadVoiceFx(): VoiceFx {
  try {
    const v = JSON.parse(readLocal(FX_KEY) ?? 'null') as Partial<VoiceFx> | null;
    const effect = VOICE_EFFECTS.find((e) => e.id === v?.effect)?.id ?? 'none';
    const pitch = typeof v?.pitch === 'number' && Number.isFinite(v.pitch) ? clampPitch(v.pitch) : 0;
    return { effect, pitch };
  } catch {
    return NO_FX;
  }
}

export const saveVoiceFx = (fx: VoiceFx) => writeLocal(FX_KEY, JSON.stringify(fx));

// ---------------------------------------------------------------------------
// Cadeia de áudio
// ---------------------------------------------------------------------------

export interface VoiceFxChain {
  /** a voz entra aqui */
  input: AudioNode;
  /** e sai daqui, já modificada */
  output: AudioNode;
  /** troca efeito e tom sem refazer o microfone */
  set(fx: VoiceFx): void;
  dispose(): void;
}

const pitchLoaded = new WeakMap<BaseAudioContext, Promise<boolean>>();
function loadPitch(ctx: BaseAudioContext): Promise<boolean> {
  let loaded = pitchLoaded.get(ctx);
  if (!loaded) {
    loaded = ctx.audioWorklet.addModule(pitchWorkletUrl).then(
      () => true,
      (err) => {
        console.warn('[voz] mudança de tom indisponível neste navegador', err);
        return false;
      },
    );
    pitchLoaded.set(ctx, loaded);
  }
  return loaded;
}

export async function createFxChain(ctx: AudioContext, fx: VoiceFx): Promise<VoiceFxChain> {
  const input = ctx.createGain();
  // Microfone estéreo vira mono: o processador de tom e o envio trabalham com um canal só.
  input.channelCount = 1;
  input.channelCountMode = 'explicit';
  const output = ctx.createGain();
  const pitch = (await loadPitch(ctx))
    ? new AudioWorkletNode(ctx, 'pitch-shift', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] })
    : null;
  if (pitch) input.connect(pitch);
  const head: AudioNode = pitch ?? input;

  let effect: VoiceEffect | null = null;
  let stage: Stage | null = null;
  let swapTimer: number | undefined;
  let disposed = false;

  const mount = (id: VoiceEffect) => {
    stage?.dispose();
    head.disconnect();
    stage = buildEffect(ctx, id);
    head.connect(stage.input);
    stage.output.connect(output);
    effect = id;
  };

  const setPitch = (st: number) => {
    const ratio = pitch?.parameters.get('ratio');
    if (ratio) ratio.setValueAtTime(2 ** (clampPitch(st) / 12), ctx.currentTime);
  };

  setPitch(fx.pitch);
  mount(fx.effect);

  return {
    input,
    output,
    set(next) {
      if (disposed) return;
      setPitch(next.pitch);
      if (next.effect === effect && swapTimer === undefined) return;
      // Troca de efeito: abaixa o volume por um instante para não estalar.
      window.clearTimeout(swapTimer);
      const now = ctx.currentTime;
      output.gain.cancelScheduledValues(now);
      output.gain.setValueAtTime(output.gain.value, now);
      output.gain.linearRampToValueAtTime(0, now + 0.02);
      swapTimer = window.setTimeout(() => {
        swapTimer = undefined;
        if (disposed) return;
        mount(next.effect);
        const t = ctx.currentTime;
        output.gain.cancelScheduledValues(t);
        output.gain.setValueAtTime(0, t);
        output.gain.linearRampToValueAtTime(1, t + 0.03);
      }, 30);
    },
    dispose() {
      disposed = true;
      window.clearTimeout(swapTimer);
      stage?.dispose();
      input.disconnect();
      pitch?.disconnect();
      output.disconnect();
    },
  };
}

// ---------------------------------------------------------------------------
// Efeitos
// ---------------------------------------------------------------------------

interface Stage {
  input: AudioNode;
  output: AudioNode;
  dispose(): void;
}

function buildEffect(ctx: AudioContext, id: VoiceEffect): Stage {
  if (id === 'none') {
    const pass = ctx.createGain();
    return { input: pass, output: pass, dispose: () => pass.disconnect() };
  }

  const nodes: AudioNode[] = [];
  const oscillators: OscillatorNode[] = [];
  const gain = (value: number) => {
    const g = ctx.createGain();
    g.gain.value = value;
    nodes.push(g);
    return g;
  };
  const filter = (type: BiquadFilterType, frequency: number, Q = 0.707, dB = 0) => {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = frequency;
    f.Q.value = Q;
    f.gain.value = dB;
    nodes.push(f);
    return f;
  };
  const oscillator = (frequency: number, type: OscillatorType = 'sine') => {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = frequency;
    o.start();
    oscillators.push(o);
    nodes.push(o);
    return o;
  };
  const delay = (seconds: number, max = 1) => {
    const d = ctx.createDelay(max);
    d.delayTime.value = seconds;
    nodes.push(d);
    return d;
  };
  const shaper = (curve: Float32Array<ArrayBuffer>, oversample: OverSampleType = '2x') => {
    const s = ctx.createWaveShaper();
    s.curve = curve;
    s.oversample = oversample;
    nodes.push(s);
    return s;
  };

  const input = gain(1);
  // Saída com teto suave: efeitos que reforçam frequências não estouram o volume da chamada.
  const out = shaper(SOFT_LIMIT, 'none');
  const pre = gain(0.5); // o teto trabalha com o dobro da faixa (até ±2)
  pre.connect(out);

  switch (id) {
    case 'robot': {
      // Modulação em anel (voz × seno de 50 Hz) e um pente curto com realimentação: metálica.
      const ring = gain(0);
      oscillator(50).connect(ring.gain);
      const comb = delay(0.006, 0.05);
      const feedback = gain(0.5);
      input.connect(ring);
      ring.connect(comb).connect(feedback).connect(comb);
      const mix = gain(0.8);
      ring.connect(mix);
      comb.connect(mix);
      mix.connect(pre);
      break;
    }
    case 'radio': {
      // Faixa estreita, médios à frente e saturação.
      const drive = gain(3);
      input
        .connect(filter('highpass', 500))
        .connect(filter('highpass', 500))
        .connect(filter('lowpass', 3000))
        .connect(filter('peaking', 1800, 1, 6))
        .connect(drive)
        .connect(shaper(saturation(2.5)))
        .connect(gain(0.4))
        .connect(pre);
      break;
    }
    case 'phone': {
      // Banda de telefone antigo (~350 Hz a 3 kHz), com corte bem marcado.
      input
        .connect(filter('highpass', 350))
        .connect(filter('highpass', 350))
        .connect(filter('lowpass', 3000))
        .connect(filter('lowpass', 3000))
        .connect(filter('peaking', 1400, 1.2, 5))
        .connect(gain(1))
        .connect(pre);
      break;
    }
    case 'cave': {
      // Voz direta + reverberação longa e escura.
      const reverb = ctx.createConvolver();
      reverb.buffer = impulse(ctx, 3, 2.2);
      nodes.push(reverb);
      input.connect(gain(0.85)).connect(pre);
      input
        .connect(delay(0.04))
        .connect(reverb)
        .connect(filter('lowpass', 3500))
        .connect(gain(0.7))
        .connect(pre);
      break;
    }
    case 'alien': {
      // Vibrato rápido (atraso que oscila) e um anel agudo por baixo.
      const vibrato = delay(0.008, 0.05);
      const depth = gain(0.003);
      oscillator(9).connect(depth).connect(vibrato.delayTime);
      input.connect(vibrato);
      vibrato.connect(gain(0.85)).connect(pre);
      const ring = gain(0);
      oscillator(240).connect(ring.gain);
      vibrato.connect(ring).connect(gain(0.35)).connect(pre);
      break;
    }
    case 'growl': {
      // Graves à frente, saturação e a garganta tremendo (o volume oscila perto de 30 vezes por segundo).
      const throat = gain(0.6);
      oscillator(29, 'sawtooth').connect(gain(0.28)).connect(throat.gain);
      oscillator(43, 'triangle').connect(gain(0.16)).connect(throat.gain);
      input
        .connect(filter('lowshelf', 240, 0.7, 7))
        .connect(gain(2))
        .connect(shaper(saturation(2.4)))
        .connect(filter('lowpass', 3600))
        .connect(throat)
        .connect(pre);
      break;
    }
  }

  return {
    input,
    output: out,
    dispose() {
      for (const o of oscillators) o.stop();
      for (const n of nodes) n.disconnect();
    },
  };
}

/** Linear até 0,8 e depois encosta suavemente em 1 (entrada já reduzida à metade: cobre ±2). */
const SOFT_LIMIT = (() => {
  const n = 2048;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = ((i / (n - 1)) * 2 - 1) * 2;
    const a = Math.abs(x);
    const y = a <= 0.8 ? a : 0.8 + 0.2 * Math.tanh((a - 0.8) / 0.2);
    curve[i] = Math.sign(x) * y;
  }
  return curve;
})();

function saturation(k: number) {
  const n = 1024;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(k * x) / Math.tanh(k);
  }
  return curve;
}

/** Resposta de sala sintética: ruído que decai. */
function impulse(ctx: BaseAudioContext, seconds: number, decay: number) {
  const length = Math.round(seconds * ctx.sampleRate);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** decay;
  return buffer;
}
