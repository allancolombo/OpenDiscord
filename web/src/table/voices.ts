/** Vozes que o mestre dá às fichinhas: cada uma é um efeito e um tom do modificador de voz (voice/voiceFx.ts). */
import { NO_FX, type VoiceFx } from '../voice/voiceFx';

export type TokenVoice = 'monstro' | 'gigante' | 'demonio' | 'goblin' | 'fantasma' | 'maquina' | 'radio';

export const TOKEN_VOICES: { id: TokenVoice; label: string; fx: VoiceFx }[] = [
  { id: 'monstro', label: 'Monstro', fx: { effect: 'growl', pitch: -5 } },
  { id: 'gigante', label: 'Gigante', fx: { effect: 'cave', pitch: -8 } },
  { id: 'demonio', label: 'Demônio', fx: { effect: 'growl', pitch: -10 } },
  { id: 'goblin', label: 'Goblin', fx: { effect: 'none', pitch: 7 } },
  { id: 'fantasma', label: 'Fantasma', fx: { effect: 'cave', pitch: 3 } },
  { id: 'maquina', label: 'Máquina', fx: { effect: 'robot', pitch: -3 } },
  { id: 'radio', label: 'Rádio', fx: { effect: 'radio', pitch: 0 } },
];

export const voiceFxOf = (id: TokenVoice | null | undefined) => TOKEN_VOICES.find((v) => v.id === id)?.fx ?? NO_FX;
