import { create } from 'zustand';
import { readLocal } from './util';
import type { MobilePane } from './mobile';
import type { SearchParams } from './actions';
import type { InviteGame } from './myGames';
import type { AccountEmail, Attachment, BadgeId, ChannelType, ChosenStatus, DirectMessage, LinkedAccount, Message, OAuthProvider, Relationship, ServerDetails, ServerSummary, User, VoiceParticipant, ServerFolder } from './types';

/**
 * As conversas privadas (D1) vivem num "servidor" local com este id: assim o chat,
 * as lidas e as menções funcionam igual aos canais. Ele nunca vai para a API.
 */
export const DM_SERVER = '@me';

export type ServerSettingsTab = 'overview' | 'roles' | 'emojis' | 'sounds' | 'members' | 'bans' | 'invites' | 'automod' | 'audit' | 'insights' | 'webhooks' | 'gameDeals';

/** Abas das configurações de voz, vídeo, sons e notificações. */
export type VoiceSettingsTab =
  | 'voice'
  | 'video'
  | 'sounds'
  | 'shortcuts'
  | 'notifications'
  /** contas de fora (Steam) */
  | 'connections'
  | 'desktop'
  | 'turbo'
  /** grupo Admin (só superadmin): jogos, pedidos para criar bots, Turbo, Claude e personalização */
  | 'admin'
  | 'adminBots'
  | 'adminTurbo'
  | 'adminClaude'
  | 'adminConcord'
  | 'adminItems'
  | 'adminIdeas'
  | 'adminEmail'
  | 'adminFeatures'
  | 'adminIntegrations';

export type ModalState =
  | { type: 'createServer'; tab?: 'create' | 'join' }
  | { type: 'createChannel'; serverId: string; channelType: ChannelType; parentId?: string | null }
  | { type: 'editChannel'; channelId: string; serverId: string }
  | { type: 'channelTopic'; channelId: string; serverId: string }
  | { type: 'notifications'; serverId: string; channelId?: string }
  | { type: 'invite'; serverId: string }
  /** member: na aba Membros, já abre esta pessoa ("Abrir na visualização de moderador") */
  | { type: 'serverSettings'; serverId: string; tab?: ServerSettingsTab; member?: string }
  | { type: 'member'; serverId: string; userId: string }
  /** apelido neste servidor: o meu ("Editar perfil por servidor") ou o de outra pessoa */
  | { type: 'nickname'; serverId: string; userId: string }
  /** U8: insígnias de alguém (badge = a que abre selecionada; back = volta para o cartão) */
  | { type: 'badges'; userId: string; badge?: BadgeId; back?: ModalState }
  /** Conquistas da Steam de alguém ("Ver tudo" do cartão) */
  | { type: 'steam'; userId: string; back?: ModalState }
  | { type: 'profile' }
  | { type: 'account' }
  /** B2: meus bots e a tela que o link "/?bot=" abre */
  | { type: 'developer' }
  | { type: 'addBot'; applicationId: string; permissions: number; serverId?: string }
  | { type: 'voiceSettings'; tab?: VoiceSettingsTab }
  /** sons do painel de sons do servidor (aberto pelo painel, com o canal da chamada) */
  | { type: 'sounds'; serverId: string; channelId?: string | null }
  /** Atividades: jogos do servidor (ou só os de fábrica, numa conversa privada) para abrir na chamada */
  | { type: 'activities'; serverId: string; channelId: string | null }
  | { type: 'customStatus' }
  /** Modo TV: conectar uma TV pelo código (com o código do QR já preenchido) */
  | { type: 'linkTv'; code?: string }
  /** escritório virtual: o meu boneco (opções e a skin no molde) */
  | { type: 'officeAvatar' }
  /** Convites de cadastro (menu do perfil) */
  | { type: 'signupInvites' }
  /** D4: criar grupo (sem channelId) ou adicionar amigos a um grupo */
  | { type: 'group'; channelId?: string; preselect?: string[] }
  | { type: 'folder'; folderId: string }
  /** I3: troca rápida (Ctrl+K) e lista de atalhos (Ctrl+/) */
  | { type: 'quickSwitcher' }
  | { type: 'shortcuts' }
  | { type: 'whatsNew'; all?: boolean }
  /** Presente de Natal: ficar ou não com o tema */
  | { type: 'natal' }
  /** Presente do dia 25/12: ganhou 6+7 dias de Turbo */
  | { type: 'turbo67'; until: number | null; added: boolean }
  | { type: 'ideas' }
  /** I4/I5 */
  | { type: 'appearance' }
  /** Início › Meus games: pôr um jogo do catálogo na lista */
  | { type: 'addGame' }
  /** "Chamar pra jogar": amigos (os que também jogam primeiro), com dia/hora e lugar opcionais */
  | { type: 'gameInvite'; game: InviteGame; preselect?: string[] }
  | { type: 'teamCall'; serverId: string; channelId: string }
  /** Visualizador de anexos (imagem, texto, PDF): os da mensagem, abrindo no `index`. */
  | { type: 'attachment'; items: Attachment[]; index: number }
  | {
      type: 'confirm';
      title: string;
      message: string;
      confirmLabel: string;
      danger?: boolean;
      onConfirm: () => Promise<unknown> | unknown;
    };

