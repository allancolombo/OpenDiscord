import type { AnimePose } from './components/BotAnime';

export interface User {
  id: string;
  username: string;
  displayName: string;
  avatarColor: string;
  avatarUrl: string | null;
  /** U4 */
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
  /** null = não some */
  expiresAt: number | null;
}

/** E-mail da própria conta (A1): só o dono vê. */
export interface AccountEmail {
  email: string | null;
  emailVerified: boolean;
  /** o servidor tem SMTP configurado (sem ele, os e-mails só vão para o log) */
  emailEnabled: boolean;
  /** A6: false = conta criada pelo Google/GitHub que ainda não definiu senha */
  hasPassword: boolean;
}

/** A6: entrar com Google e GitHub. */
export type OAuthProvider = 'google' | 'github';
/** Conta do Google/GitHub conectada (Conta e segurança). */
export interface LinkedAccount {
  provider: OAuthProvider;
  /** e-mail (Google) ou @login (GitHub) */
  label: string;
  createdAt: number;
}

/** Dentro de um servidor, `displayName` já vem com o apelido aplicado. */
/** O que os outros veem (U1). */
export type Presence = 'online' | 'idle' | 'dnd' | 'offline';
/** O que a pessoa escolhe. */
export type ChosenStatus = 'online' | 'idle' | 'dnd' | 'invisible';

export interface Member extends User {
  /** apelido neste servidor */
  nickname: string | null;
  /** nome de exibição da conta (sem apelido) */
  globalName: string;
  online: boolean;
  status?: Presence;
  joinedAt: number;
  roleIds: string[];
  /** fim do castigo (ms); null = sem castigo */
  timeoutUntil?: number | null;
}

export interface ServerSummary {
  id: string;
  name: string;
  ownerId: string;
  iconUrl: string | null;
  createdAt: number;
  /** canal dos avisos automáticos (M12); null = desligado */
  systemChannelId?: string | null;
  /** avisar quando alguém entra */
  systemJoin?: boolean;
  /** S6: canal de ausentes e segundos sem falar até ir para ele */
  afkChannelId?: string | null;
  afkTimeout?: number;
  /** painel de sons: duração máxima de cada som enviado (ms) */
  soundMaxMs?: number;
  /** 'voice': canais de texto e de voz; 'office': escritório virtual (mapa em pixel art); 'table': mesa de RPG */
  kind?: 'voice' | 'office' | 'table';
}

export type ChannelType = 'text' | 'voice' | 'category' | 'dm';

export interface Channel {
  id: string;
  serverId: string;
  name: string;
  type: ChannelType;
  position: number;
  /** só canais de texto */
  topic: string | null;
  /** MD4: segundos entre mensagens de cada pessoa (0 = desligado) */
  slowmode?: number;
  /** mostra as promoções de jogos no lugar das mensagens; nunca fica como não lido */
  gameDeals?: boolean;
  /** S6 (só canais de voz): limite de pessoas (0 = sem limite próprio) e qualidade do áudio em bits/s */
  userLimit?: number;
  bitrate?: number;
  /** categoria onde o canal está (null = sem categoria) */
  parentId: string | null;
  /** exceções de permissão deste canal */
  overwrites: Overwrite[];
}

export interface Overwrite {
  type: 'role' | 'member';
  id: string;
  allow: number;
  deny: number;
}

export interface Role {
  id: string;
  serverId: string;
  name: string;
  color: string | null;
  /** maior = mais alto; o @everyone fica em 0 */
  position: number;
  permissions: number;
  /** mostrar separado na lista de membros */
  hoist: boolean;
  /** qualquer pessoa pode mencionar com @ */
  mentionable: boolean;
  isDefault: boolean;
}

/** Mensagem citada numa resposta. */
export type MessageReply =
  | { id: number; deleted: true }
  | { id: number; deleted: false; content: string; author: User };

