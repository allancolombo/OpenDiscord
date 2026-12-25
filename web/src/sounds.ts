/**
 * Sons do app. Entrar e sair da chamada (você ou outra pessoa) tocam os áudios de public/sounds;
 * os demais são sintetizados na hora com Web Audio, cada um com um
 * timbre próprio e curto: mutar, ensurdecer, transmissão e mensagem. Quem tem Turbo entra na
 * chamada com o espirro do turbo (public/sounds/turbo.mp3) ou com o som próprio dele, no lugar do
 * som de entrada, para a sala toda, 60% mais baixo que os outros sons. Quem não quer ouvir desliga
 * "Entrada Turbo" em Configurações > Sons e ouve o som de entrada normal.
 *
 * A chave "Áudios padrão do Concord" (defaultSounds) vale só para os efeitos padrão do painel de
 * sons (voice/soundboard.ts); os avisos daqui seguem só o liga/desliga geral e as categorias.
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
  | 'pttOff'
  | 'viewerJoin';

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
  viewerJoin: 'stream',
  message: 'messages',
};

export const SOUND_CATEGORIES: { id: SoundCategory; label: string; detail: string; sample: SoundId }[] = [
  { id: 'calls', label: 'Entradas e saídas', detail: 'Quando você ou outra pessoa entra ou sai da chamada.', sample: 'peerJoin' },
  { id: 'controls', label: 'Microfone e áudio', detail: 'Ao silenciar/ativar o microfone, ensurdecer e apertar/soltar a tecla de falar.', sample: 'mute' },
  { id: 'stream', label: 'Transmissão', detail: 'Ao iniciar e encerrar a transmissão de tela e quando alguém começa a assistir a sua.', sample: 'streamStart' },
  { id: 'messages', label: 'Mensagens', detail: 'Mensagem nova em canal que não está aberto.', sample: 'message' },
];

export interface SoundSettings {
  enabled: boolean;
  /** Efeitos padrão do painel de sons (só o painel; os avisos do app não dependem disto) */
  defaultSounds: boolean;
  /** 0 a 1 */
  volume: number;
  categories: Record<SoundCategory, boolean>;
  /** Entrada Turbo: ouvir o som especial de quem tem Turbo (desligado: o som de entrada normal) */
  turboJoin: boolean;
  /** Tema de Natal: música ao deixar o mouse no ícone do Concord */
  natalMusic: boolean;
}

const KEY = 'opendiscord.sounds';
const DEFAULTS: SoundSettings = {
  enabled: true,
  defaultSounds: false,
  volume: 0.6,
  categories: { calls: true, controls: true, stream: true, messages: true },
  turboJoin: true,
  natalMusic: true,
};

/**
 * Versão das preferências salvas (campo `v`). Na 2, "Entradas e saídas" religa uma vez: de 13 a
 * 16/12 o app não tocava entrar e sair (a chave "Áudios padrão" silenciava tudo) e quem mexeu nas
 * opções tentando trazer o som de volta ficou com "Entradas e saídas" desligado. Os sons voltaram,
 * mas essa opção continuava calando tudo. Só vale para o que foi salvo depois de 13/12 (tem
 * `defaultSounds`); quem desligar de novo a partir daqui fica desligado.
 */
const VERSION = 2;

function save(settings: SoundSettings) {
  writeLocal(KEY, JSON.stringify({ ...settings, v: VERSION }));
}

function load(): SoundSettings {
  try {
    const raw = readLocal(KEY);
    if (!raw) return DEFAULTS;
    const { v = 1, ...saved } = JSON.parse(raw) as Partial<SoundSettings> & { v?: number };
    const settings: SoundSettings = { ...DEFAULTS, ...saved, defaultSounds: saved.defaultSounds === true, categories: { ...DEFAULTS.categories, ...saved.categories } };
    if (v < 2 && 'defaultSounds' in saved && saved.categories?.calls === false) {
      settings.categories.calls = true;
      save(settings);
    }
    return settings;
  } catch {
    return DEFAULTS;
  }
}

export const useSounds = create<SoundSettings>(() => load());

