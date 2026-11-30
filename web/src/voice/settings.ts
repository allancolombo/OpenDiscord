import { readLocal, writeLocal } from '../util';

// ---------------------------------------------------------------------------
// Qualidade da transmissão de tela
// ---------------------------------------------------------------------------

export type StreamQuality = 'saver' | 'balanced' | 'smooth' | 'hd' | 'sharp';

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

export const STREAM_PRESETS: StreamPreset[] = [
  {
    id: 'balanced',
    label: 'Equilibrado',
    detail: '720p · 30 fps — recomendado',
    width: 1280,
    height: 720,
    fps: 30,
    maxBitrate: 2_500_000,
    hint: 'motion',
  },
  {
    id: 'smooth',
    label: 'Fluido',
    detail: '720p · 60 fps — jogos e vídeos',
    width: 1280,
    height: 720,
    fps: 60,
    maxBitrate: 4_000_000,
    hint: 'motion',
  },
  {
    id: 'hd',
    label: 'Alta definição',
    detail: '1080p · 30 fps — exige boa internet',
    width: 1920,
    height: 1080,
    fps: 30,
    maxBitrate: 4_500_000,
    hint: 'motion',
  },
  {
    id: 'sharp',
    label: 'Texto nítido',
    detail: '1080p · 15 fps — código, documentos e slides',
    width: 1920,
    height: 1080,
    fps: 15,
    maxBitrate: 2_500_000,
    hint: 'detail',
  },
  {
    id: 'saver',
    label: 'Economia',
    detail: '480p · 30 fps — internet fraca ou muita gente assistindo',
    width: 854,
    height: 480,
    fps: 30,
    maxBitrate: 900_000,
    hint: 'motion',
  },
];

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
