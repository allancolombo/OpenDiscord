/**
 * Sensor de pinto mole: brincadeira da comunidade. O superadmin liga pelo botão direito na pessoa
 * da chamada; todo mundo ouve o alarme e vê a coroa em cima da foto dela.
 */
import { create } from 'zustand';
import type { Socket } from 'socket.io-client';
import { getSocket } from './socket';
import { useSounds } from './sounds';

export const useSoft = create<{ users: Record<string, true> }>(() => ({ users: {} }));

export const isSoft = (userId: string) => !!useSoft.getState().users[userId];

export function toggleSoft(userId: string) {
  getSocket()?.emit('voice:soft', { userId });
}

let ac: AudioContext | null = null;
/** Alarme: sirene sobe e desce três vezes. Respeita o volume e o liga/desliga de som do usuário. */
function playAlarm() {
  // Mesma config dos outros sons (Configurações > Sons): sem som ou volume zero, não toca.
  const { enabled, volume, defaultSounds } = useSounds.getState();
  if (!enabled || !defaultSounds || volume <= 0) return;
  // O pico acompanha o volume do usuário (antes era fixo em 0.12 e estourava).
  const peak = 0.12 * volume;
  try {
    ac ??= new AudioContext();
    if (ac.state === 'suspended') void ac.resume();
    const t = ac.currentTime;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = 'square';
    for (let i = 0; i < 3; i++) {
      osc.frequency.setValueAtTime(880, t + i * 0.5);
      osc.frequency.linearRampToValueAtTime(440, t + i * 0.5 + 0.45);
    }
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(peak, t + 0.03);
    gain.gain.setValueAtTime(peak, t + 1.4);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.5);
    osc.connect(gain).connect(ac.destination);
    osc.start(t);
    osc.stop(t + 1.55);
  } catch {
    /* sem áudio */
  }
}

export function bindSoft(socket: Socket) {
  socket.on('voice:soft:all', (ids: string[]) => useSoft.setState({ users: Object.fromEntries(ids.map((id) => [id, true as const])) }));
  socket.on('voice:soft', (p: { userId: string; on: boolean }) => {
    useSoft.setState((s) => {
      const users = { ...s.users };
      if (p.on) users[p.userId] = true;
      else delete users[p.userId];
      return { users };
    });
    if (p.on) playAlarm();
  });
}
