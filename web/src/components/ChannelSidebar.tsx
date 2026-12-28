import { useCallback, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  Bell,
  Building2,
  Dices,
  ChevronDown,
  FolderPlus,
  Hash,
  Tag,
  HeadphoneOff,
  Headphones,
  Lock,
  LogOut,
  Mic,
  MicOff,
  KeyRound,
  Pencil,
  PhoneOff,
  Plus,
  ScreenShare,
  ScreenShareOff,
  Settings,

  Signal,
  SignalLow,
  SignalMedium,
  AudioWaveform,
  Sparkles,
  TvMinimalPlay,
  Tv,
  Palette,
  Trash,
  UserPlus,
  Video,
  VideoOff,
  Volume2,
  X,
  Download,
  CheckCheck,
  Smile,
  Bot,
  Gamepad2,
  Ticket,
  Eye,
} from 'lucide-react';
import {
  confirmDeleteChannel,
  confirmDeleteServer,
  confirmLeaveServer,
  logout,
  openVoiceChannel,
  reorderChannels,
  selectChannel,
  watchStream,
} from '../actions';
import { isChannelMuted, useNotifPrefs } from '../notifPrefs';
import { accessOf, can, isPrivateChannel, myAccess, outranks, Perm, useAccess } from '../permissions';
import { DM_SERVER, openModal, toast, useApp } from '../state';
import type { Channel, Member, ServerDetails, VoiceParticipant } from '../types';
import { useAppear } from '../motion';
import { liftCard, pointerIn, settle } from '../motion';
import { cls, errorMessage, readLocal, writeLocal } from '../util';
import { leaveVoice, setPushToTalk, setWatching, setWatchingYoutube, toggleCamera, toggleDeafen, toggleMute, toggleScreen } from '../voice/engine';
import { AndroidAudioRouteButton } from './AndroidAudioRoute';
import { canShareScreen, screenShareHint } from '../voice/androidMedia';
import { keyLabel, NOISE_MODES } from '../voice/settings';
import { useVoice } from '../voice/store';
import { ACTIVITY_TILE } from '../voice/activity';
import type { NetLevel, NetStat } from '../voice/netStats';
import { Avatar } from './Avatar';
import { GameAvatar, gameRowStyle, VoiceClock, WithGameCard } from './GameActivity';
import { contextMenuProps } from './ContextMenu';
import { channelMenu, voiceMemberMenu } from './menus';
import { VoiceUserPopover } from './VoiceUserPopover';
import { StreamPeekCard, useStreamPeek } from './LivePreview';
import { StreamViewers, watchedStreamers } from './StreamViewers';
import { openNoiseMenu, openSoundboard } from './voiceMenus';
import { openYoutubeMenu } from './Youtube';
import { HomeSidebar } from './Friends';
import { myPresence, PRESENCE_LABEL, setMyStatus, STATUS_OPTIONS } from '../presence';
import { installApp, useCanInstall } from '../mobile';
import { DESKTOP_DOWNLOAD, isWindowsBrowser, useDesktopDownload } from './DesktopApp';
import { useDefaultBots } from '../botLinks';
import { ListeningIcon } from './BotMusic';
import { liveStatus, markServerRead, moderateVoice } from '../actions';
import { OFFICE_VIEW, useOffice } from '../office/store';
import { TABLE_VIEW, useTable } from '../table/store';
import { Roll } from './Roll';

export function ChannelSidebar({
  details,
  loadingId,
  activeChannelId,
}: {
  details?: ServerDetails;
  /** servidor aberto cujos canais ainda não chegaram */
  loadingId?: string;
  activeChannelId?: string;
}) {
  return (
    <aside className="sidebar">
      {details ? (
        <ServerChannels details={details} activeChannelId={activeChannelId} />
      ) : loadingId ? (
        <ServerLoading serverId={loadingId} />
      ) : (
        <HomeSidebar />
      )}
      <VoicePanel />
      <UserPanel />
    </aside>
  );
}

/** O nome do servidor já aparece; os canais, quando chegarem. */
function ServerLoading({ serverId }: { serverId: string }) {
  const name = useApp((s) => s.servers.find((x) => x.id === serverId)?.name);
  return (
    <>
      <header className="sidebar-header static">
        <span className="truncate">{name}</span>
      </header>
      <div className="channel-scroll channel-skeletons" role="status" aria-label="Carregando canais">
        {[38, 56, 44, 62, 34, 50].map((w, i) => (
          <i key={i} style={{ width: `${w}%` }} />
        ))}
      </div>
    </>
  );
}

