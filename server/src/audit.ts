/**
 * Registro de auditoria (MD2): quem mudou o quê num servidor. Cada entrada guarda o
 * nome do alvo naquele momento, para continuar legível depois que ele for apagado.
 * Gravar nunca derruba a ação: se falhar, só registra no console.
 */
import { newId, q } from './db.js';

export type AuditAction =
  | 'bot.add'
  | 'webhook.create'
  | 'webhook.rotate'
  | 'webhook.delete'
  | 'server.update'
  | 'server.icon'
  | 'server.invite'
  | 'server.owner'
  | 'office.map'
  | 'channel.create'
  | 'channel.update'
  | 'channel.delete'
  | 'channel.permissions'
  | 'role.create'
  | 'role.update'
  | 'role.delete'
  | 'member.roles'
  | 'member.nickname'
  | 'member.kick'
  | 'member.ban'
  | 'member.unban'
  | 'member.timeout'
  | 'member.voice'
  | 'member.disconnect'
  | 'message.delete'
  | 'message.bulk_delete'
  | 'message.attachment_delete'
  | 'message.reactions_clear'
  | 'message.pin'
  | 'message.unpin'
  | 'emoji.create'
  | 'emoji.update'
  | 'emoji.delete'
  | 'sound.create'
  | 'sound.update'
  | 'sound.delete'
  | 'activity.create'
  | 'activity.delete'
  | 'automod.create'
  | 'automod.update'
  | 'automod.delete'
  | 'automod.trigger'
  | 'invite.create'
  | 'invite.delete'
  | 'member.join'
  | 'member.leave'
  | 'message.edit'
  | 'voice.join'
  | 'voice.leave';

export interface AuditTarget {
  type: 'server' | 'channel' | 'role' | 'member' | 'message' | 'emoji' | 'sound' | 'rule' | 'invite' | 'webhook' | 'activity';
  id: string | null;
  name?: string | null;
}

/** Mudança de um campo: valor antes e depois (só o que mudou). */
export interface AuditChange {
  key: string;
  old?: unknown;
  new?: unknown;
}

/** Quanto tempo as entradas ficam guardadas. */
export const AUDIT_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
let lastPrune = 0;

export async function audit(
  serverId: string,
  actorId: string,
  action: AuditAction,
  target: AuditTarget,
  changes: AuditChange[] = [],
  reason?: string | null,
) {
  try {
    await q.run(
      `INSERT INTO audit_log (id, server_id, actor_id, action, target_type, target_id, target_name, changes, reason, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      newId(),
      serverId,
      actorId,
      action,
      target.type,
      target.id,
      target.name ?? null,
      changes.length ? JSON.stringify(changes) : null,
      reason || null,
      Date.now(),
    );
    if (Date.now() - lastPrune > 60 * 60 * 1000) {
      lastPrune = Date.now();
      await q.run('DELETE FROM audit_log WHERE created_at < $1', Date.now() - AUDIT_RETENTION_MS);
    }
  } catch (err) {
    console.error('[audit] falha ao gravar', action, err);
  }
}

/** Lista só os campos que mudaram entre dois objetos. */
export function diff<T extends Record<string, unknown>>(before: T, after: Partial<T>): AuditChange[] {
  const out: AuditChange[] = [];
  for (const key of Object.keys(after)) {
    const a = before[key];
    const b = after[key];
    if (b !== undefined && JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)) out.push({ key, old: a ?? null, new: b ?? null });
  }
  return out;
}

/** Alvo "pessoa", com o nome de exibição de agora (apelido incluído). */
/** Texto curto para guardar no registro (mensagens editadas/apagadas). */
export const clip = (s: string | null | undefined, n = 500) => (s ? (s.length > n ? s.slice(0, n) + '…' : s) : '');

export async function memberTarget(serverId: string, userId: string): Promise<AuditTarget> {
  const row = await q.one<{ name: string }>(
    `SELECT COALESCE(m.nickname, u.display_name, u.username) AS name
       FROM users u LEFT JOIN members m ON m.user_id = u.id AND m.server_id = $1
      WHERE u.id = $2`,
    serverId,
    userId,
  );
  return { type: 'member', id: userId, name: row?.name ?? null };
}