export interface Message {
  webhookId?: string | null;
  id: number;
  channelId: string;
  serverId: string;
  content: string;
  createdAt: number;
  editedAt: number | null;
  author: User;
  replyTo: MessageReply | null;
  /** a resposta avisa o autor da original */
  replyMention: boolean;
  /** quem foi mencionado de verdade (o servidor confere permissões) */
  mentions: { users: string[]; roles: string[]; everyone: boolean };
  /** na ordem em que cada emoji apareceu */
  reactions: Reaction[];
  attachments: Attachment[];
  /** prévias de links (M7) */
  embeds?: Embed[];
  card?: MessageCard;
  /** 'default' = mensagem comum; 'pin' e outros = avisos automáticos (M8, M12) */
  type?: string;
  pinned?: boolean;
  pinnedAt?: number | null;
}

/** Expressões do Lorito nos cartões em estilo anime (servidor: messageCard.ts). */

/** Cartão de uma resposta de bot (servidor: messageCard.ts; desenho: components/BotCard.tsx). */
export interface MessageCard {
  /** só do perfil oficial: a cápsula do tempo deste ano (components/CapsuleCard.tsx) */
  capsule?: number;
  title: string;
  subtitle?: string;
  icon?: string;
  /** foto desta pessoa no lugar do emoji */
  user?: string;
  big?: boolean;
  /** id do vídeo no YouTube, para a capa */
  video?: string;
  playing?: boolean;
  badge?: string;
  tone?: 'ok' | 'bad' | 'party';
  /** estilo anime, com o Lorito ou o Groove nesta expressão */
  anime?: AnimePose;
  text?: string;
  progress?: { value: number; label?: string };
  fields?: { name: string; value: string; wide?: boolean }[];
  rows?: { name: string; value?: string; icon?: string; user?: string; video?: string; ratio?: number }[];
  footer?: string;
}

export interface Embed {
  url: string;
  siteName: string | null;
  title: string | null;
  description: string | null;
  image: string | null;
  largeImage: boolean;
  color: string | null;
}

export interface Attachment {
  id: string;
  filename: string;
  mime: string;
  size: number;
  /** endereço público (id aleatório) */
  url: string;
}

export interface Reaction {
  emoji: string;
  userIds: string[];
}

export interface VoiceParticipant {
  socketId: string;
  userId: string;
  serverId: string;
  channelId: string;
  muted: boolean;
  deafened: boolean;
  camera: boolean;
  screen: boolean;
  serverMuted: boolean;
  serverDeafened: boolean;
  userStreamId: string | null;
  screenStreamId: string | null;
  joinedAt: number;
  /** desde quando o canal tem gente (zera quando todo mundo sai) */
  channelSince?: number;
  /** está passando um vídeo do YouTube para o canal (Assistir juntos) */
  youtube?: boolean;
  /** Atividades: nome do jogo que a pessoa está jogando na chamada */
  activity?: string | null;
  /** lives (socketId de quem transmite) que a pessoa está assistindo agora */
  watching?: string[];
  /** desde quando está transmitindo a tela */
  screenSince?: number;
  /** modo TV: contas que assistem a esta live por uma TV (fora da chamada) */
  tvWatchers?: string[];
  /** webcam junto da tela: quem assiste à live vê a câmera de quem transmite num canto */
  liveCam?: LiveCam | null;
  /** celular como câmera: a câmera da pessoa vem de outro aparelho da mesma conta */
  phoneCam?: boolean;
}

export interface LiveCam {
  corner: 'tl' | 'tr' | 'bl' | 'br';
  size: 's' | 'm' | 'l';
}

export interface ServerDetails {
  server: ServerSummary;
  channels: Channel[];
  /** em ordem decrescente de posição */
  roles: Role[];
  members: Member[];
  /** channelId -> participantes */
  voice: Record<string, VoiceParticipant[]>;
  /** emojis personalizados (M13); não existe nas conversas privadas */
  emojis?: CustomEmoji[];
  /** sons do painel de sons enviados ao servidor (do servidor todo e de cada canal) */
  sounds?: CustomSound[];
}

export interface CustomEmoji {
  id: string;
  serverId: string;
  name: string;
  animated: boolean;
  createdBy: string | null;
  createdAt: number;
}

/** Som do painel de sons enviado ao servidor. channelId null = vale no servidor todo. */
export interface CustomSound {
  id: string;
  serverId: string;
  channelId: string | null;
  name: string;
  emoji: string | null;
  /** 0,05 a 1: volume do próprio som (sons enviados vêm com volumes bem diferentes) */
  volume: number;
  durationMs: number;
  createdBy: string | null;
  createdAt: number;
}

