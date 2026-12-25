/**
 * "Chamar pro time": chamadas ao servidor e leitura do cartão (server/src/teamCall.ts).
 */
import { api } from './api';
import type { InviteGame } from './myGames';
import type { Message } from './types';
import { readLocal, writeLocal } from './util';

/** Conteúdo (JSON) da mensagem 'team_call'. */
export interface TeamCall {
  game: InviteGame;
  /** quantas pessoas faltam, sem contar quem chamou; null = sem limite */
  slots: number | null;
  voiceChannelId: string | null;
  called: string[];
  /** quem entrou, sem quem chamou */
  joined: string[];
  closed: boolean;
  at: number;
}

export interface TeamPerson {
  userId: string;
  status: 'online' | 'idle';
  playingNow: boolean;
  /** jogando outro jogo agora */
  other: string | null;
  /** já está na mesma chamada de voz que eu */
  withYou: boolean;
}

export type TeamGame = InviteGame & { playingNow: boolean };

export interface TeamOptions {
  games: TeamGame[];
  /** o jogo pedido ou, sem pedir, o que estou jogando agora */
  game: TeamGame | null;
  people: TeamPerson[];
  voiceChannelId: string | null;
  retryAfter: number;
}

export const TEAM_SLOTS_MAX = 20;
/** O mesmo prazo do servidor: depois disso o cartão fecha sozinho. */
const TEAM_CALL_MS = 3 * 60 * 60_000;

export const isTeamOver = (c: TeamCall, now: number) => c.closed || now - c.at > TEAM_CALL_MS;

export function readTeamCall(message: Pick<Message, 'type' | 'content'>): TeamCall | null {
  if (message.type !== 'team_call') return null;
  try {
    const d = JSON.parse(message.content) as TeamCall;
    return d?.game?.name && Array.isArray(d.joined) && Array.isArray(d.called) ? d : null;
  } catch {
    return null;
  }
}

export const teamCallText = (c: TeamCall) => `🎮 Chamou pro time de ${c.game.name}`;

/** Já vêm marcadas as pessoas livres: com o app em uso, sem outro jogo aberto e fora da minha chamada. */
export const isFree = (p: TeamPerson) => p.status === 'online' && !p.other && !p.withYou;

export const loadTeamOptions = (channelId: string, key: string | null) =>
  api<TeamOptions>(`/channels/${channelId}/team-call${key ? `?key=${encodeURIComponent(key)}` : ''}`);

export const sendTeamCall = (channelId: string, body: { key: string; userIds: string[]; slots: number | null; voiceChannelId: string | null }) =>
  api<Message>(`/channels/${channelId}/team-call`, { method: 'POST', body });

export const answerTeamCall = (messageId: number, action: 'join' | 'leave' | 'close') =>
  api<Message>(`/messages/${messageId}/team-call`, { method: 'POST', body: { action } });

// Vagas escolhidas da última vez em cada jogo (cada jogo tem o seu tamanho de time).
const SLOTS_KEY = 'opendiscord.teamSlots';

function savedSlots(): Record<string, number> {
  try {
    const d: unknown = JSON.parse(readLocal(SLOTS_KEY) ?? '{}');
    return d && typeof d === 'object' ? (d as Record<string, number>) : {};
  } catch {
    return {};
  }
}

/** 0 = sem limite. */
export function slotsFor(key: string): number {
  const n = savedSlots()[key];
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= TEAM_SLOTS_MAX ? n : 4;
}

export const saveSlots = (key: string, slots: number) => writeLocal(SLOTS_KEY, JSON.stringify({ ...savedSlots(), [key]: slots }));
