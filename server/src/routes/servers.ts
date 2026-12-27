import { ensureMemberships, hasPanel } from '../superadmin.js';
import { defaultOfficeMap, getOfficeMap, insertOfficeMap, OFFICE_TEMPLATES, officeMapSchema, officePeople, saveOfficeMap } from '../office.js';
import { forgetTable, insertTable, TABLE_PRESETS, tableMedia } from '../table.js';
import { groove } from '../groove.js';
import { addLoritoTx, loritoJoined } from '../lorito.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { newId, q, tx, type Queries } from '../db.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import { deleteMedia, storeImage } from '../media.js';
import { removeMember } from '../membership.js';
import { CHANNEL_PERMISSIONS, DEFAULT_EVERYONE_PERMISSIONS } from '../perm-flags.js';
import { getChannelAccess, loadSnapshot, visibleChannelIds } from '../channel-perms.js';
import { has, Perm, requireMember, requirePerm } from '../permissions.js';
import * as rt from '../realtime.js';
import { audit, diff, memberTarget } from '../audit.js';
import {
  getChannel,
  getServer,
  getUser,
  listChannels,
  listMembers,
  listRoles,
  toChannel,
  toPublicUser,
  toServer,
  type ChannelRow,
  type ChannelType,
  type ServerRow, toMember, insertSystemMessage, getMessage } from '../repo.js';
import { markServerRead } from './reads.js';
import { rawImage } from './profile.js';
import { confirmUserPassword } from '../auth.js';
import { listEmojis } from './emojis.js';
import { broadcastSounds, listSounds, SOUND_MAX_MS_LIMIT, SOUND_MAX_MS_MIN } from './sounds.js';
import { consumeInvite, defaultInvite, newInviteCode, regenerateDefault, resolveInvite } from './invites.js';

export const serversRouter = Router();


const serverName = z
  .string('Informe o nome do servidor')
  .trim()
  .min(2, 'O nome do servidor precisa ter pelo menos 2 caracteres')
  .max(60, 'O nome do servidor pode ter no máximo 60 caracteres');

const channelSchema = z.object({
  name: z
    .string('Informe o nome do canal')
    .trim()
    .min(1, 'Informe o nome do canal')
    .max(40, 'O nome do canal pode ter no máximo 40 caracteres'),
  type: z.enum(['text', 'voice', 'category'], 'Tipo de canal inválido'),
  parentId: z.string().max(64).nullable().optional(),
  /** só o @everyone deixa de ver; quem criou continua vendo */
  private: z.boolean().optional(),
});

/** A categoria precisa ser deste servidor e ser uma categoria (não existe categoria dentro de categoria). */
async function resolveParent(serverId: string, type: ChannelType, parentId: string | null | undefined) {
  if (!parentId) return null;
  if (type === 'category') throw new HttpError(400, 'Uma categoria não pode ficar dentro de outra.');
  const parent = await getChannel(parentId);
  if (!parent || parent.server_id !== serverId || parent.type !== 'category') {
    throw new HttpError(400, 'Categoria não encontrada.');
  }
  return parent.id;
}

function normalizeChannelName(name: string, type: ChannelType): string {
  if (type !== 'text') return name;
  const slug = name
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}_-]/gu, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return slug || 'canal';
}

/** "Gerenciar canais" vale canal a canal: uma exceção pode dar ou tirar só daquele canal. */
type ServerChannelRow = ChannelRow & { server_id: string };

async function requireChannelManager(channelId: string, userId: string): Promise<ServerChannelRow> {
  const channel = await getChannel(channelId);
  // Conversas privadas não são gerenciadas por aqui.
  if (!channel || channel.server_id === null) throw new HttpError(404, 'Canal não encontrado');
  const access = await getChannelAccess(channel.server_id, channel.id, userId);
  if (!has(access, Perm.VIEW_CHANNEL)) throw new HttpError(404, 'Canal não encontrado');
  if (!has(access, Perm.MANAGE_CHANNELS)) throw new HttpError(403, 'Você não tem permissão para gerenciar este canal.');
  return channel as ServerChannelRow;
}

async function channelOut(channelId: string) {
  const channel = (await getChannel(channelId))!;
  return (await listChannels(channel.server_id!, new Set([channelId])))[0];
}

// --- Servidores -------------------------------------------------------------

serversRouter.get('/servers', async (req, res) => {
  const rows = await q.all<ServerRow>(
    `SELECT s.* FROM servers s JOIN members m ON m.server_id = s.id
      WHERE m.user_id = $1 ORDER BY m.sort_position NULLS LAST, m.joined_at`,
    currentUserId(req),
  );
  res.json(rows.map(toServer));
});

