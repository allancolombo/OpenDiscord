/**
 * Sons do app, sintetizados na hora com Web Audio (nenhum arquivo de áudio).
 * Cada evento tem um timbre próprio e curto, no espírito dos avisos sonoros de
 * apps de chamada: entrar/sair, mutar, ensurdecer, transmissão e mensagem.
 */
import { create } from 'zustand';
import { readLocal, writeLocal } from './util';

export type SoundId =
  | 'join'
  | 'leave'
  | 'peerJoin'
  | 'peerLeave'
  | 'mute'
  | 'unmute'
  | 'deafen'
  | 'undeafen'
  | 'streamStart'
  | 'streamStop'
  | 'message'
  | 'disconnect'
  | 'ring'
  | 'pttOn'
  | 'pttOff';

export type SoundCategory = 'calls' | 'controls' | 'stream' | 'messages';

const CATEGORY_OF: Record<SoundId, SoundCategory> = {
  join: 'calls',
  leave: 'calls',
  peerJoin: 'calls',
  peerLeave: 'calls',
  disconnect: 'calls',
  ring: 'calls',
  mute: 'controls',
  unmute: 'controls',
  deafen: 'controls',
  undeafen: 'controls',
  pttOn: 'controls',
  pttOff: 'controls',
  streamStart: 'stream',
  streamStop: 'stream',
  message: 'messages',
};

export const SOUND_CATEGORIES: { id: SoundCategory; label: string; detail: string; sample: SoundId }[] = [
  { id: 'calls', label: 'Entradas e saídas', detail: 'Quando você ou outra pessoa entra ou sai da chamada.', sample: 'peerJoin' },
  { id: 'controls', label: 'Microfone e áudio', detail: 'Ao silenciar/ativar o microfone, ensurdecer e apertar/soltar a tecla de falar.', sample: 'mute' },
  { id: 'stream', label: 'Transmissão', detail: 'Ao iniciar e encerrar a transmissão de tela.', sample: 'streamStart' },
  { id: 'messages', label: 'Mensagens', detail: 'Mensagem nova em canal que não está aberto.', sample: 'message' },
];

export interface SoundSettings {
  enabled: boolean;
  /** 0 a 1 */
  volume: number;
  categories: Record<SoundCategory, boolean>;
}

const KEY = 'opendiscord.sounds';
const DEFAULTS: SoundSettings = {
  enabled: true,
  volume: 0.6,
  categories: { calls: true, controls: true, stream: true, messages: true },
};

function load(): SoundSettings {
  try {
    const raw = readLocal(KEY);
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<SoundSettings>;
    return { ...DEFAULTS, ...parsed, categories: { ...DEFAULTS.categories, ...parsed.categories } };
  } catch {
    return DEFAULTS;
  }
}

export const useSounds = create<SoundSettings>(() => load());

export function updateSoundSettings(patch: Partial<SoundSettings>) {
  useSounds.setState(patch);
  writeLocal(KEY, JSON.stringify(useSounds.getState()));
}

// ---------------------------------------------------------------------------
// Síntese
// ---------------------------------------------------------------------------

let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

interface Note {
  freq: number;
  /** segundos depois do início */
  at: number;
  dur: number;
  type?: OscillatorType;
  gain?: number;
  /** desliza a frequência até este valor */
  to?: number;
}

