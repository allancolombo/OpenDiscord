import { toAttachment } from './attachments.js';
import { isBot, isOfficial } from './bots.js';
import type { MessageCard } from './messageCard.js';
import type { Overwrite } from './channel-perms.js';
import { q } from './db.js';

export type ChannelType = 'text' | 'voice' | 'category' | 'dm';

/** Canais onde se escreve: texto de servidor e conversa privada. */
/** V6: canais de voz também têm conversa de texto. */
export const isMessageChannel = (type: ChannelType) => type === 'text' || type === 'voice' || type === 'dm';

export interface UserRow {
  id: string;
  /** A5 */
  disabled_at?: string | null;
  deleted_at?: string | null;
  username: string;
  display_name: string;
  password_hash: string;
  avatar_color: string;
  avatar_id: string | null;
  created_at: number;
  /** status escolhido (U1); o que os outros veem sai de realtime.presenceOf */
  status: 'online' | 'idle' | 'dnd' | 'invisible';
  /** tokens sem sessão emitidos antes disto não valem mais (A2) */
  sessions_reset_at: string;
  email: string | null;
  email_verified: boolean;
  bio: string;
  pronouns: string;
  banner_color: string | null;
  banner_id: string | null;
  cs_text: string | null;
  cs_emoji: string | null;
  cs_expires: string | null;
  /** U9: personalização do perfil (validada por profileStyle.styleOf) */
  profile_style?: unknown;
  /** foto do tema do perfil (Turbo) */
  profile_bg_id?: string | null;
  /** jogo favorito (validado por profileFavorites.favoriteGameView) */
  favorite_game?: unknown;
  /** música do perfil (Turbo; validada por profileFavorites.musicOf) */
  profile_music?: unknown;
}

export interface ServerRow {
  id: string;
  name: string;
  owner_id: string;
  invite_code: string;
  icon_id: string | null;
  created_at: number;
  system_channel_id: string | null;
  system_join: boolean;
  /** S6: canal de ausentes e minutos sem falar até ir para ele */
  afk_channel_id?: string | null;
  afk_timeout?: number;
  /** duração máxima de cada som do painel de sons (ms) */
  sound_max_ms?: number;
  /** 'voice' (canais, como sempre), 'office' (escritório virtual) ou 'table' (mesa de RPG) */
  kind?: string;
}

export interface ChannelRow {
  id: string;
  /** null nas conversas privadas (tipo 'dm') */
  server_id: string | null;
  name: string;
  type: ChannelType;
  position: number;
  topic: string | null;
  parent_id: string | null;
  /** MD4: segundos entre mensagens de cada pessoa (0 = desligado) */
  slowmode?: number;
  /** S6: limite de pessoas (0 = só o geral) e qualidade do áudio */
  user_limit?: number;
  bitrate?: number;
  /** mostra as promoções de jogos no lugar das mensagens (gameDeals.ts) */
  game_deals?: boolean;
  created_at: number;
  /** grupo privado (D4) */
  dm_group?: boolean;
  dm_owner_id?: string | null;
  icon_id?: string | null;
}

export interface RoleRow {
  id: string;
  server_id: string;
  name: string;
  color: string | null;
  position: number;
  permissions: number;
  hoist: boolean;
  mentionable: boolean;
  is_default: boolean;
  created_at: number;
}