function ServerChannels({ details, activeChannelId }: { details: ServerDetails; activeChannelId?: string }) {
  const unread = useApp((s) => s.unread);
  const mentions = useApp((s) => s.mentions);
  const prefs = useNotifPrefs();
  const [menuOpen, setMenuOpen] = useState(false);
  const { server } = details;
  const access = useAccess(server.id);
  const canChannels = can(access, Perm.MANAGE_CHANNELS);
  const canSettings =
    can(access, Perm.MANAGE_SERVER) ||
    can(access, Perm.MANAGE_ROLES) ||
    can(access, Perm.KICK_MEMBERS) ||
    can(access, Perm.BAN_MEMBERS);
  const members = useMemo(() => new Map(details.members.map((m) => [m.id, m])), [details.members]);
  // O Lorito e o Groove vêm em todo servidor; se um foi expulso, quem gerencia o servidor pode trazê-lo de volta.
  const defaultBots = useDefaultBots((s) => s.bots);
  const missingBots = can(access, Perm.MANAGE_SERVER) ? defaultBots.filter((b) => !members.has(b.id)) : [];
  const [collapsed, toggleCollapsed] = useCollapsedCategories();
  const listRef = useRef<HTMLDivElement>(null);
  useAppear(listRef, server.id);
  // No escritório a conversa por voz é no mapa: o canal de voz dele (e qualquer outro) não aparece na lista.
  const listed = details.server.kind === 'office' ? details.channels.filter((c) => c.type !== 'voice') : details.channels;
  const categories = listed.filter((c) => c.type === 'category').sort((a, b) => a.position - b.position);
  const categoryIds = new Set(categories.map((c) => c.id));
  const loose = sortChannels(listed.filter((c) => c.type !== 'category' && (!c.parentId || !categoryIds.has(c.parentId))));

  const dnd = useChannelDnd(details, canChannels);
  const meId = useApp((s) => s.me?.id);
  // "Gerenciar canais" pode ser dado ou tirado canal a canal.
  const canManage = (c: Channel) => can(accessOf(details, meId, c.id), Perm.MANAGE_CHANNELS);

  const renderChannel = (c: Channel) =>
    c.type === 'text' ? (
      <TextChannelItem
        key={c.id}
        channel={c}
        active={c.id === activeChannelId}
        unread={!!unread[c.id] && !isChannelMuted(server.id, c.id, prefs)}
        muted={isChannelMuted(server.id, c.id, prefs)}
        mentions={mentions[c.id]?.count ?? 0}
        canManage={canManage(c)}
        isPrivate={isPrivateChannel(details, c)}
        dnd={dnd.bind(c)}
      />
    ) : (
      <VoiceChannelItem
        key={c.id}
        channel={c}
        active={c.id === activeChannelId}
        participants={details.voice[c.id] ?? []}
        members={members}
        unread={!!unread[c.id] && !isChannelMuted(server.id, c.id, prefs)}
        mentions={mentions[c.id]?.count ?? 0}
        canManage={canManage(c)}
        isPrivate={isPrivateChannel(details, c)}
        dnd={dnd.bind(c)}
      />
    );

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
            {can(access, Perm.CREATE_INVITE) && (
              <button className="menu-item accent" onClick={menu(() => openModal({ type: 'invite', serverId: server.id }))}>
                Convidar pessoas <UserPlus size={16} />
              </button>
            )}
            {canSettings && (
              <button className="menu-item" onClick={menu(() => openModal({ type: 'serverSettings', serverId: server.id }))}>
                Configurações do servidor <Settings size={16} />
              </button>
            )}
            {missingBots.map((bot) => (
              <button
                key={bot.id}
                className="menu-item"
                onClick={menu(() => openModal({ type: 'addBot', applicationId: bot.id, permissions: bot.permissions, serverId: server.id }))}
              >
                Adicionar o {bot.name} <Bot size={16} />
              </button>
            ))}
            <button
              className="menu-item"
              onClick={menu(() => void markServerRead(server.id).catch((err) => toast(errorMessage(err))))}
            >
              Marcar tudo como lido <CheckCheck size={16} />
            </button>
            <button
              className="menu-item"
              onClick={menu(() => openModal({ type: 'notifications', serverId: server.id }))}
            >
              Configurações de notificação <Bell size={16} />
            </button>
            {canChannels && (
              <button
                className="menu-item"
                onClick={menu(() => openModal({ type: 'createChannel', serverId: server.id, channelType: 'text' }))}
              >
                Criar canal <Plus size={16} />
              </button>
            )}
            {canChannels && (
              <button
                className="menu-item"
                onClick={menu(() => openModal({ type: 'createChannel', serverId: server.id, channelType: 'category' }))}
              >
                Criar categoria <FolderPlus size={16} />
              </button>
            )}
            <div className="menu-sep" />
            {access.isOwner ? (
              <button className="menu-item danger" onClick={menu(() => confirmDeleteServer(server))}>
                Excluir servidor <Trash size={16} />
              </button>
            ) : (
              <button className="menu-item danger" onClick={menu(() => confirmLeaveServer(server))}>
                Sair do servidor <LogOut size={16} />
              </button>
            )}
          </div>
        </>
      )}

      <div className="channel-scroll" ref={listRef} {...dnd.area}>
        {server.kind === 'office' && (
          <section className="channel-group loose">
            <OfficeChannelItem serverId={server.id} active={activeChannelId === OFFICE_VIEW} />
          </section>
        )}
        {server.kind === 'table' && (
          <section className="channel-group loose">
            <TableChannelItem serverId={server.id} active={activeChannelId === TABLE_VIEW} />
          </section>
        )}
        {loose.length > 0 && <section className="channel-group loose">{loose.map(renderChannel)}</section>}
        {categories.map((cat) => {
          const children = sortChannels(listed.filter((c) => c.parentId === cat.id));
          const isCollapsed = collapsed.has(cat.id);
          // Recolhida, a categoria ainda mostra o canal aberto e as chamadas com gente.
          const visible = isCollapsed
            ? children.filter((c) => c.id === activeChannelId || (details.voice[c.id]?.length ?? 0) > 0)
            : children;
          return (
            <CategoryGroup
              key={cat.id}
              category={cat}
              collapsed={isCollapsed}
              onToggle={() => toggleCollapsed(cat.id)}
              canManage={canManage(cat)}
              dnd={dnd.bind(cat)}
            >
              {visible.map(renderChannel)}
            </CategoryGroup>
          );
        })}
      </div>
    </>
  );
}

/** Arrastar uma pessoa da chamada para outro canal de voz (quem tem "Mover membros"). */
const VOICE_USER_MIME = 'application/x-concord-voice-user';
let draggingVoiceUser: { serverId: string; userId: string; channelId: string; name: string; isMe: boolean } | null = null;

function canMoveVoiceUser(serverId: string, details: ServerDetails | undefined, userId: string, isMe: boolean) {
  if (isMe) return true;
  const access = myAccess(serverId);
  return can(access, Perm.MOVE_MEMBERS) && outranks(access, accessOf(details, userId));
}

type DropWhere = 'before' | 'after' | 'into';
export interface DndProps {
  draggable?: boolean;
  onDragStart?: (e: DragEvent) => void;
  onDragEnd?: () => void;
  onDragOver?: (e: DragEvent) => void;
  onDragLeave?: (e: DragEvent) => void;
  onDrop?: (e: DragEvent) => void;
  'data-drop'?: DropWhere;
  'data-dnd'?: string;
  'data-lifted'?: '';
}

