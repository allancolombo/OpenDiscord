/**
 * "Chamar pro time": um cartão no canal que marca quem tem o mesmo jogo e está disponível.
 *
 * O cartão é um aviso automático (type 'team_call'); o conteúdo é este JSON. Quem foi chamado fica em
 * `messages.mention_users`, como numa menção comum: acende o contador, o som e a notificação.
 */
export interface TeamCall {
  game: { key: string; name: string; icon: string | null; color: string | null; appid: number | null };
  /** quantas pessoas faltam, sem contar quem chamou; null = sem limite */
  slots: number | null;
  /** canal de voz do time. Só o id: o nome não pode aparecer para quem não vê o canal. */
  voiceChannelId: string | null;
  called: string[];
  /** quem entrou, em ordem, sem quem chamou */
  joined: string[];
  closed: boolean;
  at: number;
}

export type TeamAction = 'join' | 'leave' | 'close';

export const TEAM_SLOTS_MAX = 20;
/** Depois disso o cartão fecha sozinho (web/src/teamCall.ts usa o mesmo prazo). */
export const TEAM_CALL_MS = 3 * 60 * 60_000;

export function readTeamCall(content: string): TeamCall | null {
  try {
    const d = JSON.parse(content) as TeamCall;
    return d?.game?.name && Array.isArray(d.joined) && Array.isArray(d.called) ? d : null;
  } catch {
    return null;
  }
}

export const teamCallText = (content: string) => {
  const d = readTeamCall(content);
  return d ? `🎮 Chamou pro time de ${d.game.name}` : null;
};

export const isFull = (c: TeamCall) => c.slots !== null && c.joined.length >= c.slots;
export const isOver = (c: TeamCall, now: number) => c.closed || now - c.at > TEAM_CALL_MS;

/** O cartão depois da ação, `null` se nada muda, ou o motivo de não poder. */
export function applyTeamAction(c: TeamCall, action: TeamAction, userId: string, authorId: string, now: number): TeamCall | null | { error: string } {
  if (isOver(c, now)) return { error: 'Esta chamada já terminou.' };
  if (action === 'close') return { ...c, closed: true };
  const inside = c.joined.includes(userId);
  if (action === 'leave') return inside ? { ...c, joined: c.joined.filter((id) => id !== userId) } : null;
  if (userId === authorId) return { error: 'Você já está no time: foi você quem chamou.' };
  if (inside) return null;
  if (isFull(c)) return { error: 'O time já está completo.' };
  return { ...c, joined: [...c.joined, userId] };
}