serversRouter.post('/servers', async (req, res) => {
  const { name, kind, template, size, preset } = parse(
    z.object({
      name: serverName,
      // Escritório virtual: por enquanto só a administração do Concord cria (o app mostra "Em breve").
      kind: z.enum(['voice', 'office', 'table'], 'Tipo de servidor inválido').default('voice'),
      template: z.enum(OFFICE_TEMPLATES, 'Modelo de mapa inválido').default('escritorio'),
      size: z.enum(['p', 'm', 'g'], 'Tamanho do mapa inválido').default('p'),
      // Mesa de RPG: o cenário com que ela começa.
      preset: z.enum(TABLE_PRESETS, 'Cenário inválido').default('ruinas'),
    }),
    req.body,
  );
  const me = currentUserId(req);
  if (kind === 'office' && !hasPanel(me)) {
    throw new HttpError(403, 'O escritório virtual ainda está em teste. Em breve todo mundo vai poder criar.');
  }
  if (kind === 'table' && !hasPanel(me)) {
    throw new HttpError(403, 'A mesa de RPG ainda está em teste. Em breve todo mundo vai poder criar.');
  }
  const id = randomUUID();
  const now = Date.now();

  const inviteCode = newInviteCode();
  const { withLorito, withGroove } = await tx(async (t) => {
    await t.run(
      'INSERT INTO servers (id, name, owner_id, invite_code, created_at, kind) VALUES ($1, $2, $3, $4, $5, $6)',
      id,
      name,
      me,
      inviteCode,
      now,
      kind,
    );
    if (kind === 'office') await insertOfficeMap(t, id, defaultOfficeMap(template, size, me), me, now);
    if (kind === 'table') await insertTable(t, id, preset, now);
    await t.run('INSERT INTO invites (code, server_id, creator_id, created_at) VALUES ($1, $2, $3, $4)', inviteCode, id, me, now);
    await t.run('INSERT INTO members (server_id, user_id, joined_at) VALUES ($1, $2, $3)', id, me, now);
    await t.run(
      `INSERT INTO roles (id, server_id, name, color, position, permissions, hoist, is_default, created_at)
       VALUES ($1, $2, '@everyone', NULL, 0, $3, FALSE, TRUE, $4)`,
      newId(),
      id,
      DEFAULT_EVERYONE_PERMISSIONS,
      now,
    );
    let systemChannel: string | null = null;
    // No escritório a conversa por voz é no mapa: ele começa só com os canais de texto.
    const defaults: [string, ChannelType, string | null][] =
      kind === 'office'
        ? [
            ['Canais de texto', 'category', null],
            ['geral', 'text', 'Canais de texto'],
            ['avisos', 'text', 'Canais de texto'],
          ]
        : kind === 'table'
          ? [
              ['Canais de texto', 'category', null],
              ['Canais de voz', 'category', null],
              ['geral', 'text', 'Canais de texto'],
              ['fichas', 'text', 'Canais de texto'],
              ['diário-da-campanha', 'text', 'Canais de texto'],
              ['Sessão', 'voice', 'Canais de voz'],
            ]
        : [
            ['Canais de texto', 'category', null],
            ['Canais de voz', 'category', null],
            ['geral', 'text', 'Canais de texto'],
            ['avisos', 'text', 'Canais de texto'],
            ['Geral', 'voice', 'Canais de voz'],
            ['Transmissões', 'voice', 'Canais de voz'],
          ];
    const categoryIds = new Map<string, string>();
    for (const [position, [channelName, type, parent]] of defaults.entries()) {
      const channelId = randomUUID();
      if (type === 'category') categoryIds.set(channelName, channelId);
      if (channelName === 'geral') systemChannel = channelId;
      await t.run(
        'INSERT INTO channels (id, server_id, name, type, position, parent_id, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)',
        channelId,
        id,
        channelName,
        type,
        position,
        parent ? categoryIds.get(parent)! : null,
        now,
      );
    }
    // Avisos do sistema (M12) vão para #geral.
    await t.run('UPDATE servers SET system_channel_id = $2 WHERE id = $1', id, systemChannel);
    // Todo servidor vem com o Lorito e o Groove (builtinBots.ts).
    return { withLorito: await addLoritoTx(t, id, now), withGroove: await groove.addTx(t, id, now) };
  });

  rt.addUserToServerRoom(me, id);
  const server = toServer((await getServer(id))!);
  rt.emitToUser(me, 'server:added', server);
  // Ele se apresenta no #geral.
  if (withLorito) loritoJoined(server);
  if (withGroove) groove.joined(server);
  await ensureMemberships(id);
  res.status(201).json(server);
});

serversRouter.post('/servers/join', async (req, res) => {
  const { inviteCode } = parse(
    z.object({ inviteCode: z.string('Informe o convite').trim().min(1, 'Informe o convite').max(200) }),
    req.body,
  );
  // Aceita o código puro ou um link com ?convite=CODIGO
  const match = inviteCode.match(/convite=([A-Za-z0-9]+)/);
  const code = (match?.[1] ?? inviteCode.split('/').pop() ?? '').trim();
  const invite = await resolveInvite(code);
  const server = (await getServer(invite.server_id))!;

  const me = currentUserId(req);
  if (await q.one('SELECT 1 FROM bans WHERE server_id = $1 AND user_id = $2', server.id, me)) {
    throw new HttpError(403, 'Você foi banido deste servidor.');
  }
  // Já é membro: só abre o servidor, sem gastar um uso do convite (mesmo esgotado).
  const already = await q.one('SELECT 1 FROM members WHERE server_id = $1 AND user_id = $2', server.id, me);
  if (!already && (!invite.usable || !(await consumeInvite(invite.code)))) throw new HttpError(404, 'Convite inválido ou expirado');
  const now = Date.now();
  if (!already && (await insertMember(q, server.id, me, now, invite.temporary))) await announceJoin(server, me, now, invite.code);
  res.json(toServer(server));
});

/** Grava a pessoa como membro; false se ela já era. */
export async function insertMember(t: Queries, serverId: string, userId: string, now: number, temporary: boolean): Promise<boolean> {
  return !!(await t.run(
    'INSERT INTO members (server_id, user_id, joined_at, temporary) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
    serverId,
    userId,
    now,
    temporary,
  ));
}