/**
 * Arrastar e soltar na lista de canais (só para quem pode gerenciar canais):
 * - canal sobre canal: vai para antes/depois dele, na mesma categoria;
 * - canal sobre o título de uma categoria: entra no fim dela;
 * - categoria sobre categoria: troca a ordem das categorias.
 * O alvo abre um espaço (motion.css, `data-drop`) que faz parte dele: com o ponteiro no espaço, o alvo
 * continua o mesmo, e a lista não treme. `area` cobre os vãos entre um item e outro.
 */
function useChannelDnd(details: ServerDetails, enabled: boolean) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [lifted, setLifted] = useState(false);
  const [over, setOver] = useState<{ id: string; where: DropWhere } | null>(null);
  const leaving = useRef(0);
  const byId = new Map(details.channels.map((c) => [c.id, c]));

  function end() {
    window.clearTimeout(leaving.current);
    setDragId(null);
    setLifted(false);
    setOver(null);
  }

  function whereFor(e: DragEvent, target: Channel): DropWhere | null {
    const dragged = dragId ? byId.get(dragId) : undefined;
    if (!dragged || dragged.id === target.id) return null;
    const upper = pointerIn(e) < 0.5;
    if (dragged.type === 'category') return target.type === 'category' ? (upper ? 'before' : 'after') : null;
    if (target.type === 'category') return 'into';
    return upper ? 'before' : 'after';
  }

  function drop(target: Channel, where: DropWhere) {
    const dragged = dragId ? byId.get(dragId) : undefined;
    if (!dragged) return;
    if (dragged.type === 'category') {
      const cats = details.channels
        .filter((c) => c.type === 'category' && c.id !== dragged.id)
        .sort((a, b) => a.position - b.position);
      const at = cats.findIndex((c) => c.id === target.id) + (where === 'after' ? 1 : 0);
      cats.splice(at, 0, dragged);
      void reorderChannels(
        details.server.id,
        cats.map((c, position) => ({ id: c.id, position, parentId: null })),
      );
      return;
    }
    const parentOf = (c: Channel) => (c.parentId && byId.has(c.parentId) ? c.parentId : null);
    const parentId = where === 'into' ? target.id : parentOf(target);
    const siblings = sortChannels(details.channels.filter((c) => c.type !== 'category' && c.id !== dragged.id && parentOf(c) === parentId));
    const at = where === 'into' ? siblings.length : siblings.findIndex((c) => c.id === target.id) + (where === 'after' ? 1 : 0);
    siblings.splice(at, 0, { ...dragged, parentId });
    settle(`[data-dnd="${dragged.id}"]`);
    // Solto onde já estava: nada a salvar.
    const order = (list: Channel[]) => list.map((c) => c.id).join();
    if (order(sortChannels(details.channels.filter((c) => c.type !== 'category' && parentOf(c) === parentId))) === order(siblings)) return;
    void reorderChannels(
      details.server.id,
      siblings.map((c, position) => ({ id: c.id, position, parentId })),
    );
  }

  function bind(channel: Channel): DndProps {
    if (!enabled) return {};
    return {
      draggable: true,
      'data-dnd': channel.id,
      'data-lifted': lifted && dragId === channel.id ? '' : undefined,
      onDragStart: (e) => {
        e.stopPropagation();
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', channel.name);
        liftCard(e, e.currentTarget as HTMLElement);
        setDragId(channel.id);
        // Mexer no item dentro deste evento cancelaria o arrasto no Chromium.
        window.setTimeout(() => setLifted(true), 0);
      },
      onDragEnd: end,
      onDragOver: (e) => {
        window.clearTimeout(leaving.current);
        const where = whereFor(e, channel);
        if (!where) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'move';
        if (over?.id !== channel.id || over.where !== where) setOver({ id: channel.id, where });
      },
      onDragLeave: (e) => {
        if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) {
          window.clearTimeout(leaving.current);
          leaving.current = window.setTimeout(() => setOver((o) => (o?.id === channel.id ? null : o)), 240);
        }
      },
      onDrop: (e) => {
        // Não é um canal sendo arrastado (ex.: uma pessoa da chamada): deixa o canal de voz receber.
        if (!dragId) return;
        const where = whereFor(e, channel);
        e.preventDefault();
        e.stopPropagation();
        end();
        if (where) drop(channel, where);
      },
      'data-drop': over?.id === channel.id ? over.where : undefined,
    };
  }

  const area = {
    'data-dragging': dragId ? '' : undefined,
    onDragOver: (e: DragEvent) => {
      const dragged = dragId ? byId.get(dragId) : undefined;
      if (!dragged) return;
      if (over) {
        window.clearTimeout(leaving.current);
        e.preventDefault();
        return;
      }
      if (dragged.type === 'category') return;
      // O lugar do canal na mão fechou e a lista subiu: o ponteiro ficou no vão. Vale o canal mais perto.
      let near: { id: string; where: DropWhere; far: number } | null = null;
      for (const el of (e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('.channel[data-dnd]:not([data-lifted])')) {
        const r = el.getBoundingClientRect();
        const far = Math.max(r.top - e.clientY, e.clientY - r.bottom, 0);
        const target = byId.get(el.dataset.dnd!);
        if (target && far < (near?.far ?? 40)) near = { id: target.id, where: pointerIn({ clientY: e.clientY, currentTarget: el }) < 0.5 ? 'before' : 'after', far };
      }
      if (!near) return;
      e.preventDefault();
      setOver({ id: near.id, where: near.where });
    },
    onDrop: (e: DragEvent) => {
      const target = over && byId.get(over.id);
      if (!dragId || !target) return;
      e.preventDefault();
      end();
      drop(target, over.where);
    },
  };

  return { bind, area };
}

const TYPE_ORDER: Record<Channel['type'], number> = { text: 0, voice: 1, category: 2, dm: 3 };

/** Como no app de referência: texto antes de voz e, dentro de cada tipo, pela posição. */
export function sortChannels(list: Channel[]): Channel[] {
  return [...list].sort((a, b) => TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || a.position - b.position || a.id.localeCompare(b.id));
}

const COLLAPSED_KEY = 'opendiscord.collapsedCategories';

function useCollapsedCategories() {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(readLocal(COLLAPSED_KEY) ?? '[]') as string[]);
    } catch {
      return new Set();
    }
  });
  const toggle = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      writeLocal(COLLAPSED_KEY, JSON.stringify([...next]));
      return next;
    });
  return [collapsed, toggle] as const;
}