interface MessageRow {
  webhook_id: string | null;
  webhook_name: string | null;
  webhook_avatar_url: string | null;
  r_webhook_avatar_url: string | null;
  id: number;
  channel_id: string;
  server_id: string | null;
  author_id: string;
  content: string;
  created_at: number;
  edited_at: number | null;
  username: string;
  deleted_at?: string | null;
  display_name: string;
  avatar_color: string;
  avatar_id: string | null;
  reply_to_id: number | null;
  reply_mention: boolean;
  mention_users: string[];
  mention_roles: string[];
  mention_everyone: boolean;
  r_author_id: string | null;
  r_content: string | null;
  r_username: string | null;
  r_display_name: string | null;
  r_avatar_color: string | null;
  r_avatar_id: string | null;
  reactions: { emoji: string; userIds: string[] }[];
  attachments: { id: string; filename: string; mime: string; size: number }[];
  embeds: unknown[];
  embeds_suppressed: boolean;
  card: MessageCard | null;
  type: string;
  pinned_at: string | null;
}

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  avatarColor: string;
  avatarUrl: string | null;
  /** U4: só vem onde a consulta trouxe as colunas cs_* (listas de membros, amigos, conversas) */
  customStatus?: CustomStatus | null;
  /** A5: conta excluída */
  deleted?: boolean;
  /** B2: usuário-bot de uma aplicação */
  bot?: boolean;
  /** o perfil do próprio Concord */
  official?: boolean;
}

export interface CustomStatus {
  text: string;
  emoji: string | null;
  expiresAt: number | null;
}

type StatusCols = { cs_text?: string | null; cs_emoji?: string | null; cs_expires?: string | number | null };

/** Status personalizado ainda válido (o vencido some sozinho). */
export function customStatusOf(u: StatusCols): CustomStatus | null {
  if (!u.cs_text && !u.cs_emoji) return null;
  const expiresAt = u.cs_expires == null ? null : Number(u.cs_expires);
  if (expiresAt !== null && expiresAt <= Date.now()) return null;
  return { text: u.cs_text ?? '', emoji: u.cs_emoji ?? null, expiresAt };
}

/** As imagens são servidas por /api/media/:id (id aleatório, cache longo). */
export const mediaUrl = (id: string | null) => (id ? `/api/media/${id}` : null);

export const toPublicUser = (
  u: Pick<UserRow, 'id' | 'username' | 'display_name' | 'avatar_color' | 'avatar_id'> & StatusCols & { deleted_at?: string | null },
): PublicUser => ({
  id: u.id,
  username: u.username,
  displayName: u.display_name,
  avatarColor: u.avatar_color,
  avatarUrl: mediaUrl(u.avatar_id),
  ...('cs_text' in u ? { customStatus: customStatusOf(u) } : {}),
  // A5: conta excluída (o app mostra "Conta excluída" sem perfil).
  ...(u.deleted_at ? { deleted: true } : {}),
  // B2: usuário-bot (o app mostra o selo BOT).
  ...(isBot(u.id) ? { bot: true } : {}),
  ...(isOfficial(u.id) ? { official: true } : {}),
});

/**
 * Dentro de um servidor, `displayName` já vem com o apelido aplicado; o nome de exibição
 * da conta fica em `globalName`.
 */
export const toMember = (u: PublicUser, nickname: string | null) => ({
  ...u,
  displayName: nickname ?? u.displayName,
  globalName: u.displayName,
  nickname,
});

export const toServer = (s: ServerRow) => ({
  id: s.id,
  name: s.name,
  ownerId: s.owner_id,
  iconUrl: mediaUrl(s.icon_id),
  createdAt: s.created_at,
  systemChannelId: s.system_channel_id,
  systemJoin: s.system_join,
  afkChannelId: s.afk_channel_id ?? null,
  afkTimeout: s.afk_timeout ?? 300,
  soundMaxMs: s.sound_max_ms ?? 10000,
  kind: s.kind === 'office' || s.kind === 'table' ? (s.kind as 'office' | 'table') : ('voice' as const),
});

export const toChannel = (c: ChannelRow, overwrites: Overwrite[] = []) => ({
  id: c.id,
  serverId: c.server_id,
  name: c.name,
  type: c.type,
  position: c.position,
  topic: c.topic,
  parentId: c.parent_id,
  slowmode: c.slowmode ?? 0,
  ...(c.game_deals ? { gameDeals: true } : {}),
  ...(c.type === 'voice' ? { userLimit: c.user_limit ?? 0, bitrate: c.bitrate ?? 64000 } : {}),
  overwrites,
});

