import { create } from 'zustand';
import {
  loadDevice,
  loadInputMode,
  loadNoiseMode,
  loadPttDelay,
  loadPttKey,
  loadQuality,
  loadStreamBuffer,
  type InputMode,
  type NoiseMode,
  type StreamQuality,
} from './settings';
import { loadVadAuto, loadVadThreshold } from './vad';
import { loadVoiceFx, type VoiceFx } from './voiceFx';
import type { NetStat } from './netStats';
import type { StreamBufferMode } from './streamBuffer';
import type { YoutubeState } from './youtube';
import type { ActivitySession } from './activity';
import type { LiveCam } from '../types';
import { readLocal } from '../util';

const LIVE_CAM_KEY = 'opendiscord.liveCam';
function loadLiveCam(): LiveCam | null {
  try {
    const v = JSON.parse(readLocal(LIVE_CAM_KEY) ?? 'null') as LiveCam | null;
    return v && ['tl', 'tr', 'bl', 'br'].includes(v.corner) && ['s', 'm', 'l'].includes(v.size) ? v : null;
  } catch {
    return null;
  }
}
export { LIVE_CAM_KEY };

/** O que chega de alguém da chamada (montado em lk.ts a partir das faixas do LiveKit). */
export interface RemoteView {
  /** voz + câmera */
  user: MediaStream | null;
  /** tela + som da tela (só enquanto assisto) */
  screen: MediaStream | null;
}

export interface VoiceState {
  status: 'idle' | 'connecting' | 'connected';
  reconnecting: boolean;
  serverId: string | null;
  channelId: string | null;
  /** socket.id desta aba, usado como chave do próprio participante */
  selfId: string | null;
  muted: boolean;
  deafened: boolean;
  camera: boolean;
  screen: boolean;
  localCam: MediaStream | null;
  localScreen: MediaStream | null;
  /** socketId remoto -> streams recebidos */
  remotes: Record<string, RemoteView>;
  /** socketId -> falando agora */
  speaking: Record<string, boolean>;
  /** como a mídia desta chamada trafega (o servidor decide; null antes de entrar) */
  transport: 'livekit' | 'p2p' | null;
  /** LiveKit: conexão com o servidor de mídia na chave "sfu"; P2P: uma por pessoa (socketId) */
  connStates: Record<string, RTCPeerConnectionState>;
  /** V5: qualidade da conexão com cada pessoa (socketId) */
  net: Record<string, NetStat>;
  /** V14: folga (ms) da live de cada pessoa (socketId) que estou assistindo */
  buffers: Record<string, number>;
  /** tile em destaque: `${socketId}:user` ou `${socketId}:screen` */
  focus: string | null;
  /**
   * Modo live: esconde os quadros das pessoas e deixa só os das transmissões. Só vale quando há
   * mais de duas lives na chamada (VoiceView); volta a desligar ao sair da chamada.
   */
  liveMode: boolean;
  /**
   * socketId -> estou assistindo a transmissão dessa pessoa. Live que ninguém
   * escolheu assistir não é recebida (nem vídeo nem áudio).
   */
  watching: Record<string, boolean>;
  /**
   * Quem transmite fechou a prévia da própria live (quem assiste continua vendo). Volta a abrir
   * na próxima live.
   */
  hideOwnScreen: boolean;
  /** Modo TV: TVs assistindo à minha live agora (socketId da TV -> conta conectada nela). */
  tvViewers: Record<string, string>;
  /** Painel de sons: emoji do efeito que a pessoa (socketId) acabou de tocar. */
  effects: Record<string, { emoji: string; key: number }>;
  /** Assistir juntos: vídeo do YouTube passando no canal da chamada (null = nenhum) */
  youtube: YoutubeState | null;
  /** escolhi ver o vídeo (cada um decide; quem passou começa vendo) */
  watchingYoutube: boolean;
  /** Atividades: o jogo aberto no canal da chamada (null = nenhum) */
  activity: ActivitySession | null;
  /** incrementa quando faixas mudam dentro de um MediaStream (o objeto continua o mesmo) */
  version: number;
  /** preferências (salvas no navegador) */
  noise: NoiseMode;
  /** modificador de voz (efeito e tom) */
  voiceFx: VoiceFx;
  quality: StreamQuality;
  /** V14: folga da live quando eu assisto */
  streamBuffer: StreamBufferMode;
  /** modo de ruído realmente ativo no microfone agora (a IA pode cair para o padrão) */
  activeNoise: NoiseMode | null;
  /** dispositivos escolhidos ('' = padrão do sistema) */
  inputDevice: string;
  outputDevice: string;
  cameraDevice: string;
  /** silenciado/ensurdecido por um moderador do servidor */
  serverMuted: boolean;
  serverDeafened: boolean;
  /** V3: detecção de voz ou apertar para falar */
  inputMode: InputMode;
  /** tecla (KeyboardEvent.code) ou botão do mouse (`Mouse4`) */
  pttKey: string;
  /** atraso ao soltar, em ms */
  pttDelay: number;
  /** a tecla está apertada (ou ainda no atraso ao soltar) */
  pttActive: boolean;
  /** V4: sensibilidade automática ou limite fixo (dB) */
  vadAuto: boolean;
  vadThreshold: number;
  /** webcam junto da tela (preferência salva): canto e tamanho da câmera na minha live; null = desligado */
  liveCam: LiveCam | null;
  /** sussurro: com quem falo quando sussurro (socketIds da chamada) */
  whisperTargets: string[];
  /** estou sussurrando agora (tecla apertada ou botão travado) */
  whisperActive: boolean;
  /** o botão de sussurro está travado (sussurrando sem segurar a tecla) */
  whisperLocked: boolean;
  /** quem está sussurrando para mim agora (socketId) */
  whisperFrom: Record<string, true>;
  /** celular como câmera: um celular meu está mandando a câmera para esta chamada */
  phoneCam: boolean;
}

export const idleVoice = {
  status: 'idle' as const,
  reconnecting: false,
  serverId: null,
  channelId: null,
  selfId: null,
  camera: false,
  screen: false,
  localCam: null,
  localScreen: null,
  remotes: {},
  speaking: {},
  transport: null,
  connStates: {},
  net: {},
  buffers: {},
  focus: null,
  liveMode: false,
  watching: {},
  hideOwnScreen: false,
  tvViewers: {},
  effects: {},
  youtube: null,
  watchingYoutube: false,
  activity: null,
  activeNoise: null,
  serverMuted: false,
  serverDeafened: false,
  pttActive: false,
  whisperTargets: [] as string[],
  whisperActive: false,
  whisperLocked: false,
  whisperFrom: {} as Record<string, true>,
  phoneCam: false,
};

export const useVoice = create<VoiceState>(() => ({
  ...idleVoice,
  muted: false,
  deafened: false,
  version: 0,
  noise: loadNoiseMode(),
  voiceFx: loadVoiceFx(),
  quality: loadQuality(),
  streamBuffer: loadStreamBuffer(),
  inputDevice: loadDevice('input'),
  outputDevice: loadDevice('output'),
  cameraDevice: loadDevice('camera'),
  inputMode: loadInputMode(),
  pttKey: loadPttKey(),
  pttDelay: loadPttDelay(),
  vadAuto: loadVadAuto(),
  vadThreshold: loadVadThreshold(),
  liveCam: loadLiveCam(),
}));