function CategoryGroup({
  category,
  collapsed,
  onToggle,
  canManage,
  dnd,
  children,
}: {
  category: Channel;
  collapsed: boolean;
  onToggle: () => void;
  canManage: boolean;
  dnd: DndProps;
  children: ReactNode;
}) {
  return (
    <section className={cls('channel-group', collapsed && 'collapsed')}>
      <div className="channel-group-title" {...dnd} {...contextMenuProps(() => channelMenu(category), category.name)}>
        <button className="category-toggle" onClick={onToggle} aria-expanded={!collapsed} title={collapsed ? 'Expandir' : 'Recolher'}>
          <ChevronDown size={12} className="category-chevron" />
          <span className="truncate">{category.name}</span>
        </button>
        {canManage && (
          <span className="category-actions">
            <button
              className="icon-btn xs"
              onClick={() => openModal({ type: 'editChannel', channelId: category.id, serverId: category.serverId })}
              title="Editar categoria"
              aria-label={`Editar categoria ${category.name}`}
            >
              <Pencil size={13} />
            </button>
            <button
              className="icon-btn xs"
              onClick={() => confirmDeleteChannel(category)}
              title="Excluir categoria"
              aria-label={`Excluir categoria ${category.name}`}
            >
              <Trash size={13} />
            </button>
            <button
              className="icon-btn xs"
              onClick={() =>
                openModal({ type: 'createChannel', serverId: category.serverId, channelType: 'text', parentId: category.id })
              }
              title="Criar canal"
              aria-label={`Criar canal em ${category.name}`}
            >
              <Plus size={15} />
            </button>
          </span>
        )}
      </div>
      {children}
    </section>
  );
}

/** Escritório virtual: o mapa do servidor, no topo da lista de canais. */
function OfficeChannelItem({ serverId, active }: { serverId: string; active: boolean }) {
  const here = useOffice((s) => (s.serverId === serverId ? Object.keys(s.people).length : 0));
  return (
    <div
      className={cls('channel office-channel', active && 'active')}
      onClick={() => selectChannel(serverId, OFFICE_VIEW)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === 'Enter' && selectChannel(serverId, OFFICE_VIEW)}
    >
      <span className="channel-icon-wrap">
        <Building2 size={18} className="channel-icon" />
      </span>
      <span className="channel-name">Escritório</span>
      {here > 0 && (
        <span className="office-here" title="Pessoas no escritório agora">
          {here}
        </span>
      )}
    </div>
  );
}

/** Mesa de RPG: o mapa do servidor, no topo da lista de canais. */
function TableChannelItem({ serverId, active }: { serverId: string; active: boolean }) {
  const here = useTable((s) => (s.serverId === serverId ? s.people.length : 0));
  return (
    <div
      className={cls('channel office-channel', active && 'active')}
      onClick={() => selectChannel(serverId, TABLE_VIEW)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === 'Enter' && selectChannel(serverId, TABLE_VIEW)}
    >
      <span className="channel-icon-wrap">
        <Dices size={18} className="channel-icon" />
      </span>
      <span className="channel-name">Mesa</span>
      {here > 0 && (
        <span className="office-here" title="Pessoas na mesa agora">
          {here}
        </span>
      )}
    </div>
  );
}

