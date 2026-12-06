import { Router } from 'express';
import { z } from 'zod';
import { newId, q, tx } from '../db.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import { removeMember } from '../membership.js';
import { ALL_PERMISSIONS } from '../perm-flags.js';
import {
  getAccess,
  has,
  outranks,
  Perm,
  requireGrantable,
  requireMember,
  requirePerm,
  requireRoleBelow,
} from '../permissions.js';
import { getChannelAccess } from '../channel-perms.js';
import * as rt from '../realtime.js';
import { audit, diff, memberTarget } from '../audit.js';
import { purgeMessages } from './messages.js';
import { MAX_VOICE_PARTICIPANTS } from '../config.js';
import { getChannel, getRole, listRoleRows, listRoles, memberRoleIds, toPublicUser, toRole, type RoleRow, type UserRow } from '../repo.js';

export const rolesRouter = Router();

const roleSchema = z.object({
  name: z
    .string('Nome inválido')
    .trim()
    .min(1, 'Informe o nome do cargo')
    .max(32, 'O nome do cargo pode ter no máximo 32 caracteres')
    .optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Cor inválida')
    .nullable()
    .optional(),
  permissions: z.number().int().min(0).max(ALL_PERMISSIONS, 'Permissões inválidas').optional(),
  hoist: z.boolean().optional(),
  /** qualquer pessoa pode mencionar o cargo com @ */
  mentionable: z.boolean().optional(),
});

async function broadcastRoles(serverId: string) {
  rt.emitToServer(serverId, 'roles:update', { serverId, roles: await listRoles(serverId) });
  await rt.enforceVoicePermissions(serverId);
}

async function requireRole(roleId: string): Promise<RoleRow> {
  const role = await getRole(roleId);
  if (!role) throw new HttpError(404, 'Cargo não encontrado');
  return role;
}

// --- Cargos -----------------------------------------------------------------

rolesRouter.post('/servers/:id/roles', async (req, res) => {
  const serverId = param(req, 'id');
  const actor = await requirePerm(serverId, currentUserId(req), Perm.MANAGE_ROLES, 'gerenciar cargos');
  const body = parse(roleSchema, req.body);
  const permissions = body.permissions ?? 0;
  requireGrantable(actor, permissions, 0);

  const count = await q.one<{ n: number }>('SELECT COUNT(*)::int AS n FROM roles WHERE server_id = $1', serverId);
  if ((count?.n ?? 0) >= 100) throw new HttpError(400, 'Limite de 100 cargos por servidor');

  // Cargo novo entra logo acima do @everyone (o mais baixo da lista).
  const id = newId();
  await tx(async (t) => {
    await t.run('UPDATE roles SET position = position + 1 WHERE server_id = $1 AND NOT is_default', serverId);
    await t.run(
      `INSERT INTO roles (id, server_id, name, color, position, permissions, hoist, mentionable, is_default, created_at)
       VALUES ($1, $2, $3, $4, 1, $5, $6, $7, FALSE, $8)`,
      id,
      serverId,
      body.name ?? 'novo cargo',
      body.color ?? null,
      permissions,
      body.hoist ?? false,
      body.mentionable ?? false,
      Date.now(),
    );
  });
  await broadcastRoles(serverId);
  const created = toRole((await getRole(id))!);
  await audit(serverId, currentUserId(req), 'role.create', { type: 'role', id, name: created.name }, diff({}, {
    name: created.name, color: created.color, permissions: created.permissions, hoist: created.hoist, mentionable: created.mentionable,
  }));
  res.status(201).json(created);
});

