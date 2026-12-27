/** Convite direto para um servidor: mandar, responder e os que esperam a minha resposta (o pop-up). */
import { create } from 'zustand';
import { api } from './api';
import type { Message, ServerSummary, User } from './types';
import { readLocal, writeLocal } from './util';

export type ServerInviteStatus = 'pending' | 'accepted' | 'declined' | 'canceled' | 'expired';

/** Conteúdo (JSON) da mensagem 'server_invite'. */
export interface ServerInvite {
  server: { id: string; name: string; icon: string | null };
  status: ServerInviteStatus;
  answeredAt: number | null;
}

export function readServerInvite(message: Pick<Message, 'type' | 'content'>): ServerInvite | null {
  if (message.type !== 'server_invite') return null;
  try {
    const d = JSON.parse(message.content) as ServerInvite;
    return d?.server?.id ? d : null;
  } catch {
    return null;
  }
}

/** Convites recebidos e pendentes; o pop-up mostra o primeiro. */
export const useServerInvites = create<{ pending: Message[] }>(() => ({ pending: [] }));

// "Responder depois": o pop-up não volta neste aparelho; o convite continua na conversa.
const LATER_KEY = 'concord.serverInvitesLater';
function laterIds(): number[] {
  try {
    const ids = JSON.parse(readLocal(LATER_KEY) ?? '[]') as unknown;
    return Array.isArray(ids) ? ids.filter((x): x is number => typeof x === 'number') : [];
  } catch {
    return [];
  }
}

export async function loadServerInvites() {
  try {
    const list = await api<Message[]>('/me/server-invites');
    const later = new Set(laterIds());
    useServerInvites.setState({ pending: list.filter((m) => !later.has(m.id)) });
  } catch (err) {
    console.warn('[convites]', err);
  }
}

export const pushServerInvite = (m: Message) =>
  useServerInvites.setState((s) => (s.pending.some((x) => x.id === m.id) ? s : { pending: [...s.pending, m] }));

export const dropServerInvite = (messageId: number) =>
  useServerInvites.setState((s) => (s.pending.some((x) => x.id === messageId) ? { pending: s.pending.filter((x) => x.id !== messageId) } : s));

export function answerLater(messageId: number) {
  writeLocal(LATER_KEY, JSON.stringify([...laterIds(), messageId].slice(-100)));
  dropServerInvite(messageId);
}

export const listDirectInvites = (serverId: string) => api<string[]>(`/servers/${serverId}/direct-invites`);

export const sendDirectInvite = (serverId: string, to: { userId: string } | { username: string }) =>
  api<{ user: User; channelId: string; messageId: number }>(`/servers/${serverId}/direct-invites`, { method: 'POST', body: to });

export const answerServerInvite = (messageId: number, answer: 'accepted' | 'declined' | 'canceled') =>
  api<{ message: Message; server: ServerSummary | null }>(`/messages/${messageId}/server-invite`, { method: 'POST', body: { answer } });
