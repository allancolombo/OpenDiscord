/**
 * Voz da mesa de RPG na chamada:
 * - por distância: o servidor (table.ts, sendHearing) diz com que volume eu ouço cada um e quem recebe o meu
 *   microfone. Câmera e tela continuam para todos;
 * - do mestre por uma fichinha: enquanto ele fala por ela, o microfone sai com a voz escolhida para ela.
 */
import type { Socket } from 'socket.io-client';
import { create } from 'zustand';
import { getSocket } from '../socket';
import { findParticipant, useApp } from '../state';
import { setFxOverride } from '../voice/engine';
import * as lk from '../voice/lk';
import { useVoice } from '../voice/store';
import { useTable, type Mask, type Token } from './store';
import { voiceFxOf } from './voices';

interface Heard {
  channelId: string;
  /** usuário -> volume (0 a 1); null = a voz não depende da distância */
  gains: Record<string, number> | null;
  audience: string[] | null;
}
let latest: Heard | null = null;
/** Volumes que valem agora; null = todos no volume normal. */
export const useTableHearing = create<{ gains: Record<string, number> | null }>(() => ({ gains: null }));

/** Volume da voz de alguém: 1 fora da mesa, com a distância desligada ou para quem acabou de chegar. */
export const tableGainOf = (gains: Record<string, number> | null, userId: string | undefined) => (gains && userId ? (gains[userId] ?? 1) : 1);

function apply() {
  const { status, channelId } = useVoice.getState();
  const on = latest && status !== 'idle' && channelId === latest.channelId ? latest : null;
  void lk.setMicAudience(on?.audience ?? null);
  const gains = on?.gains ?? null;
  if (gains !== useTableHearing.getState().gains) useTableHearing.setState({ gains });
}

/** Por quem o mestre está falando (ele mesmo, para mim), ou null. */
export const myMask = (masks: ReturnType<typeof useTable.getState>['masks']) => masks[useApp.getState().me?.id ?? ''] ?? null;

/** Fichinhas de quem está falando agora na chamada. Quem está longe demais para eu ouvir não acende. */
export function speakingTokens(speaking: Record<string, boolean>, tokens: Token[], masks: Record<string, Mask>, gains: Record<string, number> | null) {
  const out = new Set<string>();
  const me = useApp.getState().me?.id;
  const socketId = getSocket()?.id;
  for (const id of Object.keys(speaking)) {
    const who = id === socketId ? me : findParticipant(id)?.userId;
    if (!who || !tableGainOf(gains, who)) continue;
    if (masks[who]) out.add(masks[who].id);
    else for (const t of tokens) if (t.ownerId === who) out.add(t.id);
  }
  return out;
}

let started = false;
export function wireTableHearing(socket: Socket) {
  socket.on('table:hear', (e: Heard) => {
    latest = e;
    apply();
  });
  if (started) return;
  started = true;
  useVoice.subscribe((s, p) => {
    if (s.status === p.status && s.channelId === p.channelId) return;
    if (s.status === 'idle') latest = null;
    apply();
  });
  let last = '';
  useTable.subscribe((s) => {
    const mask = myMask(s.masks);
    const key = mask ? `${mask.id}:${mask.voice ?? ''}` : '';
    if (key === last) return;
    last = key;
    // Sem voz escolhida, a fichinha fala com a voz normal do mestre.
    void setFxOverride(mask ? voiceFxOf(mask.voice) : null);
  });
}
