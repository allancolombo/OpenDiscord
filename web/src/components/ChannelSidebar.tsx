import { useMemo, useState, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  ChevronDown,
  Hash,
  HeadphoneOff,
  Headphones,
  LogOut,
  Mic,
  MicOff,
  Pencil,
  PhoneOff,
  Plus,
  ScreenShare,
  ScreenShareOff,
  Settings2,
  Signal,
  Trash,
  UserPlus,
  Video,
  VideoOff,
  Volume2,
  X,
} from 'lucide-react';
import {
  confirmDeleteChannel,
  confirmDeleteServer,
  confirmLeaveServer,
  logout,
  openVoiceChannel,
  selectChannel,
  watchStream,
} from '../actions';
import { openModal, useApp } from '../state';
import type { Channel, Member, ServerDetails, VoiceParticipant } from '../types';
import { cls } from '../util';
import { leaveVoice, toggleCamera, toggleDeafen, toggleMute, toggleScreen } from '../voice/engine';
import { useVoice } from '../voice/store';
import { Avatar } from './Avatar';

export function ChannelSidebar({ details, activeChannelId }: { details?: ServerDetails; activeChannelId?: string }) {
  return (
    <aside className="sidebar">
      {details ? (
        <ServerChannels details={details} activeChannelId={activeChannelId} />
      ) : (
        <div className="sidebar-empty">
          <header className="sidebar-header static">OpenDiscord</header>
        </div>
      )}
      <VoicePanel />
      <UserPanel />
    </aside>
  );
}

function ServerChannels({ details, activeChannelId }: { details: ServerDetails; activeChannelId?: string }) {
  const me = useApp((s) => s.me)!;
  const unread = useApp((s) => s.unread);
  const [menuOpen, setMenuOpen] = useState(false);
  const { server } = details;
  const isOwner = server.ownerId === me.id;
  const members = useMemo(() => new Map(details.members.map((m) => [m.id, m])), [details.members]);
  const text = details.channels.filter((c) => c.type === 'text');
  const voice = details.channels.filter((c) => c.type === 'voice');

  const menu = (fn: () => void) => () => {
    setMenuOpen(false);
    fn();
  };

  return (
    <>
      <header className={cls('sidebar-header', menuOpen && 'open')} onClick={() => setMenuOpen((o) => !o)}>
        <span className="truncate">{server.name}</span>
        {menuOpen ? <X size={18} /> : <ChevronDown size={18} />}
      </header>

      {menuOpen && (
        <>
          <div className="menu-backdrop" onClick={() => setMenuOpen(false)} />
          <div className="menu" role="menu">
            <button className="menu-item accent" onClick={menu(() => openModal({ type: 'invite', serverId: server.id }))}>
              Convidar pessoas <UserPlus size={16} />
            </button>
            {isOwner && (
              <>
                <button
                  className="menu-item"
                  onClick={menu(() => openModal({ type: 'createChannel', serverId: server.id, channelType: 'text' }))}
                >
                  Criar canal <Plus size={16} />
                </button>
                <button className="menu-item" onClick={menu(() => openModal({ type: 'renameServer', serverId: server.id }))}>
                  Renomear servidor <Pencil size={16} />
                </button>
                <div className="menu-sep" />
                <button className="menu-item danger" onClick={menu(() => confirmDeleteServer(server))}>
                  Excluir servidor <Trash size={16} />
                </button>
              </>
            )}
            {!isOwner && (
              <>
                <div className="menu-sep" />
                <button className="menu-item danger" onClick={menu(() => confirmLeaveServer(server))}>
                  Sair do servidor <LogOut size={16} />
                </button>
              </>
            )}
          </div>
        </>
      )}

      <div className="channel-scroll">
        <ChannelGroup
          title="Canais de texto"
          onAdd={isOwner ? () => openModal({ type: 'createChannel', serverId: server.id, channelType: 'text' }) : undefined}
        >
          {text.map((c) => (
            <TextChannelItem
              key={c.id}
              channel={c}
              active={c.id === activeChannelId}
              unread={!!unread[c.id]}
              canManage={isOwner}
            />
          ))}
        </ChannelGroup>

        <ChannelGroup
          title="Canais de voz"
          onAdd={isOwner ? () => openModal({ type: 'createChannel', serverId: server.id, channelType: 'voice' }) : undefined}
        >
          {voice.map((c) => (
            <VoiceChannelItem
              key={c.id}
              channel={c}
              active={c.id === activeChannelId}
              participants={details.voice[c.id] ?? []}
              members={members}
              canManage={isOwner}
            />
          ))}
        </ChannelGroup>
      </div>
    </>
  );
}

