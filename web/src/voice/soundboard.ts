/**
 * Painel de sons: efeitos curtos que todo mundo da chamada ouve.
 *
 * Quem clica manda só o id do som (voice:sound); o servidor confere se a pessoa
 * pode falar, limita a repetição e repassa para o canal; cada app sintetiza e
 * toca o efeito localmente com Web Audio. Nada passa pelo microfone, então o
 * som sai limpo e cada um controla o próprio volume do painel.
 */
import { create } from 'zustand';
import { getSocket } from '../socket';
import { toast } from '../state';
import { readLocal, writeLocal } from '../util';
import { useVoice } from './store';
import { useSounds } from '../sounds';

export interface BoardSound {
  id: string;
  name: string;
  emoji: string;
}

export const BOARD_SOUNDS: BoardSound[] = [
  { id: 'buzina', name: 'Buzina', emoji: '📯' },
  { id: 'aplausos', name: 'Aplausos', emoji: '👏' },
  { id: 'badumtss', name: 'Ba-dum-tss', emoji: '🥁' },
  { id: 'trombone', name: 'Trombone triste', emoji: '🎺' },
  { id: 'grilos', name: 'Grilos', emoji: '🦗' },
  { id: 'tada', name: 'Tadã!', emoji: '🎉' },
  { id: 'boom', name: 'Explosão', emoji: '💥' },
  { id: 'sirene', name: 'Sirene', emoji: '🚨' },
  { id: 'boing', name: 'Boing', emoji: '🤸' },
  { id: 'suspense', name: 'Suspense', emoji: '😱' },
  { id: 'acertou', name: 'Acertou', emoji: '✅' },
  { id: 'errou', name: 'Errou', emoji: '❌' },
];

export const boardSound = (id: string) => BOARD_SOUNDS.find((s) => s.id === id);

/** Igual ao servidor: até BOARD_BURST sons seguidos a cada BOARD_WINDOW_MS. */
export const BOARD_BURST = 10;
export const BOARD_WINDOW_MS = 10_000;

/** Quando eu toquei os últimos sons (para avisar antes de o servidor recusar). */
const sentAt: number[] = [];

function pruneSent(now: number) {
  while (sentAt.length && now - sentAt[0]! >= BOARD_WINDOW_MS) sentAt.shift();
}

/**
 * Quantos sons ainda dá para tocar agora e em quantos ms o mais antigo sai da janela
 * (0 = nenhum na janela). Com o limite zerado, é quando libera o próximo.
 */
export function boardBudget(now = Date.now()): { left: number; freesInMs: number } {
  pruneSent(now);
  const left = BOARD_BURST - sentAt.length;
  return { left, freesInMs: sentAt.length ? BOARD_WINDOW_MS - (now - sentAt[0]!) : 0 };
}

// ---------------------------------------------------------------------------
// Preferência: volume do painel (só o que eu ouço)
// ---------------------------------------------------------------------------

const KEY = 'opendiscord.soundboard';

function loadVolume(): number {
  try {
    const v = (JSON.parse(readLocal(KEY) ?? '{}') as { volume?: unknown }).volume;
    return typeof v === 'number' ? Math.min(1, Math.max(0, v)) : 0.6;
  } catch {
    return 0.6;
  }
}

export const useBoard = create<{ volume: number }>(() => ({ volume: loadVolume() }));

export function setBoardVolume(volume: number) {
  useBoard.setState({ volume });
  writeLocal(KEY, JSON.stringify({ volume }));
}

// ---------------------------------------------------------------------------
// Enviar
// ---------------------------------------------------------------------------

