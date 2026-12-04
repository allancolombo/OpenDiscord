/**
 * V14: transmissão de tela em internet instável, sem perder quadros.
 *
 * Quem assiste: um buffer de reprodução (o `jitterBufferTarget` do WebRTC) segura a imagem e o
 * som da live alguns milissegundos antes de mostrar. Pacote perdido, o navegador pede de novo a
 * quem transmite e o reenvio leva um ping para chegar; se ele também se perder, mais um ping. A
 * folga cobre os reenvios que a perda medida pede: com ela, o quadro fica completo antes da hora
 * de mostrar e a imagem não trava. Internet boa, sem perda: quase nenhum atraso a mais.
 *
 * Quem transmite: na malha cada pessoa assistindo recebe uma cópia própria. Para quem está com a
 * conexão ruim (perda ou ping alto, lidos do retorno do próprio WebRTC), a cópia dela sai com
 * resolução e bitrate menores e o mesmo FPS: quadros menores têm menos pacotes para perder. As
 * outras pessoas continuam recebendo a qualidade cheia.
 *
 * Sem imports: o teste (tests/stream-buffer.mjs) carrega este arquivo direto no Node.
 */

export type StreamBufferMode = 'auto' | 'smooth' | 'low';

export const STREAM_BUFFER_MODES: { id: StreamBufferMode; label: string; detail: string }[] = [
  {
    id: 'auto',
    label: 'Automático (pelo ping)',
    detail: 'Segura a live conforme o ping e a perda com quem transmite: quase nada numa internet boa, mais numa instável, para não travar nem perder quadros.',
  },
  {
    id: 'smooth',
    label: 'Mais estável',
    detail: 'Mais folga: a live chega um pouco mais atrasada, mas quase não trava. Bom para Wi-Fi fraco ou internet de celular.',
  },
  {
    id: 'low',
    label: 'Menor atraso',
    detail: 'Sem folga extra: a imagem chega o mais rápido possível, mas pode travar ou pular quadros se a internet oscilar.',
  },
];

export const isStreamBufferMode = (v: unknown): v is StreamBufferMode => STREAM_BUFFER_MODES.some((m) => m.id === v);

// ---------------------------------------------------------------------------
// Quem assiste: folga do buffer
// ---------------------------------------------------------------------------

export interface BufferReading {
  /** ida e volta com quem transmite, em ms (null enquanto não mediu) */
  rtt: number | null;
  /** variação do atraso da rede, em ms (lida no áudio: a do vídeo vem inflada pelo tamanho dos quadros) */
  jitter: number;
  /** perda de pacotes do vídeo desde a leitura anterior, em % */
  loss: number;
  /** travadas novas desde a leitura anterior */
  freezes: number;
  /** quadros por segundo chegando (0 enquanto não mediu) */
  fps: number;
  /** pacotes por quadro do vídeo (0 enquanto não mediu): quanto maior o quadro, mais chance de faltar um pedaço */
  packetsPerFrame: number;
}

export interface BufferState {
  /** folga em uso, em ms */
  target: number;
  /** perda lembrada, em %: sobe na hora e desce 10% por leitura */
  loss: number;
  /** última travada (ms): logo depois de uma, a folga não desce */
  frozeAt: number | null;
}

type BufferedMode = Exclude<StreamBufferMode, 'low'>;

export const BUFFER_LIMITS: Record<BufferedMode, { min: number; max: number }> = {
  auto: { min: 40, max: 800 },
  smooth: { min: 150, max: 1500 },
};

/** Meta de cada modo: no máximo uma travada por minuto (Automático) ou a cada cinco (Mais estável). */
const FREEZE_EVERY_S: Record<BufferedMode, number> = { auto: 60, smooth: 300 };

/** Reenvios que a folga cobre, no máximo (o mesmo pacote perdido 4 vezes seguidas). */
export const MAX_RESENDS = 4;

/** Por quanto tempo depois de uma travada a folga fica parada, sem descer. */
export const HOLD_AFTER_FREEZE_MS = 20_000;

/** Abaixo disso (%), a perda lembrada vira zero. */
const LOSS_FLOOR = 0.05;

/**
 * Quantos reenvios seguidos a folga precisa cobrir. Um quadro de n pacotes, com perda l, fica
 * incompleto depois de k reenvios com chance de mais ou menos n·l^(k+1): o menor k que deixa essa
 * chance abaixo da meta do modo (uma travada por minuto, no Automático).
 */
export function resendsNeeded(mode: BufferedMode, lossPct: number, packetsPerFrame: number, fps: number): number {
  const l = Math.min(0.5, Math.max(0, lossPct) / 100);
  if (l <= 0) return 0;
  const n = Math.max(1, packetsPerFrame || 10);
  const goal = 1 / (Math.max(1, fps || 30) * FREEZE_EVERY_S[mode]);
  for (let k = 1; k < MAX_RESENDS; k++) if (n * l ** (k + 1) <= goal) return k;
  return MAX_RESENDS;
}

/**
 * Folga que a leitura pede, sem suavizar: um quadro, três vezes a variação de atraso e, para cada
 * reenvio que a perda pede, o tempo de pedir o pacote de novo e ele chegar (um ping e um pouco,
 * mais a variação).
 */