function TextChannelItem({
  channel,
  active,
  unread,
  muted,
  mentions,
  canManage,
  isPrivate,
  dnd,
}: {
  channel: Channel;
  active: boolean;
  unread: boolean;
  muted: boolean;
  mentions: number;
  canManage: boolean;
  isPrivate: boolean;
  dnd: DndProps;
}) {
  return (
    <div
      {...dnd}
      {...contextMenuProps(() => channelMenu(channel), `#${channel.name}`)}
      className={cls('channel', active && 'active', unread && 'unread', muted && 'muted')}
      onClick={() => selectChannel(channel.serverId, channel.id)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === 'Enter' && selectChannel(channel.serverId, channel.id)}
    >
      <span className="channel-icon-wrap" title={isPrivate ? 'Canal privado' : undefined}>
        {channel.gameDeals ? <Tag size={18} className="channel-icon" /> : <Hash size={18} className="channel-icon" />}
        {isPrivate && <Lock size={9} className="channel-lock" aria-label="Canal privado" />}
      </span>
      <span className="channel-name">{channel.name}</span>
      {mentions > 0 && (
        <span className="mention-badge" aria-label={`${mentions} menções`}>
          <Roll value={mentions > 99 ? '99+' : mentions} />
        </span>
      )}
      {canManage && (
        <button
          className="channel-action"
          title="Editar canal"
          aria-label={`Editar #${channel.name}`}
          onClick={(e) => {
            e.stopPropagation();
            openModal({ type: 'editChannel', channelId: channel.id, serverId: channel.serverId });
          }}
        >
          <Pencil size={14} />
        </button>
      )}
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
  isPrivate,
  dnd,
  unread,
  mentions,
}: {
  channel: Channel;
  active: boolean;
  participants: VoiceParticipant[];
  members: Map<string, Member>;
  /** V6: mensagens novas na conversa do canal de voz */
  unread: boolean;
  mentions: number;
  canManage: boolean;
  isPrivate: boolean;
  dnd: DndProps;
}) {
  const { connectedHere, speaking, selfId, effects } = useVoice(
    useShallow((s) => ({
      connectedHere: s.status !== 'idle' && s.channelId === channel.id,
      speaking: s.speaking,
      selfId: s.selfId,
      effects: s.effects,
    })),
  );
  const meId = useApp((s) => s.me?.id);
  const activities = useApp((s) => s.activities);
  // Cronômetro do canal: desde que ele tem gente (zera quando esvazia).
  const channelSince = participants.length ? Math.min(...participants.map((p) => p.channelSince ?? p.joinedAt)) : null;
  const open = () => void openVoiceChannel(channel.serverId, channel.id);
  /** Cartão de perfil (com o volume) aberto ao clicar no nome de alguém. */
  const [pop, setPop] = useState<{ socketId: string; el: HTMLElement } | null>(null);
  const popFor = pop ? participants.find((p) => p.socketId === pop.socketId) : undefined;
  const closePop = useCallback(() => setPop(null), []);
  /** Cartão de quem está ao vivo (miniatura e "Assistir transmissão") ao passar o mouse na linha. */
  const { peek, rowProps: peekProps, keep: keepPeek, leave: leavePeek, close: closePeek } = useStreamPeek();
  const watching = useVoice((s) => s.watching);
  const peekFor = peek && !pop ? participants.find((p) => p.socketId === peek.socketId && p.screen) : undefined;
  const details = useApp((s) => s.details[channel.serverId]);
  const [dropHere, setDropHere] = useState(false);
  const acceptsDrop = (e: DragEvent) =>
    e.dataTransfer.types.includes(VOICE_USER_MIME) && !!draggingVoiceUser && draggingVoiceUser.channelId !== channel.id;

  return (
    <div
      className={cls('voice-channel', dropHere && 'drop-user')}
      onDragOver={(e) => {
        if (!acceptsDrop(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (!dropHere) setDropHere(true);
      }}
      onDragLeave={(e) => {
        if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDropHere(false);
      }}
      onDrop={(e) => {
        setDropHere(false);
        if (!acceptsDrop(e)) return;
        e.preventDefault();
        const d = draggingVoiceUser!;
        draggingVoiceUser = null;
        void moderateVoice(d.serverId, d.userId, { channelId: channel.id })
          .then(() => toast(d.isMe ? `Você foi para ${channel.name}.` : `${d.name} foi para ${channel.name}.`))
          .catch((err) => toast(errorMessage(err)));
      }}
    >
      <div
        {...dnd}
        {...contextMenuProps(() => channelMenu(channel), channel.name)}
        className={cls('channel', active && 'active', connectedHere && 'connected', unread && 'unread')}
        onClick={open}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => e.key === 'Enter' && open()}
        title={connectedHere ? 'Você está neste canal' : 'Entrar no canal de voz'}
      >
        <span className="channel-icon-wrap" title={isPrivate ? 'Canal privado' : undefined}>
          <Volume2 size={18} className="channel-icon" />
          {isPrivate && <Lock size={9} className="channel-lock" aria-label="Canal privado" />}
        </span>
        <span className="channel-name">{channel.name}</span>
        {mentions > 0 && (
          <span className="mention-badge" aria-label={`${mentions} menções`}>
            <Roll value={mentions > 99 ? '99+' : mentions} />
          </span>
        )}
        {channelSince !== null && <VoiceClock since={channelSince} className="channel-timer" label="Canal com gente há" />}
        {channel.userLimit ? (
          <span className={cls('channel-count', 'limit', participants.length >= channel.userLimit && 'full')} title={`Limite de ${channel.userLimit} pessoas`}>
            <Roll value={String(participants.length).padStart(2, '0')} />/{String(channel.userLimit).padStart(2, '0')}
          </span>
        ) : (
          participants.length > 0 && (
            <span className="channel-count">
              <Roll value={participants.length} />
            </span>
          )
        )}
        {canManage && (
          <button
            className="channel-action"
            title="Editar canal"
            aria-label={`Editar ${channel.name}`}
            onClick={(e) => {
              e.stopPropagation();
              openModal({ type: 'editChannel', channelId: channel.id, serverId: channel.serverId });
            }}
          >
            <Pencil size={14} />
          </button>
        )}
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
            const isMe = p.socketId === selfId || p.userId === meId;
            const name = m?.displayName ?? 'Usuário';
            const activity = activities[p.userId];
            // Olhinho ao lado do nick: de quem esta pessoa está assistindo a live.
            const watched = watchedStreamers(participants, p);
            const watchLabel = watched.length
              ? `${isMe ? 'Você está assistindo' : `${name} está assistindo`} à live de ${watched
                  .map((s) => (s.socketId === selfId ? 'você' : members.get(s.userId)?.displayName ?? 'Usuário'))
                  .join(', ')}`
              : '';
            /** outra pessoa ao vivo: a linha abre o cartão da transmissão (com o jogo dentro) */
            const live = !!p.screen && !isMe;
            const movable = channel.serverId !== DM_SERVER && canMoveVoiceUser(channel.serverId, details, p.userId, isMe);
            return (
              <li
                key={p.socketId}
                draggable={movable || undefined}
                onDragStart={
                  movable
                    ? (e) => {
                        e.stopPropagation();
                        closePeek();
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData(VOICE_USER_MIME, p.userId);
                        e.dataTransfer.setData('text/plain', name);
                        draggingVoiceUser = { serverId: channel.serverId, userId: p.userId, channelId: channel.id, name, isMe };
                      }
                    : undefined
                }
                onDragEnd={movable ? () => (draggingVoiceUser = null) : undefined}
                // Botão direito: o menu da pessoa (como no Discord), com o volume e a live dela.
                {...(m ? contextMenuProps(() => voiceMemberMenu(m, p), m.displayName, { hideTitle: true }) : {})}
                className={cls('voice-user', p.screen && 'streaming', pop?.socketId === p.socketId && 'open', activity && 'in-game')}
                style={gameRowStyle(activity)}
                {...(live ? peekProps(p.socketId) : {})}
                // Clicar no nome abre o perfil (o meu também): volume, "assistir" (se estiver
                // ao vivo) e "Conversar com @nome". Pelo teclado: Tab até o nome e Enter.
                onClick={(e) => {
                  e.stopPropagation();
                  const el = e.currentTarget;
                  closePeek();
                  setPop((cur) => (cur?.socketId === p.socketId ? null : { socketId: p.socketId, el }));
                }}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
                  e.preventDefault();
                  e.currentTarget.click();
                }}
                tabIndex={0}
                // Ao vivo, o cartão ao lado já diz tudo: a dica do navegador ficaria por cima dele.
                title={live ? undefined : isMe ? 'Seu perfil' : `Perfil e volume de ${name}`}
                aria-haspopup="dialog"
                aria-expanded={pop?.socketId === p.socketId}
              >
                <WithGameCard activity={live ? undefined : activity} userId={p.userId} side="right">
                  <GameAvatar user={m} activity={activity} size={22} speaking={connectedHere && !!speaking[p.socketId]} />
                  <span className="voice-user-name truncate">{name}</span>
                  {watched.length > 0 && (
                    <span className="voice-user-eye" title={watchLabel} aria-label={watchLabel} role="img">
                      <Eye size={14} aria-hidden />
                    </span>
                  )}
                </WithGameCard>
                <VoiceClock since={p.joinedAt} className="voice-user-time" label={`${name} está no canal há`} />
                {connectedHere && effects[p.socketId] && (
                  <span key={effects[p.socketId]!.key} className="voice-user-effect" aria-hidden>
                    {effects[p.socketId]!.emoji}
                  </span>
                )}
                <span className="voice-user-icons">
                  {connectedHere && <ListeningIcon userId={p.userId} />}
                  {p.screen &&
                    (isMe ? (
                      <span className="badge-live sm">LIVE</span>
                    ) : (
                      <button
                        type="button"
                        className="badge-live sm as-btn"
                        aria-label={`Assistir à transmissão de ${name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          closePeek();
                          setPop(null);
                          watchStream(channel.serverId, channel.id, p.socketId);
                        }}
                      >
                        LIVE
                      </button>
                    ))}
                  {p.screen && (
                    <StreamViewers streamer={p} participants={participants} members={members} selfId={selfId} variant="list" />
                  )}
                  {p.youtube && (
                    <button
                      type="button"
                      className="badge-yt sm as-btn"
                      title={connectedHere ? `Assistir ao vídeo de ${name}` : `${name} está passando um vídeo do YouTube`}
                      aria-label={connectedHere ? `Assistir ao vídeo de ${name}` : `${name} está passando um vídeo do YouTube`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setPop(null);
                        if (!connectedHere) return open();
                        selectChannel(channel.serverId, channel.id);
                        setWatchingYoutube(true);
                      }}
                    >
                      YOUTUBE
                    </button>
                  )}
                  {p.activity && (
                    <button
                      type="button"
                      className="badge-game sm as-btn"
                      title={connectedHere ? `${name} está jogando ${p.activity}. Abrir o jogo` : `${name} está jogando ${p.activity}`}
                      aria-label={`${name} está jogando ${p.activity}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setPop(null);
                        if (!connectedHere) return open();
                        selectChannel(channel.serverId, channel.id);
                        useVoice.setState({ focus: ACTIVITY_TILE });
                      }}
                    >
                      JOGANDO
                    </button>
                  )}
                  {(p.camera || p.phoneCam) && <Video size={14} />}
                  <VoiceStateIcon p={p} />
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {peek && peekFor && (
        <StreamPeekCard
          key={peekFor.socketId}
          peek={peek}
          userId={peekFor.userId}
          name={members.get(peekFor.userId)?.displayName ?? 'Usuário'}
          watching={connectedHere && !!watching[peekFor.socketId]}
          joins={!connectedHere}
          onWatch={() => {
            closePeek();
            watchStream(channel.serverId, channel.id, peekFor.socketId);
          }}
          onStop={() => {
            closePeek();
            setWatching(peekFor.socketId, false);
          }}
          keep={keepPeek}
          leave={leavePeek}
          close={closePeek}
        />
      )}
      {pop && popFor && (
        <VoiceUserPopover anchor={pop.el} participant={popFor} serverId={channel.serverId} onClose={closePop} />
      )}
    </div>
  );
}