export interface Ban {
  user: User;
  reason: string | null;
  createdAt: number;
}

/** Uma linha do registro de auditoria (MD2). */
export interface AuditEntry {
  id: string;
  action: string;
  actorId: string | null;
  target: { type: string | null; id: string | null; name: string | null };
  changes: { key: string; old?: unknown; new?: unknown }[];
  reason: string | null;
  createdAt: number;
}

export interface ServerInsights {
  days: number;
  from: number;
  bucket: number;
  now: { online: number; inVoice: number; members: number };
  peak: { online: number; at: number } | null;
  online: { at: number; online: number; inVoice: number }[];
  messages: { at: number; count: number }[];
  totals: { messages: number; joins: number; leaves: number; kicks: number; bans: number; deleted: number; edited: number; voiceJoins: number };
  topChatters: { userId: string; count: number }[];
  topVoice: { userId: string; ms: number }[];
  users: User[];
}

export interface AuditPage {
  entries: AuditEntry[];
  users: User[];
  hasMore: boolean;
}

export type RelationshipKind = 'friend' | 'outgoing' | 'incoming' | 'blocked';

/** Relação com outra pessoa, do meu ponto de vista (D2). */
export interface Relationship {
  user: User & { online: boolean; status?: Presence };
  kind: RelationshipKind;
  since: number;
}

/** Conversa privada (D1), como aparece na lista do início. */
export type DmUser = User & { online: boolean; status?: Presence };

export interface DirectMessage {
  id: string;
  /** a outra pessoa (no grupo, a primeira das outras) */
  recipient: DmUser;
  lastMessageId: number;
  lastActivityAt: number;
  /** D6: solicitação de mensagem de alguém que não é amigo, esperando aceitar */
  request?: boolean;
  /** grupo privado (D4); null na conversa a dois */
  group?: {
    name: string | null;
    iconUrl: string | null;
    ownerId: string | null;
    /** todos menos eu */
    recipients: DmUser[];
  } | null;
}

/** D6: quem pode falar comigo. */
export interface Privacy {
  dmPolicy: 'servers' | 'friends';
  dmRequests: boolean;
  friendRequests: { everyone: boolean; friendsOfFriends: boolean; serverMembers: boolean };
}

/** Cartão de perfil (U3). */
export interface UserProfile {
  user: User;
  bio: string;
  pronouns: string;
  bannerColor: string | null;
  bannerUrl: string | null;
  createdAt: number;
  /** U9 */
  style: ProfileStyle;
  /** tem o Concord Turbo: o cartão ganha a borda e o selo */
  turbo?: boolean;
  /** só no próprio perfil: o banner é GIF e não aparece porque GIF no banner é do Turbo */
  bannerHidden?: boolean;
  /** foto do tema (Turbo): fundo do cartão, por baixo das cores do tema */
  themeImageUrl?: string | null;
  /** só no próprio perfil: tem foto do tema guardada que não aparece por falta do Turbo */
  themeImageHidden?: boolean;
  /** U8: as ocultas só vêm no próprio perfil (com hidden: true) */
  badges: UserBadge[];
  /** U8: só no próprio perfil, valores atuais (ms; Colecionador, Triunfo e Resiliência em quantidade) também das insígnias que ainda não tem */
  progress?: Record<TieredBadgeId, number>;
  /** só no próprio perfil: vitórias/derrotas por jogo mesmo antes de ganhar a insígnia */
  progressByGame?: { wins: Partial<Record<ResultGame, number>>; losses: Partial<Record<ResultGame, number>> };
  /** U10: só no próprio perfil, tempo (ms) já medido nas datas de minutos acontecendo agora */
  eventProgress?: Record<string, number>;
  mutualServers: { id: string; name: string; iconUrl: string | null }[];
  mutualFriends: User[];
  /** Conquistas da Steam (null: sem Steam conectada ou escondida pela pessoa) */
  steam?: SteamSummary | null;
  /** Jogo favorito (null: nenhum escolhido) */
  favoriteGame?: FavoriteGame | null;
  /** Música do perfil (Turbo): toca um trecho quando alguém abre o perfil. null: nenhuma, ou a dona está sem Turbo */
  music?: ProfileMusic | null;
  /** só no próprio perfil: tem música guardada que não aparece por falta do Turbo (volta com ele) */
  musicHidden?: boolean;
}

