/**
 * I2: o que cada menu de contexto oferece (pessoa, canal, servidor).
 * Cada função roda na hora de abrir, então lê permissões e estado atuais.
 */
import { AtSign, Bell, BellOff, CheckCheck, Copy, Eye, EyeOff, LogOut, MessageSquare, Pencil, Phone, PhoneOff, MonitorUp, Settings, Trash, User as UserIcon, UserPlus } from 'lucide-react';
import {
  confirmDeleteChannel,
  disconnectMember,
  moderateVoice,
  confirmDeleteServer,
  confirmLeaveServer,
  markChannelRead,
  markServerRead,
  openVoiceChannel,
  setVoiceChat,
  startDm,
  watchStream,
} from '../actions';
import { askForLive, setWatching } from '../voice/engine';
import { useVoice } from '../voice/store';
import { UserVolumeControls } from './UserVolume';
import { isMutedPref, prefOf, saveNotifPref, useNotifPrefs } from '../notifPrefs';
import { accessOf, can, myAccess, outranks, Perm } from '../permissions';
import { DM_SERVER, openModal, toast, useApp } from '../state';
import type { Channel, ServerSummary, VoiceParticipant } from '../types';
import { errorMessage } from '../util';
import { closeContextMenu, type MenuEntry } from './ContextMenu';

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

export function memberMenu(user: { id: string; username: string; displayName: string }, serverId: string | null): MenuEntry[] {
  const s = useApp.getState();
  const isMe = user.id === s.me?.id;
  const inServer = !!serverId && serverId !== DM_SERVER;
  return [
    inServer && { label: 'Ver perfil', icon: <UserIcon size={15} />, onClick: () => openModal({ type: 'member', serverId: serverId!, userId: user.id }) },
    !isMe && { label: 'Enviar mensagem', icon: <MessageSquare size={15} />, onClick: () => void startDm(user.id).catch(fail) },
    inServer && { label: 'Mencionar', icon: <AtSign size={15} />, onClick: () => insertInComposer(`@${user.username} `) },
    'sep',
    { label: 'Copiar nome de usuário', icon: <Copy size={15} />, onClick: () => copy(user.username, 'Nome de usuário copiado.') },
  ];
}

/**
 * Pessoa numa chamada (lista do canal ou quadro): o volume dela no topo, assistir à
 * live se estiver transmitindo, e depois as ações de sempre da pessoa.
 */
export function voiceMemberMenu(
  user: { id: string; username: string; displayName: string },
  p: VoiceParticipant,
): MenuEntry[] {
  const isMe = user.id === useApp.getState().me?.id || p.socketId === useVoice.getState().selfId;
  const watching = !!useVoice.getState().watching[p.socketId];
  const live = !isMe && p.screen;
  return [
    !isMe && { key: 'voice-volume', content: <UserVolumeControls userId={user.id} /> },
    live && 'sep',
    live &&
      (watching
        ? { label: 'Parar de assistir', icon: <EyeOff size={15} />, onClick: () => setWatching(p.socketId, false) }
        : { label: 'Assistir transmissão', icon: <Eye size={15} />, onClick: () => watchStream(p.serverId, p.channelId, p.socketId) }),
    live && watching && { key: 'stream-volume', content: <UserVolumeControls userId={user.id} kind="stream" /> },
    ...voiceModeration(user.id, p, isMe),
    !isMe && !p.screen && useVoice.getState().channelId === p.channelId && 'sep',
    !isMe && !p.screen && useVoice.getState().channelId === p.channelId && { label: 'Pedir live', icon: <MonitorUp size={15} />, onClick: () => askForLive(p.socketId) },
    'sep',
    ...memberMenu(user, p.serverId),
  ];
}

/** Quem tem "Mover membros" (e cargo acima): mover para outro canal de voz e desconectar da chamada. */
function voiceModeration(userId: string, p: VoiceParticipant, isMe: boolean): MenuEntry[] {
  if (p.serverId === DM_SERVER) return [];
  const details = useApp.getState().details[p.serverId];
  if (!details) return [];
  const access = myAccess(p.serverId);
  const allowed = isMe || (can(access, Perm.MOVE_MEMBERS) && outranks(access, accessOf(details, userId)));
  if (!allowed) return [];
  const others = details.channels.filter((c) => c.type === 'voice' && c.id !== p.channelId);
  const run = (fn: () => Promise<unknown>, ok: string) => void fn().then(() => toast(ok)).catch(fail);
  return [
    'sep',
    others.length > 0 && {
      key: 'voice-move',
      content: (
        <select
          className="voice-move menu-select"
          value=""
          aria-label="Mover para outro canal de voz"
          onChange={(e) => {
            const channelId = e.target.value;
            const name = others.find((c) => c.id === channelId)?.name ?? '';
            if (channelId) closeContextMenu();
            if (channelId) run(() => moderateVoice(p.serverId, userId, { channelId }), `Movido para ${name}.`);
          }}
        >
          <option value="">Mover para…</option>
          {others.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      ),
    },
    {
      label: isMe ? 'Sair da chamada' : 'Desconectar da chamada',
      icon: <PhoneOff size={15} />,
      danger: true,
      onClick: () => run(() => disconnectMember(p.serverId, userId), isMe ? 'Você saiu da chamada.' : 'Desconectado da chamada.'),
    },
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
