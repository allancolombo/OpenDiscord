/** Formatos que a API do OpenDiscord devolve (só os campos que o bot usa). */

export interface User {
  id: string;
  username: string;
  displayName: string;
  avatarColor: string;
  avatarUrl: string | null;
  bot?: boolean;
  deleted?: boolean;
}

/** Dentro de um servidor `displayName` já vem com o apelido; o nome da conta fica em `globalName`. */
export interface Member extends User {
  globalName: string;
  nickname: string | null;
  joinedAt: number;
  roleIds: string[];
  timeoutUntil?: number | null;
  online?: boolean;
  status?: string;
}

export interface Role {
  id: string;
  serverId: string;
  name: string;
  color: string | null;
  position: number;
  permissions: number;
  hoist: boolean;
  mentionable: boolean;
  isDefault: boolean;
}

export type ChannelType = 'text' | 'voice' | 'category' | 'dm';

export interface Channel {
  id: string;
  serverId: string | null;
  name: string;
  type: ChannelType;
  position: number;
  topic: string | null;
  parentId: string | null;
}

export interface Server {
  id: string;
  name: string;
  ownerId: string;
  iconUrl: string | null;
  createdAt: number;
  systemChannelId: string | null;
}

export interface ServerDetails {
  server: Server;
  channels: Channel[];
  roles: Role[];
  members: Member[];
  /** quem está em cada canal de voz (só os canais que o bot vê) */
  voice?: VoiceChannels;
}

/** Alguém (uma conexão) num canal de voz. */
export interface VoiceParticipant {
  socketId: string;
  userId: string;
  channelId: string;
  muted: boolean;
  deafened: boolean;
}

/** canalId -> quem está nele */
export type VoiceChannels = Record<string, VoiceParticipant[]>;

export interface Message {
  id: number;
  channelId: string;
  serverId: string | null;
  content: string;
  createdAt: number;
  editedAt: number | null;
  webhookId: string | null;
  author: User;
  mentions: { users: string[]; roles: string[]; everyone: boolean };
  type: string;
}
/** B3: alguém clicou no painel do bot na chamada (o servidor já conferiu que está no mesmo canal). */
export interface PanelAction {
  /** devolva em `panelReply` */
  id: string;
  userId: string;
  serverId: string;
  channelId: string;
  action: string;
  args: unknown;
}