function ChannelGroup({ title, onAdd, children }: { title: string; onAdd?: () => void; children: ReactNode }) {
  return (
    <section className="channel-group">
      <div className="channel-group-title">
        <span>{title}</span>
        {onAdd && (
          <button className="icon-btn xs" onClick={onAdd} title="Criar canal" aria-label={`Criar canal em ${title}`}>
            <Plus size={15} />
          </button>
        )}
      </div>
      {children}
    </section>
  );
}

function TextChannelItem({
  channel,
  active,
  unread,
  canManage,
}: {
  channel: Channel;
  active: boolean;
  unread: boolean;
  canManage: boolean;
}) {
  return (
    <div
      className={cls('channel', active && 'active', unread && 'unread')}
      onClick={() => selectChannel(channel.serverId, channel.id)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === 'Enter' && selectChannel(channel.serverId, channel.id)}
    >
      <Hash size={18} className="channel-icon" />
      <span className="channel-name">{channel.name}</span>
      {canManage && (
        <button
          className="channel-action"
          title="Excluir canal"
          aria-label={`Excluir #${channel.name}`}
          onClick={(e) => {
            e.stopPropagation();
            confirmDeleteChannel(channel);
          }}
        >
          <Trash size={14} />
        </button>
      )}
    </div>
  );
}