/** Depois de insertMember: auditoria, lidas, avisos em tempo real e a mensagem de boas-vindas. `via`: código do convite ou @ de quem convidou. */
export async function announceJoin(server: ServerRow, userId: string, now: number, via: string) {
  await audit(server.id, userId, 'member.join', await memberTarget(server.id, userId), [{ key: 'invite', new: via }]);
  await markServerRead(server.id, userId);
  rt.addUserToServerRoom(userId, server.id);
  rt.emitToServer(server.id, 'member:join', {
    serverId: server.id,
    member: { ...toMember(toPublicUser((await getUser(userId))!), null), joinedAt: now, roleIds: [], online: rt.isOnline(userId), status: rt.presenceOf(userId) },
  });
  rt.emitToUser(userId, 'server:added', toServer(server));
  // M12: "fulano entrou no servidor" no canal de avisos, se ligado.
  if (server.system_join && server.system_channel_id) {
    const id = await insertSystemMessage(server.system_channel_id, userId, 'join');
    const message = await getMessage(id);
    if (message) await rt.emitToChannel(server.id, server.system_channel_id, 'message:new', message);
  }
}

serversRouter.get('/servers/:id', async (req, res) => {
  const serverId = param(req, 'id');
  const me = currentUserId(req);
  await requireMember(serverId, me);
  const server = (await getServer(serverId))!;
  const snap = (await loadSnapshot(serverId, [me]))!;
  const visible = visibleChannelIds(snap, me);
  const [channels, roles, members, emojis, sounds] = await Promise.all([
    listChannels(serverId, visible),
    listRoles(serverId),
    listMembers(serverId, rt.presenceOf),
    listEmojis(serverId),
    listSounds(serverId),
  ]);
  res.json({
    server: toServer(server),
    channels,
    roles,
    members,
    emojis,
    // Sons de canais que a pessoa não vê ficam de fora.
    sounds: sounds.filter((s) => !s.channelId || visible.has(s.channelId)),
    voice: rt.voiceStates(serverId, visible),
  });
});

// --- Escritório virtual (office.ts) -----------------------------------------------

serversRouter.get('/servers/:id/office', async (req, res) => {
  const serverId = param(req, 'id');
  await requireMember(serverId, currentUserId(req));
  const entry = await getOfficeMap(serverId);
  if (!entry) throw new HttpError(404, 'Este servidor não tem escritório.');
  res.json({ map: entry.map, version: entry.version, updatedAt: entry.updatedAt, people: officePeople(serverId) });
});

// Editor do mapa: quem gerencia o servidor muda tamanho, piso, áreas e móveis.
serversRouter.put('/servers/:id/office', async (req, res) => {
  const serverId = param(req, 'id');
  const me = currentUserId(req);
  await requirePerm(serverId, me, Perm.MANAGE_SERVER, 'editar o mapa do escritório');
  if (!(await getOfficeMap(serverId))) throw new HttpError(404, 'Este servidor não tem escritório.');
  const { map } = parse(z.object({ map: officeMapSchema }), req.body);
  const version = await saveOfficeMap(serverId, map, me);
  await audit(serverId, me, 'office.map', { type: 'server', id: serverId, name: null }, []);
  res.json({ map, version });
});

serversRouter.patch('/servers/:id', async (req, res) => {
  const serverId = param(req, 'id');
  await requirePerm(serverId, currentUserId(req), Perm.MANAGE_SERVER, 'gerenciar o servidor');
  const body = parse(
    z.object({
      name: serverName.optional(),
      systemChannelId: z.string().max(64).nullable().optional(),
      systemJoin: z.boolean().optional(),
      afkChannelId: z.string().max(64).nullable().optional(),
      afkTimeout: z
        .number()
        .int()
        .refine((n) => AFK_TIMEOUTS.includes(n), 'Tempo de ausência inválido.')
        .optional(),
      // Painel de sons: duração máxima de cada som enviado (1 a 30 s).
      soundMaxMs: z
        .number()
        .int()
        .min(SOUND_MAX_MS_MIN, `O mínimo é ${SOUND_MAX_MS_MIN / 1000} segundo.`)
        .max(SOUND_MAX_MS_LIMIT, `O máximo é ${SOUND_MAX_MS_LIMIT / 1000} segundos.`)
        .optional(),
    }),
    req.body,
  );
  const old = (await getServer(serverId))!;
  const soundMaxMs = body.soundMaxMs ?? old.sound_max_ms ?? 10000;
  if (soundMaxMs !== (old.sound_max_ms ?? 10000)) {
    await q.run('UPDATE servers SET sound_max_ms = $2 WHERE id = $1', serverId, soundMaxMs);
  }
  if (body.afkChannelId) {
    const ch = await getChannel(body.afkChannelId);
    if (!ch || ch.server_id !== serverId || ch.type !== 'voice') throw new HttpError(400, 'Escolha um canal de voz deste servidor.');
  }
  const afkChannelId = body.afkChannelId === undefined ? (old.afk_channel_id ?? null) : body.afkChannelId;
  const afkTimeout = body.afkTimeout ?? old.afk_timeout ?? 300;
  if (afkChannelId !== (old.afk_channel_id ?? null) || afkTimeout !== (old.afk_timeout ?? 300)) {
    await q.run('UPDATE servers SET afk_channel_id = $2, afk_timeout = $3 WHERE id = $1', serverId, afkChannelId, afkTimeout);
  }
  const name = body.name ?? old.name;
  if (body.systemChannelId) {
    const ch = await getChannel(body.systemChannelId);
    if (!ch || ch.server_id !== serverId || ch.type !== 'text') throw new HttpError(400, 'Escolha um canal de texto deste servidor.');
  }
  const systemChannelId = body.systemChannelId === undefined ? old.system_channel_id : body.systemChannelId;
  const systemJoin = body.systemJoin ?? old.system_join;
  await q.run(
    'UPDATE servers SET name = $2, system_channel_id = $3, system_join = $4 WHERE id = $1',
    serverId,
    name,
    systemChannelId,
    systemJoin,
  );
  const changes = [
    ...(old.name !== name ? [{ key: 'name', old: old.name, new: name }] : []),
    ...(old.system_channel_id !== systemChannelId ? [{ key: 'system_channel', old: old.system_channel_id, new: systemChannelId }] : []),
    ...(old.system_join !== systemJoin ? [{ key: 'system_join', old: old.system_join, new: systemJoin }] : []),
    ...((old.afk_channel_id ?? null) !== afkChannelId ? [{ key: 'afk_channel', old: old.afk_channel_id ?? null, new: afkChannelId }] : []),
    ...((old.afk_timeout ?? 300) !== afkTimeout ? [{ key: 'afk_timeout', old: old.afk_timeout ?? 300, new: afkTimeout }] : []),
    ...((old.sound_max_ms ?? 10000) !== soundMaxMs ? [{ key: 'sound_max', old: old.sound_max_ms ?? 10000, new: soundMaxMs }] : []),
  ];
  if (changes.length) {
    await audit(serverId, currentUserId(req), 'server.update', { type: 'server', id: serverId, name }, changes);
  }
  const updated = toServer((await getServer(serverId))!);
  rt.emitToServer(serverId, 'server:update', updated);
  res.json(updated);
});

