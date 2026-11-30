import { q } from './db.js';

export type ChannelType = 'text' | 'voice';

export interface UserRow {
  id: string;
  username: string;
  display_name: string;
  password_hash: string;
  avatar_color: string;
  created_at: number;
}

export interface ServerRow {
  id: string;
  name: string;
  owner_id: string;
  invite_code: string;
  created_at: number;
}

export interface ChannelRow {
  id: string;
  server_id: string;
  name: string;
  type: ChannelType;
  position: number;
  created_at: number;
}

interface MessageRow {
  id: number;
  channel_id: string;
  server_id: string;
  author_id: string;
  content: string;
  created_at: number;
  edited_at: number | null;
  username: string;
  display_name: string;
  avatar_color: string;
}

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  avatarColor: string;
}

export const toPublicUser = (u: Pick<UserRow, 'id' | 'username' | 'display_name' | 'avatar_color'>): PublicUser => ({
  id: u.id,
  username: u.username,
  displayName: u.display_name,
  avatarColor: u.avatar_color,
});

export const toServer = (s: ServerRow) => ({
  id: s.id,
  name: s.name,
  ownerId: s.owner_id,
  inviteCode: s.invite_code,
  createdAt: s.created_at,
});

export const toChannel = (c: ChannelRow) => ({
  id: c.id,
  serverId: c.server_id,
  name: c.name,
  type: c.type,
  position: c.position,
});

const toMessage = (m: MessageRow) => ({
  id: m.id,
  channelId: m.channel_id,
  serverId: m.server_id,
  content: m.content,
  createdAt: m.created_at,
  editedAt: m.edited_at,
  author: {
    id: m.author_id,
    username: m.username,
    displayName: m.display_name,
    avatarColor: m.avatar_color,
  },
});

export const getUser = (id: string) => q.get<UserRow>('SELECT * FROM users WHERE id = ?', id);
export const getServer = (id: string) => q.get<ServerRow>('SELECT * FROM servers WHERE id = ?', id);
export const getChannel = (id: string) => q.get<ChannelRow>('SELECT * FROM channels WHERE id = ?', id);

export const isMember = (serverId: string, userId: string) =>
  !!q.get('SELECT 1 AS ok FROM members WHERE server_id = ? AND user_id = ?', serverId, userId);

export const serverIdsForUser = (userId: string) =>
  q.all<{ server_id: string }>('SELECT server_id FROM members WHERE user_id = ?', userId).map((r) => r.server_id);

const MESSAGE_SELECT = `
  SELECT m.id, m.channel_id, c.server_id, m.author_id, m.content, m.created_at, m.edited_at,
         u.username, u.display_name, u.avatar_color
    FROM messages m
    JOIN users u ON u.id = m.author_id
    JOIN channels c ON c.id = m.channel_id`;

export function getMessage(id: number) {
  const row = q.get<MessageRow>(`${MESSAGE_SELECT} WHERE m.id = ?`, id);
  return row ? toMessage(row) : undefined;
}

/** Mensagens em ordem decrescente de id (mais novas primeiro). */
export function listMessages(channelId: string, before: number | null, limit: number) {
  const rows =
    before === null
      ? q.all<MessageRow>(`${MESSAGE_SELECT} WHERE m.channel_id = ? ORDER BY m.id DESC LIMIT ?`, channelId, limit)
      : q.all<MessageRow>(
          `${MESSAGE_SELECT} WHERE m.channel_id = ? AND m.id < ? ORDER BY m.id DESC LIMIT ?`,
          channelId,
          before,
          limit,
        );
  return rows.map(toMessage);
}
