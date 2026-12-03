import { isSuperadmin } from './superadmin.js';
import { HttpError } from './http.js';
import { q } from './db.js';
import * as rt from './realtime.js';
import { getServer, serverIdsForUser, toPublicUser, type UserRow } from './repo.js';

export type LeaveReason = 'leave' | 'kick' | 'ban' | 'temporary';

const VOICE_REASON: Record<LeaveReason, string> = {
  leave: 'Você saiu do servidor.',
  kick: 'Você foi expulso do servidor.',
  ban: 'Você foi banido do servidor.',
  temporary: 'Seu acesso temporário ao servidor terminou.',
};

/** Tira alguém do servidor (saída, expulsão ou banimento) e avisa todo mundo. */
export async function removeMember(serverId: string, userId: string, reason: LeaveReason) {
  if (reason !== 'leave' && isSuperadmin(userId)) throw new HttpError(403, 'Essa conta não pode ser removida do servidor.');
  // member_roles sai junto (ON DELETE CASCADE).
  await q.run('DELETE FROM members WHERE server_id = $1 AND user_id = $2', serverId, userId);
  rt.kickVoiceUser(serverId, userId, VOICE_REASON[reason]);
  const server = await getServer(serverId);
  rt.emitToServer(serverId, 'member:leave', { serverId, userId, reason, serverName: server?.name });
  rt.removeUserFromServerRoom(userId, serverId);
}

/** Nome/foto mudou: avisa todos os servidores em que a pessoa está (e as outras abas dela). */
export async function broadcastUserUpdate(user: UserRow) {
  const payload = toPublicUser(user);
  for (const serverId of await serverIdsForUser(user.id)) rt.emitToServer(serverId, 'user:update', payload);
  rt.emitToUser(user.id, 'user:update', payload);
  // Amigos também veem o nome e a foto novos (D2).
  const friends = await q.all<{ target_id: string }>('SELECT target_id FROM relationships WHERE user_id = $1', user.id);
  for (const f of friends) rt.emitToUser(f.target_id, 'user:update', payload);
}
