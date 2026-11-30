import { randomBytes, randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { q, tx } from '../db.js';
import { currentUserId, HttpError, parse } from '../http.js';
import * as rt from '../realtime.js';
import {
  getChannel,
  getServer,
  getUser,
  isMember,
  toChannel,
  toPublicUser,
  toServer,
  type ChannelRow,
  type ChannelType,
  type ServerRow,
  type UserRow,
} from '../repo.js';

export const serversRouter = Router();

const INVITE_ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newInviteCode(): string {
  let code = '';
  for (const byte of randomBytes(8)) code += INVITE_ALPHABET[byte % INVITE_ALPHABET.length];
  return code;
}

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
  type: z.enum(['text', 'voice'], 'Tipo de canal inválido'),
});

function normalizeChannelName(name: string, type: ChannelType): string {
  if (type === 'voice') return name;
  const slug = name
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}_-]/gu, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return slug || 'canal';
}

function requireServer(serverId: string, userId: string, opts: { owner?: boolean } = {}): ServerRow {
  const server = getServer(serverId);
  if (!server || !isMember(serverId, userId)) throw new HttpError(404, 'Servidor não encontrado');
  if (opts.owner && server.owner_id !== userId) {
    throw new HttpError(403, 'Apenas o dono do servidor pode fazer isso');
  }
  return server;
}

function requireOwnedChannel(channelId: string, userId: string): ChannelRow {
  const channel = getChannel(channelId);
  if (!channel || !isMember(channel.server_id, userId)) throw new HttpError(404, 'Canal não encontrado');
  requireServer(channel.server_id, userId, { owner: true });
  return channel;
}

function listMembers(serverId: string) {
  return q
    .all<UserRow & { joined_at: number }>(
      `SELECT u.id, u.username, u.display_name, u.avatar_color, m.joined_at
         FROM members m JOIN users u ON u.id = m.user_id
        WHERE m.server_id = ?
        ORDER BY u.display_name COLLATE NOCASE`,
      serverId,
    )
    .map((row) => ({ ...toPublicUser(row), joinedAt: row.joined_at, online: rt.isOnline(row.id) }));
}

// --- Servidores -------------------------------------------------------------

serversRouter.get('/servers', (req, res) => {
  const rows = q.all<ServerRow>(
    `SELECT s.* FROM servers s JOIN members m ON m.server_id = s.id
      WHERE m.user_id = ? ORDER BY m.joined_at`,
    currentUserId(req),
  );
  res.json(rows.map(toServer));
});

serversRouter.post('/servers', (req, res) => {
  const { name } = parse(z.object({ name: serverName }), req.body);
  const me = currentUserId(req);
  const id = randomUUID();
  const now = Date.now();

  tx(() => {
    q.run(
      'INSERT INTO servers (id, name, owner_id, invite_code, created_at) VALUES (?, ?, ?, ?, ?)',
      id,
      name,
      me,
      newInviteCode(),
      now,
    );
    q.run('INSERT INTO members (server_id, user_id, joined_at) VALUES (?, ?, ?)', id, me, now);
    const defaults: [string, ChannelType][] = [
      ['geral', 'text'],
      ['avisos', 'text'],
      ['Geral', 'voice'],
      ['Transmissões', 'voice'],
    ];
    defaults.forEach(([channelName, type], position) => {
      q.run(
        'INSERT INTO channels (id, server_id, name, type, position, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        randomUUID(),
        id,
        channelName,
        type,
        position,
        now,
      );
    });
  });

  rt.addUserToServerRoom(me, id);
  const server = toServer(getServer(id)!);
  rt.emitToUser(me, 'server:added', server);
  res.status(201).json(server);
});

serversRouter.post('/servers/join', (req, res) => {
  const { inviteCode } = parse(
    z.object({ inviteCode: z.string('Informe o convite').trim().min(1, 'Informe o convite').max(200) }),
    req.body,
  );
  // Aceita o código puro ou um link com ?convite=CODIGO
  const match = inviteCode.match(/convite=([A-Za-z0-9]+)/);
  const code = (match?.[1] ?? inviteCode.split('/').pop() ?? '').trim();
  const server = q.get<ServerRow>('SELECT * FROM servers WHERE invite_code = ?', code);
  if (!server) throw new HttpError(404, 'Convite inválido ou expirado');

  const me = currentUserId(req);
  if (!isMember(server.id, me)) {
    const now = Date.now();
    q.run('INSERT INTO members (server_id, user_id, joined_at) VALUES (?, ?, ?)', server.id, me, now);
    rt.addUserToServerRoom(me, server.id);
    rt.emitToServer(server.id, 'member:join', {
      serverId: server.id,
      member: { ...toPublicUser(getUser(me)!), joinedAt: now, online: rt.isOnline(me) },
    });
    rt.emitToUser(me, 'server:added', toServer(server));
  }
  res.json(toServer(server));
});