serversRouter.put('/servers/:id/icon', rawImage, async (req, res) => {
  const serverId = param(req, 'id');
  const me = currentUserId(req);
  await requirePerm(serverId, me, Perm.MANAGE_SERVER, 'gerenciar o servidor');
  await tx(async (t) => {
    const old = await t.one<{ icon_id: string | null }>('SELECT icon_id FROM servers WHERE id = $1 FOR UPDATE', serverId);
    const mediaId = await storeImage(t, req.body, me);
    await t.run('UPDATE servers SET icon_id = $2 WHERE id = $1', serverId, mediaId);
    await deleteMedia(t, old?.icon_id ?? null);
  });
  await audit(serverId, me, 'server.icon', { type: 'server', id: serverId }, [{ key: 'icon', new: true }]);
  const updated = toServer((await getServer(serverId))!);
  rt.emitToServer(serverId, 'server:update', updated);
  res.json(updated);
});

serversRouter.delete('/servers/:id/icon', async (req, res) => {
  const serverId = param(req, 'id');
  await requirePerm(serverId, currentUserId(req), Perm.MANAGE_SERVER, 'gerenciar o servidor');
  await tx(async (t) => {
    const old = await t.one<{ icon_id: string | null }>('SELECT icon_id FROM servers WHERE id = $1 FOR UPDATE', serverId);
    await t.run('UPDATE servers SET icon_id = NULL WHERE id = $1', serverId);
    await deleteMedia(t, old?.icon_id ?? null);
  });
  await audit(serverId, currentUserId(req), 'server.icon', { type: 'server', id: serverId }, [{ key: 'icon', new: false }]);
  const updated = toServer((await getServer(serverId))!);
  rt.emitToServer(serverId, 'server:update', updated);
  res.json(updated);
});

/** S8: o dono passa o servidor para outro membro (confirmando a própria senha). */
serversRouter.put('/servers/:id/owner', async (req, res) => {
  const serverId = param(req, 'id');
  const me = currentUserId(req);
  const { userId, password } = parse(z.object({ userId: z.string().min(1).max(64), password: z.string().max(200).optional() }), req.body);
  const server = await getServer(serverId);
  if (!server) throw new HttpError(404, 'Servidor não encontrado');
  if (server.owner_id !== me) throw new HttpError(403, 'Só o dono pode passar o servidor adiante.');
  if (userId === me) throw new HttpError(400, 'Você já é o dono.');
  const row = await q.one<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', me);
  // A6: conta sem senha (Google/GitHub) confirma só com a sessão aberta.
  if (!row || !(await confirmUserPassword(row, password))) throw new HttpError(403, 'Senha incorreta.');
  const member = await q.one('SELECT 1 FROM members WHERE server_id = $1 AND user_id = $2', serverId, userId);
  if (!member) throw new HttpError(400, 'Essa pessoa não está no servidor.');
  await q.run('UPDATE servers SET owner_id = $2 WHERE id = $1', serverId, userId);
  const target = await getUser(userId);
  await audit(serverId, me, 'server.owner', { type: 'member', id: userId, name: target?.display_name ?? null }, [
    { key: 'owner', old: me, new: userId },
  ]);
  const updated = toServer((await getServer(serverId))!);
  rt.emitToServer(serverId, 'server:update', updated);
  res.json(updated);
});

// O código de convite só vai para quem pode convidar (não viaja junto com o servidor).
serversRouter.get('/servers/:id/invite', async (req, res) => {
  const serverId = param(req, 'id');
  await requirePerm(serverId, currentUserId(req), Perm.CREATE_INVITE, 'convidar pessoas');
  res.json({ code: await defaultInvite(serverId) });
});

serversRouter.post('/servers/:id/invite', async (req, res) => {
  const serverId = param(req, 'id');
  await requirePerm(serverId, currentUserId(req), Perm.MANAGE_SERVER, 'gerar um novo convite');
  const code = await regenerateDefault(serverId, currentUserId(req));
  await audit(serverId, currentUserId(req), 'server.invite', { type: 'server', id: serverId });
  res.json({ code });
});

