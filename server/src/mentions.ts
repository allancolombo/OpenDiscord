/**
 * Menções no texto da mensagem:
 *   <@id>   pessoa        <@&id>  cargo        <#id>  canal
 *   @everyone / @here     todos do canal / quem está online
 *
 * O texto guarda os marcadores; o app mostra o nome atual. Aqui o servidor descobre
 * quem foi mencionado de verdade (e pode ser avisado), respeitando permissões.
 */
import { channelAccess, type PermSnapshot } from './channel-perms.js';
import { q } from './db.js';
import { Perm } from './perm-flags.js';

export interface Mentions {
  users: string[];
  roles: string[];
  everyone: boolean;
}

export const NO_MENTIONS: Mentions = { users: [], roles: [], everyone: false };

// Ignora o que está dentro de `código` e ```blocos```.
const CODE = /```[\s\S]*?```|`[^`\n]+`/g;
const USER = /<@!?([0-9a-zA-Z-]{1,64})>/g;
const ROLE = /<@&([0-9a-zA-Z-]{1,64})>/g;
const EVERYONE = /(^|[^\w@])@(everyone|here)\b/;

export async function resolveMentions(
  content: string,
  snap: PermSnapshot,
  channelId: string,
  authorId: string,
): Promise<Mentions> {
  const text = content.replace(CODE, ' ');
  const author = channelAccess(snap, authorId, channelId);
  const canMentionAll = !!author && (author.perms & Perm.MENTION_EVERYONE) === Perm.MENTION_EVERYONE;

  const wantedUsers = [...new Set([...text.matchAll(USER)].map((m) => m[1]!))].slice(0, 50);
  const users: string[] = [];
  if (wantedUsers.length) {
    // Só conta quem é membro e vê o canal.
    const members = await q.all<{ user_id: string }>(
      'SELECT user_id FROM members WHERE server_id = $1 AND user_id = ANY($2)',
      snap.serverId,
      wantedUsers,
    );
    const memberSet = new Set(members.map((m) => m.user_id));
    const missing = wantedUsers.filter((id) => memberSet.has(id) && !snap.memberRoles.has(id));
    if (missing.length) {
      const extra = await q.all<{ user_id: string; role_id: string }>(
        'SELECT user_id, role_id FROM member_roles WHERE server_id = $1 AND user_id = ANY($2)',
        snap.serverId,
        missing,
      );
      for (const id of missing) snap.memberRoles.set(id, []);
      for (const r of extra) snap.memberRoles.get(r.user_id)?.push(r.role_id);
    }
    for (const id of wantedUsers) {
      if (!memberSet.has(id)) continue;
      const access = channelAccess(snap, id, channelId);
      if (access && access.perms & Perm.VIEW_CHANNEL) users.push(id);
    }
  }

  const roles: string[] = [];
  if (text.match(ROLE)) {
    const mentionable = await q.all<{ id: string; mentionable: boolean }>(
      'SELECT id, mentionable FROM roles WHERE server_id = $1 AND NOT is_default',
      snap.serverId,
    );
    const byId = new Map(mentionable.map((r) => [r.id, r.mentionable]));
    for (const m of text.matchAll(ROLE)) {
      const id = m[1]!;
      if (byId.has(id) && (byId.get(id) || canMentionAll) && !roles.includes(id)) roles.push(id);
    }
  }

  return { users, roles, everyone: canMentionAll && EVERYONE.test(text) };
}
