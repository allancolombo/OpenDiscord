/**
 * I2: o que cada menu de contexto oferece (pessoa, canal, servidor).
 * Cada função roda na hora de abrir, então lê permissões e estado atuais.
 */
import { AtSign, Crown, Bell, BellOff, CheckCheck, Copy, CopyPlus, LogOut, MessageSquare, Pencil, Phone, Settings, Trash, UserPlus } from 'lucide-react';
import {
  acceptFriend,
  banMember,
  blockUser,
  confirmDeleteChannel,
  disconnectMember,
  duplicateChannel,
  kickMember,
  moderateVoice,
  confirmDeleteServer,
  confirmLeaveServer,
  markChannelRead,
  markServerRead,
  openVoiceChannel,
  removeRelationship,
  sendFriendRequest,
  setMemberRoles,
  setMemberTimeout,
  setVoiceChat,
  startDm,
  startDmCall,
  watchStream,
} from '../actions';
import { askForLive, setWatching, toggleDeafen, toggleMute } from '../voice/engine';
import { useVoice } from '../voice/store';
import { keyLabel, loadWhisperKey, toggleWhisperTarget } from '../voice/whisper';
import { askControl } from '../voice/control';
import { toggleSoft, useSoft } from '../softSensor';
import { setUserAudio, useStreamAudio, userAudioOf, useUserAudio } from '../voice/userAudio';
import { UserVolumeControls } from './UserVolume';
import { isMutedPref, prefOf, saveNotifPref, useNotifPrefs } from '../notifPrefs';
import { accessOf, can, canManageRole, isTimedOut, myAccess, outranks, Perm } from '../permissions';
import { DM_SERVER, openModal, toast, useApp } from '../state';
import { openProfileWhenReady } from '../profilePrefetch';
import type { Channel, ServerDetails, ServerSummary, VoiceParticipant } from '../types';
import { errorMessage } from '../util';
import type { MenuEntry } from './ContextMenu';

const fail = (err: unknown) => toast(errorMessage(err));

const copy = (text: string, done: string) =>
  void navigator.clipboard
    .writeText(text)
    .then(() => toast(done))
    .catch(() => toast('Não foi possível copiar.'));

/** Pede para a caixa de mensagem do canal aberto inserir um texto (ex.: "@ana "). */
export function insertInComposer(text: string) {
  window.dispatchEvent(new CustomEvent('od:composer-insert', { detail: text }));
}

type MenuUser = { id: string; username: string; displayName: string; bot?: boolean };

/** Onde a pessoa está na voz deste servidor (ou da conversa privada), se estiver. */
const voiceOf = (details: ServerDetails | undefined, userId: string) =>
  details ? Object.values(details.voice).flat().find((p) => p.userId === userId) : undefined;

const TIMEOUTS: { label: string; ms: number }[] = [
  { label: '60 segundos', ms: 60_000 },
  { label: '5 minutos', ms: 5 * 60_000 },
  { label: '10 minutos', ms: 10 * 60_000 },
  { label: '1 hora', ms: 60 * 60_000 },
  { label: '1 dia', ms: 24 * 60 * 60_000 },
  { label: '1 semana', ms: 7 * 24 * 60 * 60_000 },
];

const run = (fn: () => Promise<unknown>, ok?: string) => void fn().then(() => ok && toast(ok)).catch(fail);

/** Trocas de cargo em fila: cliques rápidos não desfazem um ao outro (a API recebe a lista inteira). */
let roleQueue: Promise<unknown> = Promise.resolve();

/**
 * Menu de uma pessoa (clique direito no nome, na foto ou no quadro da chamada), na ordem
 * do Discord. Mostra só o que existe aqui e o que o meu cargo permite.
 * `p`: a pessoa na chamada, quando o menu vem da lista do canal de voz ou do quadro.
 */
