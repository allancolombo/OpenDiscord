/**
 * Superadmins: as contas do dono do Concord (users.is_superadmin, criadas só pelo script
 * `npm run admin -w server`). Elas têm todas as permissões em todos os servidores, entram em
 * todos (inclusive nos criados depois) e não podem ser expulsas nem banidas. Os nomes de usuário
 * reservados (ADMIN_USERNAMES) ninguém mais consegue usar no cadastro nem ao trocar o nome.
 */
import { DEVELOPER_USERNAMES, RESERVED_USERNAMES } from './config.js';
import { q } from './db.js';
import { getServer, toServer } from './repo.js';
import * as rt from './realtime.js';

let ids = new Set<string>();

export const isSuperadmin = (userId: string) => ids.has(userId);
export const superadminIds = () => [...ids];

export const isDeveloperUsername = (username: string) => DEVELOPER_USERNAMES.has(username.trim().toLowerCase());
/** Nomes do dono e de quem faz o Concord (o nome dá a insígnia de desenvolvedor: ninguém mais pode pegar). */
/** Ninguém se passa pelo próprio Concord (o perfil oficial, concordAccount.ts). */
const looksOfficial = (username: string) => /^concord([_.]?(oficial|official|app|suporte))?$/i.test(username.trim());

export const isReservedUsername = (username: string) =>
  RESERVED_USERNAMES.has(username.trim().toLowerCase()) || isDeveloperUsername(username) || looksOfficial(username);

/** Coloca os superadmins como membros de todos os servidores (ou só de `serverId`). */
export async function ensureMemberships(serverId?: string) {
  if (ids.size === 0) return;
  const rows = await q.all<{ server_id: string; user_id: string }>(
    `INSERT INTO members (server_id, user_id, joined_at)
     SELECT s.id, u.id, $1 FROM servers s CROSS JOIN users u
      WHERE u.is_superadmin ${serverId ? 'AND s.id = $2' : ''}
     ON CONFLICT DO NOTHING
     RETURNING server_id, user_id`,
    ...(serverId ? [Date.now(), serverId] : [Date.now()]),
  );
  // Quem está conectado já recebe o servidor novo na barra lateral.
  for (const r of rows) {
    rt.addUserToServerRoom(r.user_id, r.server_id);
    const server = await getServer(r.server_id);
    if (server) rt.emitToUser(r.user_id, 'server:added', toServer(server));
  }
}

/** Relê do banco (o script roda em outro processo) e garante as entradas nos servidores. */
export async function refreshSuperadmins() {
  const rows = await q.all<{ id: string }>('SELECT id FROM users WHERE is_superadmin');
  ids = new Set(rows.map((r) => r.id));
  await ensureMemberships();
}

export function startSuperadmins() {
  setInterval(() => void refreshSuperadmins().catch((err) => console.error('[superadmin]', err)), 60_000).unref();
}