rolesRouter.patch('/roles/:id', async (req, res) => {
  const role = await requireRole(param(req, 'id'));
  const actor = await requirePerm(role.server_id, currentUserId(req), Perm.MANAGE_ROLES, 'gerenciar cargos');
  requireRoleBelow(actor, role);
  const body = parse(roleSchema, req.body);
  if (role.is_default && body.name !== undefined && body.name !== role.name) {
    throw new HttpError(400, 'O cargo @everyone não pode ser renomeado.');
  }
  if (body.permissions !== undefined) requireGrantable(actor, body.permissions, role.permissions);

  await q.run(
    'UPDATE roles SET name = $2, color = $3, permissions = $4, hoist = $5, mentionable = $6 WHERE id = $1',
    role.id,
    role.is_default ? role.name : (body.name ?? role.name),
    body.color === undefined ? role.color : body.color,
    body.permissions ?? role.permissions,
    body.hoist ?? role.hoist,
    role.is_default ? false : (body.mentionable ?? role.mentionable),
  );
  await broadcastRoles(role.server_id);
  const updated = toRole((await getRole(role.id))!);
  const changes = diff(
    { name: role.name, color: role.color, permissions: role.permissions, hoist: role.hoist, mentionable: role.mentionable },
    { name: updated.name, color: updated.color, permissions: updated.permissions, hoist: updated.hoist, mentionable: updated.mentionable },
  );
  if (changes.length) await audit(role.server_id, currentUserId(req), 'role.update', { type: 'role', id: role.id, name: updated.name }, changes);
  res.json(updated);
});

rolesRouter.delete('/roles/:id', async (req, res) => {
  const role = await requireRole(param(req, 'id'));
  const actor = await requirePerm(role.server_id, currentUserId(req), Perm.MANAGE_ROLES, 'gerenciar cargos');
  if (role.is_default) throw new HttpError(400, 'O cargo @everyone não pode ser excluído.');
  requireRoleBelow(actor, role);
  await tx(async (t) => {
    await t.run('DELETE FROM roles WHERE id = $1', role.id);
    await t.run(`DELETE FROM channel_overwrites WHERE target_type = 'role' AND target_id = $1`, role.id);
    // Fecha o buraco na ordem.
    await t.run(
      'UPDATE roles SET position = position - 1 WHERE server_id = $1 AND position > $2',
      role.server_id,
      role.position,
    );
  });
  await broadcastRoles(role.server_id);
  await audit(role.server_id, currentUserId(req), 'role.delete', { type: 'role', id: role.id, name: role.name });
  res.status(204).end();
});

rolesRouter.post('/roles/:id/move', async (req, res) => {
  const role = await requireRole(param(req, 'id'));
  const actor = await requirePerm(role.server_id, currentUserId(req), Perm.MANAGE_ROLES, 'gerenciar cargos');
  const { direction } = parse(z.object({ direction: z.enum(['up', 'down']) }), req.body);
  if (role.is_default) throw new HttpError(400, 'O @everyone fica sempre por último.');
  requireRoleBelow(actor, role);

  const roles = await listRoleRows(role.server_id); // posição decrescente
  const index = roles.findIndex((r) => r.id === role.id);
  const neighbor = direction === 'up' ? roles[index - 1] : roles[index + 1];
  if (!neighbor || neighbor.is_default) throw new HttpError(400, 'Este cargo não pode ir mais para lá.');
  requireRoleBelow(actor, neighbor);

  await tx(async (t) => {
    await t.run('UPDATE roles SET position = $2 WHERE id = $1', role.id, neighbor.position);
    await t.run('UPDATE roles SET position = $2 WHERE id = $1', neighbor.id, role.position);
  });
  await broadcastRoles(role.server_id);
  res.json({ roles: await listRoles(role.server_id) });
});

// --- Cargos de um membro ----------------------------------------------------