/** Canais do servidor com as exceções de permissão; com `visible`, só os que a pessoa vê. */
export async function listChannels(serverId: string, visible?: Set<string>) {
  const [rows, ows] = await Promise.all([
    q.all<ChannelRow>('SELECT * FROM channels WHERE server_id = $1 ORDER BY position, created_at', serverId),
    q.all<{ channel_id: string; target_type: 'role' | 'member'; target_id: string; allow: number; deny: number }>(
      'SELECT o.* FROM channel_overwrites o JOIN channels c ON c.id = o.channel_id WHERE c.server_id = $1',
      serverId,
    ),
  ]);
  const byChannel = new Map<string, Overwrite[]>();
  for (const o of ows) {
    const list = byChannel.get(o.channel_id) ?? [];
    list.push({ type: o.target_type, id: o.target_id, allow: o.allow, deny: o.deny });
    byChannel.set(o.channel_id, list);
  }
  return rows.filter((c) => !visible || visible.has(c.id)).map((c) => toChannel(c, byChannel.get(c.id) ?? []));
}

export const toRole = (r: RoleRow) => ({
  id: r.id,
  serverId: r.server_id,
  name: r.name,
  color: r.color,
  position: r.position,
  permissions: r.permissions,
  hoist: r.hoist,
  mentionable: r.mentionable,
  isDefault: r.is_default,
});

/** Trecho da mensagem original mostrado na resposta. */
export const REPLY_SNIPPET_LENGTH = 100;

function toReply(m: MessageRow) {
  if (m.reply_to_id === null) return null;
  if (m.r_author_id === null) return { id: m.reply_to_id, deleted: true as const };
  return {
    id: m.reply_to_id,
    deleted: false as const,
    content: m.r_content!.slice(0, REPLY_SNIPPET_LENGTH),
    author: {
      ...toPublicUser({
        id: m.r_author_id,
        username: m.r_username!,
        display_name: m.r_display_name!,
        avatar_color: m.r_avatar_color ?? '#5b8cff',
        avatar_id: m.r_avatar_id,
      }),
      avatarUrl: m.r_webhook_avatar_url ?? mediaUrl(m.r_avatar_id),
    },
  };
}

const toMessage = (m: MessageRow) => ({
  id: m.id,
  channelId: m.channel_id,
  serverId: m.server_id,
  content: m.content,
  createdAt: m.created_at,
  editedAt: m.edited_at,
  webhookId: m.webhook_id,
  author: m.webhook_id ? {
    id: m.author_id,
    username: 'webhook',
    displayName: m.webhook_name!,
    avatarColor: '#5b8cff',
    avatarUrl: m.webhook_avatar_url,
  } : toPublicUser({
    id: m.author_id,
    username: m.username,
    display_name: m.display_name,
    avatar_color: m.avatar_color,
    avatar_id: m.avatar_id,
    deleted_at: m.deleted_at ?? null,
  }),
  replyTo: toReply(m),
  replyMention: m.reply_mention,
  mentions: { users: m.mention_users, roles: m.mention_roles, everyone: m.mention_everyone },
  reactions: m.reactions,
  attachments: m.attachments.map(toAttachment),
  type: m.type,
  pinned: m.pinned_at !== null,
  pinnedAt: m.pinned_at === null ? null : Number(m.pinned_at),
  embeds: m.embeds_suppressed ? [] : m.embeds,
  embedsSuppressed: m.embeds_suppressed,
  ...(m.card ? { card: m.card } : {}),
});

export const getUser = (id: string) => q.one<UserRow>('SELECT * FROM users WHERE id = $1', id);
export const getServer = (id: string) => q.one<ServerRow>('SELECT * FROM servers WHERE id = $1', id);
export const getChannel = (id: string) => q.one<ChannelRow>('SELECT * FROM channels WHERE id = $1', id);
export const getRole = (id: string) => q.one<RoleRow>('SELECT * FROM roles WHERE id = $1', id);

