/**
 * Indicador de quem está falando (o verde no nome e na foto da pessoa).
 *
 * O motor lê, a cada 50 ms, o último trecho de áudio de cada faixa: a minha (já
 * processada, a mesma que vai para a chamada) e a de cada pessoa recebida pelo WebRTC.
 * O verde acende na primeira leitura acima de SPEAK_ON_DB, continua aceso enquanto o
 * nível não cai abaixo de SPEAK_OFF_DB e só apaga depois de SPEAK_HOLD_MS abaixo
 * disso, para não piscar entre as sílabas.
 *
 * Os limites são baixos de propósito. Quem não está transmitindo (mutado, tecla solta,
 * portão de voz fechado) manda silêncio digital, e o ruído que sobra depois do filtro
 * fica bem abaixo de -54 dB. Antes o limite era -35 dB, medido em 10 ms de áudio
 * reduzido a 8 bits: com a supressão por IA (sem ganho automático) a voz costuma
 * chegar entre -35 e -45 dB, e o verde não acendia quando a pessoa falava mais baixo.
 *
 * Sem importações: os testes (tests/speaking-meter.mjs) carregam este arquivo direto no Node.
 */

/** Amostras lidas a cada vez: 2048 a 48 kHz são ~43 ms, quase todo o intervalo de 50 ms. */
export const SPEAK_WINDOW = 2048;
export const SPEAK_ON_DB = -48;
export const SPEAK_OFF_DB = -54;
export const SPEAK_HOLD_MS = 450;

export interface SpeakingState {
  on: boolean;
  /** última leitura acima do limite (ms, relógio de performance.now()) */
  lastLoud: number;
}

export const newSpeakingState = (): SpeakingState => ({ on: false, lastLoud: -Infinity });

/** Nível RMS de um trecho de áudio (amostras -1..1), em dB. */
export function levelDb(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i]! * samples[i]!;
  return 20 * Math.log10(Math.max(Math.sqrt(sum / samples.length), 1e-6));
}

/**
 * Atualiza o estado com uma leitura e diz se a pessoa está falando agora.
 * `live` falso (a minha faixa desligada: mutado, tecla solta, portão fechado) apaga na hora.
 */
export function updateSpeaking(s: SpeakingState, db: number, now: number, live = true): boolean {
  if (!live) {
    s.on = false;
    s.lastLoud = -Infinity;
    return false;
  }
  if (db >= (s.on ? SPEAK_OFF_DB : SPEAK_ON_DB)) {
    s.on = true;
    s.lastLoud = now;
  } else if (now - s.lastLoud > SPEAK_HOLD_MS) s.on = false;
  return s.on;
}