export function bufferNeed(mode: BufferedMode, r: Omit<BufferReading, 'freezes'>, froze = false): number {
  const fps = Math.min(60, Math.max(15, r.fps || 30));
  const frame = 1000 / fps;
  const rtt = Math.max(0, r.rtt ?? 0);
  const jitter = Math.max(0, r.jitter);
  let resends = resendsNeeded(mode, r.loss, r.packetsPerFrame, fps);
  // Travou há pouco ou o modo é Mais estável: cobre pelo menos um reenvio.
  if (froze || mode === 'smooth') resends = Math.max(1, resends);
  const base = mode === 'smooth' ? frame * 2 + jitter * 4 : frame + jitter * 3;
  const need = base + resends * (rtt * 1.3 + jitter * 2);
  const { min, max } = BUFFER_LIMITS[mode];
  return Math.round(Math.min(max, Math.max(min, need)));
}

/**
 * Próxima folga. Sobe na hora (uma travada já é tarde); se travou mesmo assim, a conta ficou curta
 * e sobe mais 25% (até o dobro do que a conta pede). Desce devagar: nada nos 20 s depois de uma
 * travada, depois 10% (no mínimo 10 ms) por leitura, para a live não ficar acelerando e freando.
 * `null` no modo Menor atraso: o navegador volta ao padrão dele.
 */
export function nextBuffer(mode: StreamBufferMode, r: BufferReading, prev: BufferState | null, now: number): BufferState | null {
  if (mode === 'low') return null;
  const remembered = Math.max(Math.max(0, r.loss), (prev?.loss ?? 0) * 0.9);
  const loss = remembered < LOSS_FLOOR ? 0 : remembered;
  const frozeAt = r.freezes > 0 ? now : (prev?.frozeAt ?? null);
  const holding = frozeAt !== null && now - frozeAt < HOLD_AFTER_FREEZE_MS;
  const need = bufferNeed(mode, { ...r, loss }, holding);
  const before = prev?.target;
  let target: number;
  if (before === undefined || need > before) {
    target = need;
  } else if (r.freezes > 0) {
    target = Math.max(before, Math.min(BUFFER_LIMITS[mode].max, need * 2, before * 1.25));
  } else if (holding) {
    target = before;
  } else {
    target = Math.max(need, before - Math.max(10, before * 0.1));
  }
  return { target: Math.round(target), loss: Math.round(loss * 100) / 100, frozeAt };
}

// ---------------------------------------------------------------------------
// Quem transmite: qualidade de cada cópia
// ---------------------------------------------------------------------------

export interface SendReading {
  /** ida e volta com quem assiste, em ms */
  rtt: number | null;
  /** perda que quem assiste relatou (RTCP), em % */
  loss: number;
}

/** 0 = qualidade cheia; 1 e 2 = resolução e bitrate menores para essa pessoa. */
export type SendLevel = 0 | 1 | 2;

export interface SendState {
  level: SendLevel;
  /** leituras seguidas pedindo para baixar */
  worse: number;
  /** leituras seguidas permitindo subir */
  better: number;
}

export const SEND_LEVELS: Record<SendLevel, { scale: number; bitrate: number }> = {
  0: { scale: 1, bitrate: 1 },
  1: { scale: 1.5, bitrate: 0.6 },
  2: { scale: 2, bitrate: 0.35 },
};

/** Leituras seguidas (de 2 s) para baixar e para subir um nível. */
export const SEND_DOWN_AFTER = 2;
export const SEND_UP_AFTER = 5;

export function sendLevelFor(r: SendReading): SendLevel {
  const rtt = r.rtt ?? 0;
  if (r.loss >= 8) return 2;
  if (r.loss >= 3 || rtt >= 400) return 1;
  return 0;
}

/**
 * Próximo nível da cópia de uma pessoa. Baixa depois de 2 leituras ruins seguidas (4 s) direto ao
 * nível pedido; sobe um nível por vez, depois de 5 leituras boas seguidas (10 s), com uma régua mais
 * exigente para subir (perda em dobro e ping 25% maior), para não ficar subindo e descendo.
 */
export function nextSend(r: SendReading, prev: SendState | null): SendState {
  const s = prev ?? { level: 0, worse: 0, better: 0 };
  const down = sendLevelFor(r);
  if (down > s.level) {
    const worse = s.worse + 1;
    return worse >= SEND_DOWN_AFTER ? { level: down, worse: 0, better: 0 } : { level: s.level, worse, better: 0 };
  }
  const up = sendLevelFor({ rtt: r.rtt === null ? null : r.rtt * 1.25, loss: r.loss * 2 });
  if (up < s.level) {
    const better = s.better + 1;
    return better >= SEND_UP_AFTER
      ? { level: (s.level - 1) as SendLevel, worse: 0, better: 0 }
      : { level: s.level, worse: 0, better };
  }
  return { level: s.level, worse: 0, better: 0 };
}

/**
 * Envio da tela para uma pessoa: teto do preset vezes o nível dela. Texto nítido segura a
 * resolução (é o motivo de escolher esse preset): ali só o bitrate baixa.
 */
export function sendEncoding(
  preset: { maxBitrate: number; fps: number; hint: 'motion' | 'detail' },
  level: SendLevel,
): RTCRtpEncodingParameters {
  const l = SEND_LEVELS[level];
  return {
    maxBitrate: Math.round(preset.maxBitrate * l.bitrate),
    maxFramerate: preset.fps,
    scaleResolutionDownBy: preset.hint === 'detail' ? 1 : l.scale,
  };
}