export async function isMember(serverId: string, userId: string): Promise<boolean> {
  return !!(await q.one('SELECT 1 FROM members WHERE server_id = $1 AND user_id = $2', serverId, userId));
}

export async function serverIdsForUser(userId: string): Promise<string[]> {
  const rows = await q.all<{ server_id: string }>('SELECT server_id FROM members WHERE user_id = $1', userId);
  return rows.map((r) => r.server_id);
}

export const listRoleRows = (serverId: string) =>
  q.all<RoleRow>('SELECT * FROM roles WHERE server_id = $1 ORDER BY position DESC', serverId);

export async function listRoles(serverId: string) {
  return (await listRoleRows(serverId)).map(toRole);
}

export async function memberRoleIds(serverId: string, userId: string): Promise<string[]> {
  const rows = await q.all<{ role_id: string }>(
    'SELECT role_id FROM member_roles WHERE server_id = $1 AND user_id = $2',
    serverId,
    userId,
  );
  return rows.map((r) => r.role_id);
}

export async function listMembers(serverId: string, presenceOf: (userId: string) => 'online' | 'idle' | 'dnd' | 'offline') {
  const rows = await q.all<
    Pick<UserRow, 'id' | 'username' | 'display_name' | 'avatar_color' | 'avatar_id'> & StatusCols & {
      joined_at: number;
      nickname: string | null;
      timeout_until: string | null;
      role_ids: string[];
    }
  >(
    `SELECT u.id, u.username, u.display_name, u.avatar_color, u.avatar_id, u.cs_text, u.cs_emoji, u.cs_expires,
            m.joined_at, m.nickname, m.timeout_until,
            COALESCE(array_agg(mr.role_id) FILTER (WHERE mr.role_id IS NOT NULL), '{}') AS role_ids
       FROM members m
       JOIN users u ON u.id = m.user_id
       LEFT JOIN member_roles mr ON mr.server_id = m.server_id AND mr.user_id = m.user_id
      WHERE m.server_id = $1
      GROUP BY u.id, m.joined_at, m.nickname, m.timeout_until
      ORDER BY lower(COALESCE(m.nickname, u.display_name))`,
    serverId,
  );
  return rows.map((r) => ({
    ...toMember(toPublicUser(r), r.nickname),
    joinedAt: r.joined_at,
    roleIds: r.role_ids,
    timeoutUntil: r.timeout_until && Number(r.timeout_until) > Date.now() ? Number(r.timeout_until) : null,
    online: presenceOf(r.id) !== 'offline',
    status: presenceOf(r.id),
  }));
}

/** Reações agrupadas por emoji, na ordem em que cada emoji apareceu. */
const REACTIONS_SQL = `COALESCE((
    SELECT json_agg(json_build_object('emoji', x.emoji, 'userIds', x.user_ids) ORDER BY x.first_at, x.emoji)
      FROM (SELECT emoji, array_agg(user_id ORDER BY created_at) AS user_ids, min(created_at) AS first_at
              FROM reactions WHERE message_id = $$MID$$ GROUP BY emoji) x
  ), '[]'::json)`;

export async function getReactions(messageId: number): Promise<{ emoji: string; userIds: string[] }[]> {
  const row = await q.one<{ reactions: { emoji: string; userIds: string[] }[] }>(
    `SELECT ${REACTIONS_SQL.replace('$$MID$$', '$1')} AS reactions`,
    messageId,
  );
  return row?.reactions ?? [];
}