/** Toca um som para todos da chamada. Volta false se não deu (o motivo vira aviso). */
export async function sendBoardSound(id: string): Promise<boolean> {
  if (!isCustomSound(id) && !useSounds.getState().defaultSounds) {
    toast('Os sons padrão estão desligados. Escolha um som personalizado.');
    return false;
  }
  const socket = getSocket();
  if (useVoice.getState().status !== 'connected' || !socket?.connected) {
    toast('Entre numa chamada para usar o painel de sons.');
    return false;
  }
  const now = Date.now();
  const budget = boardBudget(now);
  if (budget.left <= 0) {
    toast(`Calma! Você já tocou ${BOARD_BURST} sons seguidos. Espere ${Math.ceil(budget.freesInMs / 1000)} s.`);
    return false;
  }
  // Conta já no clique: cliques rápidos não passam do limite enquanto o servidor responde.
  sentAt.push(now);
  const undo = () => {
    const i = sentAt.indexOf(now);
    if (i >= 0) sentAt.splice(i, 1);
  };
  try {
    const res = (await socket.timeout(5000).emitWithAck('voice:sound', { soundId: id })) as { ok?: boolean; error?: string };
    if (res.ok) return true;
    undo();
    toast(res.error ?? 'Não foi possível tocar o som.');
  } catch {
    undo();
    toast('O servidor não respondeu. Tente de novo.');
  }
  return false;
}

// ---------------------------------------------------------------------------
// Síntese
// ---------------------------------------------------------------------------

let ctx: AudioContext | null = null;
let noiseBuf: AudioBuffer | null = null;

function audio(): AudioContext | null {
  try {
    ctx ??= new AudioContext({ latencyHint: 'interactive' });
    if (ctx.state === 'suspended') void ctx.resume();
    // Sai pelo mesmo dispositivo escolhido para as vozes (onde o navegador deixa).
    const sink = useVoice.getState().outputDevice;
    const withSink = ctx as AudioContext & { setSinkId?: (id: string) => Promise<void>; sinkId?: string };
    if (withSink.setSinkId && (withSink.sinkId ?? '') !== sink) void withSink.setSinkId(sink).catch(() => {});
    return ctx;
  } catch {
    return null;
  }
}

function noise(ac: AudioContext): AudioBuffer {
  if (noiseBuf && noiseBuf.sampleRate === ac.sampleRate) return noiseBuf;
  const buf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
  noiseBuf = buf;
  return buf;
}

interface Voice {
  ac: AudioContext;
  out: AudioNode;
  t0: number;
}

interface ToneOpts {
  freq: number;
  /** desliza até esta frequência ao longo da nota */
  to?: number;
  at: number;
  dur: number;
  type?: OscillatorType;
  gain?: number;
  attack?: number;
  /** vibrato: velocidade (Hz) e profundidade (Hz) */
  vibrato?: [number, number];
  /** filtro passa-baixa (Hz) */
  lowpass?: number;
  /** "sustenta" o volume e só cai no fim (sopros); senão decai exponencialmente */
  hold?: boolean;
}

function tone(v: Voice, o: ToneOpts) {
  const { ac } = v;
  const start = v.t0 + o.at;
  const stop = start + o.dur;
  const osc = ac.createOscillator();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(o.freq, start);
  if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, stop);
  if (o.vibrato) {
    const lfo = ac.createOscillator();
    const depth = ac.createGain();
    lfo.frequency.value = o.vibrato[0];
    depth.gain.value = o.vibrato[1];
    lfo.connect(depth).connect(osc.frequency);
    lfo.start(start);
    lfo.stop(stop + 0.05);
  }
  const env = ac.createGain();
  const peak = o.gain ?? 1;
  env.gain.setValueAtTime(0.0001, start);
  env.gain.exponentialRampToValueAtTime(peak, start + (o.attack ?? 0.01));
  if (o.hold) env.gain.setValueAtTime(peak, Math.max(start + (o.attack ?? 0.01), stop - 0.08));
  env.gain.exponentialRampToValueAtTime(0.0001, stop);
  let node: AudioNode = osc;
  if (o.lowpass) {
    const f = ac.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = o.lowpass;
    node = node.connect(f);
  }
  node.connect(env).connect(v.out);
  osc.start(start);
  osc.stop(stop + 0.05);
}

interface NoiseOpts {
  at: number;
  dur: number;
  gain?: number;
  attack?: number;
  filter: BiquadFilterType;
  freq: number;
  /** a frequência do filtro desliza até aqui */
  to?: number;
  q?: number;
}