export function updateSoundSettings(patch: Partial<SoundSettings>) {
  useSounds.setState(patch);
  save(useSounds.getState());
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
  // alguém começou a assistir a minha transmissão: "plim" curto que sobe, só para quem transmite
  viewerJoin: [
    { freq: 880, to: 1318.5, at: 0, dur: 0.08, gain: 0.55 },
    { freq: 1318.5, at: 0.08, dur: 0.22, type: 'triangle', gain: 0.6 },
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

/** Espirro do turbo: o som de entrada de quem tem Turbo e não escolheu um próprio. */
export const TURBO_SOUND = '/sounds/turbo.mp3';
/** A entrada Turbo toca 60% mais baixo que os outros sons (o espirro e os sons próprios são altos). */
const TURBO_VOLUME = 0.4;

/** Sons que vêm de arquivo (em vez das notas sintetizadas acima). */
const SAMPLES: Partial<Record<SoundId, string>> = {
  join: '/sounds/entrada.mp3',
  peerJoin: '/sounds/entrada.mp3',
  leave: '/sounds/saida.mp3',
  peerLeave: '/sounds/saida.mp3',
};

const buffers = new Map<string, Promise<AudioBuffer | null>>();

function sample(ac: AudioContext, url: string): Promise<AudioBuffer | null> {
  let p = buffers.get(url);
  if (!p) {
    p = fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((data) => ac.decodeAudioData(data))
      .catch(() => {
        buffers.delete(url); // tenta de novo na próxima vez
        return null;
      });
    buffers.set(url, p);
  }
  return p;
}

/**
 * Toca um áudio em repetição, com entrada e saída suaves; devolve a função que para. Se a pessoa ainda
 * não clicou em nada, o navegador segura o som: aí só começa se ninguém tiver mandado parar antes.
 */
export function startLoop(url: string, level = 1): () => void {
  const ac = audio();
  if (!ac) return () => {};
  let stopped = false;
  let stop = () => {};
  void Promise.all([sample(ac, url), ac.resume()]).then(([buffer]) => {
    if (!buffer || stopped) return;
    const src = ac.createBufferSource();
    const gain = ac.createGain();
    src.buffer = buffer;
    src.loop = true;
    gain.gain.setValueAtTime(0, ac.currentTime);
    gain.gain.linearRampToValueAtTime(useSounds.getState().volume * 0.5 * level, ac.currentTime + 0.25);
    src.connect(gain).connect(ac.destination);
    src.onended = () => gain.disconnect();
    src.start();
    stop = () => {
      const now = ac.currentTime;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setTargetAtTime(0, now, 0.15);
      src.stop(now + 0.8);
    };
  }, () => {});
  return () => {
    if (stopped) return;
    stopped = true;
    stop();
  };
}

/** Baixa os áudios antes do primeiro uso, para o som de entrar não atrasar. */
export function preloadSounds() {
  const ac = audio();
  if (!ac) return;
  const settings = useSounds.getState();
  if (settings.enabled) {
    for (const url of new Set(Object.values(SAMPLES))) void sample(ac, url!);
    if (settings.turboJoin) void sample(ac, TURBO_SOUND);
  }
}

function playSample(ac: AudioContext, id: SoundId, url: string, volume: number, custom = false) {
  void sample(ac, url).then((buffer) => {
    if (!buffer) { if (!custom) playSynth(ac, id, volume); return; }
    const src = ac.createBufferSource();
    const gain = ac.createGain();
    src.buffer = buffer;
    gain.gain.value = volume * 0.5; // os arquivos são mais altos que as notas sintetizadas
    src.connect(gain).connect(ac.destination);
    src.onended = () => gain.disconnect();
    src.start();
  });
}

/**
 * Entradas de quem tem Turbo: o servidor manda voice:turbo-join para a sala logo antes da entrada
 * (antes do voice:peer-joined dos outros e da resposta do voice:join de quem entrou), e o próximo
 * som de entrada daquele tipo vira o espirro (ou o som próprio da pessoa). Cada aviso vale por
 * alguns segundos (a entrada pode esperar a chamada terminar de conectar) e serve a uma entrada
 * só, na ordem em que chegaram.
 */
const turboJoins: Record<'join' | 'peerJoin', { until: number; url: string; custom: boolean }[]> = { join: [], peerJoin: [] };
export function armTurboJoin(self: boolean, sound: string | null) {
  const url = sound ?? TURBO_SOUND;
  turboJoins[self ? 'join' : 'peerJoin'].push({ until: performance.now() + 5000, url, custom: !!sound });
  const settings = useSounds.getState();
  if (!settings.enabled || !settings.turboJoin) return;
  const ac = audio();
  if (ac) void sample(ac, url);
}
function takeTurboJoin(id: 'join' | 'peerJoin') {
  const list = turboJoins[id];
  while (list.length && list[0]!.until < performance.now()) list.shift();
  return list.shift() ?? null;
}

/** Toca o som de entrada do Turbo (o próprio ou o espirro) como a sala ouve, para ouvir antes de escolher. */
export function previewTurboSound(url: string | null) {
  const ac = audio();
  if (ac) playSample(ac, 'join', url ?? TURBO_SOUND, Math.max(useSounds.getState().volume, 0.3) * TURBO_VOLUME, !!url);
}

export function playSound(id: SoundId, opts: { force?: boolean } = {}) {
  const settings = useSounds.getState();
  // O aviso é consumido mesmo com a Entrada Turbo desligada (senão sobraria para a próxima entrada).
  const armed = id === 'join' || id === 'peerJoin' ? takeTurboJoin(id) : null;
  const turbo = settings.turboJoin ? armed : null;
  if (!opts.force && (!settings.enabled || !settings.categories[CATEGORY_OF[id]])) return;
  const ac = audio();
  if (!ac || settings.volume <= 0) return;
  if (turbo) return playSample(ac, id, turbo.url, settings.volume * TURBO_VOLUME, turbo.custom);
  const url = SAMPLES[id];
  if (url) return playSample(ac, id, url, settings.volume);
  playSynth(ac, id, settings.volume);
}

function playSynth(ac: AudioContext, id: SoundId, volume: number) {

  const master = ac.createGain();
  master.gain.value = volume * 0.35;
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