function VoicePanel() {
  const v = useVoice(
    useShallow((s) => ({
      status: s.status,
      reconnecting: s.reconnecting,
      serverId: s.serverId,
      channelId: s.channelId,
      camera: s.camera,
      screen: s.screen,
      connStates: s.connStates,
      transport: s.transport,
      inputMode: s.inputMode,
      pttActive: s.pttActive,
      pttKey: s.pttKey,
      net: s.net,
      noise: s.noise,
      youtube: !!s.youtube,
      activity: !!s.activity,
    })),
  );
  const details = useApp((s) => (v.serverId ? s.details[v.serverId] : undefined));
  const access = useAccess(v.serverId, v.channelId);
  const [netOpen, setNetOpen] = useState(false);
  if (v.status === 'idle' || !v.serverId || !v.channelId) return null;

  const channel = details?.channels.find((c) => c.id === v.channelId);
  const states = Object.values(v.connStates);
  const label =
    v.status === 'connecting'
      ? (v.reconnecting ? 'Reconectando…' : 'Conectando…')
      : states.some((s) => s === 'failed')
        ? 'Falha ao conectar com alguém'
        : states.some((s) => s === 'new' || s === 'connecting')
          ? 'Conectando aos participantes…'
          : 'Voz conectada';
  const ok = v.status === 'connected' && label === 'Voz conectada';
  const videoAllowed = can(access, Perm.VIDEO);
  // V5: a cor do status segue a pior conexão da chamada.
  const levels = Object.values(v.net).map((n) => n.level);
  const worst: NetLevel = levels.includes('bad') ? 'bad' : levels.includes('ok') ? 'ok' : 'good';
  const statusClass = !ok ? 'warn' : worst === 'bad' ? 'bad' : worst === 'ok' ? 'warn' : 'ok';
  const SignalIcon = !ok || worst === 'good' ? Signal : worst === 'ok' ? SignalMedium : SignalLow;

  return (
    <div className="voice-panel">
      <div className="voice-panel-row">
        <div className="voice-panel-info">
          <button
            className={cls('voice-panel-status', statusClass)}
            onClick={() => setNetOpen((o) => !o)}
            title={v.transport === 'p2p' ? 'Qualidade da conexão · P2P (direto com cada pessoa)' : `Qualidade da conexão · LiveKit ${v.connStates.sfu === 'connected' ? 'ligado' : v.connStates.sfu === 'connecting' ? 'conectando' : 'desligado'}`}
            aria-expanded={netOpen}
          >
            <SignalIcon size={14} /> {label}
          </button>
          <button
            className="voice-panel-where truncate"
            // Voz do escritório: o "canal" é o mapa.
            onClick={() => selectChannel(v.serverId!, details?.server.kind === 'office' ? OFFICE_VIEW : v.channelId!)}
            title={details?.server.kind === 'office' ? 'Abrir o escritório' : 'Abrir o canal'}
          >
            {channel?.name ?? 'Canal'} / {details?.server.name ?? ''}
          </button>
        </div>
        <button
          className={cls('icon-btn', v.noise === 'off' && 'dim-off')}
          onClick={(e) => openNoiseMenu(e.currentTarget)}
          title={`Supressão de ruído: ${NOISE_MODES.find((m) => m.id === v.noise)?.label ?? ''}`}
          aria-label="Supressão de ruído"
          aria-haspopup="menu"
        >
          <AudioWaveform size={18} />
        </button>
        <button className="icon-btn" onClick={leaveVoice} title="Desconectar" aria-label="Desconectar da chamada">
          <PhoneOff size={18} />
        </button>
      </div>
      {netOpen && <NetDetails net={v.net} details={details} channelId={v.channelId} />}
      <div className="voice-panel-actions">
        <button
          className={cls('pill-btn', v.camera && 'on')}
          onClick={() => void toggleCamera()}
          disabled={v.status !== 'connected' || !videoAllowed}
          title={!videoAllowed ? 'Seu cargo não permite vídeo neste servidor' : v.camera ? 'Desligar câmera' : 'Ligar câmera'}
          aria-label={v.camera ? 'Desligar câmera' : 'Ligar câmera'}
        >
          {v.camera ? <Video size={18} /> : <VideoOff size={18} />}
        </button>
        <button
          className={cls('pill-btn', v.screen && 'live')}
          onClick={() => void toggleScreen()}
          disabled={v.status !== 'connected' || !videoAllowed || (!v.screen && !canShareScreen())}
          title={!videoAllowed ? 'Seu cargo não permite transmitir neste servidor' : v.screen ? 'Parar de compartilhar a tela' : screenShareHint()}
          aria-label={v.screen ? 'Parar de compartilhar a tela' : 'Compartilhar a tela'}
        >
          {v.screen ? <ScreenShareOff size={18} /> : <ScreenShare size={18} />}
        </button>
        <AndroidAudioRouteButton compact />
        <button
          className={cls('pill-btn', v.youtube && 'on-soft')}
          onClick={(e) => openYoutubeMenu(e.currentTarget)}
          disabled={v.status !== 'connected'}
          title={v.youtube ? 'Vídeo do YouTube no canal' : 'Assistir juntos: passar um vídeo do YouTube'}
          aria-label="Assistir juntos (YouTube)"
          aria-haspopup="menu"
        >
          <TvMinimalPlay size={18} />
        </button>
        <button
          className={cls('pill-btn', v.activity && 'on-soft')}
          onClick={() => openModal({ type: 'activities', serverId: v.serverId!, channelId: v.channelId })}
          disabled={v.status !== 'connected'}
          title={v.activity ? 'Atividade aberta no canal' : 'Atividades: jogar com o pessoal da chamada'}
          aria-label="Atividades (jogos)"
          aria-haspopup="dialog"
        >
          <Gamepad2 size={18} />
        </button>
        <button
          className="pill-btn"
          onClick={(e) => openSoundboard(e.currentTarget)}
          disabled={v.status !== 'connected'}
          title="Painel de sons"
          aria-label="Painel de sons"
          aria-haspopup="menu"
        >
          <Sparkles size={18} />
        </button>
      </div>
      {v.inputMode === 'ptt' && v.status === 'connected' && <PushToTalkBar active={v.pttActive} pttKey={v.pttKey} />}
    </div>
  );
}

