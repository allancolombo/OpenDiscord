/**
 * Superadmins: as contas do dono do Concord (users.is_superadmin, criadas só pelo script
 * `npm run admin -w server`). Elas têm todas as permissões em todos os servidores, entram em
 * todos (inclusive nos criados depois) e não podem ser expulsas nem banidas. Os nomes de usuário
 * reservados (ADMIN_USERNAMES) ninguém mais consegue usar no cadastro nem ao trocar o nome.
 *
 * O painel de administração também abre para as contas de PANEL_USERNAMES (config.ts), que não são
 * superadmins: `hasPanel` vale para o que está no painel; `isSuperadmin`, para o poder nos servidores.
 */
import { DEVELOPER_USERNAMES, PANEL_USERNAMES, RESERVED_USERNAMES } from './config.js';
import { q } from './db.js';
import { getServer, toServer } from './repo.js';
import * as rt from './realtime.js';

let ids = new Set<string>();

/** superadmins e contas de PANEL_USERNAMES */
let panelIds = new Set<string>();

export const isSuperadmin = (userId: string) => ids.has(userId);

/** Pode usar o painel de administração. */
export const hasPanel = (userId: string) => panelIds.has(userId);
export const panelUserIds = () => [...panelIds];

export const isDeveloperUsername = (username: string) => DEVELOPER_USERNAMES.has(username.trim().toLowerCase());
/** Ninguém se passa pelo próprio Concord (o perfil oficial, concordAccount.ts). */
const looksOfficial = (username: string) => /^concord([_.]?(oficial|official|app|suporte))?$/i.test(username.trim());

/** Nomes que dão alguma coisa (painel, insígnia de desenvolvedor) ou enganam: ninguém mais pode pegar. */
export const isReservedUsername = (username: string) =>
  RESERVED_USERNAMES.has(username.trim().toLowerCase()) ||
  PANEL_USERNAMES.has(username.trim().toLowerCase()) ||
  isDeveloperUsername(username) ||
  looksOfficial(username);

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
  const rows = await q.all<{ id: string; is_superadmin: boolean }>(
    `SELECT id, is_superadmin FROM users
      WHERE is_superadmin OR (lower(username) = ANY($1) AND NOT is_bot AND deleted_at IS NULL)`,
    [...PANEL_USERNAMES],
  );
  ids = new Set(rows.filter((r) => r.is_superadmin).map((r) => r.id));
  panelIds = new Set(rows.map((r) => r.id));
  await ensureMemberships();
}

export function startSuperadmins() {
  setInterval(() => void refreshSuperadmins().catch((err) => console.error('[superadmin]', err)), 60_000).unref();
}