serversRouter.get('/servers/:id', (req, res) => {
  const server = requireServer(req.params.id, currentUserId(req));
  const channels = q
    .all<ChannelRow>('SELECT * FROM channels WHERE server_id = ? ORDER BY position, created_at', server.id)
    .map(toChannel);
  res.json({
    server: toServer(server),
    channels,
    members: listMembers(server.id),
    voice: rt.voiceStates(server.id),
  });
});

serversRouter.patch('/servers/:id', (req, res) => {
  const server = requireServer(req.params.id, currentUserId(req), { owner: true });
  const { name } = parse(z.object({ name: serverName }), req.body);
  q.run('UPDATE servers SET name = ? WHERE id = ?', name, server.id);
  const updated = toServer(getServer(server.id)!);
  rt.emitToServer(server.id, 'server:update', updated);
  res.json(updated);
});

serversRouter.post('/servers/:id/invite', (req, res) => {
  const server = requireServer(req.params.id, currentUserId(req), { owner: true });
  q.run('UPDATE servers SET invite_code = ? WHERE id = ?', newInviteCode(), server.id);
  const updated = toServer(getServer(server.id)!);
  rt.emitToServer(server.id, 'server:update', updated);
  res.json(updated);
});

serversRouter.delete('/servers/:id', (req, res) => {
  const server = requireServer(req.params.id, currentUserId(req), { owner: true });
  rt.kickVoiceServer(server.id, 'O servidor foi excluído.');
  q.run('DELETE FROM servers WHERE id = ?', server.id);
  rt.emitToServer(server.id, 'server:delete', { id: server.id });
  rt.closeServerRoom(server.id);
  res.status(204).end();
});

serversRouter.post('/servers/:id/leave', (req, res) => {
  const me = currentUserId(req);
  const server = requireServer(req.params.id, me);
  if (server.owner_id === me) {
    throw new HttpError(400, 'O dono não pode sair do próprio servidor. Exclua o servidor se quiser encerrá-lo.');
  }
  q.run('DELETE FROM members WHERE server_id = ? AND user_id = ?', server.id, me);
  rt.kickVoiceUser(server.id, me, 'Você saiu do servidor.');
  rt.emitToServer(server.id, 'member:leave', { serverId: server.id, userId: me });
  rt.removeUserFromServerRoom(me, server.id);
  res.status(204).end();
});

// --- Canais -----------------------------------------------------------------

serversRouter.post('/servers/:id/channels', (req, res) => {
  const server = requireServer(req.params.id, currentUserId(req), { owner: true });
  const body = parse(channelSchema, req.body);
  const count = q.get<{ n: number }>('SELECT COUNT(*) AS n FROM channels WHERE server_id = ?', server.id)?.n ?? 0;
  if (count >= 100) throw new HttpError(400, 'Limite de 100 canais por servidor');

  const position =
    (q.get<{ p: number | null }>('SELECT MAX(position) AS p FROM channels WHERE server_id = ?', server.id)?.p ?? -1) +
    1;
  const id = randomUUID();
  q.run(
    'INSERT INTO channels (id, server_id, name, type, position, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    id,
    server.id,
    normalizeChannelName(body.name, body.type),
    body.type,
    position,
    Date.now(),
  );
  const channel = toChannel(getChannel(id)!);
  rt.emitToServer(server.id, 'channel:create', channel);
  res.status(201).json(channel);
});

serversRouter.patch('/channels/:id', (req, res) => {
  const channel = requireOwnedChannel(req.params.id, currentUserId(req));
  const { name } = parse(channelSchema.pick({ name: true }), req.body);
  q.run('UPDATE channels SET name = ? WHERE id = ?', normalizeChannelName(name, channel.type), channel.id);
  const updated = toChannel(getChannel(channel.id)!);
  rt.emitToServer(channel.server_id, 'channel:update', updated);
  res.json(updated);
});

serversRouter.delete('/channels/:id', (req, res) => {
  const channel = requireOwnedChannel(req.params.id, currentUserId(req));
  rt.kickVoiceChannel(channel.id, 'O canal de voz foi excluído.');
  q.run('DELETE FROM channels WHERE id = ?', channel.id);
  rt.emitToServer(channel.server_id, 'channel:delete', { id: channel.id, serverId: channel.server_id });
  res.status(204).end();
});
