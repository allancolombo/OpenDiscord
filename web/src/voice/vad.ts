/**
 * V4: sensibilidade de entrada (portão de voz).
 *
 * No modo "Detecção de voz" o microfone só transmite quando o nível passa do
 * limite. O limite pode ser automático (acompanha o ruído de fundo) ou fixo,
 * escolhido pela pessoa num controle deslizante em dB.
 */
import { readLocal, writeLocal } from '../util';

/** Faixa do medidor: -60 dB (silêncio) a 0 dB. */
export const DB_MIN = -60;
export const DB_MAX = 0;
export const DEFAULT_THRESHOLD = -45;
/** Depois que a voz some, o portão ainda fica aberto este tempo (não corta o fim das palavras). */
export const HOLD_MS = 400;

const AUTO_KEY = 'opendiscord.vadAuto';
const THRESHOLD_KEY = 'opendiscord.vadThreshold';

export const loadVadAuto = () => readLocal(AUTO_KEY) !== '0';
export const saveVadAuto = (on: boolean) => writeLocal(AUTO_KEY, on ? '1' : '0');
export function loadVadThreshold() {
  const n = Number(readLocal(THRESHOLD_KEY));
  return readLocal(THRESHOLD_KEY) !== null && Number.isFinite(n) ? clampDb(n) : DEFAULT_THRESHOLD;
}
export const saveVadThreshold = (db: number) => writeLocal(THRESHOLD_KEY, String(Math.round(db)));

export const clampDb = (db: number) => Math.min(DB_MAX, Math.max(DB_MIN, db));
/** dB -> 0..1 para desenhar o medidor. */
export const dbToUnit = (db: number) => (clampDb(db) - DB_MIN) / (DB_MAX - DB_MIN);

/** Nível RMS de um trecho de áudio (amostras -1..1), em dB. */
export function rmsDb(data: Float32Array): number {
  let sum = 0;
  for (const v of data) sum += v * v;
  return 20 * Math.log10(Math.max(Math.sqrt(sum / data.length), 1e-6));
}

/**
 * Portão com limite automático: o ruído de fundo é o nível que fica abaixo de
 * 85% das medidas dos últimos 3 segundos (mesmo falando sem parar há pequenas
 * pausas entre as sílabas, então a fala não "vira" ruído). O portão abre quando
 * o nível passa bem acima dele.
 */
export class VoiceGate {
  private history: number[] = [];
  private floor = -70;
  private lastLoud = -Infinity;
  open = false;

  /** Limite usado agora (dB). */
  threshold(auto: boolean, manual: number) {
    if (!auto) return manual;
    return Math.min(-25, Math.max(-55, this.floor + 12));
  }

  update(db: number, now: number, auto: boolean, manual: number): boolean {
    this.history.push(db);
    if (this.history.length > 150) this.history.shift();
    if (this.history.length >= 10) {
      const sorted = [...this.history].sort((x, y) => x - y);
      this.floor = sorted[Math.floor(sorted.length * 0.15)]!;
    }
    if (db >= this.threshold(auto, manual)) this.lastLoud = now;
    this.open = now - this.lastLoud < HOLD_MS;
    return this.open;
  }
}

// ---------------------------------------------------------------------------
// Fonte do nível ao vivo (para a tela de configurações)
// ---------------------------------------------------------------------------

type LevelSource = () => { db: number; threshold: number; open: boolean } | null;
const sources = new Set<LevelSource>();

/** A chamada e o teste de microfone se registram aqui; a tela mostra o primeiro que responder. */
export function addLevelSource(fn: LevelSource) {
  sources.add(fn);
  return () => void sources.delete(fn);
}

export function liveLevel() {
  for (const fn of sources) {
    const v = fn();
    if (v) return v;
  }
  return null;
}
