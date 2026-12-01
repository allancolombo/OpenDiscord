/**
 * Volume local por pessoa (0..2) e "silenciar para mim". Fica salvo no navegador
 * e vale em todas as chamadas.
 *
 * A voz e a transmissão de tela de cada pessoa têm ajustes separados: dá para
 * abaixar o jogo de quem transmite sem abaixar a voz dela, e vice-versa.
 */
import { create, type UseBoundStore, type StoreApi } from 'zustand';
import { readLocal, writeLocal } from '../util';

export interface UserAudio {
  volume: number;
  muted: boolean;
}

/** `voice`: microfone da pessoa. `stream`: áudio da transmissão de tela dela. */
export type AudioKind = 'voice' | 'stream';

type AudioMap = Record<string, UserAudio>;

const KEYS: Record<AudioKind, string> = {
  voice: 'opendiscord.userAudio',
  stream: 'opendiscord.streamAudio',
};
const DEFAULT: UserAudio = { volume: 1, muted: false };

function load(key: string): AudioMap {
  try {
    const raw = JSON.parse(readLocal(key) ?? '{}') as Record<string, Partial<UserAudio>>;
    const out: AudioMap = {};
    for (const [id, v] of Object.entries(raw)) {
      const volume = typeof v.volume === 'number' ? Math.min(2, Math.max(0, v.volume)) : 1;
      out[id] = { volume, muted: v.muted === true };
    }
    return out;
  } catch {
    return {};
  }
}

export const useUserAudio = create<AudioMap>(() => load(KEYS.voice));
export const useStreamAudio = create<AudioMap>(() => load(KEYS.stream));

const STORES: Record<AudioKind, UseBoundStore<StoreApi<AudioMap>>> = { voice: useUserAudio, stream: useStreamAudio };
export const audioStore = (kind: AudioKind) => STORES[kind];

export const userAudioOf = (map: AudioMap, userId: string | undefined) => (userId && map[userId]) || DEFAULT;

export function setUserAudio(userId: string, patch: Partial<UserAudio>, kind: AudioKind = 'voice') {
  STORES[kind].setState((s) => {
    const next = { ...userAudioOf(s, userId), ...patch };
    const all = { ...s };
    // Volta ao padrão = não precisa guardar.
    if (next.volume === 1 && !next.muted) delete all[userId];
    else all[userId] = next;
    writeLocal(KEYS[kind], JSON.stringify(all));
    return all;
  }, true);
}