const MESSAGE_SELECT = `
  SELECT m.id, m.channel_id, c.server_id, COALESCE(m.author_id, 'webhook:' || m.webhook_id) AS author_id, m.content, m.created_at, m.edited_at,
         m.webhook_id, m.webhook_name, m.webhook_avatar_url, r.webhook_avatar_url AS r_webhook_avatar_url,
         u.username, u.display_name, u.avatar_color, u.avatar_id, u.deleted_at,
         m.reply_to_id, m.reply_mention, m.mention_users, m.mention_roles, m.mention_everyone,
         m.embeds, m.embeds_suppressed, m.card, m.type, m.pinned_at,
         COALESCE(r.author_id, 'webhook:' || r.webhook_id) AS r_author_id, left(r.content, ${REPLY_SNIPPET_LENGTH}) AS r_content,
         COALESCE(ru.username, 'webhook') AS r_username, COALESCE(r.webhook_name, ru.display_name) AS r_display_name,
         ru.avatar_color AS r_avatar_color, ru.avatar_id AS r_avatar_id,
         ${REACTIONS_SQL.replace('$$MID$$', 'm.id')} AS reactions,
         COALESCE((SELECT json_agg(json_build_object('id', a.id, 'filename', a.filename, 'mime', a.mime, 'size', a.size)
                                   ORDER BY a.position)
                     FROM attachments a WHERE a.message_id = m.id), '[]'::json) AS attachments
    FROM messages m
    LEFT JOIN users u ON u.id = m.author_id
    JOIN channels c ON c.id = m.channel_id
    LEFT JOIN messages r ON r.id = m.reply_to_id
    LEFT JOIN users ru ON ru.id = r.author_id`;

export type PublicMessage = ReturnType<typeof toMessage>;

/** Respostas a uma mensagem (para avisar os clientes quando a original muda). */
export async function listReplyIds(messageId: number): Promise<number[]> {
  const rows = await q.all<{ id: number }>('SELECT id FROM messages WHERE reply_to_id = $1', messageId);
  return rows.map((r) => r.id);
}

export async function getMessage(id: number) {
  if (!Number.isSafeInteger(id) || id <= 0) return undefined;
  const row = await q.one<MessageRow>(`${MESSAGE_SELECT} WHERE m.id = $1`, id);
  return row ? toMessage(row) : undefined;
}

/** Mensagens em ordem decrescente de id (mais novas primeiro). */
export async function getMessagesByIds(ids: number[]) {
  if (!ids.length) return [];
  const rows = await q.all<MessageRow>(`${MESSAGE_SELECT} WHERE m.id = ANY($1::bigint[])`, ids.map(String));
  const byId = new Map(rows.map((r) => [Number(r.id), toMessage(r)]));
  return ids.map((id) => byId.get(id)).filter((m): m is PublicMessage => !!m);
}

export async function listPinned(channelId: string) {
  const rows = await q.all<MessageRow>(
    `${MESSAGE_SELECT} WHERE m.channel_id = $1 AND m.pinned_at IS NOT NULL ORDER BY m.pinned_at DESC`,
    channelId,
  );
  return rows.map(toMessage);
}

export async function listMessages(channelId: string, before: number | null, limit: number) {
  const rows =
    before === null
      ? await q.all<MessageRow>(`${MESSAGE_SELECT} WHERE m.channel_id = $1 ORDER BY m.id DESC LIMIT $2`, channelId, limit)
      : await q.all<MessageRow>(
          `${MESSAGE_SELECT} WHERE m.channel_id = $1 AND m.id < $2 ORDER BY m.id DESC LIMIT $3`,
          channelId,
          before,
          limit,
        );
  return rows.map(toMessage);
}

/**
 * Aviso automático (M12) num canal: 'join' (entrou no servidor), 'call' (chamada privada).
 * Devolve o id da mensagem criada.
 */
export async function insertSystemMessage(channelId: string, authorId: string, type: string, content = '') {
  const row = await q.one<{ id: string }>(
    `INSERT INTO messages (channel_id, author_id, content, created_at, reply_mention, type)
     VALUES ($1, $2, $3, $4, FALSE, $5) RETURNING id`,
    channelId,
    authorId,
    content,
    Date.now(),
    type,
  );
  return Number(row!.id);
}