serversRouter.delete('/servers/:id', async (req, res) => {
  const serverId = param(req, 'id');
  const me = currentUserId(req);
  const access = await requireMember(serverId, me);
  if (!access.isOwner) throw new HttpError(403, 'Apenas o dono pode excluir o servidor.');
  rt.kickVoiceServer(serverId, 'O servidor foi excluído.');
  const iconId = (await getServer(serverId))?.icon_id ?? null;
  await tx(async (t) => {
    // As imagens dos emojis e os áudios dos sons levam as linhas junto (ON DELETE CASCADE).
    await t.run('DELETE FROM media WHERE id IN (SELECT id FROM emojis WHERE server_id = $1)', serverId);
    await t.run('DELETE FROM media WHERE id IN (SELECT id FROM sounds WHERE server_id = $1)', serverId);
    const images = await tableMedia(t, serverId);
    await t.run('DELETE FROM servers WHERE id = $1', serverId);
    for (const image of [iconId, ...images]) await deleteMedia(t, image);
  });
  forgetTable(serverId);
  rt.emitToServer(serverId, 'server:delete', { id: serverId });
  rt.closeServerRoom(serverId);
  res.status(204).end();
});

serversRouter.post('/servers/:id/leave', async (req, res) => {
  const serverId = param(req, 'id');
  const me = currentUserId(req);
  const access = await requireMember(serverId, me);
  if (access.isOwner) {
    throw new HttpError(400, 'O dono não pode sair do próprio servidor. Exclua o servidor se quiser encerrá-lo.');
  }
  const who = await memberTarget(serverId, me);
  await removeMember(serverId, me, 'leave');
  await audit(serverId, me, 'member.leave', who);
  res.status(204).end();
});

/** Ordem dos servidores na barra lateral: é de cada pessoa, não do servidor. */
serversRouter.put('/me/server-order', async (req, res) => {
  const me = currentUserId(req);
  const { serverIds } = parse(
    z.object({ serverIds: z.array(z.string().max(64)).max(500) }),
    req.body,
  );
  if (new Set(serverIds).size !== serverIds.length) throw new HttpError(400, 'Lista com servidores repetidos.');
  await tx(async (t) => {
    for (const [position, serverId] of serverIds.entries()) {
      await t.run('UPDATE members SET sort_position = $3 WHERE user_id = $1 AND server_id = $2', me, serverId, position);
    }
  });
  rt.emitToUser(me, 'servers:order', { serverIds });
  res.status(204).end();
});

// --- Pastas de servidores (S7) ----------------------------------------------

interface FolderOut {
  id: string;
  name: string;
  color: string | null;
  serverIds: string[];
}

/** Pastas da pessoa, com os servidores na ordem da barra. Pastas vazias somem. */
async function listFolders(userId: string): Promise<FolderOut[]> {
  await q.run(
    'DELETE FROM server_folders f WHERE f.user_id = $1 AND NOT EXISTS (SELECT 1 FROM members m WHERE m.folder_id = f.id)',
    userId,
  );
  const folders = await q.all<{ id: string; name: string; color: string | null }>(
    'SELECT id, name, color FROM server_folders WHERE user_id = $1 ORDER BY created_at',
    userId,
  );
  const items = await q.all<{ folder_id: string; server_id: string }>(
    'SELECT folder_id, server_id FROM members WHERE user_id = $1 AND folder_id IS NOT NULL ORDER BY sort_position NULLS LAST, joined_at',
    userId,
  );
  return folders.map((f) => ({ ...f, serverIds: items.filter((i) => i.folder_id === f.id).map((i) => i.server_id) }));
}

serversRouter.get('/me/folders', async (req, res) => {
  res.json(await listFolders(currentUserId(req)));
});

const folderColor = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Cor inválida')
  .nullable();

/**
 * Salva a barra inteira de uma vez: ordem dos servidores e pastas (criar, mudar,
 * juntar, desfazer). Pastas que não vierem na lista deixam de existir.
 */
serversRouter.put('/me/server-layout', async (req, res) => {
  const me = currentUserId(req);
  const body = parse(
    z.object({
      serverIds: z.array(z.string().max(64)).max(500),
      folders: z
        .array(
          z.object({
            id: z.string().max(64).optional(),
            name: z.string().trim().max(32, 'O nome da pasta pode ter até 32 caracteres.').default(''),
            color: folderColor.default(null),
            serverIds: z.array(z.string().max(64)).min(1).max(200),
          }),
        )
        .max(100),
    }),
    req.body,
  );
  if (new Set(body.serverIds).size !== body.serverIds.length) throw new HttpError(400, 'Lista com servidores repetidos.');
  const inFolders = body.folders.flatMap((f) => f.serverIds);
  if (new Set(inFolders).size !== inFolders.length) throw new HttpError(400, 'Um servidor só pode estar em uma pasta.');
  const mine = new Set(
    (await q.all<{ server_id: string }>('SELECT server_id FROM members WHERE user_id = $1', me)).map((r) => r.server_id),
  );
  await tx(async (t) => {
    for (const [position, serverId] of body.serverIds.entries()) {
      await t.run('UPDATE members SET sort_position = $3 WHERE user_id = $1 AND server_id = $2', me, serverId, position);
    }
    await t.run('UPDATE members SET folder_id = NULL WHERE user_id = $1', me);
    const keep: string[] = [];
    for (const f of body.folders) {
      const ids = f.serverIds.filter((id) => mine.has(id));
      if (!ids.length) continue;
      let id = f.id;
      if (id && (await t.one('SELECT 1 FROM server_folders WHERE id = $1 AND user_id = $2', id, me))) {
        await t.run('UPDATE server_folders SET name = $2, color = $3 WHERE id = $1', id, f.name, f.color);
      } else {
        id = newId();
        await t.run(
          'INSERT INTO server_folders (id, user_id, name, color, created_at) VALUES ($1, $2, $3, $4, $5)',
          id,
          me,
          f.name,
          f.color,
          Date.now() + keep.length,
        );
      }
      keep.push(id);
      await t.run('UPDATE members SET folder_id = $3 WHERE user_id = $1 AND server_id = ANY($2)', me, ids, id);
    }
    await t.run('DELETE FROM server_folders WHERE user_id = $1 AND NOT (id = ANY($2))', me, keep);
  });
  const folders = await listFolders(me);
  rt.emitToUser(me, 'servers:layout', { serverIds: body.serverIds, folders });
  res.json({ serverIds: body.serverIds, folders });
});