/**
 * Jogo favorito do perfil. `steam`: um jogo da biblioteca da Steam conectada; `app`: um dos jogos que
 * o app desktop viu a pessoa jogar.
 */
export interface FavoriteGame {
  source: 'steam' | 'app';
  /** appid da Steam (em texto) ou o exe do jogo */
  id: string;
  name: string;
  /** steam: capa do jogo (/api/steam/cover/:appid); app: ícone do jogo */
  imageUrl: string | null;
  /** cor do jogo (só nos do app) */
  color: string | null;
  /** tempo jogado (ms); null quando não se sabe ou a pessoa esconde o perfil da Steam */
  playtimeMs: number | null;
  /** jogo com integração do Concord: o cartão usa o visual do Concord para ele (servidor antigo: ausente) */
  kind?: FavoriteGameKind | null;
  /** vitórias e derrotas contadas pelo app (insígnias Triunfo e Resiliência); null sem partidas */
  record?: { wins: number; losses: number } | null;
}

/** Jogos com placar ao vivo no Concord. */
export type FavoriteGameKind = 'valorant' | 'lol' | 'cs2' | 'deadlock';

/** O que o cartão do favorito com o visual do jogo mostra (Cs2Favorite, ValorantFavorite...). */
export interface FavoriteThemeProps {
  /** "1.874 h jogadas" (null quando não se sabe) */
  playtime: string | null;
  /** só o número de horas: "1.874" (null abaixo de 1 h ou quando não se sabe) */
  hours: string | null;
  record: { wins: number; losses: number } | null;
  /** aproveitamento em % (312 vitórias e 201 derrotas → 61); null sem partidas */
  winRate: number | null;
}

/** O que dá para escolher como jogo favorito (só para a própria pessoa). */
export interface FavoriteGameOptions {
  /** tem Steam conectada (sem ela, `steam` vem vazio) */
  steamLinked: boolean;
  /** jogos da Steam com tempo jogado, do jogado mais recentemente para o mais antigo */
  steam: { appid: number; name: string; playtimeMin: number; lastPlayed: number | null }[];
  /** jogos que o app desktop viu a pessoa jogar, do mais recente para o mais antigo */
  recent: { exe: string; name: string; icon: string | null; color: string | null; totalMs: number; lastPlayed: number; playingNow: boolean }[];
}

/**
 * Música do perfil (Turbo). Toca sempre pelo player do YouTube, como o Groove: um link do Spotify vira
 * a mesma música no YouTube quando a pessoa salva.
 */
export interface ProfileMusic {
  /** vídeo do YouTube que toca */
  videoId: string;
  title: string;
  artist: string | null;
  /** de onde é o link que a pessoa colou */
  source: 'youtube' | 'spotify';
  /** o link que a pessoa colou (limpo) */
  url: string;
  /** segundo em que o trecho começa */
  start: number;
  /** duração da música (s), quando já se sabe */
  duration: number | null;
}

/** Steam: jogo da biblioteca com o progresso das conquistas. Platina = 100% (achieved === total > 0). */
export interface SteamGame {
  appid: number;
  name: string;
  playtimeMin: number;
  lastPlayed: number | null;
  achieved: number;
  total: number;
  completedAt: number | null;
  /** conquista mais rara (só nas platinas) */
  rarest: { name: string; percent: number } | null;
}

export interface SteamAccountInfo {
  persona: string;
  avatarUrl: string | null;
  profileUrl: string | null;
  level: number | null;
  syncedAt: number | null;
  /** private: "Detalhes de jogo" fechados na Steam */
  status: 'pending' | 'ok' | 'private' | 'error';
  syncing: boolean;
}

export interface SteamSummary extends SteamAccountInfo {
  showProfile: boolean;
  showBadge: boolean;
  games: number;
  achievements: number;
  platinums: number;
  /** jogos marcados como privados na Steam (ficam fora da conta); só vem para a própria pessoa */
  privateGames?: number;
  /** as 7 platinas mais recentes */
  recentPlatinums: SteamGame[];
  nearPlatinum: SteamGame[];
  playingNow: { appid: number; name: string } | null;
}

export interface SteamDetails extends SteamAccountInfo {
  games: SteamGame[];
}