export interface PendingFile {
  key: string;
  file: File;
  /** URL local para a miniatura de imagens */
  preview: string | null;
}

export interface ChannelMessages {
  items: Message[];
  hasMore: boolean;
  loading: boolean;
  loaded: boolean;
}

export interface AppState {
  booting: boolean;
  bootError: string | null;
  connected: boolean;
  me: User | null;
  /** status que escolhi (U1) */
  myStatus: ChosenStatus;
  /** userId → jogo que a pessoa está jogando (detectado pelo app desktop e aprovado pelo admin) */
  activities: Record<string, { name: string; icon: string | null; color: string | null; since: number; pausedAt?: number | null; detail?: string | null; valorant?: import('./components/GameActivity').ValorantInfo | null; lol?: import('./components/GameActivity').LolInfo | null; deadlock?: import('./deadlock').DeadlockInfo | null; cs2?: import('./cs2').Cs2Info | null }>;
  /** superadmin (users.is_superadmin): vê o grupo Admin das configurações */
  isAdmin: boolean;
  /** e-mail da conta (A1) */
  account: AccountEmail;
  /** app sem uso há alguns minutos (ausente automático) */
  idle: boolean;
  servers: ServerSummary[];
  /** S7: pastas da barra de servidores */
  folders: ServerFolder[];
  details: Record<string, ServerDetails>;
  activeServerId: string | null;
  activeChannelByServer: Record<string, string>;
  messages: Record<string, ChannelMessages>;
  /** channelId -> userId -> expira em (ms) */
  typing: Record<string, Record<string, number>>;
  /** channelId -> serverId, para canais com mensagens não lidas */
  unread: Record<string, string>;
  /** channelId -> menções a mim ainda não vistas */
  mentions: Record<string, { serverId: string; count: number }>;
  /** channelId -> arquivos escolhidos e ainda não enviados */
  pendingFiles: Record<string, PendingFile[]>;
  /** channelId -> resposta sendo escrita na caixa de mensagem */
  replying: Record<string, { message: Message; mention: boolean }>;
  /** userId -> relação comigo (amigos, pedidos) */
  relationships: Record<string, Relationship>;
  /** conversas privadas abertas, da mais recente para a mais antiga */
  dms: DirectMessage[];
  /** chamada privada tocando para mim (D5) */
  incomingCall: { channelId: string; callerId: string } | null;
  showMembers: boolean;
  /** V6: conversa de texto aberta ao lado da chamada nos canais de voz */
  voiceChat: boolean;
  /** canal -> última mensagem lida quando a pessoa abriu o canal (linha "Novas", M11) */
  newMarker: Record<string, number>;
  /** canais marcados como não lidos à mão: não marcam como lidos sozinhos até sair e voltar (M11) */
  heldUnread: Record<string, true>;
  /** busca aberta (M9): no lugar da lista de membros */
  search: { serverId: string; params: SearchParams; page: number } | null;
  /** mensagem para onde a lista deve rolar e destacar (M10) */
  jumpTarget: { channelId: string; messageId: number; nonce: number } | null;
  /** canal -> versão da lista de fixadas (M8); muda quando alguém fixa ou desafixa */
  pinsRev: Record<string, number>;
  /** painel visível no celular (I1) */
  mobilePane: MobilePane;
  modal: ModalState | null;
  toast: string | null;
}

