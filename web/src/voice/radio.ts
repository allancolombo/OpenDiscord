/**
 * Rádio da chamada: uma fila de músicas do YouTube que todos da chamada ouvem juntos.
 *
 * Igual ao "Assistir juntos": o servidor guarda só a fila e em que segundo a música atual está;
 * cada pessoa toca a música no próprio player (pequeno, num canto) e se acerta por esse estado.
 * Qualquer um da chamada adiciona, pausa e pula. Quando a música acaba, o servidor passa para a
 * próxima (o primeiro app que abre a música conta quanto ela dura).
 *
 * O volume da rádio é só meu e separado da voz; dá para desligar a rádio só para mim.
 */
import { create } from 'zustand';
import type { Socket } from 'socket.io-client';
import { getSocket } from '../socket';
import { toast } from '../state';
import { readLocal, writeLocal } from '../util';
import { useVoice } from './store';
import { parseYoutube } from './youtube';

export interface RadioItem {
  id: string;
  videoId: string;
  title: string | null;
  duration: number | null;
  addedBy: string;
}

/** Como o servidor manda. */
export interface RadioWire {
  queue: RadioItem[];
  playing: boolean;
  position: number;
  at: number;
}

export interface RadioState {
  queue: RadioItem[];
  playing: boolean;
  /** segundo da música atual no instante atLocal */
  position: number;
  /** o mesmo instante no meu relógio */
  atLocal: number;
}

const VOL_KEY = 'opendiscord.radioVolume';
const ON_KEY = 'opendiscord.radioOn';

interface RadioStore {
  radio: RadioState | null;
  /** ouvir a rádio (só para mim) */
  listening: boolean;
  volume: number;
  /** player recolhido (só a barrinha) */
  collapsed: boolean;
}

const savedVolume = Number(readLocal(VOL_KEY));
export const useRadio = create<RadioStore>(() => ({
  radio: null,
  listening: readLocal(ON_KEY) !== '0',
  volume: Number.isFinite(savedVolume) && readLocal(VOL_KEY) !== null ? Math.min(100, Math.max(0, savedVolume)) : 50,
  collapsed: false,
}));

function fromWire(w: RadioWire | null, serverNow: number): RadioState | null {
  if (!w || !w.queue?.length) return null;
  const offset = Date.now() - serverNow;
  return { queue: w.queue, playing: w.playing, position: w.position, atLocal: w.at + offset };
}

export const radioPosition = (r: RadioState, now = Date.now()) => r.position + (r.playing ? Math.max(0, now - r.atLocal) / 1000 : 0);

/** Estado da rádio que veio na entrada da chamada. */
export function radioAfterJoin(_channelId: string, wire: RadioWire | null, serverNow: number) {
  useRadio.setState({ radio: fromWire(wire, serverNow) });
}

/** Adiciona uma música (link do YouTube) à fila. Volta false se não deu (o motivo vira aviso). */
export async function addToRadio(input: string): Promise<boolean> {
  const parsed = parseYoutube(input);
  if (!parsed) {
    toast('Não reconheci esse link. Cole o endereço de uma música ou vídeo do YouTube.');
    return false;
  }
  const socket = getSocket();
  if (useVoice.getState().status !== 'connected' || !socket?.connected) {
    toast('Entre numa chamada para usar a rádio.');
    return false;
  }
  try {
    const res = (await socket.timeout(8000).emitWithAck('radio:add', { videoId: parsed.videoId })) as { ok?: boolean; error?: string; position?: number };
    if (res.ok) {
      if (!useRadio.getState().listening) setRadioListening(true);
      toast(res.position ? `🎵 Música adicionada na fila (${res.position}ª da vez).` : '🎵 Tocando na rádio da chamada.');
      return true;
    }
    toast(res.error ?? 'Não foi possível adicionar a música.');
  } catch {
    toast('O servidor não respondeu. Tente de novo.');
  }
  return false;
}

export function radioControl(action: 'play' | 'pause' | 'skip' | 'remove' | 'stop', itemId?: string) {
  getSocket()?.emit('radio:control', { action, itemId });
}

export function radioMeta(itemId: string, meta: { duration?: number; title?: string }) {
  getSocket()?.emit('radio:meta', { itemId, ...meta });
}

export function radioBroken(itemId: string) {
  getSocket()?.emit('radio:broken', { itemId });
}

export function setRadioVolume(volume: number) {
  useRadio.setState({ volume });
  writeLocal(VOL_KEY, String(volume));
}

export function setRadioListening(listening: boolean) {
  useRadio.setState({ listening });
  writeLocal(ON_KEY, listening ? '1' : '0');
}

export const setRadioCollapsed = (collapsed: boolean) => useRadio.setState({ collapsed });

export function attachRadioSocket(socket: Socket) {
  socket.on('radio:state', ({ channelId, radio, serverNow }: { channelId: string; radio: RadioWire | null; serverNow: number }) => {
    const v = useVoice.getState();
    if (v.status === 'idle' || v.channelId !== channelId) return;
    const before = useRadio.getState().radio;
    useRadio.setState({ radio: fromWire(radio, serverNow) });
    if (!before && radio) useRadio.setState({ collapsed: false });
  });
  useVoice.subscribe((s, prev) => {
    if ((s.status === 'idle' && prev.status !== 'idle') || s.channelId !== prev.channelId) useRadio.setState({ radio: null });
  });
}
