/**
 * Voz no mapa do escritório: quem ouve quem e com que volume.
 *
 * A conversa é uma chamada comum (voice/engine.ts) no canal de voz escondido do escritório. Este
 * módulo olha as posições (que o servidor garante: ninguém entra numa sala privada sem poder) e:
 * - libera o meu microfone, câmera e tela só para quem está ao meu alcance (lk.setAudience): o
 *   LiveKit não entrega nada a quem está longe ou do outro lado da porta;
 * - dá o volume de cada pessoa que eu ouço (cai com a distância no aberto), usado na camada de
 *   áudio da chamada (components/Media.tsx).
 *
 * A regra é simétrica (se eu ouço você, você me ouve):
 * - numa sala (reunião, privada), todo mundo da mesma sala, no volume cheio, e ninguém de fora;
 * - no aberto (corredor ou área aberta), quem também está no aberto a até NEAR passos.
 */
import { create } from 'zustand';
import { useApp } from '../state';
import { useVoice } from '../voice/store';
import * as lk from '../voice/lk';
import { joinVoice, leaveVoice, setBeforeVoiceJoin } from '../voice/engine';
import { closeOfficeView, enterOffice, leaveOffice, officeViewOpen, useOffice } from './store';
import type { OfficeMap, OfficeZone } from './types';

/** Alcance da voz no aberto, em passos (o mesmo círculo desenhado em volta do meu boneco). */
export const NEAR = 3;
/** Até aqui a voz chega cheia; daí até NEAR ela vai abaixando. */
const FULL = 1.5;
/** Volume na borda do alcance (não some de repente: ainda dá para ouvir quem está saindo). */
const EDGE = 0.25;

type Spot = { i: number; j: number };

function zoneIndex(map: OfficeMap) {
  const at = new Map<string, OfficeZone>();
  for (const z of map.zones) for (const [i, j] of z.tiles) at.set(`${i},${j}`, z);
  return at;
}
let indexed: { map: OfficeMap; at: Map<string, OfficeZone> } | null = null;
function zoneAt(map: OfficeMap, s: Spot): OfficeZone | null {
  if (indexed?.map !== map) indexed = { map, at: zoneIndex(map) };
  const z = indexed.at.get(`${s.i},${s.j}`);
  return z && z.type !== 'open' ? z : null;
}

/** Volume (0 a 1) com que duas pessoas se ouvem no mapa. */
export function hearGain(map: OfficeMap, a: Spot, b: Spot): number {
  const za = zoneAt(map, a);
  const zb = zoneAt(map, b);
  if (za || zb) return za === zb ? 1 : 0;
  const d = Math.hypot(a.i - b.i, a.j - b.j);
  if (d > NEAR + 0.01) return 0;
  if (d <= FULL) return 1;
  return 1 - ((d - FULL) / (NEAR - FULL)) * (1 - EDGE);
}

interface Hearing {
  /** estou na voz do escritório agora */
  active: boolean;
  /** usuário -> volume com que eu ouço (só quem eu ouço) */
  gains: Record<string, number>;
}
export const useOfficeHearing = create<Hearing>(() => ({ active: false, gains: {} }));

/** Estou na voz (ou entrando nela) deste escritório? */
export function inOfficeVoice(serverId?: string | null) {
  const o = useOffice.getState();
  const v = useVoice.getState();
  if (!o.voiceChannelId || v.status === 'idle' || v.channelId !== o.voiceChannelId) return false;
  return !serverId || o.serverId === serverId;
}

export async function joinOfficeVoice() {
  const { serverId, voiceChannelId } = useOffice.getState();
  if (serverId && voiceChannelId) await joinVoice(serverId, voiceChannelId);
}

export function leaveOfficeVoice() {
  if (inOfficeVoice()) leaveVoice();
}

/** A tela do escritório fechou: quem está na voz dele continua no mapa. */
export function closeOffice(serverId: string) {
  closeOfficeView(serverId, inOfficeVoice(serverId));
}

/** Volume que a camada de áudio usa para a voz de alguém: 1 fora do escritório. */
export function officeGainOf(h: Hearing, userId: string | undefined) {
  if (!h.active) return 1;
  return (userId && h.gains[userId]) || 0;
}

function sameGains(a: Record<string, number>, b: Record<string, number>) {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => Math.abs((b[k] ?? -1) - a[k]!) < 0.01);
}

let wasActive = false;

function recompute() {
  const o = useOffice.getState();
  const active = !!o.serverId && inOfficeVoice(o.serverId);
  if (!active) {
    if (wasActive) {
      wasActive = false;
      void lk.setAudience(null);
      useOfficeHearing.setState({ active: false, gains: {} });
      // Saiu da voz com a tela do escritório fechada: sai do mapa também.
      if (o.serverId && officeViewOpen() !== o.serverId) leaveOffice(o.serverId);
    }
    return;
  }
  wasActive = true;
  const meId = useApp.getState().me?.id;
  const mine = meId ? o.people[meId] : undefined;
  const gains: Record<string, number> = {};
  if (o.map && mine) {
    for (const [userId, spot] of Object.entries(o.people)) {
      if (userId === meId) continue;
      const g = hearGain(o.map, mine, spot);
      if (g > 0) gains[userId] = Math.round(g * 100) / 100;
    }
  }
  // Ninguém recebe nada meu enquanto eu não apareço no mapa (entrando, reconectando).
  void lk.setAudience(Object.keys(gains));
  const prev = useOfficeHearing.getState();
  if (!prev.active || !sameGains(prev.gains, gains)) useOfficeHearing.setState({ active: true, gains });
}

/**
 * Antes de entrar na voz de um escritório: aparecer no mapa (o servidor só aceita na voz quem está
 * com o escritório aberto). Cobre a volta depois de recarregar a página ou de uma queda.
 */
async function beforeVoiceJoin(serverId: string, channelId: string) {
  const o = useOffice.getState();
  const known = o.serverId === serverId && o.voiceChannelId === channelId;
  const kind = useApp.getState().servers.find((s) => s.id === serverId)?.kind ?? useApp.getState().details[serverId]?.server.kind;
  if (!known && kind !== 'office') return;
  const meId = useApp.getState().me?.id;
  if (known && meId && o.people[meId]) return;
  await enterOffice(serverId);
}

let started = false;
/** Liga o cálculo (uma vez, no início do app). */
export function startOfficeHearing() {
  if (started) return;
  started = true;
  setBeforeVoiceJoin(beforeVoiceJoin);
  useOffice.subscribe((s, p) => {
    if (s.people !== p.people || s.map !== p.map || s.serverId !== p.serverId || s.voiceChannelId !== p.voiceChannelId) recompute();
  });
  useVoice.subscribe((s, p) => {
    if (s.status !== p.status || s.channelId !== p.channelId) recompute();
  });
}
