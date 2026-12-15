/**
 * B2: aplicações e bots. Quem tem conta cria aplicações (cada uma com um usuário-bot e um token),
 * e quem gerencia um servidor adiciona o bot a ele, escolhendo as permissões do cargo do bot.
 */
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { deleteApplication } from '../applications.js';
import { audit, memberTarget } from '../audit.js';
import { NO_PASSWORD } from '../auth.js';
import { forgetBotTokens, hashToken, makeBotToken, rememberBot } from '../bots.js';
import { newId, q, tx } from '../db.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import { deleteMedia, storeImage } from '../media.js';
import { broadcastUserUpdate } from '../membership.js';
import { ALL_PERMISSIONS } from '../perm-flags.js';
import { getAccess, has, Perm, requireGrantable, requirePerm } from '../permissions.js';
import { GROOVE_NAME, GROOVE_PERMISSIONS, grooveBotId } from '../groove.js';
import { LORITO_NAME, LORITO_PERMISSIONS, loritoBotId } from '../lorito.js';
import * as rt from '../realtime.js';
import {
  getMessage,
  getServer,
  getUser,
  insertSystemMessage,
  isMember,
  listRoles,
  toMember,
  toPublicUser,
  toServer,
  type ServerRow,
  type UserRow,
} from '../repo.js';
import { isReservedUsername } from '../superadmin.js';
import { AVATAR_COLORS } from './auth.js';
import { canCreateBots } from './botAccess.js';
import { rawImage } from './profile.js';

export const applicationsRouter = Router();

/** Aplicações por pessoa. */
const MAX_APPLICATIONS = 10;

const appName = z
  .string('Informe o nome')
  .trim()
  .min(2, 'O nome precisa ter pelo menos 2 caracteres')
  .max(32, 'O nome pode ter no máximo 32 caracteres');
const appDescription = z.string().trim().max(400, 'A descrição pode ter no máximo 400 caracteres');

interface ApplicationRow {
  id: string;
  /** null: um bot do próprio Concord (`builtin`: Lorito ou Groove) */
  owner_id: string | null;
  name: string;
  description: string;
  token_hash: string;
  public: boolean;
  builtin: boolean;
  created_at: string;
}

async function applicationView(row: ApplicationRow) {
  const bot = (await getUser(row.id))!;
  const servers = await q.one<{ n: number }>('SELECT count(*)::int AS n FROM members WHERE user_id = $1', row.id);
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    public: row.public,
    createdAt: Number(row.created_at),
    bot: toPublicUser(bot),
    serverCount: servers?.n ?? 0,
  };
}

/** Aplicação ativa (bot não apagado); null se não existir. */
const findApplication = (id: string) =>
  q.one<ApplicationRow>(
    `SELECT a.* FROM applications a JOIN users u ON u.id = a.id WHERE a.id = $1 AND u.deleted_at IS NULL`,
    id,
  );

async function ownedApplication(id: string, me: string): Promise<ApplicationRow> {
  const row = await findApplication(id);
  if (!row || row.owner_id !== me) throw new HttpError(404, 'Aplicação não encontrada.');
  return row;
}

/** "Lorito Bot!" → "lorito_bot". Nomes curtos demais ganham o prefixo "bot_". */
function usernameFor(name: string): string {
  const slug = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_.]+/g, '_')
    .replace(/^[_.]+|[_.]+$/g, '')
    .slice(0, 26);
  return slug.length >= 3 ? slug : `bot_${slug || 'app'}`;
}

// --- Minhas aplicações ----------------------------------------------------------

applicationsRouter.get('/applications', async (req, res) => {
  const rows = await q.all<ApplicationRow>(
    `SELECT a.* FROM applications a JOIN users u ON u.id = a.id
      WHERE a.owner_id = $1 AND u.deleted_at IS NULL ORDER BY a.created_at`,
    currentUserId(req),
  );
  res.json(await Promise.all(rows.map(applicationView)));
});