export function memberMenu(user: MenuUser, serverId: string | null, p?: VoiceParticipant): MenuEntry[] {
  const s = useApp.getState();
  const v = useVoice.getState();
  const isMe = user.id === s.me?.id || (!!p && p.socketId === v.selfId);
  const details = serverId ? s.details[serverId] : undefined;
  const inServer = !!details && serverId !== DM_SERVER;
  const member = details?.members.find((m) => m.id === user.id);
  const voice = p ?? voiceOf(details, user.id);
  const rel = s.relationships[user.id]?.kind;
  const blocked = rel === 'blocked';
  const name = member?.displayName ?? user.displayName;

  // Permissões sobre a pessoa (no servidor; numa conversa privada não há moderação).
  const access = inServer ? myAccess(serverId) : null;
  const above = !!access && (isMe || outranks(access, accessOf(details, user.id)));
  const allow = (perm: number) => !!access && can(access, perm) && above;
  const inMyCall = v.status === 'connected' && !!voice && voice.channelId === v.channelId;
  const live = !isMe && !!voice?.screen;
  const watching = !!voice && !!v.watching[voice.socketId];

  const voiceItems: MenuEntry[] = voice && !isMe ? [
    { key: 'voice-volume', content: <UserVolumeControls userId={user.id} compact /> },
    {
      label: 'Silenciar',
      useChecked: () => useUserAudio((a) => userAudioOf(a, user.id).muted),
      onClick: () => setUserAudio(user.id, { muted: !userAudioOf(useUserAudio.getState(), user.id).muted }),
    },
    live && 'sep',
    live &&
      (watching
        ? { label: 'Parar de assistir', onClick: () => setWatching(voice.socketId, false) }
        : { label: 'Assistir transmissão', onClick: () => watchStream(voice.serverId, voice.channelId, voice.socketId) }),
    live && watching && { key: 'stream-volume', content: <UserVolumeControls userId={user.id} kind="stream" compact /> },
    live && watching && {
      label: 'Silenciar transmissão',
      useChecked: () => useStreamAudio((a) => userAudioOf(a, user.id).muted),
      onClick: () => setUserAudio(user.id, { muted: !userAudioOf(useStreamAudio.getState(), user.id).muted }, 'stream'),
    },
    inMyCall && !voice.screen && { label: 'Pedir live', onClick: () => askForLive(voice.socketId) },
    // Sussurro: falar só com essa pessoa (e com quem mais estiver marcado) enquanto segura a tecla.
    inMyCall && {
      label: 'Sussurrar para esta pessoa',
      hint: `Segure ${keyLabel(loadWhisperKey())}`,
      useChecked: () => useVoice((s) => s.whisperTargets.includes(voice.socketId)),
      onClick: () => toggleWhisperTarget(voice.socketId),
    },
    // Controle da tela: só de quem está ao vivo e com a live aberta para mim.
    inMyCall && voice.screen && !!v.watching[voice.socketId] && { label: 'Pedir controle da tela', onClick: () => askControl(voice.socketId) },
  ] : [];

  // Apps: as atividades (jogos) da chamada em que estou, comigo ou com quem está nela.
  const apps: MenuEntry = v.status === 'connected' && !!v.serverId && (isMe || inMyCall) && {
    label: 'Apps',
    submenu: [{ label: 'Atividades', onClick: () => openModal({ type: 'activities', serverId: v.serverId!, channelId: v.channelId }) }],
  };

  const friendItems: MenuEntry[] = isMe || user.bot || blocked ? [] : [
    rel === 'friend' && {
      label: 'Remover amizade',
      onClick: () =>
        openModal({
          type: 'confirm',
          title: `Remover ${name} dos amigos?`,
          message: 'Vocês deixam de ser amigos. Dá para mandar outro pedido depois.',
          confirmLabel: 'Remover amizade',
          danger: true,
          onConfirm: () => removeRelationship(user.id),
        }),
    },
    rel === 'incoming' && { label: 'Aceitar pedido de amizade', onClick: () => run(() => acceptFriend(user.id), 'Pedido aceito.') },
    rel === 'outgoing' && { label: 'Cancelar pedido de amizade', onClick: () => run(() => removeRelationship(user.id), 'Pedido cancelado.') },
    !rel && { label: 'Adicionar amigo', onClick: () => run(() => sendFriendRequest(user.username), 'Pedido de amizade enviado.') },
  ];

  const roles = inServer && member && access && can(access, Perm.MANAGE_ROLES)
    ? details.roles.filter((r) => !r.isDefault).sort((a, b) => b.position - a.position)
    : [];
  const otherVoice = inServer && voice ? details.channels.filter((c) => c.type === 'voice' && c.id !== voice.channelId) : [];
  const timedOut = isTimedOut(member);
  const canTimeout = !isMe && allow(Perm.MODERATE_MEMBERS) && !can(accessOf(details, user.id), Perm.ADMINISTRATOR);
  const modView = inServer && access && (can(access, Perm.MANAGE_ROLES) || can(access, Perm.KICK_MEMBERS) || can(access, Perm.BAN_MEMBERS));
  const canNick = inServer && !!member && (isMe ? !!access && can(access, Perm.CHANGE_NICKNAME) : allow(Perm.MANAGE_NICKNAMES));
  const serverVoice = inServer && !!voice;

  return [
    details?.members.some((m) => m.id === user.id) && { label: 'Perfil', onClick: () => openProfileWhenReady(user.id, () => openModal({ type: 'member', serverId: serverId!, userId: user.id })) },
    inServer && { label: 'Mencionar', onClick: () => insertInComposer(`@${user.username} `) },
    !isMe && !blocked && { label: 'Mensagem', onClick: () => void startDm(user.id).catch(fail) },
    !isMe && !blocked && !user.bot && { label: 'Ligar', onClick: () => void startDm(user.id).then((dm) => startDmCall(dm.id)).catch(fail) },
    'sep',
    ...voiceItems,
    !!voice && s.isAdmin && {
      label: 'Sensor de pinto mole',
      icon: <Crown size={15} />,
      useChecked: () => useSoft((x) => !!x.users[user.id]),
      onClick: () => toggleSoft(user.id),
    },
    isMe && { label: 'Silenciar', useChecked: () => useVoice((x) => x.muted || x.deafened), onClick: () => void toggleMute() },
    isMe && { label: 'Desativar áudio', useChecked: () => useVoice((x) => x.deafened), onClick: toggleDeafen },
    isMe && canNick && { label: 'Editar perfil por servidor', onClick: () => openModal({ type: 'nickname', serverId: serverId!, userId: user.id }) },
    isMe && apps,
    !isMe && 'sep',
    !isMe && apps,
    'sep',
    ...friendItems,
    !isMe && (blocked
      ? { label: 'Desbloquear', onClick: () => run(() => removeRelationship(user.id), `${name} foi desbloqueado.`) }
      : {
          label: 'Bloquear',
          onClick: () =>
            openModal({
              type: 'confirm',
              title: `Bloquear ${name}?`,
              message:
                'A pessoa não vai conseguir mandar mensagem direta nem pedido de amizade para você, e a amizade (se houver) é desfeita. ' +
                'As mensagens dela nos servidores aparecem recolhidas. Ela não é avisada.',
              confirmLabel: 'Bloquear',
              danger: true,
              onConfirm: () => blockUser(user.id),
            }),
        }),
    'sep',
    // Eu: cargos e mover ficam antes da moderação (como no Discord).
    ...(isMe ? [rolesEntry(), moveEntry(), 'sep' as const] : []),
    modView && { label: 'Abrir na visualização de moderador', onClick: () => openModal({ type: 'serverSettings', serverId: serverId!, tab: 'members', member: user.id }) },
    !isMe && canNick && { label: 'Alterar apelido', onClick: () => openModal({ type: 'nickname', serverId: serverId!, userId: user.id }) },
    canTimeout && (timedOut
      ? { label: `Remover castigo de ${name}`, danger: true, onClick: () => run(() => setMemberTimeout(serverId!, user.id, null), 'Castigo removido.') }
      : {
          label: `Castigar ${name}`,
          danger: true,
          submenu: TIMEOUTS.map((t) => ({
            label: t.label,
            onClick: () => run(() => setMemberTimeout(serverId!, user.id, Date.now() + t.ms), `${name} ficou de castigo por ${t.label}.`),
          })),
        }),
    !isMe && allow(Perm.KICK_MEMBERS) && {
      label: `Expulsar ${name}`,
      danger: true,
      onClick: () =>
        openModal({
          type: 'confirm',
          title: `Expulsar ${name}?`,
          message: 'A pessoa sai do servidor, mas pode voltar com um convite.',
          confirmLabel: 'Expulsar',
          danger: true,
          onConfirm: () => kickMember(serverId!, user.id).then(() => toast(`${name} foi expulso.`)),
        }),
    },
    !isMe && allow(Perm.BAN_MEMBERS) && {
      label: `Banir ${name}`,
      danger: true,
      onClick: () =>
        openModal({
          type: 'confirm',
          title: `Banir ${name}?`,
          message: 'A pessoa sai do servidor e não consegue voltar. Para dar um motivo ou apagar as mensagens dela, use a visualização de moderador.',
          confirmLabel: 'Banir',
          danger: true,
          onConfirm: () => banMember(serverId!, user.id).then(() => toast(`${name} foi banido.`)),
        }),
    },
    !isMe && 'sep',
    ...(!isMe ? [rolesEntry(), moveEntry()] : []),
    serverVoice && allow(Perm.MUTE_MEMBERS) && {
      label: 'Silenciar voz no servidor',
      danger: true,
      useChecked: () => useApp((x) => !!voiceOf(x.details[serverId!], user.id)?.serverMuted),
      onClick: () => {
        const now = voiceOf(useApp.getState().details[serverId!], user.id);
        if (now) run(() => moderateVoice(serverId!, user.id, { mute: !now.serverMuted }));
      },
    },
    serverVoice && allow(Perm.DEAFEN_MEMBERS) && {
      label: 'Desativar áudio no servidor',
      danger: true,
      useChecked: () => useApp((x) => !!voiceOf(x.details[serverId!], user.id)?.serverDeafened),
      onClick: () => {
        const now = voiceOf(useApp.getState().details[serverId!], user.id);
        if (now) run(() => moderateVoice(serverId!, user.id, { deaf: !now.serverDeafened }));
      },
    },
    serverVoice && !isMe && allow(Perm.MOVE_MEMBERS) && {
      label: 'Desconectar',
      danger: true,
      onClick: () => run(() => disconnectMember(serverId!, user.id), `${name} foi desconectado da chamada.`),
    },
    'sep',
    { label: 'Copiar nome de usuário', onClick: () => copy(user.username, 'Nome de usuário copiado.') },
  ];

  function rolesEntry(): MenuEntry {
    if (!roles.length || !access) return null;
    return {
      label: 'Cargos',
      submenu: roles.map((role) => ({
        label: role.name,
        icon: <span className="role-dot" style={{ background: role.color ?? 'var(--text-3)' }} />,
        disabled: !canManageRole(access, role),
        useChecked: () => useApp((x) => !!x.details[serverId!]?.members.find((m) => m.id === user.id)?.roleIds.includes(role.id)),
        onClick: () => {
          const has = !!useApp.getState().details[serverId!]?.members.find((m) => m.id === user.id)?.roleIds.includes(role.id);
          roleQueue = roleQueue
            .then(() => {
              const ids = useApp.getState().details[serverId!]?.members.find((m) => m.id === user.id)?.roleIds;
              if (!ids) return;
              return setMemberRoles(serverId!, user.id, has ? ids.filter((id) => id !== role.id) : [...new Set([...ids, role.id])]);
            })
            .catch(fail);
        },
      })),
    };
  }

  function moveEntry(): MenuEntry {
    // Mover: quem tem "Mover membros" (e cargo acima), ou eu mesmo.
    if (!voice || !otherVoice.length || !(isMe || allow(Perm.MOVE_MEMBERS))) return null;
    return {
      label: 'Mover para',
      submenu: otherVoice.map((c) => ({
        label: c.name,
        onClick: () => run(() => moderateVoice(serverId!, user.id, { channelId: c.id }), isMe ? `Você foi para ${c.name}.` : `${name} foi movido para ${c.name}.`),
      })),
    };
  }
}

