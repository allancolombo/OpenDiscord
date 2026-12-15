/**
 * Diagnóstico de quem transmite: o que o codificador de vídeo da própria live está fazendo de verdade.
 *
 * Quem assiste vê só o que chega (resolução, FPS, bitrate). Quando a live cai para 240p a 15 fps, a
 * pergunta é POR QUE quem transmite reduziu: o `getStats()` do envio responde, camada por camada
 * (`outbound-rtp`, uma por `rid` no simulcast):
 * - `qualityLimitationReason`: `cpu` (o PC não dá conta de codificar), `bandwidth` (o upload não
 *   aguenta), `other` ou `none`;
 * - `encoderImplementation`: qual codificador está em uso (ex.: `OpenH264` é por software,
 *   `MediaFoundationVideoEncodeAccelerator` é a placa de vídeo).
 *
 * Sem imports: o teste (tests/outbound-stats.mjs) carrega este arquivo direto no Node.
 */

export type LimitReason = 'none' | 'cpu' | 'bandwidth' | 'other';

export interface OutboundLayer {
  /** camada do simulcast ('f', 'h', 'q' no LiveKit; '' sem simulcast) */
  rid: string;
  width: number;
  height: number;
  fps: number;
  /** bitrate que o controle de banda quer para a camada, em bps (0 se o navegador não disse) */
  targetBitrate: number;
  /** bitrate realmente enviado desde a leitura anterior, em bps (null na primeira leitura) */
  sentBitrate: number | null;
  reason: LimitReason;
  /** fração do tempo (0 a 1) com limite por CPU e por banda desde o começo do envio */
  cpuShare: number;
  bandwidthShare: number;
  encoder: string;
  /** codificador próprio para economizar energia (normalmente o da placa de vídeo); null: o navegador não disse */
  powerEfficient: boolean | null;
  codec: string;
  /** a camada está parada (o LiveKit desliga as camadas que ninguém está recebendo) */
  active: boolean;
  bytes: number;
  at: number;
}

export interface OutboundSummary {
  layers: OutboundLayer[];
  /** o pior motivo entre as camadas ativas (cpu pesa mais que bandwidth) */
  reason: LimitReason;
  /** codificador da camada principal */
  encoder: string;
}

const REASONS: LimitReason[] = ['none', 'cpu', 'bandwidth', 'other'];
const asReason = (v: unknown): LimitReason => (REASONS.includes(v as LimitReason) ? (v as LimitReason) : 'none');

type Stat = Record<string, unknown>;
interface Report {
  forEach(cb: (s: Stat) => void): void;
  get(id: string): unknown;
}

/**
 * Lê as camadas de vídeo enviadas de um relatório do `getStats()`. `prev` são as camadas da leitura
 * anterior (para tirar o bitrate enviado da diferença de bytes).
 */
export function readOutboundVideo(report: Report, prev: OutboundLayer[] = []): OutboundSummary {
  const layers: OutboundLayer[] = [];
  report.forEach((s) => {
    if (s.type !== 'outbound-rtp' || s.kind !== 'video') return;
    const rid = typeof s.rid === 'string' ? s.rid : '';
    const durations = (s.qualityLimitationDurations ?? {}) as Record<string, number>;
    const total = Object.values(durations).reduce((a, b) => a + (Number(b) || 0), 0);
    let codec = '';
    if (typeof s.codecId === 'string') {
      const c = report.get(s.codecId) as { mimeType?: string } | undefined;
      codec = c?.mimeType?.replace('video/', '') ?? '';
    }
    const bytes = Number(s.bytesSent ?? 0);
    const at = Number(s.timestamp ?? 0);
    const before = prev.find((p) => p.rid === rid);
    const sentBitrate =
      before && at > before.at && bytes >= before.bytes ? Math.round(((bytes - before.bytes) * 8) / ((at - before.at) / 1000)) : null;
    layers.push({
      rid,
      width: Number(s.frameWidth ?? 0),
      height: Number(s.frameHeight ?? 0),
      fps: Math.round(Number(s.framesPerSecond ?? 0)),
      targetBitrate: Number(s.targetBitrate ?? 0),
      sentBitrate,
      reason: asReason(s.qualityLimitationReason),
      cpuShare: total > 0 ? (Number(durations.cpu) || 0) / total : 0,
      bandwidthShare: total > 0 ? (Number(durations.bandwidth) || 0) / total : 0,
      encoder: typeof s.encoderImplementation === 'string' ? s.encoderImplementation : '',
      powerEfficient: typeof s.powerEfficientEncoder === 'boolean' ? s.powerEfficientEncoder : null,
      codec,
      active: s.active !== false,
      bytes,
      at,
    });
  });
  // Maior camada primeiro (é a que quem tem internet boa recebe).
  layers.sort((a, b) => b.height - a.height || a.rid.localeCompare(b.rid));
  const live = layers.filter((l) => l.active);
  const reason: LimitReason = live.some((l) => l.reason === 'cpu')
    ? 'cpu'
    : live.some((l) => l.reason === 'bandwidth')
      ? 'bandwidth'
      : live.some((l) => l.reason === 'other')
        ? 'other'
        : 'none';
  return { layers, reason, encoder: (live[0] ?? layers[0])?.encoder ?? '' };
}

export const REASON_LABEL: Record<LimitReason, string> = {
  none: 'sem limite',
  cpu: 'limitado pela CPU',
  bandwidth: 'limitado pela internet',
  other: 'limitado (outro motivo)',
};

/** O codificador é por software (pesa na CPU)? null: não dá para saber pelo nome. */
export function isSoftwareEncoder(name: string): boolean | null {
  if (!name) return null;
  if (/OpenH264|libvpx|libaom|dav1d|ffmpeg/i.test(name)) return true;
  if (/MediaFoundation|Accelerator|NVENC|QuickSync|AMF|VideoToolbox|hardware|External/i.test(name)) return false;
  return null;
}

export const formatBitrate = (bps: number | null): string =>
  bps === null ? '…' : bps >= 1_000_000 ? `${(bps / 1e6).toFixed(1).replace('.', ',')} Mbps` : `${Math.round(bps / 1000)} kbps`;

/** Números do caminho nativo (app desktop): captura, JPEG e quadros que chegam à página. */
export interface NativeCaptureStats {
  /** ms por quadro para pegar a tela e reduzir (média do último segundo) */
  captureMs: number;
  /** ms por quadro para comprimir em JPEG (no NV12 cru, só a cópia para a mensagem) */
  encodeMs: number;
  /** quadros enviados pelo app à página no último segundo */
  sentFps: number;
  /** quadros descartados porque o anterior ainda estava sendo comprimido */
  dropped: number;
  /** tamanho do quadro enviado */
  width: number;
  height: number;
  /** formato do quadro no WebSocket local ('jpeg', 'nv12'…) */
  format: string;
  /** a redução e a conversão acontecem na placa de vídeo */
  gpu: boolean;
  /** ms para a página transformar o quadro em VideoFrame (média) */
  decodeMs: number;
  /** quadros entregues à trilha de vídeo no último segundo */
  pageFps: number;
}