applicationsRouter.post('/applications', async (req, res) => {
  const me = currentUserId(req);
  if (!(await canCreateBots(me))) {
    throw new HttpError(403, 'Para criar bots, conecte o GitHub ou peça autorização em "Meus bots" e espere a administração liberar.');
  }
  const body = parse(z.object({ name: appName, description: appDescription.optional() }), req.body);
  const count = await q.one<{ n: number }>(
    `SELECT count(*)::int AS n FROM applications a JOIN users u ON u.id = a.id WHERE a.owner_id = $1 AND u.deleted_at IS NULL`,
    me,
  );
  if ((count?.n ?? 0) >= MAX_APPLICATIONS) throw new HttpError(400, `Limite de ${MAX_APPLICATIONS} aplicações por conta.`);

  const id = randomUUID();
  const token = makeBotToken(id);
  const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)]!;
  const base = usernameFor(body.name);
  // O nome de usuário do bot sai do nome da aplicação; se já existir, ganha um número no fim.
  for (let attempt = 0; ; attempt++) {
    const username = attempt === 0 ? base : `${base.slice(0, 27)}_${Math.floor(1000 + Math.random() * 9000)}`;
    if (isReservedUsername(username)) continue;
    try {
      await tx(async (t) => {
        await t.run(
          `INSERT INTO users (id, username, display_name, password_hash, avatar_color, created_at, is_bot)
           VALUES ($1, $2, $3, $4, $5, $6, TRUE)`,
          id,
          username,
          body.name,
          NO_PASSWORD,
          color,
          Date.now(),
        );
        await t.run(
          `INSERT INTO applications (id, owner_id, name, description, token_hash, created_at) VALUES ($1, $2, $3, $4, $5, $6)`,
          id,
          me,
          body.name,
          body.description ?? '',
          hashToken(token),
          Date.now(),
        );
      });
      break;
    } catch (err) {
      if ((err as { code?: string }).code !== '23505' || attempt >= 5) throw err;
    }
  }
  rememberBot(id);
  res.status(201).json({ ...(await applicationView((await findApplication(id))!)), token });
});

applicationsRouter.patch('/applications/:id', async (req, res) => {
  const app = await ownedApplication(param(req, 'id'), currentUserId(req));
  const body = parse(
    z.object({ name: appName.optional(), description: appDescription.optional(), public: z.boolean().optional() }),
    req.body,
  );
  await q.run(
    `UPDATE applications SET name = COALESCE($2, name), description = COALESCE($3, description), public = COALESCE($4, public)
      WHERE id = $1`,
    app.id,
    body.name ?? null,
    body.description ?? null,
    body.public ?? null,
  );
  if (body.name !== undefined && body.name !== app.name) {
    await q.run('UPDATE users SET display_name = $2 WHERE id = $1', app.id, body.name);
    await broadcastUserUpdate((await getUser(app.id))!);
  }
  res.json(await applicationView((await findApplication(app.id))!));
});

applicationsRouter.put('/applications/:id/avatar', rawImage, async (req, res) => {
  const app = await ownedApplication(param(req, 'id'), currentUserId(req));
  const user = await tx(async (t) => {
    const old = await t.one<{ avatar_id: string | null }>('SELECT avatar_id FROM users WHERE id = $1 FOR UPDATE', app.id);
    const mediaId = await storeImage(t, req.body, app.id);
    await t.run('UPDATE users SET avatar_id = $2 WHERE id = $1', app.id, mediaId);
    await deleteMedia(t, old?.avatar_id ?? null);
    return (await t.one<UserRow>('SELECT * FROM users WHERE id = $1', app.id))!;
  });
  await broadcastUserUpdate(user);
  res.json(await applicationView(app));
});

applicationsRouter.delete('/applications/:id/avatar', async (req, res) => {
  const app = await ownedApplication(param(req, 'id'), currentUserId(req));
  const user = await tx(async (t) => {
    const old = await t.one<{ avatar_id: string | null }>('SELECT avatar_id FROM users WHERE id = $1 FOR UPDATE', app.id);
    await t.run('UPDATE users SET avatar_id = NULL WHERE id = $1', app.id);
    await deleteMedia(t, old?.avatar_id ?? null);
    return (await t.one<UserRow>('SELECT * FROM users WHERE id = $1', app.id))!;
  });
  await broadcastUserUpdate(user);
  res.json(await applicationView(app));
});

/** Gera um token novo: o anterior para de valer e o bot conectado cai. */
applicationsRouter.post('/applications/:id/token', async (req, res) => {
  const app = await ownedApplication(param(req, 'id'), currentUserId(req));
  const token = makeBotToken(app.id);
  await q.run('UPDATE applications SET token_hash = $2 WHERE id = $1', app.id, hashToken(token));
  forgetBotTokens(app.id);
  rt.disconnectUser(app.id);
  res.json({ ...(await applicationView(app)), token });
});

applicationsRouter.delete('/applications/:id', async (req, res) => {
  const app = await ownedApplication(param(req, 'id'), currentUserId(req));
  await deleteApplication(app.id);
  res.status(204).end();
});

// --- Adicionar o bot a um servidor --------------------------------------------------

/** O Lorito (de quando ele era o único bot padrão; os apps novos usam /applications/defaults). */
applicationsRouter.get('/applications/default', (_req, res) => {
  const id = loritoBotId();
  res.json(id ? { id, name: LORITO_NAME, permissions: LORITO_PERMISSIONS } : null);
});

/** Os bots que vêm em todo servidor (Lorito e Groove): o menu do servidor oferece trazê-los de volta. */
applicationsRouter.get('/applications/defaults', (_req, res) => {
  const bots = [
    { id: loritoBotId(), name: LORITO_NAME, permissions: LORITO_PERMISSIONS },
    { id: grooveBotId(), name: GROOVE_NAME, permissions: GROOVE_PERMISSIONS },
  ];
  res.json(bots.filter((b) => b.id));
});