/** Pessoa numa chamada (lista do canal ou quadro): o mesmo menu, com o volume e a live dela. */
export function voiceMemberMenu(user: MenuUser, p: VoiceParticipant): MenuEntry[] {
  return memberMenu(user, p.serverId, p);
}

/** "…" do cartão de perfil: o que não está no próprio cartão. */
export function profileMoreMenu(user: MenuUser, serverId: string): MenuEntry[] {
  return [
    serverId !== DM_SERVER && { label: 'Mencionar', icon: <AtSign size={15} />, onClick: () => insertInComposer(`@${user.username} `) },
    { label: 'Copiar nome de usuário', icon: <Copy size={15} />, onClick: () => copy(user.username, 'Nome de usuário copiado.') },
  ];
}

function muteEntry(type: 'server' | 'channel', id: string): MenuEntry {
  const muted = isMutedPref(prefOf(useNotifPrefs.getState(), type, id));
  const what = type === 'server' ? 'servidor' : 'canal';
  return {
    label: muted ? `Tirar o silêncio do ${what}` : `Silenciar ${what}`,
    icon: muted ? <Bell size={15} /> : <BellOff size={15} />,
    onClick: () =>
      void saveNotifPref(type, id, { mutedUntil: muted ? null : -1 })
        .then(() => toast(muted ? `O ${what} voltou a notificar.` : `${what === 'canal' ? 'Canal silenciado' : 'Servidor silenciado'} até você desfazer.`))
        .catch(fail),
  };
}

