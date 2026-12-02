/**
 * Permissões dos cargos, guardadas como bits num inteiro.
 * O front (web/src/permissions.ts) espelha esta tabela: mantenha as duas iguais.
 */
export const Perm = {
  ADMINISTRATOR: 1 << 0,
  MANAGE_SERVER: 1 << 1,
  MANAGE_ROLES: 1 << 2,
  MANAGE_CHANNELS: 1 << 3,
  KICK_MEMBERS: 1 << 4,
  BAN_MEMBERS: 1 << 5,
  CREATE_INVITE: 1 << 6,
  SEND_MESSAGES: 1 << 7,
  MANAGE_MESSAGES: 1 << 8,
  CONNECT: 1 << 9,
  SPEAK: 1 << 10,
  /** câmera e transmissão de tela */
  VIDEO: 1 << 11,
  /** desconectar e mover outras pessoas entre canais de voz */
  MOVE_MEMBERS: 1 << 12,
  /** colocar um emoji novo numa mensagem (somar-se a um existente não precisa) */
  ADD_REACTIONS: 1 << 13,
  ATTACH_FILES: 1 << 14,
  CHANGE_NICKNAME: 1 << 15,
  /** mudar o apelido de quem está abaixo na hierarquia */
  MANAGE_NICKNAMES: 1 << 16,
  /** silenciar o microfone de outra pessoa em todas as chamadas do servidor */
  MUTE_MEMBERS: 1 << 17,
  /** ensurdecer outra pessoa em todas as chamadas do servidor */
  DEAFEN_MEMBERS: 1 << 18,
  /** ver o canal (e as mensagens dele); sem isso o canal some da lista */
  VIEW_CHANNEL: 1 << 19,
  /** usar @everyone e @here e mencionar qualquer cargo */
  MENTION_EVERYONE: 1 << 20,
  /** pôr de castigo (sem falar nem escrever por um tempo) quem está abaixo */
  MODERATE_MEMBERS: 1 << 21,
  /** ver o registro de auditoria (quem mudou o quê no servidor) */
  VIEW_AUDIT_LOG: 1 << 22,
  /** fixar e desafixar mensagens */
  PIN_MESSAGES: 1 << 23,
  /** enviar, renomear e apagar os emojis do servidor */
  MANAGE_EMOJIS: 1 << 24,
  /**
   * enviar, editar e apagar os sons do painel de sons. No cargo vale para os sons do
   * servidor todo; numa exceção de canal, só para os sons daquele canal de voz.
   */
  MANAGE_SOUNDS: 1 << 25,
} as const;

/** O que sobra para quem está de castigo: ver os canais e ler. */
export const TIMEOUT_ALLOWED = 1 << 19;

export const ALL_PERMISSIONS = Object.values(Perm).reduce((acc, bit) => acc | bit, 0);

/** O que o cargo @everyone de um servidor novo pode fazer. */
export const DEFAULT_EVERYONE_PERMISSIONS =
  Perm.VIEW_CHANNEL | Perm.CREATE_INVITE | Perm.SEND_MESSAGES | Perm.ADD_REACTIONS | Perm.ATTACH_FILES | Perm.CHANGE_NICKNAME | Perm.CONNECT | Perm.SPEAK | Perm.VIDEO;

/** Permissões que podem ser liberadas ou negadas canal a canal. */
export const CHANNEL_PERMISSIONS =
  Perm.VIEW_CHANNEL |
  Perm.MANAGE_CHANNELS |
  Perm.SEND_MESSAGES |
  Perm.MENTION_EVERYONE |
  Perm.MANAGE_MESSAGES |
  Perm.PIN_MESSAGES |
  Perm.ADD_REACTIONS |
  Perm.ATTACH_FILES |
  Perm.CONNECT |
  Perm.SPEAK |
  Perm.VIDEO |
  Perm.MANAGE_SOUNDS;
