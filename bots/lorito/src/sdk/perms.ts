/**
 * Permissões dos cargos (bits). Espelha server/src/perm-flags.ts: mantenha iguais.
 * O bot usa para conferir se QUEM PEDIU um comando pode fazer aquilo; o servidor confere o bot.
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
  VIDEO: 1 << 11,
  MOVE_MEMBERS: 1 << 12,
  ADD_REACTIONS: 1 << 13,
  ATTACH_FILES: 1 << 14,
  CHANGE_NICKNAME: 1 << 15,
  MANAGE_NICKNAMES: 1 << 16,
  MUTE_MEMBERS: 1 << 17,
  DEAFEN_MEMBERS: 1 << 18,
  VIEW_CHANNEL: 1 << 19,
  MENTION_EVERYONE: 1 << 20,
  MODERATE_MEMBERS: 1 << 21,
  VIEW_AUDIT_LOG: 1 << 22,
  PIN_MESSAGES: 1 << 23,
  MANAGE_EMOJIS: 1 << 24,
  MANAGE_SOUNDS: 1 << 25,
} as const;

export const ALL_PERMISSIONS = Object.values(Perm).reduce((acc, bit) => acc | bit, 0);

export const PERM_NAMES: Record<number, string> = {
  [Perm.MANAGE_SERVER]: 'Gerenciar servidor',
  [Perm.MANAGE_MESSAGES]: 'Gerenciar mensagens',
  [Perm.KICK_MEMBERS]: 'Expulsar membros',
  [Perm.BAN_MEMBERS]: 'Banir membros',
  [Perm.MODERATE_MEMBERS]: 'Pôr membros de castigo',
  [Perm.MANAGE_ROLES]: 'Gerenciar cargos',
};