// --- Canais -----------------------------------------------------------------

/**
 * Reordena canais e categorias de uma vez (arrastar e soltar). Recebe só os itens
 * que mudaram: posição e, para canais, a categoria.
 */
serversRouter.put('/servers/:id/channels/order', async (req, res) => {
  const serverId = param(req, 'id');
  await requirePerm(serverId, currentUserId(req), Perm.MANAGE_CHANNELS, 'gerenciar canais');
  const { channels: items } = parse(
    z.object({
      channels: z
        .array(
          z.object({
            id: z.string().max(64),
            position: z.number().int().min(0).max(10_000),
            parentId: z.string().max(64).nullable().optional(),
          }),
        )
        .min(1)
        .max(200),
    }),
    req.body,
  );
  const rows = await q.all<ChannelRow>('SELECT * FROM channels WHERE server_id = $1', serverId);
  const byId = new Map(rows.map((c) => [c.id, c]));
  for (const item of items) {
    const channel = byId.get(item.id);
    if (!channel) throw new HttpError(400, 'Canal não encontrado neste servidor.');
    if (item.parentId) {
      if (channel.type === 'category') throw new HttpError(400, 'Uma categoria não pode ficar dentro de outra.');
      if (byId.get(item.parentId)?.type !== 'category') throw new HttpError(400, 'Categoria não encontrada.');
    }
  }
  await tx(async (t) => {
    for (const item of items) {
      const channel = byId.get(item.id)!;
      const parentId = item.parentId === undefined ? channel.parent_id : item.parentId;
      await t.run('UPDATE channels SET position = $2, parent_id = $3 WHERE id = $1', item.id, item.position, parentId);
    }
  });
  await rt.syncChannels(serverId);
  const snap = (await loadSnapshot(serverId, [currentUserId(req)]))!;
  res.json(await listChannels(serverId, visibleChannelIds(snap, currentUserId(req))));
});

serversRouter.post('/servers/:id/channels', async (req, res) => {
  const serverId = param(req, 'id');
  const me = currentUserId(req);
  const actor = await requirePerm(serverId, me, Perm.MANAGE_CHANNELS, 'gerenciar canais');
  const body = parse(channelSchema, req.body);
  const stats = await q.one<{ n: number; p: number | null }>(
    'SELECT COUNT(*)::int AS n, MAX(position) AS p FROM channels WHERE server_id = $1',
    serverId,
  );
  if ((stats?.n ?? 0) >= 100) throw new HttpError(400, 'Limite de 100 canais por servidor');

  const parentId = await resolveParent(serverId, body.type, body.parentId);
  const id = randomUUID();
  await q.run(
    'INSERT INTO channels (id, server_id, name, type, position, parent_id, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)',
    id,
    serverId,
    normalizeChannelName(body.name, body.type),
    body.type,
    (stats?.p ?? -1) + 1,
    parentId,
    Date.now(),
  );
  if (body.private) {
    // Canal privado: o @everyone não vê; quem criou continua vendo.
    const everyone = await q.one<{ id: string }>('SELECT id FROM roles WHERE server_id = $1 AND is_default', serverId);
    await q.run(
      `INSERT INTO channel_overwrites (channel_id, target_type, target_id, allow, deny) VALUES ($1, 'role', $2, 0, $3)`,
      id,
      everyone!.id,
      Perm.VIEW_CHANNEL,
    );
    if (!actor.isOwner && !has(actor, Perm.ADMINISTRATOR)) {
      await q.run(
        `INSERT INTO channel_overwrites (channel_id, target_type, target_id, allow, deny) VALUES ($1, 'member', $2, $3, 0)`,
        id,
        me,
        Perm.VIEW_CHANNEL,
      );
    }
  }
  const channel = await channelOut(id);
  await rt.syncChannels(serverId);
  await audit(serverId, me, 'channel.create', { type: 'channel', id, name: channel.name }, [
    { key: 'type', new: body.type },
    ...(body.private ? [{ key: 'private', new: true }] : []),
  ]);
  res.status(201).json(channel);
});

/** Duplica um canal de texto ou de voz: mesma categoria, configurações e permissões; fica logo abaixo do original. */
serversRouter.post('/channels/:id/duplicate', async (req, res) => {
  const me = currentUserId(req);
  const source = await requireChannelManager(param(req, 'id'), me);
  if (source.type !== 'text' && source.type !== 'voice') throw new HttpError(400, 'Só dá para duplicar canais de texto e de voz.');
  const serverId = source.server_id;
  const count = await q.one<{ n: number }>('SELECT COUNT(*)::int AS n FROM channels WHERE server_id = $1', serverId);
  if ((count?.n ?? 0) >= 100) throw new HttpError(400, 'Limite de 100 canais por servidor');

  const suffix = source.type === 'text' ? '-copia' : ' (cópia)';
  const name = normalizeChannelName(source.name.slice(0, 40 - suffix.length) + suffix, source.type);
  const id = randomUUID();
  // Abre espaço logo abaixo do original.
  await q.run('UPDATE channels SET position = position + 1 WHERE server_id = $1 AND position > $2', serverId, source.position);
  await q.run(
    `INSERT INTO channels (id, server_id, name, type, position, parent_id, topic, slowmode, user_limit, bitrate, created_at)
     SELECT $2, server_id, $3, type, position + 1, parent_id, topic, slowmode, user_limit, bitrate, $4 FROM channels WHERE id = $1`,
    source.id,
    id,
    name,
    Date.now(),
  );
  await q.run(
    `INSERT INTO channel_overwrites (channel_id, target_type, target_id, allow, deny)
     SELECT $2, target_type, target_id, allow, deny FROM channel_overwrites WHERE channel_id = $1`,
    source.id,
    id,
  );
  const channel = await channelOut(id);
  await rt.syncChannels(serverId);
  await audit(serverId, me, 'channel.create', { type: 'channel', id, name: channel.name }, [
    { key: 'type', new: source.type },
    { key: 'duplicatedFrom', new: source.name },
  ]);
  res.status(201).json(channel);
});