export interface SteamAchievement {
  id: string;
  name: string;
  description: string;
  icon: string | null;
  achieved: boolean;
  unlockedAt: number | null;
  /** % dos jogadores que têm */
  percent: number | null;
  secret: boolean;
}

/** U9: personalização do perfil (opções em components/ProfileCard.tsx). */
export interface ProfileStyle {
  theme: { primary: string; accent: string } | null;
  decoration: string | null;
  effect: string | null;
  nameFont: string | null;
  nameColor: { from: string; to: string | null } | null;
  /** efeito animado do nome (Turbo); servidores antigos não mandam */
  nameEffect?: string | null;
  hiddenBadges: BadgeId[];
}

/** U8: insígnias. As de data comemorativa (U10) são "chave-ano", ex.: natal-2026. */
export type ResultGame = 'valorant' | 'lol' | 'cs2' | 'deadlock';
export type TieredBadgeId = 'games' | 'online' | 'voice' | 'age' | 'ideas' | 'collector' | 'wins' | 'losses';
export type BadgeId = string;

export interface UserBadge {
  id: BadgeId;
  /** nível 1..8 nas de nível; 1 nas especiais */
  tier: number;
  grantedAt: number;
  /** de nível: valor atual (ms, ou quantidade) */
  value?: number;
  /** Triunfo e Resiliência: contagem por jogo */
  byGame?: Partial<Record<ResultGame, number>>;
  /** Honraria: quem deu (nome de exibição) e o recado */
  grantedBy?: string | null;
  note?: string | null;
  /** só no próprio perfil */
  hidden?: boolean;
}

/** U10: o que é preciso fazer dentro da janela da data. */
export type EventRule =
  | { kind: 'online' }
  | { kind: 'voice'; minutes: number }
  | { kind: 'pair'; minutes: number }
  | { kind: 'game'; minutes: number };

export interface BadgeDef {
  id: BadgeId;
  name: string;
  description: string;
  kind: 'tiered' | 'special' | 'event';
  /** de nível: valor (ms, ou quantidade) de cada nível */
  thresholds?: number[];
  unit?: 'hours' | 'days' | 'count';
  /** unit 'count': [singular, plural] do que é contado, ex.: ['vitória', 'vitórias'] */
  noun?: [string, string];
  how: string;
  grantable?: boolean;
  /** U10: a data (chave e ano), a janela em ms (fim exclusivo) e a regra */
  event?: { key: string; year: number; first: boolean; start: number; end: number; rule: EventRule };
  /** criada pelo superadmin ("c_..."): símbolo da lista fixa ou imagem, e as duas cores */
  /** criadas pelo superadmin: imagem, senão símbolo em SVG (pintado de branco), senão símbolo da lista */
  icon?: { glyph: string | null; colors: [string, string]; image: string | null; symbol?: string | null; credit?: string | null };
  /** criada com período de resgate: quem entra no Concord nele ganha sozinho (fim exclusivo) */
  claim?: { start: number; end: number };
}

export interface BadgeCatalog {
  tiers: string[];
  badges: BadgeDef[];
  /** quantas pessoas têm cada uma */
  holders: Partial<Record<BadgeId, number>>;
  /** U10: hora no relógio das datas quando o catálogo saiu do servidor */
  eventNow: number;
}

/** MD6: regra do filtro automático. */
export type AutomodKind = 'keyword' | 'mentions' | 'links' | 'spam';
export interface AutomodRule {
  id: string;
  name: string;
  kind: AutomodKind;
  enabled: boolean;
  config: { words?: string[]; allow?: string[]; limit?: number; allowDomains?: string[]; count?: number; seconds?: number };
  block: boolean;
  alertChannelId: string | null;
  timeoutSeconds: number;
  exemptRoles: string[];
  exemptChannels: string[];
  createdAt?: number;
}

/** S5: convite de servidor. */
export interface Invite {
  code: string;
  serverId: string;
  creator: User | null;
  createdAt: number;
  expiresAt: number | null;
  maxUses: number;
  uses: number;
  temporary: boolean;
  isDefault: boolean;
}

/** S7: pasta na barra de servidores (de cada pessoa). */
export interface ServerFolder {
  id: string;
  name: string;
  color: string | null;
  serverIds: string[];
}