export function channelMenu(channel: Channel): MenuEntry[] {
  const access = myAccess(channel.serverId, channel.id);
  const manage = can(access, Perm.MANAGE_CHANNELS);
  const s = useApp.getState();
  const unread = !!s.unread[channel.id] || !!s.mentions[channel.id];
  if (channel.type === 'category') {
    return [
      manage && { label: 'Editar categoria', icon: <Pencil size={15} />, onClick: () => openModal({ type: 'editChannel', channelId: channel.id, serverId: channel.serverId }) },
      manage && { label: 'Excluir categoria', icon: <Trash size={15} />, onClick: () => confirmDeleteChannel(channel), danger: true },
    ];
  }
  return [
    channel.type === 'voice' && { label: 'Entrar na chamada', icon: <Phone size={15} />, onClick: () => void openVoiceChannel(channel.serverId, channel.id) },
    channel.type === 'voice' && {
      label: 'Abrir a conversa do canal',
      icon: <MessageSquare size={15} />,
      onClick: () => {
        void openVoiceChannel(channel.serverId, channel.id);
        setVoiceChat(true);
      },
    },
    unread && { label: 'Marcar como lido', icon: <CheckCheck size={15} />, onClick: () => void markChannelRead(channel.id).catch(fail) },
    'sep',
    muteEntry('channel', channel.id),
    { label: 'Configurações de notificação', icon: <Bell size={15} />, onClick: () => openModal({ type: 'notifications', serverId: channel.serverId, channelId: channel.id }) },
    'sep',
    can(access, Perm.CREATE_INVITE) && { label: 'Convidar pessoas', icon: <UserPlus size={15} />, onClick: () => openModal({ type: 'invite', serverId: channel.serverId }) },
    manage && { label: 'Editar canal', icon: <Pencil size={15} />, onClick: () => openModal({ type: 'editChannel', channelId: channel.id, serverId: channel.serverId }) },
    manage && { label: 'Duplicar canal', icon: <CopyPlus size={15} />, onClick: () => void duplicateChannel(channel).catch(fail) },
    manage && { label: 'Excluir canal', icon: <Trash size={15} />, onClick: () => confirmDeleteChannel(channel), danger: true },
  ];
}