export const initialAppState = (): AppState => ({
  booting: false,
  bootError: null,
  connected: false,
  me: null,
  myStatus: 'online',
  activities: {},
  isAdmin: false,
  account: { email: null, emailVerified: false, emailEnabled: false, hasPassword: true },
  idle: false,
  servers: [],
  folders: [],
  details: {},
  activeServerId: null,
  activeChannelByServer: {},
  messages: {},
  typing: {},
  unread: {},
  mentions: {},
  replying: {},
  pendingFiles: {},
  relationships: {},
  dms: [],
  incomingCall: null,
  showMembers: true,
  voiceChat: readLocal('opendiscord.voiceChat') === '1',
  mobilePane: 'nav',
  pinsRev: {},
  jumpTarget: null,
  search: null,
  newMarker: {},
  heldUnread: {},
  modal: null,
  toast: null,
});

export const useApp = create<AppState>(() => ({ ...initialAppState(), booting: true }));

/** A6: entrar com Google e GitHub. */
export const OAUTH_NAMES: Record<OAuthProvider, string> = { google: 'Google', github: 'GitHub' };
export const useOAuth = create<{
  /** ligados neste servidor; null = ainda não perguntou */
  providers: OAuthProvider[] | null;
  /** app desktop: esperando o navegador devolver a entrada */
  waiting: OAuthProvider | null;
  /** erro para mostrar na tela de entrada */
  error: string | null;
  /** contas conectadas (Conta e segurança); null = não carregou */
  linked: LinkedAccount[] | null;
}>(() => ({ providers: null, waiting: null, error: null, linked: null }));

let toastTimer: number | undefined;
export function toast(message: string) {
  useApp.setState({ toast: message });
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => useApp.setState({ toast: null }), 5000);
}

export const openModal = (modal: ModalState) => useApp.setState({ modal });
export const closeModal = () => useApp.setState({ modal: null });

export function updateDetails(serverId: string, fn: (d: ServerDetails) => ServerDetails) {
  useApp.setState((s) => {
    const d = s.details[serverId];
    return d ? { details: { ...s.details, [serverId]: fn(d) } } : s;
  });
}

export function findParticipant(socketId: string): VoiceParticipant | undefined {
  for (const d of Object.values(useApp.getState().details)) {
    for (const list of Object.values(d.voice)) {
      const p = list.find((x) => x.socketId === socketId);
      if (p) return p;
    }
  }
  return undefined;
}

export function setReplying(channelId: string, reply: { message: Message; mention: boolean } | null) {
  useApp.setState((s) => {
    const replying = { ...s.replying };
    if (reply) replying[channelId] = reply;
    else delete replying[channelId];
    return { replying };
  });
}

/** V6: num canal de voz, a conversa só conta como vista com o painel de texto aberto. */
export function chatVisible(s: AppState, channelId: string): boolean {
  if (s.voiceChat) return true;
  for (const d of Object.values(s.details)) {
    const c = d.channels.find((x) => x.id === channelId);
    if (c) return c.type !== 'voice';
  }
  return true;
}
