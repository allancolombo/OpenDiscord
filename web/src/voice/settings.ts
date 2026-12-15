import { readLocal, writeLocal } from '../util';
import { isStreamBufferMode, type StreamBufferMode } from './streamBuffer';

// ---------------------------------------------------------------------------
// Qualidade da transmissão de tela
// ---------------------------------------------------------------------------

export type StreamQuality = 'saver' | 'balanced' | 'smooth' | 'hd' | 'max' | 'sharp';

export interface StreamPreset {
  id: StreamQuality;
  label: string;
  detail: string;
  width: number;
  height: number;
  fps: number;
  /** teto de bitrate POR pessoa assistindo (na malha cada uma recebe uma cópia) */
  maxBitrate: number;
  /**
   * motion = mantém o FPS e reduz a resolução quando falta banda/CPU (fluido);
   * detail = mantém a resolução e derruba o FPS (texto nítido, mas trava em movimento).
   */
  hint: 'motion' | 'detail';
}

/**
 * Bitrates pensados para um grupo pequeno: a imagem fica nítida mesmo com
 * movimento. O navegador só usa o teto se a internet aguentar.
 */
export const STREAM_PRESETS: StreamPreset[] = [
  {
    id: 'balanced',
    label: 'Equilibrado',
    detail: '1080p · 30 fps · até 6 Mbps — recomendado',
    width: 1920,
    height: 1080,
    fps: 30,
    // 6 Mbps bastam para 1080p30 em H.264 e deixam folga no upload de quem transmite.
    maxBitrate: 6_000_000,
    hint: 'motion',
  },
  {
    id: 'smooth',
    label: 'Fluido',
    detail: '1080p · 60 fps · até 12 Mbps — jogos e vídeos',
    width: 1920,
    height: 1080,
    fps: 60,
    maxBitrate: 12_000_000,
    hint: 'motion',
  },
  {
    id: 'hd',
    label: 'Alta definição',
    detail: '1440p · 30 fps · até 14 Mbps — telas grandes, exige boa internet',
    width: 2560,
    height: 1440,
    fps: 30,
    maxBitrate: 14_000_000,
    hint: 'motion',
  },
  {
    id: 'max',
    label: 'Máxima',
    detail: '1440p · 60 fps · até 20 Mbps — internet muito boa dos dois lados',
    width: 2560,
    height: 1440,
    fps: 60,
    maxBitrate: 20_000_000,
    hint: 'motion',
  },
  {
    id: 'sharp',
    label: 'Texto nítido',
    detail: '1440p · 15 fps · até 8 Mbps — código, documentos e slides',
    width: 2560,
    height: 1440,
    fps: 15,
    maxBitrate: 8_000_000,
    hint: 'detail',
  },
  {
    id: 'saver',
    label: 'Economia',
    detail: '720p · 30 fps · até 2,5 Mbps — internet fraca ou muita gente assistindo',
    width: 1280,
    height: 720,
    fps: 30,
    maxBitrate: 2_500_000,
    hint: 'motion',
  },
];

/** Áudio da tela (jogo, vídeo, música): bitrate alto, já que não é só voz. */
export const SCREEN_AUDIO_ENCODING: RTCRtpEncodingParameters = { maxBitrate: 192_000 };

export const presetById = (id: StreamQuality): StreamPreset =>
  STREAM_PRESETS.find((p) => p.id === id) ?? STREAM_PRESETS[0]!;

/** Câmera: 720p30 com teto de bitrate, para não estrangular o upload na malha. */
export const CAMERA_ENCODING: RTCRtpEncodingParameters = { maxBitrate: 1_000_000, maxFramerate: 30 };

// ---------------------------------------------------------------------------
// Supressão de ruído do microfone
// ---------------------------------------------------------------------------

export type NoiseMode = 'ai' | 'standard' | 'off';

export const NOISE_MODES: { id: NoiseMode; label: string; detail: string }[] = [
  {
    id: 'ai',
    label: 'Inteligente (IA)',
    detail: 'RNNoise: remove teclado, ventilador, latido, trânsito. Recomendado.',
  },
  {
    id: 'standard',
    label: 'Padrão do navegador',
    detail: 'Filtro leve embutido no navegador. Use se a IA pesar no seu PC.',
  },
  {
    id: 'off',
    label: 'Desligada',
    detail: 'Som cru do microfone (bom para música e microfones de estúdio).',
  },
];

// ---------------------------------------------------------------------------
// Persistência
// ---------------------------------------------------------------------------

const QUALITY_KEY = 'opendiscord.streamQuality';
const NOISE_KEY = 'opendiscord.noiseMode';

export function loadQuality(): StreamQuality {
  const v = readLocal(QUALITY_KEY);
  return STREAM_PRESETS.some((p) => p.id === v) ? (v as StreamQuality) : 'balanced';
}

export function loadNoiseMode(): NoiseMode {
  const v = readLocal(NOISE_KEY);
  return NOISE_MODES.some((m) => m.id === v) ? (v as NoiseMode) : 'ai';
}

export const saveQuality = (q: StreamQuality) => writeLocal(QUALITY_KEY, q);