const SOUNDS: Record<SoundId, Note[]> = {
  // você entrou / saiu: duas notas abertas (sobe / desce)
  join: [
    { freq: 523.25, at: 0, dur: 0.16, type: 'triangle' },
    { freq: 783.99, at: 0.1, dur: 0.24, type: 'triangle' },
  ],
  leave: [
    { freq: 783.99, at: 0, dur: 0.16, type: 'triangle' },
    { freq: 523.25, at: 0.1, dur: 0.26, type: 'triangle' },
  ],
  // outra pessoa entrou / saiu: mais curto e suave
  peerJoin: [
    { freq: 659.25, at: 0, dur: 0.1, gain: 0.7 },
    { freq: 880, at: 0.07, dur: 0.16, gain: 0.7 },
  ],
  peerLeave: [
    { freq: 880, at: 0, dur: 0.1, gain: 0.7 },
    { freq: 659.25, at: 0.07, dur: 0.18, gain: 0.7 },
  ],
  mute: [{ freq: 520, to: 300, at: 0, dur: 0.11, type: 'triangle' }],
  unmute: [{ freq: 300, to: 560, at: 0, dur: 0.11, type: 'triangle' }],
  deafen: [
    { freq: 392, at: 0, dur: 0.09, type: 'triangle' },
    { freq: 261.63, at: 0.08, dur: 0.16, type: 'triangle' },
  ],
  undeafen: [
    { freq: 261.63, at: 0, dur: 0.09, type: 'triangle' },
    { freq: 392, at: 0.08, dur: 0.16, type: 'triangle' },
  ],
  streamStart: [
    { freq: 523.25, at: 0, dur: 0.1 },
    { freq: 659.25, at: 0.07, dur: 0.1 },
    { freq: 783.99, at: 0.14, dur: 0.1 },
    { freq: 1046.5, at: 0.21, dur: 0.26 },
  ],
  streamStop: [
    { freq: 1046.5, at: 0, dur: 0.1 },
    { freq: 783.99, at: 0.07, dur: 0.1 },
    { freq: 523.25, at: 0.14, dur: 0.24 },
  ],
  message: [
    { freq: 987.77, to: 1318.5, at: 0, dur: 0.07, gain: 0.8 },
    { freq: 1318.5, at: 0.06, dur: 0.14, gain: 0.5 },
  ],
  // chamada privada chegando: três toques curtos, repetidos enquanto toca
  ring: [
    { freq: 698.46, at: 0, dur: 0.18, type: 'triangle' },
    { freq: 880, at: 0.2, dur: 0.18, type: 'triangle' },
    { freq: 1046.5, at: 0.4, dur: 0.3, type: 'triangle' },
  ],
  // apertar para falar: clique curtinho e baixo, para não cansar
  pttOn: [{ freq: 1200, at: 0, dur: 0.035, gain: 0.35 }],
  pttOff: [{ freq: 800, at: 0, dur: 0.035, gain: 0.3 }],
  disconnect: [
    { freq: 440, to: 220, at: 0, dur: 0.3, type: 'sawtooth', gain: 0.35 },
    { freq: 330, to: 165, at: 0.02, dur: 0.3, type: 'triangle', gain: 0.5 },
  ],
};

export function playSound(id: SoundId, opts: { force?: boolean } = {}) {
  const settings = useSounds.getState();
  if (!opts.force && (!settings.enabled || !settings.categories[CATEGORY_OF[id]])) return;
  const ac = audio();
  if (!ac || settings.volume <= 0) return;

  const master = ac.createGain();
  master.gain.value = settings.volume * 0.35;
  master.connect(ac.destination);
  const t0 = ac.currentTime + 0.01;
  let end = 0;

  for (const n of SOUNDS[id]) {
    const osc = ac.createOscillator();
    const env = ac.createGain();
    const start = t0 + n.at;
    const stop = start + n.dur;
    osc.type = n.type ?? 'sine';
    osc.frequency.setValueAtTime(n.freq, start);
    if (n.to) osc.frequency.exponentialRampToValueAtTime(n.to, stop);
    // envelope curto: ataque rápido e queda exponencial (sem estalo)
    env.gain.setValueAtTime(0.0001, start);
    env.gain.exponentialRampToValueAtTime(n.gain ?? 1, start + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0001, stop);
    osc.connect(env).connect(master);
    osc.start(start);
    osc.stop(stop + 0.02);
    end = Math.max(end, stop);
  }
  window.setTimeout(() => master.disconnect(), (end - ac.currentTime + 0.2) * 1000);
}