rolesRouter.put('/servers/:id/members/:userId/roles', async (req, res) => {
  const serverId = param(req, 'id');
  const targetId = param(req, 'userId');
  const actor = await requirePerm(serverId, currentUserId(req), Perm.MANAGE_ROLES, 'gerenciar cargos');
  if (!(await getAccess(serverId, targetId))) throw new HttpError(404, 'Membro não encontrado');
  const { roleIds } = parse(z.object({ roleIds: z.array(z.string()).max(100) }), req.body);

  const roles = new Map((await listRoleRows(serverId)).filter((r) => !r.is_default).map((r) => [r.id, r]));
  const desired = new Set(roleIds.filter((id) => roles.has(id)));
  const current = new Set(await memberRoleIds(serverId, targetId));
  const added = [...desired].filter((id) => !current.has(id));
  const removed = [...current].filter((id) => !desired.has(id));
  for (const id of [...added, ...removed]) {
    const role = roles.get(id);
    if (role) requireRoleBelow(actor, role);
  }

  await tx(async (t) => {
    for (const id of removed) {
      await t.run('DELETE FROM member_roles WHERE server_id = $1 AND user_id = $2 AND role_id = $3', serverId, targetId, id);
    }
    for (const id of added) {
      await t.run(
        'INSERT INTO member_roles (server_id, user_id, role_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
        serverId,
        targetId,
        id,
      );
    }
  });
  const finalIds = await memberRoleIds(serverId, targetId);
  rt.emitToServer(serverId, 'member:update', { serverId, userId: targetId, roleIds: finalIds });
  if (added.length || removed.length) {
    const name = (id: string) => ({ id, name: roles.get(id)?.name ?? null });
    await audit(serverId, currentUserId(req), 'member.roles', await memberTarget(serverId, targetId), [
      ...(added.length ? [{ key: 'added', new: added.map(name) }] : []),
      ...(removed.length ? [{ key: 'removed', old: removed.map(name) }] : []),
    ]);
  }
  await rt.enforceVoicePermissions(serverId);
  res.json({ roleIds: finalIds });
});

// --- Apelidos ---------------------------------------------------------------

rolesRouter.patch('/servers/:id/members/:userId/nickname', async (req, res) => {
  const serverId = param(req, 'id');
  const targetId = param(req, 'userId');
  const me = currentUserId(req);
  const { nickname: raw } = parse(
    z.object({
      nickname: z
        .string()
        .trim()
        .max(32, 'O apelido pode ter no máximo 32 caracteres')
        .regex(/^[^\r\n\t]*$/, 'O apelido não pode ter quebras de linha')
        .nullable(),
    }),
    req.body,
  );
  const nickname = raw ? raw : null;
  const actor = await requireMember(serverId, me);
  if (targetId === me) {
    if (!has(actor, Perm.CHANGE_NICKNAME)) throw new HttpError(403, 'Você não tem permissão para mudar seu apelido.');
  } else {
    if (!has(actor, Perm.MANAGE_NICKNAMES)) throw new HttpError(403, 'Você não tem permissão para gerenciar apelidos.');
    const target = await getAccess(serverId, targetId);
    if (!target) throw new HttpError(404, 'Membro não encontrado');
    if (!outranks(actor, target)) {
      throw new HttpError(403, 'Você só pode mudar o apelido de quem está abaixo de você na hierarquia.');
    }
  }
  const before = await q.one<{ nickname: string | null }>(
    'SELECT nickname FROM members WHERE server_id = $1 AND user_id = $2',
    serverId,
    targetId,
  );
  const n = await q.run('UPDATE members SET nickname = $3 WHERE server_id = $1 AND user_id = $2', serverId, targetId, nickname);
  if (!n) throw new HttpError(404, 'Membro não encontrado');
  if ((before?.nickname ?? null) !== nickname) {
    await audit(serverId, me, 'member.nickname', await memberTarget(serverId, targetId), [
      { key: 'nickname', old: before?.nickname ?? null, new: nickname },
    ]);
  }
  rt.emitToServer(serverId, 'member:nickname', { serverId, userId: targetId, nickname });
  res.json({ nickname });
});

// --- Moderação --------------------------------------------------------------

rolesRouter.delete('/servers/:id/members/:userId', async (req, res) => {
  const serverId = param(req, 'id');
  const targetId = param(req, 'userId');
  const me = currentUserId(req);
  const actor = await requirePerm(serverId, me, Perm.KICK_MEMBERS, 'expulsar membros');
  if (targetId === me) throw new HttpError(400, 'Para sair, use "Sair do servidor".');
  const target = await getAccess(serverId, targetId);
  if (!target) throw new HttpError(404, 'Membro não encontrado');
  if (!outranks(actor, target)) throw new HttpError(403, 'Você só pode expulsar quem está abaixo de você na hierarquia.');
  const who = await memberTarget(serverId, targetId);
  await removeMember(serverId, targetId, 'kick');
  await audit(serverId, me, 'member.kick', who);
  res.status(204).end();
});