function hiss(v: Voice, o: NoiseOpts) {
  const { ac } = v;
  const start = v.t0 + o.at;
  const stop = start + o.dur;
  const src = ac.createBufferSource();
  src.buffer = noise(ac);
  src.loop = true;
  const f = ac.createBiquadFilter();
  f.type = o.filter;
  f.frequency.setValueAtTime(o.freq, start);
  if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, stop);
  f.Q.value = o.q ?? 0.8;
  const env = ac.createGain();
  env.gain.setValueAtTime(0.0001, start);
  env.gain.exponentialRampToValueAtTime(o.gain ?? 1, start + (o.attack ?? 0.004));
  env.gain.exponentialRampToValueAtTime(0.0001, stop);
  src.connect(f).connect(env).connect(v.out);
  src.start(start, Math.random());
  src.stop(stop + 0.05);
}

/** Cada efeito agenda as notas e diz quanto tempo dura (s). */
const SYNTH: Record<string, (v: Voice) => number> = {
  buzina(v) {
    // três toques de buzina de estádio: acorde de dentes-de-serra com "subida" no ataque
    const blasts: [number, number][] = [[0, 0.17], [0.22, 0.17], [0.44, 0.75]];
    for (const [at, dur] of blasts) {
      for (const f of [466.16, 587.33, 698.46]) {
        tone(v, { freq: f * 0.93, to: f, at, dur: 0.05, type: 'sawtooth', gain: 0.32, lowpass: 2600, attack: 0.006 });
        tone(v, { freq: f, at: at + 0.04, dur, type: 'sawtooth', gain: 0.32, lowpass: 2600, hold: true, vibrato: [5.5, 3] });
      }
    }
    return 1.3;
  },
  aplausos(v) {
    // muitas palmas curtas e aleatórias, mais densas no meio
    const total = 2.2;
    for (let i = 0; i < 110; i++) {
      const x = Math.random();
      const at = total * (0.5 + (x - 0.5) * (0.6 + 0.4 * Math.random()));
      hiss(v, { at, dur: 0.03 + Math.random() * 0.03, filter: 'bandpass', freq: 900 + Math.random() * 1600, q: 1.2, gain: 0.35 + Math.random() * 0.35 });
    }
    hiss(v, { at: 0, dur: total + 0.3, filter: 'bandpass', freq: 1500, q: 0.5, gain: 0.08, attack: 0.3 });
    return total + 0.4;
  },
  badumtss(v) {
    tone(v, { freq: 190, to: 110, at: 0, dur: 0.16, gain: 0.9 });
    hiss(v, { at: 0, dur: 0.04, filter: 'highpass', freq: 2500, gain: 0.25 });
    tone(v, { freq: 150, to: 85, at: 0.2, dur: 0.2, gain: 0.9 });
    hiss(v, { at: 0.2, dur: 0.04, filter: 'highpass', freq: 2500, gain: 0.25 });
    tone(v, { freq: 60, to: 40, at: 0.45, dur: 0.25, gain: 0.8 });
    hiss(v, { at: 0.45, dur: 1.1, filter: 'highpass', freq: 6500, gain: 0.45, attack: 0.002 });
    return 1.6;
  },
  trombone(v) {
    // "uó uó uó uóóóó": quatro notas descendo meio tom, a última tremida
    const notes: [number, number, number][] = [[293.66, 0, 0.36], [277.18, 0.42, 0.36], [261.63, 0.84, 0.36], [246.94, 1.26, 1.2]];
    notes.forEach(([f, at, dur], i) => {
      tone(v, {
        freq: f * 1.02,
        to: i === 3 ? f * 0.96 : f,
        at,
        dur,
        type: 'sawtooth',
        gain: 0.42,
        lowpass: 1100,
        hold: true,
        attack: 0.05,
        vibrato: i === 3 ? [6, 9] : undefined,
      });
    });
    return 2.55;
  },
  grilos(v) {
    // dois grilos fora de sincronia: rajadas de três "cri"
    for (const [freq, offset] of [[4600, 0], [4150, 0.23]] as const) {
      for (let g = 0; g < 4; g++) {
        for (let k = 0; k < 3; k++) {
          tone(v, { freq, at: offset + g * 0.5 + k * 0.045, dur: 0.03, gain: 0.25, attack: 0.004 });
        }
      }
    }
    return 2.3;
  },
  tada(v) {
    tone(v, { freq: 392, at: 0, dur: 0.12, type: 'square', gain: 0.22, lowpass: 3000 });
    for (const f of [523.25, 659.25, 783.99, 1046.5]) {
      tone(v, { freq: f, at: 0.14, dur: 0.85, type: 'square', gain: 0.18, lowpass: 3200, hold: true, vibrato: [5, 3] });
      tone(v, { freq: f, at: 0.14, dur: 0.85, type: 'triangle', gain: 0.25, hold: true });
    }
    return 1.1;
  },
  boom(v) {
    hiss(v, { at: 0, dur: 1.4, filter: 'lowpass', freq: 900, to: 60, q: 0.7, gain: 1, attack: 0.003 });
    tone(v, { freq: 85, to: 32, at: 0, dur: 1.0, gain: 0.9, attack: 0.003 });
    return 1.5;
  },
  sirene(v) {
    const { ac } = v;
    const start = v.t0;
    const dur = 2.2;
    for (const [type, gain] of [['sawtooth', 0.12], ['sine', 0.45]] as const) {
      const osc = ac.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(650, start);
      for (let i = 0; i < 2; i++) {
        osc.frequency.linearRampToValueAtTime(1250, start + i * 1.1 + 0.55);
        osc.frequency.linearRampToValueAtTime(650, start + i * 1.1 + 1.1);
      }
      const f = ac.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 2400;
      const env = ac.createGain();
      env.gain.setValueAtTime(0.0001, start);
      env.gain.exponentialRampToValueAtTime(gain, start + 0.05);
      env.gain.setValueAtTime(gain, start + dur - 0.15);
      env.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(f).connect(env).connect(v.out);
      osc.start(start);
      osc.stop(start + dur + 0.05);
    }
    return dur + 0.1;
  },
  boing(v) {
    tone(v, { freq: 140, to: 420, at: 0, dur: 0.08, type: 'triangle', gain: 0.6, attack: 0.004 });
    tone(v, { freq: 420, to: 300, at: 0.08, dur: 0.55, type: 'triangle', gain: 0.6, vibrato: [14, 70] });
    return 0.7;
  },
  suspense(v) {
    // "tã tã tãããã": acordes graves e dramáticos
    const hits: [number, number, number][] = [[146.83, 0, 0.22], [146.83, 0.3, 0.22], [116.54, 0.62, 1.4]];
    for (const [f, at, dur] of hits) {
      for (const mul of [1, 2, 1.5]) {
        tone(v, { freq: f * mul, at, dur, type: 'sawtooth', gain: mul === 1 ? 0.35 : 0.18, lowpass: 900, hold: dur > 1, attack: 0.01, vibrato: dur > 1 ? [5, 2] : undefined });
      }
    }
    hiss(v, { at: 0.62, dur: 0.6, filter: 'lowpass', freq: 300, gain: 0.4 });
    return 2.1;
  },
  acertou(v) {
    for (const [f, at] of [[1046.5, 0], [1318.5, 0.09], [1568, 0.18]] as const) {
      tone(v, { freq: f, at, dur: 0.32, type: 'sine', gain: 0.5 });
      tone(v, { freq: f * 2, at, dur: 0.2, type: 'sine', gain: 0.1 });
    }
    return 0.6;
  },
  errou(v) {
    tone(v, { freq: 110, at: 0, dur: 0.75, type: 'square', gain: 0.3, lowpass: 900, hold: true });
    tone(v, { freq: 116.5, at: 0, dur: 0.75, type: 'square', gain: 0.3, lowpass: 900, hold: true });
    return 0.85;
  },
};

