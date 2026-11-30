/**
 * V5: qualidade da conexão com cada pessoa da chamada (ping, perda de pacotes
 * e variação de atraso), lida das estatísticas do WebRTC a cada 2 segundos.
 */
export type NetLevel = 'good' | 'ok' | 'bad';

export interface NetStat {
  /** ida e volta em ms (null enquanto não mediu) */
  rtt: number | null;
  /** perda de pacotes de áudio, em % (o pior entre o que chega e o que a outra pessoa recebe de nós) */
  loss: number;
  /** variação do atraso do áudio que chega, em ms */
  jitter: number;
  level: NetLevel;
}

export interface Counters {
  lost: number;
  received: number;
}

export function netLevel(rtt: number | null, loss: number, jitter: number): NetLevel {
  if ((rtt ?? 0) > 300 || loss > 8 || jitter > 60) return 'bad';
  if ((rtt ?? 0) > 150 || loss > 2 || jitter > 30) return 'ok';
  return 'good';
}

export const NET_LABEL: Record<NetLevel, string> = { good: 'Boa', ok: 'Instável', bad: 'Ruim' };

/** Lê um relatório de getStats(); `prev` guarda os contadores da leitura anterior para a perda recente. */
export function readNetStats(report: RTCStatsReport, prev: Counters | undefined): { stat: NetStat; counters: Counters } {
  let rtt: number | null = null;
  let lost = 0;
  let received = 0;
  let jitter = 0;
  let remoteLoss = 0;
  let pairId: string | undefined;
  report.forEach((s: Record<string, unknown>) => {
    if (s.type === 'transport' && typeof s.selectedCandidatePairId === 'string') pairId = s.selectedCandidatePairId;
  });
  report.forEach((s: Record<string, unknown>) => {
    if (s.type === 'candidate-pair') {
      const selected = pairId ? s.id === pairId : s.nominated === true && s.state === 'succeeded';
      if (selected && typeof s.currentRoundTripTime === 'number') rtt = Math.round(s.currentRoundTripTime * 1000);
    } else if (s.type === 'inbound-rtp' && s.kind === 'audio') {
      lost += Number(s.packetsLost ?? 0);
      received += Number(s.packetsReceived ?? 0);
      jitter = Math.max(jitter, Number(s.jitter ?? 0) * 1000);
    } else if (s.type === 'remote-inbound-rtp' && s.kind === 'audio') {
      remoteLoss = Math.max(remoteLoss, Number(s.fractionLost ?? 0) * 100);
      if (rtt === null && typeof s.roundTripTime === 'number') rtt = Math.round(s.roundTripTime * 1000);
    }
  });
  const dLost = Math.max(0, lost - (prev?.lost ?? 0));
  const dReceived = Math.max(0, received - (prev?.received ?? 0));
  const inLoss = dLost + dReceived > 0 ? (dLost / (dLost + dReceived)) * 100 : 0;
  const loss = Math.round(Math.max(inLoss, remoteLoss) * 10) / 10;
  const j = Math.round(jitter);
  return { stat: { rtt, loss, jitter: j, level: netLevel(rtt, loss, j) }, counters: { lost, received } };
}