rolesRouter.post('/servers/:id/bans', async (req, res) => {
  const serverId = param(req, 'id');
  const me = currentUserId(req);
  const actor = await requirePerm(serverId, me, Perm.BAN_MEMBERS, 'banir membros');
  const { userId: targetId, reason, deleteHours = 0 } = parse(
    z.object({
      userId: z.string().min(1),
      reason: z.string().trim().max(200, 'Motivo longo demais (máx. 200)').optional(),
      // MD5: apagar as mensagens da pessoa neste servidor das últimas N horas (0 = nenhuma; até 7 dias).
      deleteHours: z.number().int().min(0).max(168).optional(),
    }),
    req.body,
  );
  if (targetId === me) throw new HttpError(400, 'Você não pode banir a si mesmo.');
  const target = await getAccess(serverId, targetId);
  if (!target) throw new HttpError(404, 'Membro não encontrado');
  if (!outranks(actor, target)) throw new HttpError(403, 'Você só pode banir quem está abaixo de você na hierarquia.');

  await q.run(
    `INSERT INTO bans (server_id, user_id, reason, banned_by, created_at) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (server_id, user_id) DO UPDATE SET reason = EXCLUDED.reason, banned_by = EXCLUDED.banned_by`,
    serverId,
    targetId,
    reason || null,
    me,
    Date.now(),
  );
  const who = await memberTarget(serverId, targetId);
  await removeMember(serverId, targetId, 'ban');
  let deleted = 0;
  if (deleteHours > 0) {
    const rows = await q.all<{ id: string }>(
      `SELECT m.id FROM messages m JOIN channels c ON c.id = m.channel_id
        WHERE c.server_id = $1 AND m.author_id = $2 AND m.created_at >= $3`,
      serverId,
      targetId,
      Date.now() - deleteHours * 3600_000,
    );
    deleted = await purgeMessages(serverId, rows.map((r) => Number(r.id)));
  }
  await audit(serverId, me, 'member.ban', who, deleteHours > 0 ? [{ key: 'deleteHours', new: deleteHours }, { key: 'deleted', new: deleted }] : [], reason);
  res.status(204).end();
});

rolesRouter.get('/servers/:id/bans', async (req, res) => {
  const serverId = param(req, 'id');
  await requirePerm(serverId, currentUserId(req), Perm.BAN_MEMBERS, 'ver os banimentos');
  const rows = await q.all<UserRow & { reason: string | null; banned_at: number }>(
    `SELECT u.*, b.reason, b.created_at AS banned_at
       FROM bans b JOIN users u ON u.id = b.user_id
      WHERE b.server_id = $1 ORDER BY b.created_at DESC`,
    serverId,
  );
  res.json(rows.map((r) => ({ user: toPublicUser(r), reason: r.reason, createdAt: r.banned_at })));
});

rolesRouter.delete('/servers/:id/bans/:userId', async (req, res) => {
  const serverId = param(req, 'id');
  const me = currentUserId(req);
  const targetId = param(req, 'userId');
  await requirePerm(serverId, me, Perm.BAN_MEMBERS, 'remover banimentos');
  const n = await q.run('DELETE FROM bans WHERE server_id = $1 AND user_id = $2', serverId, targetId);
  if (n) await audit(serverId, me, 'member.unban', await memberTarget(serverId, targetId));
  res.status(204).end();
});

