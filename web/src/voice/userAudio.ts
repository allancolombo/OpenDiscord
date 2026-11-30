/**
 * Volume local por pessoa (0..2) e "silenciar para mim". Fica salvo no navegador
 * e vale em todas as chamadas.
 */
import { create } from 'zustand';
import { readLocal, writeLocal } from '../util';

export interface UserAudio {
  volume: number;
  muted: boolean;
}

const KEY = 'opendiscord.userAudio';
const DEFAULT: UserAudio = { volume: 1, muted: false };

function load(): Record<string, UserAudio> {
  try {
    const raw = JSON.parse(readLocal(KEY) ?? '{}') as Record<string, Partial<UserAudio>>;
    const out: Record<string, UserAudio> = {};
    for (const [id, v] of Object.entries(raw)) {
      const volume = typeof v.volume === 'number' ? Math.min(2, Math.max(0, v.volume)) : 1;
      out[id] = { volume, muted: v.muted === true };
    }
    return out;
  } catch {
    return {};
  }
}

export const useUserAudio = create<Record<string, UserAudio>>(load);

export const userAudioOf = (map: Record<string, UserAudio>, userId: string | undefined) =>
  (userId && map[userId]) || DEFAULT;

export function setUserAudio(userId: string, patch: Partial<UserAudio>) {
  useUserAudio.setState((s) => {
    const next = { ...userAudioOf(s, userId), ...patch };
    const all = { ...s };
    // Volta ao padrão = não precisa guardar.
    if (next.volume === 1 && !next.muted) delete all[userId];
    else all[userId] = next;
    writeLocal(KEY, JSON.stringify(all));
    return all;
  }, true);
}
