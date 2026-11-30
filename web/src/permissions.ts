/**
 * Espelho das permissões do servidor (server/src/perm-flags.ts). No front elas só
 * servem para esconder/desabilitar botões: quem decide de verdade é o backend.
 */
import { useMemo } from 'react';
import { useApp } from './state';
import type { Member, Role, ServerDetails } from './types';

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
} as const;

export const ALL_PERMISSIONS = Object.values(Perm).reduce((acc, bit) => acc | bit, 0);

export const PERMISSION_GROUPS: { title: string; items: { flag: number; label: string; detail: string }[] }[] = [
  {
    title: 'Geral',
    items: [
      {
        flag: Perm.ADMINISTRATOR,
        label: 'Administrador',
        detail: 'Todas as permissões. Só a hierarquia de cargos ainda vale. Dê com cuidado.',
      },
      { flag: Perm.MANAGE_SERVER, label: 'Gerenciar servidor', detail: 'Renomear, trocar o ícone e gerar novo convite.' },
      {
        flag: Perm.MANAGE_ROLES,
        label: 'Gerenciar cargos',
        detail: 'Criar, editar e atribuir cargos abaixo do próprio cargo mais alto.',
      },
      { flag: Perm.MANAGE_CHANNELS, label: 'Gerenciar canais', detail: 'Criar, renomear e excluir canais.' },
      { flag: Perm.CREATE_INVITE, label: 'Convidar pessoas', detail: 'Ver e compartilhar o link de convite.' },
      { flag: Perm.CHANGE_NICKNAME, label: 'Mudar o próprio apelido', detail: 'Usar um nome diferente neste servidor.' },
    ],
  },
  {
    title: 'Moderação',
    items: [
      { flag: Perm.KICK_MEMBERS, label: 'Expulsar membros', detail: 'Remover do servidor (pode voltar com convite).' },
      { flag: Perm.BAN_MEMBERS, label: 'Banir membros', detail: 'Remover e impedir que volte.' },
      {
        flag: Perm.MOVE_MEMBERS,
        label: 'Mover membros',
        detail: 'Mover outras pessoas entre canais de voz ou tirá-las da chamada.',
      },
      {
        flag: Perm.MUTE_MEMBERS,
        label: 'Silenciar membros',
        detail: 'Desligar o microfone de quem está abaixo na hierarquia, em todas as chamadas do servidor.',
      },
      {
        flag: Perm.DEAFEN_MEMBERS,
        label: 'Ensurdecer membros',
        detail: 'Impedir quem está abaixo na hierarquia de ouvir e falar nas chamadas do servidor.',
      },
      {
        flag: Perm.MANAGE_NICKNAMES,
        label: 'Gerenciar apelidos',
        detail: 'Mudar ou remover o apelido de quem está abaixo na hierarquia.',
      },
    ],
  },
  {
    title: 'Texto',
    items: [
      { flag: Perm.SEND_MESSAGES, label: 'Enviar mensagens', detail: 'Escrever nos canais de texto.' },
      {
        flag: Perm.ADD_REACTIONS,
        label: 'Adicionar reações',
        detail: 'Colocar emojis novos nas mensagens. Somar-se a uma reação existente é sempre permitido.',
      },
      { flag: Perm.ATTACH_FILES, label: 'Anexar arquivos', detail: 'Enviar imagens, vídeos e outros arquivos.' },
      {
        flag: Perm.MANAGE_MESSAGES,
        label: 'Gerenciar mensagens',
        detail: 'Apagar mensagens de outras pessoas e limpar reações.',
      },
    ],
  },
  {
    title: 'Voz e vídeo',
    items: [
      { flag: Perm.CONNECT, label: 'Conectar', detail: 'Entrar nos canais de voz.' },
      { flag: Perm.SPEAK, label: 'Falar', detail: 'Usar o microfone nas chamadas.' },
      { flag: Perm.VIDEO, label: 'Vídeo e transmissão', detail: 'Ligar a câmera e transmitir a tela.' },
    ],
  },
];

export interface Access {
  perms: number;
  /** posição do cargo mais alto (0 = só @everyone) */
  top: number;
  isOwner: boolean;
}

const NO_ACCESS: Access = { perms: 0, top: -1, isOwner: false };
const OWNER_ACCESS: Access = { perms: ALL_PERMISSIONS, top: Number.MAX_SAFE_INTEGER, isOwner: true };

export function accessOf(details: ServerDetails | undefined, userId: string | undefined): Access {
  if (!details || !userId) return NO_ACCESS;
  if (details.server.ownerId === userId) return OWNER_ACCESS;
  const member = details.members.find((m) => m.id === userId);
  if (!member) return NO_ACCESS;
  let perms = 0;
  let top = 0;
  for (const role of details.roles) {
    if (role.isDefault || member.roleIds.includes(role.id)) {
      perms |= role.permissions;
      top = Math.max(top, role.position);
    }
  }
  if (perms & Perm.ADMINISTRATOR) perms = ALL_PERMISSIONS;
  return { perms, top, isOwner: false };
}

export const can = (access: Access, perm: number) => (access.perms & perm) === perm;

/** Ator está acima do alvo? Ninguém fica acima do dono. */
export function outranks(actor: Access, target: Access): boolean {
  if (target.isOwner) return false;
  if (actor.isOwner) return true;
  return actor.top > target.top;
}

export const canManageRole = (actor: Access, role: Role) => !role.isDefault && (actor.isOwner || role.position < actor.top);

/** Permissões do usuário logado num servidor (para usar em componentes). */
export function useAccess(serverId: string | null | undefined): Access {
  const details = useApp((s) => (serverId ? s.details[serverId] : undefined));
  const meId = useApp((s) => s.me?.id);
  return useMemo(() => accessOf(details, meId), [details, meId]);
}

/** Mesmo cálculo fora do React (ações, motor de voz). */
export function myAccess(serverId: string | null | undefined): Access {
  const s = useApp.getState();
  return accessOf(serverId ? s.details[serverId] : undefined, s.me?.id);
}

/** Cargos do membro (sem o @everyone), do mais alto para o mais baixo. */
export function memberRoles(details: ServerDetails, member: Pick<Member, 'roleIds'>): Role[] {
  return details.roles.filter((r) => !r.isDefault && member.roleIds.includes(r.id));
}

/** Cor do nome: a do cargo colorido mais alto. */
export function roleColor(details: ServerDetails, member: Pick<Member, 'roleIds'> | undefined): string | undefined {
  if (!member) return undefined;
  return memberRoles(details, member).find((r) => r.color)?.color ?? undefined;
}