/**
 * Limitador único na saída do painel: com vários sons tocando juntos (até 10 seguidos),
 * a soma não estoura.
 */
let bus: { ac: AudioContext; node: DynamicsCompressorNode } | null = null;
function limiter(ac: AudioContext): AudioNode {
  if (bus?.ac !== ac) {
    const node = ac.createDynamicsCompressor();
    node.threshold.value = -6;
    node.knee.value = 0;
    node.ratio.value = 20;
    node.attack.value = 0.002;
    node.release.value = 0.15;
    node.connect(ac.destination);
    bus = { ac, node };
  }
  return bus.node;
}

/**
 * Saída de um efeito: compressor leve (efeitos diferentes saem parecidos) → volume → limitador.
 * O volume vem DEPOIS do compressor: antes dele, o compressor desfazia o ajuste (baixar para 30%
 * quase não mudava nada e subir também não).
 */
function output(ac: AudioContext, gain: number, scale: number) {
  const input = ac.createGain();
  input.gain.value = scale;
  const comp = ac.createDynamicsCompressor();
  comp.threshold.value = -18;
  comp.ratio.value = 4;
  const volume = ac.createGain();
  volume.gain.value = Math.max(0, Math.min(2, gain));
  input.connect(comp).connect(volume).connect(limiter(ac));
  return {
    master: input,
    release: (afterSec: number) =>
      window.setTimeout(() => {
        input.disconnect();
        comp.disconnect();
        volume.disconnect();
      }, (afterSec + 0.5) * 1000),
  };
}