/** V5: ping, perda e variação de atraso com cada pessoa da chamada. */
function NetDetails({ net, details, channelId }: { net: Record<string, NetStat>; details?: ServerDetails; channelId: string }) {
  const selfId = useVoice((s) => s.selfId);
  const others = (details?.voice[channelId] ?? []).filter((p) => p.socketId !== selfId);
  const name = (userId: string) => {
    const m = details?.members.find((x) => x.id === userId);
    return m?.nickname || m?.displayName || 'Usuário';
  };
  const rtts = Object.values(net).map((n) => n.rtt).filter((x): x is number => x !== null);
  const sfu = useVoice((s) => s.connStates.sfu);
  const p2pMode = useVoice((s) => s.transport === 'p2p');
  return (
    <div className="net-details" role="region" aria-label="Qualidade da conexão">
      {p2pMode ? (
        <div className="net-row net-sfu">
          <span className="net-dot good" />
          <span className="truncate">
            <strong>P2P</strong>
          </span>
          <span className="net-nums">direto com cada pessoa</span>
        </div>
      ) : (
        <div className="net-row net-sfu">
          <span className={cls('net-dot', sfu === 'connected' ? 'good' : sfu === 'connecting' ? 'ok' : 'bad')} />
          <span className="truncate">
            <strong>LiveKit {sfu === 'connected' ? 'ligado' : sfu === 'connecting' ? 'conectando…' : 'desligado'}</strong>
          </span>
          <span className="net-nums">{sfu === 'connected' ? 'servidor de mídia' : sfu === 'connecting' ? 'reconectando' : 'sem mídia'}</span>
        </div>
      )}
      {others.length === 0 ? (
        <span className="dim small">Ninguém mais na chamada.</span>
      ) : (
        <>
          {rtts.length > 0 && (
            <div className="net-avg small">Ping médio: <strong>{Math.round(rtts.reduce((a, b) => a + b, 0) / rtts.length)} ms</strong></div>
          )}
          {others.map((p) => {
            const n = net[p.socketId];
            return (
              <div key={p.socketId} className="net-row">
                <span className={cls('net-dot', n?.level ?? 'wait')} />
                <span className="truncate">{name(p.userId)}</span>
                <span className="net-nums">
                  {n ? `${n.rtt ?? '–'} ms · ${n.loss}% perda · ${n.jitter} ms var.` : 'medindo…'}
                </span>
              </div>
            );
          })}
          <p className="net-hint small dim">Perda acima de 2% ou ping acima de 150 ms pode deixar a voz picotada.</p>
        </>
      )}
    </div>
  );
}

