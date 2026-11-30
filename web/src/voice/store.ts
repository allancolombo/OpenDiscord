import { create } from 'zustand';

export interface RemoteView {
  streams: MediaStream[];
}

export interface VoiceState {
  status: 'idle' | 'connecting' | 'connected';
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
  connStates: Record<string, RTCPeerConnectionState>;
  /** tile em destaque: `${socketId}:user` ou `${socketId}:screen` */
  focus: string | null;
  /** incrementa quando faixas mudam dentro de um MediaStream (o objeto continua o mesmo) */
  version: number;
}

export const idleVoice = {
  status: 'idle' as const,
  serverId: null,
  channelId: null,
  selfId: null,
  camera: false,
  screen: false,
  localCam: null,
  localScreen: null,
  remotes: {},
  speaking: {},
  connStates: {},
  focus: null,
};

export const useVoice = create<VoiceState>(() => ({
  ...idleVoice,
  muted: false,
  deafened: false,
  version: 0,
}));