/** MD4: intervalos aceitos no modo lento, em segundos (0 = desligado; 5 s a 6 h). */
/** S6: qualidades de áudio aceitas (bits/s) e tempos para ir ao canal de ausentes (s). */
export const BITRATES = [8000, 16000, 32000, 64000, 96000, 128000];
export const AFK_TIMEOUTS = [60, 300, 900, 1800, 3600];

export const SLOWMODE_STEPS = [0, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 21600];

serversRouter.patch('/channels/:id', async (req, res) => {
  const channel = await requireChannelManager(param(req, 'id'), currentUserId(req));
  const body = parse(
    z.object({
      name: channelSchema.shape.name.optional(),
      topic: z.string().trim().max(1024, 'O tópico pode ter no máximo 1024 caracteres').nullable().optional(),
      parentId: z.string().max(64).nullable().optional(),
      userLimit: z.number().int().min(0).max(99).optional(),
      bitrate: z
        .number()
        .int()
        .refine((n) => BITRATES.includes(n), 'Qualidade de áudio inválida.')
        .optional(),
      slowmode: z
        .number()
        .int()
        .refine((n) => SLOWMODE_STEPS.includes(n), 'Intervalo de modo lento inválido.')
        .optional(),
    }),
    req.body,
  );
  if (body.userLimit !== undefined || body.bitrate !== undefined) {
    if (channel.type !== 'voice') throw new HttpError(400, 'Só canais de voz têm limite de pessoas e qualidade de áudio.');
    await q.run(
      'UPDATE channels SET user_limit = $2, bitrate = $3 WHERE id = $1',
      channel.id,
      body.userLimit ?? channel.user_limit ?? 0,
      body.bitrate ?? channel.bitrate ?? 64000,
    );
  }
  if (body.slowmode !== undefined) {
    if (channel.type !== 'text') throw new HttpError(400, 'Só canais de texto têm modo lento.');
    await q.run('UPDATE channels SET slowmode = $2 WHERE id = $1', channel.id, body.slowmode);
  }
  if (body.parentId !== undefined) {
    const parentId = await resolveParent(channel.server_id, channel.type, body.parentId);
    await q.run('UPDATE channels SET parent_id = $2 WHERE id = $1', channel.id, parentId);
  }
  if (body.name !== undefined) {
    await q.run('UPDATE channels SET name = $2 WHERE id = $1', channel.id, normalizeChannelName(body.name, channel.type));
  }
  if (body.topic !== undefined) {
    if (channel.type !== 'text') throw new HttpError(400, 'Só canais de texto têm tópico.');
    await q.run('UPDATE channels SET topic = $2 WHERE id = $1', channel.id, body.topic || null);
  }
  const updated = await channelOut(channel.id);
  // Mudar de categoria pode mudar quem vê o canal.
  await rt.syncChannels(channel.server_id);
  const changes = diff(
    { name: channel.name, topic: channel.topic, parentId: channel.parent_id, slowmode: channel.slowmode ?? 0, userLimit: channel.type === 'voice' ? (channel.user_limit ?? 0) : undefined, bitrate: channel.type === 'voice' ? (channel.bitrate ?? 64000) : undefined },
    { name: updated.name, topic: updated.topic, parentId: updated.parentId, slowmode: updated.slowmode, userLimit: updated.userLimit, bitrate: updated.bitrate },
  );
  for (const c of changes) {
    if (c.key !== 'parentId') continue;
    const names = await q.all<{ id: string; name: string }>(
      'SELECT id, name FROM channels WHERE id = ANY($1)',
      [c.old, c.new].filter((x): x is string => typeof x === 'string'),
    );
    c.key = 'parent';
    c.old = names.find((x) => x.id === c.old)?.name ?? null;
    c.new = names.find((x) => x.id === c.new)?.name ?? null;
  }
  if (changes.length) {
    await audit(channel.server_id, currentUserId(req), 'channel.update', { type: 'channel', id: channel.id, name: updated.name }, changes);
  }
  res.json(updated);
});

serversRouter.delete('/channels/:id', async (req, res) => {
  const channel = await requireChannelManager(param(req, 'id'), currentUserId(req));
  rt.kickVoiceChannel(channel.id, 'O canal de voz foi excluído.');
  // Excluir uma categoria não exclui os canais: eles ficam sem categoria (ON DELETE SET NULL).
  // Os sons só deste canal vão junto: apagar o áudio (media) apaga o som (ON DELETE CASCADE).
  const hadSounds = await tx(async (t) => {
    const n = await t.run('DELETE FROM media WHERE id IN (SELECT id FROM sounds WHERE channel_id = $1)', channel.id);
    await t.run('DELETE FROM channels WHERE id = $1', channel.id);
    return n > 0;
  });
  await audit(channel.server_id, currentUserId(req), 'channel.delete', { type: 'channel', id: channel.id, name: channel.name }, [
    { key: 'type', old: channel.type },
  ]);
  rt.emitToServer(channel.server_id, 'channel:delete', { id: channel.id, serverId: channel.server_id });
  if (hadSounds) await broadcastSounds(channel.server_id);
  await rt.syncChannels(channel.server_id);
  res.status(204).end();
});