/** V3: lembra a tecla e oferece um botão de segurar (útil no celular). */
function PushToTalkBar({ active, pttKey }: { active: boolean; pttKey: string }) {
  return (
    <button
      className={cls('ptt-hold no-swipe', active && 'on')}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        setPushToTalk(true);
      }}
      onPointerUp={() => setPushToTalk(false)}
      onPointerCancel={() => setPushToTalk(false, true)}
      onContextMenu={(e) => e.preventDefault()}
      aria-pressed={active}
      aria-label="Segure para falar"
    >
      <Mic size={15} />
      {active ? 'Transmitindo…' : <>Segure <kbd>{keyLabel(pttKey)}</kbd> ou aqui para falar</>}
    </button>
  );
}

function UserPanel() {
  const me = useApp((s) => s.me)!;
  const connected = useApp((s) => s.connected);
  const { muted, deafened, speaking } = useVoice(
    useShallow((s) => ({
      muted: s.muted || s.serverMuted,
      deafened: s.deafened || s.serverDeafened,
      speaking: !!(s.selfId && s.speaking[s.selfId]) })),
  );
  const micOff = muted || deafened;
  const myStatus = useApp((s) => s.myStatus);
  const idle = useApp((s) => s.idle);
  const presence = myPresence(myStatus, idle, connected);
  const [statusOpen, setStatusOpen] = useState(false);
  const canInstall = useCanInstall();
  // No Windows, o app é o nosso (Rust, com o ícone nos jogos), não a versão web do navegador.
  const desktopDownload = useDesktopDownload();
  const windows = isWindowsBrowser();

  return (
    <div className="user-panel">
      {statusOpen && (
        <>
          <div className="menu-backdrop" onClick={() => setStatusOpen(false)} />
          <div className="menu status-menu compact" role="menu" aria-label="Status">
            <div className="status-grid">
            {STATUS_OPTIONS.map((o) => (
              <button
                key={o.value}
                role="menuitemradio"
                aria-checked={myStatus === o.value}
                className={cls('menu-item status-item', myStatus === o.value && 'active')}
                onClick={() => {
                  setStatusOpen(false);
                  void setMyStatus(o.value).catch((err) => toast(errorMessage(err)));
                }}
              >
                <span className={cls('status-dot', o.value)} />
                <span className="status-text" title={o.detail ?? undefined}>
                  <span>{o.label}</span>
                </span>
              </button>
            ))}
            </div>
            <div className="menu-sep" />
            <button
              className="menu-item"
              onClick={() => {
                setStatusOpen(false);
                openModal({ type: 'profile' });
              }}
            >
              Editar perfil <Pencil size={16} />
            </button>
            <button
              className="menu-item"
              onClick={() => {
                setStatusOpen(false);
                openModal({ type: 'customStatus' });
              }}
            >
              {liveStatus(me) ? 'Editar status personalizado' : 'Definir status personalizado'} <Smile size={16} />
            </button>
            <button
              className="menu-item"
              onClick={() => {
                setStatusOpen(false);
                openModal({ type: 'account' });
              }}
            >
              Conta e segurança <KeyRound size={16} />
            </button>
            <button
              className="menu-item"
              onClick={() => {
                setStatusOpen(false);
                openModal({ type: 'signupInvites' });
              }}
            >
              Convites <Ticket size={16} />
            </button>
            <button
              className="menu-item"
              onClick={() => {
                setStatusOpen(false);
                openModal({ type: 'developer' });
              }}
            >
              Meus bots <Bot size={16} />
            </button>
            <button
              className="menu-item"
              onClick={() => {
                setStatusOpen(false);
                openModal({ type: 'appearance' });
              }}
            >
              Aparência e acessibilidade <Palette size={16} />
            </button>
            <button
              className="menu-item"
              onClick={() => {
                setStatusOpen(false);
                openModal({ type: 'linkTv' });
              }}
            >
              Conectar TV <Tv size={16} />
            </button>
            {desktopDownload ? (
              <a className="menu-item" href={DESKTOP_DOWNLOAD} download onClick={() => setStatusOpen(false)}>
                Baixar app para Windows <Download size={16} />
              </a>
            ) : (
              canInstall &&
              !windows && (
                <button
                  className="menu-item"
                  onClick={() => {
                    setStatusOpen(false);
                    void installApp();
                  }}
                >
                  Instalar app <Download size={16} />
                </button>
              )
            )}
            <div className="menu-sep" />
            <button
              className="menu-item danger"
              onClick={() => {
                setStatusOpen(false);
                logout();
              }}
            >
              Sair <LogOut size={16} />
            </button>
          </div>
        </>
      )}
      <button
        className="user-identity"
        onClick={() => setStatusOpen((o) => !o)}
        title="Status e perfil"
        aria-label="Mudar status ou abrir meu perfil"
        aria-haspopup="menu"
      >
        <Avatar user={me} size={34} status={presence} speaking={speaking} />
        <span className="user-names">
          <span className="truncate strong">{me.displayName}</span>
          <span className="truncate dim small">
            {!connected
              ? 'Reconectando…'
              : liveStatus(me)
                ? `${liveStatus(me)!.emoji ?? ''} ${liveStatus(me)!.text}`.trim()
                : presence === 'online'
                  ? `@${me.username}`
                  : presence === 'invisible'
                    ? 'Invisível'
                    : PRESENCE_LABEL[presence]}
          </span>
        </span>
      </button>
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
        title="Voz, vídeo e sons"
        aria-label="Configurações de voz, vídeo e sons"
        onClick={() => openModal({ type: 'voiceSettings' })}
      >
        <Settings size={18} />
      </button>
    </div>
  );
}

/** Ensurdecido/silenciado; em vermelho quando foi um moderador. */
export function VoiceStateIcon({ p, size = 14 }: { p: VoiceParticipant; size?: number }) {
  if (p.serverDeafened) return <HeadphoneOff size={size} className="mod-state" aria-label="Ensurdecido por um moderador" />;
  if (p.deafened) return <HeadphoneOff size={size} aria-label="Ensurdecido" />;
  if (p.serverMuted) return <MicOff size={size} className="mod-state" aria-label="Silenciado por um moderador" />;
  if (p.muted) return <MicOff size={size} aria-label="Silenciado" />;
  return null;
}