function VoiceChannelItem({
  channel,
  active,
  participants,
  members,
  canManage,
}: {
  channel: Channel;
  active: boolean;
  participants: VoiceParticipant[];
  members: Map<string, Member>;
  canManage: boolean;
}) {
  const { connectedHere, speaking } = useVoice(
    useShallow((s) => ({ connectedHere: s.status !== 'idle' && s.channelId === channel.id, speaking: s.speaking })),
  );
  const open = () => void openVoiceChannel(channel.serverId, channel.id);

  return (
    <div className="voice-channel">
      <div
        className={cls('channel', active && 'active', connectedHere && 'connected')}
        onClick={open}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => e.key === 'Enter' && open()}
        title={connectedHere ? 'Você está neste canal' : 'Entrar no canal de voz'}
      >
        <Volume2 size={18} className="channel-icon" />
        <span className="channel-name">{channel.name}</span>
        {participants.length > 0 && <span className="channel-count">{participants.length}</span>}
        {canManage && (
          <button
            className="channel-action"
            title="Excluir canal"
            aria-label={`Excluir ${channel.name}`}
            onClick={(e) => {
              e.stopPropagation();
              confirmDeleteChannel(channel);
            }}
          >
            <Trash size={14} />
          </button>
        )}
      </div>
      {participants.length > 0 && (
        <ul className="voice-users">
          {participants.map((p) => {
            const m = members.get(p.userId);
            return (
              <li
                key={p.socketId}
                className={cls('voice-user', p.screen && 'streaming')}
                onClick={() => (p.screen ? watchStream(channel.serverId, channel.id, p.socketId) : open())}
                title={p.screen ? `Assistir à transmissão de ${m?.displayName ?? 'usuário'}` : undefined}
              >
                <Avatar user={m} size={22} speaking={connectedHere && !!speaking[p.socketId]} />
                <span className="voice-user-name truncate">{m?.displayName ?? 'Usuário'}</span>
                <span className="voice-user-icons">
                  {p.screen && <span className="badge-live sm">AO VIVO</span>}
                  {p.camera && <Video size={14} />}
                  {p.deafened ? <HeadphoneOff size={14} /> : p.muted && <MicOff size={14} />}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function VoicePanel() {
  const v = useVoice(
    useShallow((s) => ({
      status: s.status,
      serverId: s.serverId,
      channelId: s.channelId,
      camera: s.camera,
      screen: s.screen,
      connStates: s.connStates,
    })),
  );
  const details = useApp((s) => (v.serverId ? s.details[v.serverId] : undefined));
  if (v.status === 'idle' || !v.serverId || !v.channelId) return null;

  const channel = details?.channels.find((c) => c.id === v.channelId);
  const states = Object.values(v.connStates);
  const label =
    v.status === 'connecting'
      ? 'Conectando…'
      : states.some((s) => s === 'failed')
        ? 'Falha ao conectar com alguém'
        : states.some((s) => s === 'new' || s === 'connecting')
          ? 'Conectando aos participantes…'
          : 'Voz conectada';
  const ok = v.status === 'connected' && label === 'Voz conectada';

  return (
    <div className="voice-panel">
      <div className="voice-panel-row">
        <button className="voice-panel-info" onClick={() => selectChannel(v.serverId!, v.channelId!)}>
          <span className={cls('voice-panel-status', ok ? 'ok' : 'warn')}>
            <Signal size={14} /> {label}
          </span>
          <span className="voice-panel-where truncate">
            {channel?.name ?? 'Canal'} / {details?.server.name ?? ''}
          </span>
        </button>
        <button className="icon-btn" onClick={leaveVoice} title="Desconectar" aria-label="Desconectar da chamada">
          <PhoneOff size={18} />
        </button>
      </div>
      <div className="voice-panel-actions">
        <button
          className={cls('pill-btn', v.camera && 'on')}
          onClick={() => void toggleCamera()}
          disabled={v.status !== 'connected'}
        >
          {v.camera ? <Video size={16} /> : <VideoOff size={16} />} Câmera
        </button>
        <button
          className={cls('pill-btn', v.screen && 'live')}
          onClick={() => void toggleScreen()}
          disabled={v.status !== 'connected'}
        >
          {v.screen ? <ScreenShareOff size={16} /> : <ScreenShare size={16} />} {v.screen ? 'Parar' : 'Transmitir'}
        </button>
      </div>
    </div>
  );
}

function UserPanel() {
  const me = useApp((s) => s.me)!;
  const connected = useApp((s) => s.connected);
  const { muted, deafened, speaking } = useVoice(
    useShallow((s) => ({ muted: s.muted, deafened: s.deafened, speaking: !!(s.selfId && s.speaking[s.selfId]) })),
  );
  const micOff = muted || deafened;

  return (
    <div className="user-panel">
      <Avatar user={me} size={34} status={connected ? 'online' : 'offline'} speaking={speaking} />
      <div className="user-names">
        <div className="truncate strong">{me.displayName}</div>
        <div className="truncate dim small">{connected ? `@${me.username}` : 'Reconectando…'}</div>
      </div>
      <button
        className={cls('icon-btn', micOff && 'danger')}
        onClick={() => void toggleMute()}
        title={micOff ? 'Ativar microfone' : 'Silenciar microfone'}
        aria-label={micOff ? 'Ativar microfone' : 'Silenciar microfone'}
      >
        {micOff ? <MicOff size={18} /> : <Mic size={18} />}
      </button>
      <button
        className={cls('icon-btn', deafened && 'danger')}
        onClick={toggleDeafen}
        title={deafened ? 'Ativar áudio' : 'Desativar áudio (ensurdecer)'}
        aria-label={deafened ? 'Ativar áudio' : 'Desativar áudio'}
      >
        {deafened ? <HeadphoneOff size={18} /> : <Headphones size={18} />}
      </button>
      <button
        className="icon-btn"
        title="Voz e vídeo"
        aria-label="Configurações de voz e vídeo"
        onClick={() => openModal({ type: 'voiceSettings' })}
      >
        <Settings2 size={18} />
      </button>
      <button
        className="icon-btn"
        title="Sair da conta"
        aria-label="Sair da conta"
        onClick={() =>
          openModal({
            type: 'confirm',
            title: 'Sair da conta',
            message: 'Você será desconectado deste navegador.',
            confirmLabel: 'Sair',
            onConfirm: logout,
          })
        }
      >
        <LogOut size={18} />
      </button>
    </div>
  );
}