// --- Exceções de permissão por canal ---------------------------------------

const overwriteTarget = z.enum(['role', 'member']);

/**
 * Editar exceções pede "Gerenciar canais" no canal e "Gerenciar cargos" no servidor.
 * Ninguém libera ou nega o que não tem; cargo só abaixo do próprio cargo mais alto.
 */
async function requireOverwriteEditor(req: Parameters<Parameters<typeof serversRouter.put>[1]>[0]) {
  const me = currentUserId(req);
  const channel = await requireChannelManager(param(req, 'id'), me);
  const actor = await requirePerm(channel.server_id, me, Perm.MANAGE_ROLES, 'gerenciar permissões');
  const targetType = parse(overwriteTarget, param(req, 'type'));
  const targetId = param(req, 'targetId');
  if (targetType === 'role') {
    const role = await q.one<{ position: number; is_default: boolean }>(
      'SELECT position, is_default FROM roles WHERE id = $1 AND server_id = $2',
      targetId,
      channel.server_id,
    );
    if (!role) throw new HttpError(404, 'Cargo não encontrado');
    if (!role.is_default && !actor.isOwner && role.position >= actor.top) {
      throw new HttpError(403, 'Você só pode mexer em cargos abaixo do seu cargo mais alto.');
    }
  } else if (!(await q.one('SELECT 1 FROM members WHERE server_id = $1 AND user_id = $2', channel.server_id, targetId))) {
    throw new HttpError(404, 'Membro não encontrado');
  }
  const inChannel = (await getChannelAccess(channel.server_id, channel.id, me))!;
  return { channel, actor: inChannel, targetType, targetId, me };
}

serversRouter.put('/channels/:id/permissions/:type/:targetId', async (req, res) => {
  const { channel, actor, targetType, targetId, me } = await requireOverwriteEditor(req);
  const mask = z
    .number()
    .int()
    .min(0)
    .refine((n) => (n & ~CHANNEL_PERMISSIONS) === 0, 'Permissão que não vale por canal');
  const body = parse(z.object({ allow: mask, deny: mask }), req.body);
  if (body.allow & body.deny) throw new HttpError(400, 'Uma permissão não pode estar liberada e negada ao mesmo tempo.');
  const previous = await q.one<{ allow: number; deny: number }>(
    'SELECT allow, deny FROM channel_overwrites WHERE channel_id = $1 AND target_type = $2 AND target_id = $3',
    channel.id,
    targetType,
    targetId,
  );
  const changed = (body.allow ^ (previous?.allow ?? 0)) | (body.deny ^ (previous?.deny ?? 0));
  if (!actor.isOwner && changed & ~actor.perms) {
    throw new HttpError(403, 'Você não pode liberar nem negar permissões que você mesmo não tem neste canal.');
  }
  if (body.allow === 0 && body.deny === 0) {
    await q.run(
      'DELETE FROM channel_overwrites WHERE channel_id = $1 AND target_type = $2 AND target_id = $3',
      channel.id,
      targetType,
      targetId,
    );
  } else {
    await q.run(
      `INSERT INTO channel_overwrites (channel_id, target_type, target_id, allow, deny) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (channel_id, target_type, target_id) DO UPDATE SET allow = EXCLUDED.allow, deny = EXCLUDED.deny`,
      channel.id,
      targetType,
      targetId,
      body.allow,
      body.deny,
    );
  }
  if (changed) await auditOverwrite(channel, me, targetType, targetId, previous ?? null, body);
  await rt.enforceVoicePermissions(channel.server_id);
  res.json(await channelOut(channel.id));
});

serversRouter.delete('/channels/:id/permissions/:type/:targetId', async (req, res) => {
  const { channel, actor, targetType, targetId, me } = await requireOverwriteEditor(req);
  const previous = await q.one<{ allow: number; deny: number }>(
    'SELECT allow, deny FROM channel_overwrites WHERE channel_id = $1 AND target_type = $2 AND target_id = $3',
    channel.id,
    targetType,
    targetId,
  );
  if (previous && !actor.isOwner && (previous.allow | previous.deny) & ~actor.perms) {
    throw new HttpError(403, 'Você não pode remover exceções com permissões que você mesmo não tem neste canal.');
  }
  await q.run(
    'DELETE FROM channel_overwrites WHERE channel_id = $1 AND target_type = $2 AND target_id = $3',
    channel.id,
    targetType,
    targetId,
  );
  if (previous) await auditOverwrite(channel, me, targetType, targetId, previous, null);
  await rt.enforceVoicePermissions(channel.server_id);
  res.json(await channelOut(channel.id));
});

/** Exceção de canal no registro: para quem (cargo ou pessoa) e o que liberou/negou. */
async function auditOverwrite(
  channel: ServerChannelRow,
  me: string,
  targetType: 'role' | 'member',
  targetId: string,
  before: { allow: number; deny: number } | null,
  after: { allow: number; deny: number } | null,
) {
  const who =
    targetType === 'role'
      ? { type: 'role', id: targetId, name: (await q.one<{ name: string }>('SELECT name FROM roles WHERE id = $1', targetId))?.name ?? null }
      : await memberTarget(channel.server_id, targetId);
  await audit(channel.server_id, me, 'channel.permissions', { type: 'channel', id: channel.id, name: channel.name }, [
    { key: 'target', new: who },
    { key: 'allow', old: before?.allow ?? 0, new: after?.allow ?? 0 },
    { key: 'deny', old: before?.deny ?? 0, new: after?.deny ?? 0 },
  ]);
}