/**
 * Toca um som do painel aqui: um dos padrão (id curto) ou um enviado ao servidor
 * (id da mídia). `gain` já combina o volume do painel com o que eu dei para quem tocou (0..2).
 */
export function playBoardSound(id: string, gain = 1) {
  if (isCustomSound(id)) {
    void playCustomSound(id, gain);
    return;
  }
  if (!useSounds.getState().defaultSounds) return;
  const synth = SYNTH[id];
  if (!synth || gain <= 0) return;
  const ac = audio();
  if (!ac) return;
  const out = output(ac, gain, 0.5);
  const dur = synth({ ac, out: out.master, t0: ac.currentTime + 0.02 });
  out.release(dur);
}

// ---------------------------------------------------------------------------
// Sons enviados ao servidor
// ---------------------------------------------------------------------------

/** Os padrão têm id curto; os enviados usam o id da mídia (32 hex). */
export const isCustomSound = (id: string) => /^[a-f0-9]{32}$/.test(id);

/**
 * Limites do envio (o servidor confere tamanho e formato; a duração é medida aqui).
 * A duração máxima é ajuste de cada servidor (server.soundMaxMs), de 1 a 30 s.
 */
export const MAX_SOUND_BYTES = 2 * 1024 * 1024;
export const SOUND_MAX_MS_MIN = 1000;
export const SOUND_MAX_MS_LIMIT = 30_000;
export const DEFAULT_SOUND_MAX_MS = 10_000;
export const MAX_SOUNDS = 60;

export const soundUrl = (id: string) => `/api/media/${id}`;

/** Áudios já baixados e decodificados (o id muda a cada envio, então nunca fica velho). */
const buffers = new Map<string, Promise<AudioBuffer>>();

function loadBuffer(id: string): Promise<AudioBuffer> | null {
  const ac = audio();
  if (!ac) return null;
  let p = buffers.get(id);
  if (!p) {
    p = fetch(soundUrl(id))
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.arrayBuffer();
      })
      .then((data) => ac.decodeAudioData(data));
    // Falhou (rede, arquivo apagado): tenta de novo na próxima vez.
    p.catch(() => buffers.delete(id));
    buffers.set(id, p);
  }
  return p;
}

/** Baixa antes (ao abrir o painel), para o som sair na hora do clique. */
export function preloadSounds(ids: string[]) {
  for (const id of ids) void loadBuffer(id)?.catch(() => {});
}

async function playCustomSound(id: string, gain: number) {
  if (gain <= 0) return;
  const ac = audio();
  const pending = loadBuffer(id);
  if (!ac || !pending) return;
  let buf: AudioBuffer;
  try {
    buf = await pending;
  } catch (err) {
    console.warn('[sons] não deu para tocar', id, err);
    return;
  }
  const out = output(ac, gain, 0.9);
  const src = ac.createBufferSource();
  src.buffer = buf;
  src.connect(out.master);
  // Teto de segurança: nenhum som do painel passa do limite máximo permitido.
  const dur = Math.min(buf.duration, SOUND_MAX_MS_LIMIT / 1000);
  src.start(ac.currentTime + 0.01, 0, dur);
  out.release(dur);
}

// ---------------------------------------------------------------------------
// Antes de enviar: abrir o arquivo, ouvir um trecho e recortar
// ---------------------------------------------------------------------------