/**
 * Teste A/B da transmissão no app desktop: captura pelo navegador (getDisplayMedia, que captura e
 * codifica na placa de vídeo) em vez da captura nativa. Volta o aviso "está compartilhando sua tela".
 * Só para comparar o desempenho dos dois caminhos; vale a partir da próxima transmissão.
 */
const BROWSER_CAPTURE_KEY = 'opendiscord.screen.browserCapture';
export const loadBrowserCapture = () => readLocal(BROWSER_CAPTURE_KEY) === '1';
export const saveBrowserCapture = (on: boolean) => writeLocal(BROWSER_CAPTURE_KEY, on ? '1' : '0');

/** Mostrar, na própria live, o diagnóstico de quem transmite (codificador, limite, tempos). */
const STREAM_DIAG_KEY = 'opendiscord.screen.diag';
export const loadStreamDiag = () => readLocal(STREAM_DIAG_KEY) === '1';
export const saveStreamDiag = (on: boolean) => writeLocal(STREAM_DIAG_KEY, on ? '1' : '0');

/** V14: folga da live quando eu assisto. */
const STREAM_BUFFER_KEY = 'opendiscord.streamBuffer';
export function loadStreamBuffer(): StreamBufferMode {
  const v = readLocal(STREAM_BUFFER_KEY);
  return isStreamBufferMode(v) ? v : 'auto';
}
export const saveStreamBuffer = (m: StreamBufferMode) => writeLocal(STREAM_BUFFER_KEY, m);

// ---------------------------------------------------------------------------
// Dispositivos ('' = padrão do sistema)
// ---------------------------------------------------------------------------

export type DeviceKind = 'input' | 'output' | 'camera';
const DEVICE_KEYS: Record<DeviceKind, string> = {
  input: 'opendiscord.device.input',
  output: 'opendiscord.device.output',
  camera: 'opendiscord.device.camera',
};

export const loadDevice = (kind: DeviceKind) => readLocal(DEVICE_KEYS[kind]) ?? '';
export const saveDevice = (kind: DeviceKind, id: string) => writeLocal(DEVICE_KEYS[kind], id);
export const saveNoiseMode = (m: NoiseMode) => writeLocal(NOISE_KEY, m);

// ---------------------------------------------------------------------------
// Modo de entrada: detecção de voz ou apertar para falar (V3)
// ---------------------------------------------------------------------------

export type InputMode = 'voice' | 'ptt';
const INPUT_MODE_KEY = 'opendiscord.inputMode';
const PTT_KEY_KEY = 'opendiscord.pttKey';
const PTT_DELAY_KEY = 'opendiscord.pttDelay';
export const DEFAULT_PTT_KEY = 'Backquote';
export const DEFAULT_PTT_DELAY = 200;

export const loadInputMode = (): InputMode => (readLocal(INPUT_MODE_KEY) === 'ptt' ? 'ptt' : 'voice');
export const saveInputMode = (m: InputMode) => writeLocal(INPUT_MODE_KEY, m);
export const loadPttKey = () => readLocal(PTT_KEY_KEY) || DEFAULT_PTT_KEY;
export const savePttKey = (code: string) => writeLocal(PTT_KEY_KEY, code);
export function loadPttDelay() {
  const n = Number(readLocal(PTT_DELAY_KEY));
  return Number.isFinite(n) && readLocal(PTT_DELAY_KEY) !== null ? Math.min(2000, Math.max(0, n)) : DEFAULT_PTT_DELAY;
}
export const savePttDelay = (ms: number) => writeLocal(PTT_DELAY_KEY, String(ms));

const KEY_NAMES: Record<string, string> = {
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  IntlBackslash: '\\',
  Semicolon: 'Ç',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: ';',
  IntlRo: '/',
  Space: 'Espaço',
  CapsLock: 'Caps Lock',
  Tab: 'Tab',
  Enter: 'Enter',
  Backspace: 'Backspace',
  ShiftLeft: 'Shift esquerdo',
  ShiftRight: 'Shift direito',
  ControlLeft: 'Ctrl esquerdo',
  ControlRight: 'Ctrl direito',
  AltLeft: 'Alt esquerdo',
  AltRight: 'Alt direito',
  MetaLeft: 'Meta esquerdo',
  MetaRight: 'Meta direito',
  Insert: 'Insert',
  Delete: 'Delete',
  Home: 'Home',
  End: 'End',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
  ArrowUp: 'Seta para cima',
  ArrowDown: 'Seta para baixo',
  ArrowLeft: 'Seta para a esquerda',
  ArrowRight: 'Seta para a direita',
  Pause: 'Pause',
  ScrollLock: 'Scroll Lock',
  ContextMenu: 'Menu',
};

/** Nome legível de um `KeyboardEvent.code` (ou `Mouse4`, `Mouse5`...). */
export function keyLabel(code: string): string {
  if (KEY_NAMES[code]) return KEY_NAMES[code]!;
  let m = /^Key([A-Z])$/.exec(code);
  if (m) return m[1]!;
  m = /^Digit(\d)$/.exec(code);
  if (m) return m[1]!;
  m = /^Numpad(.+)$/.exec(code);
  if (m) return `${m[1]} (teclado numérico)`;
  m = /^Mouse(\d)$/.exec(code);
  if (m) return `Botão ${m[1]} do mouse`;
  return code;
}
