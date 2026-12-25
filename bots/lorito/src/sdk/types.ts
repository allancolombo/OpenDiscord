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
}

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

/**
 * Cartão da mensagem: capa, foto, barra, ranking... O app desenha no lugar do texto, que continua
 * obrigatório (vale na notificação, na busca e em quem está com o app antigo). Sem formatação do chat
 * em `title`, `subtitle`, `rows` e `footer`; com ela em `text` e no `value` dos `fields`.
 */
export interface Card {
  title: string;
  subtitle?: string;
  /** emoji */
  icon?: string;
  /** id da pessoa: a foto dela no lugar do emoji */
  user?: string;
  /** a foto (ou o emoji) grande */
  big?: boolean;
  /** id de um vídeo do YouTube: a capa */
  video?: string;
  /** barrinhas de som por alguns segundos */
  playing?: boolean;
  badge?: string;
  tone?: 'ok' | 'bad' | 'party';
  /** estilo anime, com o Lorito nesta expressão */
  anime?: 'feliz' | 'brilho' | 'pisca' | 'choro' | 'sono' | 'amor' | 'mistico' | 'campeao' | 'susto' | 'poder';
  text?: string;
  /** `value` de 0 a 1 */
  progress?: { value: number; label?: string };
  fields?: { name: string; value: string; wide?: boolean }[];
  /** `ratio` de 0 a 1: a barra atrás do nome */
  rows?: { name: string; value?: string; icon?: string; user?: string; video?: string; ratio?: number }[];
  footer?: string;
}