rolesRouter.post('/servers/:id/members/:userId/disconnect', async (req, res) => {
  const serverId = param(req, 'id');
  const targetId = param(req, 'userId');
  const me = currentUserId(req);
  const actor = targetId === me ? await requireMember(serverId, me) : await requirePerm(serverId, me, Perm.MOVE_MEMBERS, 'desconectar membros da chamada');
  const target = await getAccess(serverId, targetId);
  if (!target) throw new HttpError(404, 'Membro não encontrado');
  if (targetId !== me && !outranks(actor, target)) {
    throw new HttpError(403, 'Você só pode desconectar quem está abaixo de você na hierarquia.');
  }
  rt.kickVoiceUser(serverId, targetId, 'Você foi desconectado da chamada por um moderador.');
  if (targetId !== me) await audit(serverId, me, 'member.disconnect', await memberTarget(serverId, targetId));
  res.status(204).end();
});

/**
 * Moderação de voz: silenciar/ensurdecer no servidor e mover entre canais de voz.
 * Silenciar e ensurdecer ficam guardados no membro e valem em todas as chamadas do
 * servidor até um moderador desfazer.
 */
rolesRouter.patch('/servers/:id/members/:userId/voice', async (req, res) => {
  const serverId = param(req, 'id');
  const targetId = param(req, 'userId');
  const me = currentUserId(req);
  const body = parse(
    z
      .object({
        mute: z.boolean().optional(),
        deaf: z.boolean().optional(),
        channelId: z.string().max(64).optional(),
      })
      .refine((b) => b.mute !== undefined || b.deaf !== undefined || b.channelId !== undefined, 'Nada para alterar'),
    req.body,
  );
  const actor = await requireMember(serverId, me);
  const target = await getAccess(serverId, targetId);
  if (!target) throw new HttpError(404, 'Membro não encontrado');
  if (body.mute !== undefined && !has(actor, Perm.MUTE_MEMBERS)) {
    throw new HttpError(403, 'Você não tem permissão para silenciar membros.');
  }
  if (body.deaf !== undefined && !has(actor, Perm.DEAFEN_MEMBERS)) {
    throw new HttpError(403, 'Você não tem permissão para ensurdecer membros.');
  }
  if (body.channelId !== undefined && targetId !== me && !has(actor, Perm.MOVE_MEMBERS)) {
    throw new HttpError(403, 'Você não tem permissão para mover membros.');
  }
  if (targetId !== me && !outranks(actor, target)) {
    throw new HttpError(403, 'Você só pode moderar quem está abaixo de você na hierarquia.');
  }

  const participant = rt.voiceParticipant(serverId, targetId);
  if (body.channelId !== undefined) {
    if (!participant) throw new HttpError(409, 'Esta pessoa não está numa chamada deste servidor.');
    const channel = await getChannel(body.channelId);
    if (!channel || channel.server_id !== serverId || channel.type !== 'voice') {
      throw new HttpError(404, 'Canal de voz não encontrado.');
    }
    if (channel.id !== participant.channelId) {
      const there = await getChannelAccess(serverId, channel.id, targetId);
      if (!has(there, Perm.VIEW_CHANNEL) || !has(there, Perm.CONNECT)) {
        throw new HttpError(403, 'Esta pessoa não tem permissão para entrar nesse canal de voz.');
      }
      if (rt.voiceCount(channel.id) >= MAX_VOICE_PARTICIPANTS) {
        throw new HttpError(409, `Este canal está cheio (máximo de ${MAX_VOICE_PARTICIPANTS} pessoas).`);
      }
    }
  }

  const prev = await q.one<{ voice_muted: boolean; voice_deafened: boolean }>(
    'SELECT voice_muted, voice_deafened FROM members WHERE server_id = $1 AND user_id = $2',
    serverId,
    targetId,
  );
  let state = { serverMuted: false, serverDeafened: false };
  if (body.mute !== undefined || body.deaf !== undefined) {
    const row = await q.one<{ voice_muted: boolean; voice_deafened: boolean }>(
      `UPDATE members
          SET voice_muted = COALESCE($3, voice_muted), voice_deafened = COALESCE($4, voice_deafened)
        WHERE server_id = $1 AND user_id = $2
        RETURNING voice_muted, voice_deafened`,
      serverId,
      targetId,
      body.mute ?? null,
      body.deaf ?? null,
    );
    if (!row) throw new HttpError(404, 'Membro não encontrado');
    state = { serverMuted: row.voice_muted, serverDeafened: row.voice_deafened };
    rt.applyVoiceModeration(serverId, targetId, state);
  } else {
    const row = await q.one<{ voice_muted: boolean; voice_deafened: boolean }>(
      'SELECT voice_muted, voice_deafened FROM members WHERE server_id = $1 AND user_id = $2',
      serverId,
      targetId,
    );
    state = { serverMuted: !!row?.voice_muted, serverDeafened: !!row?.voice_deafened };
  }
  const voiceChanges = diff(
    { mute: !!prev?.voice_muted, deaf: !!prev?.voice_deafened, channel: participant?.channelId ?? null },
    { mute: body.mute, deaf: body.deaf, channel: body.channelId },
  );
  if (body.channelId !== undefined && participant && body.channelId !== participant.channelId) {
    rt.moveVoiceUser(participant, body.channelId, targetId === me);
  }
  if (voiceChanges.length && targetId !== me) {
    for (const c of voiceChanges) {
      if (c.key !== 'channel') continue;
      const names = await q.all<{ id: string; name: string }>('SELECT id, name FROM channels WHERE id = ANY($1)', [c.old, c.new].filter((x): x is string => typeof x === "string"));
      c.old = names.find((x) => x.id === c.old) ?? c.old;
      c.new = names.find((x) => x.id === c.new) ?? c.new;
    }
    await audit(serverId, me, 'member.voice', await memberTarget(serverId, targetId), voiceChanges);
  }
  res.json(state);
});