export function serverMenu(server: ServerSummary): MenuEntry[] {
  const access = myAccess(server.id);
  const settings =
    can(access, Perm.MANAGE_SERVER) || can(access, Perm.MANAGE_ROLES) || can(access, Perm.KICK_MEMBERS) || can(access, Perm.BAN_MEMBERS);
  return [
    { label: 'Marcar tudo como lido', icon: <CheckCheck size={15} />, onClick: () => void markServerRead(server.id).catch(fail) },
    'sep',
    can(access, Perm.CREATE_INVITE) && { label: 'Convidar pessoas', icon: <UserPlus size={15} />, onClick: () => openModal({ type: 'invite', serverId: server.id }) },
    muteEntry('server', server.id),
    { label: 'Configurações de notificação', icon: <Bell size={15} />, onClick: () => openModal({ type: 'notifications', serverId: server.id }) },
    settings && { label: 'Configurações do servidor', icon: <Settings size={15} />, onClick: () => openModal({ type: 'serverSettings', serverId: server.id }) },
    'sep',
    access.isOwner
      ? { label: 'Excluir servidor', icon: <Trash size={15} />, onClick: () => confirmDeleteServer(server), danger: true }
      : { label: 'Sair do servidor', icon: <LogOut size={15} />, onClick: () => confirmLeaveServer(server), danger: true },
  ];
}