/** Tela "Adicionar bot": dados da aplicação e os servidores em que posso adicioná-lo. */
applicationsRouter.get('/applications/:id/authorize', async (req, res) => {
  const me = currentUserId(req);
  const app = await findApplication(param(req, 'id'));
  if (!app || (!app.public && app.owner_id !== me)) throw new HttpError(404, 'Bot não encontrado.');
  const [bot, owner] = await Promise.all([getUser(app.id), app.owner_id ? getUser(app.owner_id) : null]);
  const rows = await q.all<ServerRow>(
    `SELECT s.* FROM servers s JOIN members m ON m.server_id = s.id
      WHERE m.user_id = $1 ORDER BY m.sort_position NULLS LAST, m.joined_at`,
    me,
  );
  const servers = [];
  for (const s of rows) {
    const access = await getAccess(s.id, me);
    if (!access || !has(access, Perm.MANAGE_SERVER)) continue;
    servers.push({ ...toServer(s), botIsMember: await isMember(s.id, app.id), myPermissions: access.perms });
  }
  res.json({
    application: {
      id: app.id,
      name: app.name,
      description: app.description,
      bot: toPublicUser(bot!),
      owner: owner && !owner.deleted_at ? toPublicUser(owner) : null,
    },
    servers,
  });
});

applicationsRouter.post('/applications/:id/authorize', async (req, res) => {
  const me = currentUserId(req);
  const body = parse(
    z.object({
      serverId: z.string('Escolha um servidor').min(1, 'Escolha um servidor').max(64),
      permissions: z.number().int().min(0).max(ALL_PERMISSIONS, 'Permissões inválidas'),
    }),
    req.body,
  );
  const app = await findApplication(param(req, 'id'));
  if (!app || (!app.public && app.owner_id !== me)) throw new HttpError(404, 'Bot não encontrado.');
  const serverId = body.serverId;
  const actor = await requirePerm(serverId, me, Perm.MANAGE_SERVER, 'adicionar bots a este servidor');
  // Ninguém dá ao bot uma permissão que não tem.
  requireGrantable(actor, body.permissions, 0);
  if (await q.one('SELECT 1 FROM bans WHERE server_id = $1 AND user_id = $2', serverId, app.id)) {
    throw new HttpError(403, 'Este bot foi banido deste servidor.');
  }
  if (await isMember(serverId, app.id)) throw new HttpError(409, 'Este bot já está no servidor.');
  if (body.permissions) {
    const count = await q.one<{ n: number }>('SELECT COUNT(*)::int AS n FROM roles WHERE server_id = $1', serverId);
    if ((count?.n ?? 0) >= 100) throw new HttpError(400, 'Limite de 100 cargos por servidor');
  }

  const now = Date.now();
  // O cargo do bot (com as permissões pedidas) entra logo acima do @everyone, como um cargo novo.
  const roleId = body.permissions ? newId() : null;
  await tx(async (t) => {
    await t.run('INSERT INTO members (server_id, user_id, joined_at) VALUES ($1, $2, $3)', serverId, app.id, now);
    if (!roleId) return;
    await t.run('UPDATE roles SET position = position + 1 WHERE server_id = $1 AND NOT is_default', serverId);
    await t.run(
      `INSERT INTO roles (id, server_id, name, color, position, permissions, hoist, mentionable, is_default, created_at, bot_id)
       VALUES ($1, $2, $3, NULL, 1, $4, FALSE, FALSE, FALSE, $5, $6)`,
      roleId,
      serverId,
      app.name.slice(0, 32),
      body.permissions,
      now,
      app.id,
    );
    await t.run('INSERT INTO member_roles (server_id, user_id, role_id) VALUES ($1, $2, $3)', serverId, app.id, roleId);
  });

  await audit(serverId, me, 'bot.add', await memberTarget(serverId, app.id), [{ key: 'permissions', new: body.permissions }]);
  const server = (await getServer(serverId))!;
  const bot = (await getUser(app.id))!;
  rt.addUserToServerRoom(bot.id, serverId);
  if (roleId) {
    rt.emitToServer(serverId, 'roles:update', { serverId, roles: await listRoles(serverId) });
    await rt.enforceVoicePermissions(serverId);
  }
  rt.emitToServer(serverId, 'member:join', {
    serverId,
    member: {
      ...toMember(toPublicUser(bot), null),
      joinedAt: now,
      roleIds: roleId ? [roleId] : [],
      online: rt.isOnline(bot.id),
      status: rt.presenceOf(bot.id),
    },
  });
  rt.emitToUser(bot.id, 'server:added', toServer(server));
  // M12: "fulano entrou no servidor" no canal de avisos, se ligado.
  if (server.system_join && server.system_channel_id) {
    const id = await insertSystemMessage(server.system_channel_id, bot.id, 'join');
    const message = await getMessage(id);
    if (message) await rt.emitToChannel(serverId, server.system_channel_id, 'message:new', message);
  }
  res.status(201).json(toServer(server));
});
