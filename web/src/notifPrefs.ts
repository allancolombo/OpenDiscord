/**
 * Preferências de notificação de cada pessoa, por servidor, categoria e canal:
 * nível (todas / só menções / nada), silenciar por um tempo e ignorar @everyone.
 * Ficam no servidor para valer em todos os dispositivos.
 */
import { create } from 'zustand';
import { api } from './api';
import { mentionsUser } from './mentions';
import { useApp } from './state';
import type { Message } from './types';

export type NotifLevel = 'all' | 'mentions' | 'none';

export interface NotifPref {
  type: 'server' | 'channel';
  id: string;
  level: NotifLevel | null;
  /** ms; -1 = até desfazer; null = não silenciado */
  mutedUntil: number | null;
  suppressEveryone: boolean;
}

export const useNotifPrefs = create<Record<string, NotifPref>>(() => ({}));

const key = (type: 'server' | 'channel', id: string) => `${type}:${id}`;

export function prefOf(map: Record<string, NotifPref>, type: 'server' | 'channel', id: string | null | undefined): NotifPref | undefined {
  return id ? map[key(type, id)] : undefined;
}

export const isMutedPref = (p: NotifPref | undefined, now = Date.now()) =>
  !!p && p.mutedUntil !== null && (p.mutedUntil === -1 || p.mutedUntil > now);

export async function loadNotifPrefs() {
  try {
    const list = await api<NotifPref[]>('/me/notification-settings');
    useNotifPrefs.setState(Object.fromEntries(list.map((p) => [key(p.type, p.id), p])), true);
  } catch (err) {
    console.warn('[notificações] preferências', err);
  }
}

export function applyNotifPref(p: NotifPref) {
  useNotifPrefs.setState((s) => {
    const next = { ...s };
    if (p.level === null && p.mutedUntil === null && !p.suppressEveryone) delete next[key(p.type, p.id)];
    else next[key(p.type, p.id)] = p;
    return next;
  }, true);
}

export async function saveNotifPref(
  type: 'server' | 'channel',
  id: string,
  patch: Partial<Pick<NotifPref, 'level' | 'mutedUntil' | 'suppressEveryone'>>,
) {
  applyNotifPref(await api<NotifPref>(`/me/notification-settings/${type}/${id}`, { method: 'PUT', body: patch }));
}

/** O que vale para um canal: canal → categoria → servidor → padrão (todas). */
export function effectiveFor(serverId: string, channelId: string, map = useNotifPrefs.getState()) {
  const channel = useApp.getState().details[serverId]?.channels.find((c) => c.id === channelId);
  const chain = [prefOf(map, 'channel', channelId), prefOf(map, 'channel', channel?.parentId), prefOf(map, 'server', serverId)];
  const level: NotifLevel = chain.find((p) => p?.level)?.level ?? 'all';
  const muted = chain.some((p) => isMutedPref(p));
  const server = chain[2];
  return { level, muted, serverMuted: isMutedPref(server), suppressEveryone: !!server?.suppressEveryone };
}

/** A mensagem deve tocar som / gerar notificação? */
export function shouldNotify(m: Message): boolean {
  const s = useApp.getState();
  if (m.author.id === s.me?.id) return false;
  const eff = effectiveFor(m.serverId, m.channelId);
  if (eff.muted || eff.level === 'none') return false;
  if (eff.level === 'all') return true;
  // Só menções: @everyone/@here podem ser ignorados.
  const details = s.details[m.serverId];
  const msg = eff.suppressEveryone ? { ...m, mentions: { ...m.mentions, everyone: false } } : m;
  return mentionsUser(msg, s.me, details);
}

/** Canal silenciado (direto, pela categoria ou pelo servidor): sem destaque de não lida. */
export const isChannelMuted = (serverId: string, channelId: string, map?: Record<string, NotifPref>) =>
  effectiveFor(serverId, channelId, map).muted;