/** Decodifica o arquivo escolhido (qualquer formato que o navegador toque). */
export async function decodeAudioFile(file: Blob): Promise<AudioBuffer> {
  const ac = audio();
  if (!ac) throw new Error('Este navegador não toca áudio.');
  return ac.decodeAudioData(await file.arrayBuffer());
}

/** Relógio do áudio (s), para desenhar a posição de quem está tocando. */
export const audioClock = () => audio()?.currentTime ?? 0;

export interface SegmentPlayback {
  /** no relógio do áudio: quando o trecho começa a sair */
  startsAt: number;
  stop(): void;
}

/** Toca só o trecho [start, end] (segundos) do arquivo, com o volume do painel e o do som. */
export function playSegment(buf: AudioBuffer, start: number, end: number, volume = 1, onEnd?: () => void): SegmentPlayback | null {
  const ac = audio();
  if (!ac) return null;
  const out = output(ac, volume * useBoard.getState().volume, 0.9);
  const src = ac.createBufferSource();
  src.buffer = buf;
  src.connect(out.master);
  const startsAt = ac.currentTime + 0.02;
  const dur = Math.max(0.01, end - start);
  src.start(startsAt, start, dur);
  src.onended = () => onEnd?.();
  out.release(dur);
  return {
    startsAt,
    stop() {
      try {
        src.stop();
      } catch {
        /* já tinha acabado */
      }
    },
  };
}

/** Taxa do trecho recortado: 24 kHz mono basta para efeitos e deixa 30 s em ~1,4 MB. */
const CUT_RATE = 24_000;

/**
 * Recorta [start, end] (segundos) e devolve um WAV mono de 24 kHz, com 10 ms de rampa
 * nas pontas (corte seco estala).
 */
export async function cutSegment(buf: AudioBuffer, start: number, end: number): Promise<Blob> {
  const dur = Math.max(0.05, end - start);
  const off = new OfflineAudioContext(1, Math.ceil(dur * CUT_RATE), CUT_RATE);
  const src = off.createBufferSource();
  src.buffer = buf;
  const env = off.createGain();
  const fade = Math.min(0.01, dur / 4);
  env.gain.setValueAtTime(0, 0);
  env.gain.linearRampToValueAtTime(1, fade);
  env.gain.setValueAtTime(1, dur - fade);
  env.gain.linearRampToValueAtTime(0, dur);
  src.connect(env).connect(off.destination);
  src.start(0, start, dur);
  return wavBlob(await off.startRendering());
}

/** PCM 16 bits mono em WAV. */
function wavBlob(buf: AudioBuffer): Blob {
  const pcm = buf.getChannelData(0);
  const out = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const text = (at: number, s: string) => [...s].forEach((c, i) => out.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  out.setUint32(4, 36 + pcm.length * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true); // PCM
  out.setUint16(22, 1, true); // mono
  out.setUint32(24, buf.sampleRate, true);
  out.setUint32(28, buf.sampleRate * 2, true);
  out.setUint16(32, 2, true);
  out.setUint16(34, 16, true);
  text(36, 'data');
  out.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) {
    const s = Math.max(-1, Math.min(1, pcm[i]!));
    out.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([out.buffer], { type: 'audio/wav' });
}

/** Picos da forma de onda: `columns` pares [mín, máx] entre -1 e 1 (mistura dos canais). */
export function waveformPeaks(buf: AudioBuffer, columns: number): Float32Array {
  const peaks = new Float32Array(columns * 2);
  const channels = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
  const per = buf.length / columns;
  for (let c = 0; c < columns; c++) {
    let min = 0;
    let max = 0;
    const from = Math.floor(c * per);
    const to = Math.min(buf.length, Math.floor((c + 1) * per));
    // Amostra no máximo ~400 pontos por coluna: rápido mesmo em arquivos longos.
    const step = Math.max(1, Math.floor((to - from) / 400));
    for (let i = from; i < to; i += step) {
      let v = 0;
      for (const ch of channels) v += ch[i]!;
      v /= channels.length;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    peaks[c * 2] = min;
    peaks[c * 2 + 1] = max;
  }
  return peaks;
}