/** Castigo temporário: a pessoa só vê e lê até o prazo acabar (no máximo 28 dias). */
const MAX_TIMEOUT_MS = 28 * 24 * 60 * 60 * 1000;

rolesRouter.patch('/servers/:id/members/:userId/timeout', async (req, res) => {
  const serverId = param(req, 'id');
  const targetId = param(req, 'userId');
  const me = currentUserId(req);
  const { until } = parse(z.object({ until: z.number().int().positive().nullable() }), req.body);
  const actor = await requirePerm(serverId, me, Perm.MODERATE_MEMBERS, 'pôr membros de castigo');
  if (targetId === me) throw new HttpError(400, 'Você não pode pôr a si mesmo de castigo.');
  const target = await getAccess(serverId, targetId);
  if (!target) throw new HttpError(404, 'Membro não encontrado');
  if (!outranks(actor, target)) throw new HttpError(403, 'Você só pode pôr de castigo quem está abaixo de você na hierarquia.');
  if (until !== null) {
    if (has(target, Perm.ADMINISTRATOR)) throw new HttpError(400, 'Administradores não podem ficar de castigo.');
    if (until <= Date.now()) throw new HttpError(400, 'O fim do castigo precisa ser no futuro.');
    if (until > Date.now() + MAX_TIMEOUT_MS) throw new HttpError(400, 'O castigo pode durar no máximo 28 dias.');
  }
  const prevTimeout = await q.one<{ timeout_until: string | null }>(
    'SELECT timeout_until FROM members WHERE server_id = $1 AND user_id = $2',
    serverId,
    targetId,
  );
  await q.run('UPDATE members SET timeout_until = $3 WHERE server_id = $1 AND user_id = $2', serverId, targetId, until);
  const was = prevTimeout?.timeout_until && Number(prevTimeout.timeout_until) > Date.now() ? Number(prevTimeout.timeout_until) : null;
  if (was !== until) {
    await audit(serverId, me, 'member.timeout', await memberTarget(serverId, targetId), [{ key: 'until', old: was, new: until }]);
  }
  rt.emitToServer(serverId, 'member:timeout', { serverId, userId: targetId, timeoutUntil: until });
  // Sai da chamada e perde microfone/vídeo na hora.
  await rt.enforceVoicePermissions(serverId);
  res.json({ timeoutUntil: until });
});
