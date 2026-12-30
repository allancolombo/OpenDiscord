import { NudgeButton } from './Nudge';
import { VoiceRecorder } from './VoiceRecorder';
import { Fragment, useContext, type CSSProperties, type DragEvent as ReactDragEvent, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  AtSign,
  Bell,
  BellOff,
  CornerUpLeft,
  Download,
  Eraser,
  Eye,
  File as FileIcon,
  FileCode,
  FileText,
  Hash,
  Tag,
  LoaderCircle,
  Paperclip,
  ListChecks,
  Check,
  Timer,
  Link2,
  MailWarning,
  Mic,
  Phone,
  PhoneMissed,
  ArrowRight,
  ShieldAlert,
  Pencil,
  UserPlus,
  UserMinus,
  LogOut,
  Crown,
  Image as ImageIcon,
  Pin,
  PinOff,
  Smile,
  SmilePlus,
  Trash,
  Upload,
  Users,
  X,
  Copy,
  MessageSquare,
  SendHorizontal,
} from 'lucide-react';
import { BULK_MAX, clearSelection, startSelection, toggleSelected, useSelection } from '../selection';
import { useBlockChat } from '../appearance';
import { countdown, slowmodeFromError, slowmodeLabel, startSlowmode, useSlowmodeLeft } from '../slowmode';
import {
  addPendingFiles,
  clearPendingFiles,
  removePendingFile,
  confirmClearReactions,
  confirmDeleteMessage,
  bulkDeleteMessages,
  editMessage,
  emitTyping,
  loadMessages,
  sendMessage,
  toggleReaction,
  applyTimeout,
  startDmCall,
  removeEmbeds,
  loadPins,
  goToMessage,
  selectChannel,
  setVoiceChat,
  removeAttachment,
  markUnread,
  releaseUnread,
  messageLink,
  setPinned,
  acceptMessageRequest,
  blockUser,
  closeDm,
  acceptFriend,
  removeRelationship,
  sendFriendRequest,
} from '../actions';
import { isChannelMuted, useNotifPrefs } from '../notifPrefs';
import { decodeForEdit, encodeMentions, mentionQuery, mentionsUser, searchMentions, tokenOf, type MentionItem, type Picks } from '../mentions';
import { can, Perm, roleColor, useAccess } from '../permissions';
import { openModal, setReplying, toast, useApp } from '../state';
import { openProfileWhenReady, profilePrefetchProps } from '../profilePrefetch';
import type { Attachment, Channel, CustomEmoji as ServerEmoji, Member, Message, MessageReply, Reaction, ServerDetails, User } from '../types';
import { burst, useAppear } from '../motion';
import { Roll } from './Roll';
import { showSending, useSending } from '../sending';
import { drafts } from '../drafts';
import { effectOf, playMessageEffect } from '../messageEffects';
import { cls, dayKey, errorMessage, formatBytes, formatDateTime, formatLongDate, formatTime, formatUntil } from '../util';
import { Avatar } from './Avatar';
import { BotTag } from './Bots';
import { BotBubble, BotCard } from './BotCard';
import { CapsuleCard } from './CapsuleCard';
import { TeamCallButton, TeamCallCard } from './TeamCall';
import { CustomEmoji, MentionContext, RichText } from './Markdown';
import { InboxButton } from './Inbox';
import { hasTitleBar } from './TitleBar';
import { DmAvatar, GroupHeaderButtons, GroupTitle } from './Groups';
import { reactionKey, toPlainText } from '../markdown';
import { EmojiPicker } from '../emoji/EmojiPicker';
import { openAttachmentViewer, previewKind } from './AttachmentViewer';
import {
  emojiDataSync,
  getSkinTone,
  loadEmojiData,
  normalize,
  pushRecent,
  searchEmoji,
  withSkin,
  type EmojiEntry,
} from '../emoji/data';
import { useVoice } from '../voice/store';
import { VoiceView } from './VoiceView';
import { contextMenuProps } from './ContextMenu';
import { memberMenu } from './menus';
import { MobileMenuButton } from './MobileMenuButton';
import { GameInviteCard } from './MyGames';
import { ServerInviteCard } from './ServerInvites';
import { SearchBox } from './Search';
import { GalleryButton } from './Gallery';
import { GameDealsList } from './GameDeals';
import { isMobile, showPane, useIsMobile } from '../mobile';

export function ChatView({ details, channel, side }: { details: ServerDetails; channel: Channel; side?: boolean }) {
  const showMembers = useApp((s) => s.showMembers);
  const prefs = useNotifPrefs();
  const channelMuted = isChannelMuted(details.server.id, channel.id, prefs);
  const access = useAccess(details.server.id, channel.id);
  // Canal de promoções: as ofertas no lugar da conversa, sem caixa de texto.
  const deals = !!channel.gameDeals;
  const canAttach = !deals && can(access, Perm.SEND_MESSAGES) && can(access, Perm.ATTACH_FILES);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);

  const hasFiles = (e: ReactDragEvent) => e.dataTransfer.types.includes('Files');

  // Chamada privada (D5): alguém na chamada desta conversa, ou eu.
  const dmCallActive = channel.type === 'dm' && (details.voice[channel.id]?.length ?? 0) > 0;
  const inThisCall = useVoice((v) => v.status !== 'idle' && v.channelId === channel.id);
  const officialDm = useOfficialDm(channel);
  const dmGroup = useApp((s) => (channel.type === 'dm' ? s.dms.find((d) => d.id === channel.id && d.group) : undefined));

  return (
    <section
      className={cls('chat', side && 'chat-side')}
      onDragEnter={(e) => {
        if (!canAttach || !hasFiles(e)) return;
        e.preventDefault();
        dragDepth.current++;
        setDragging(true);
      }}
      onDragOver={(e) => {
        if (canAttach && hasFiles(e)) e.preventDefault();
      }}
      onDragLeave={() => {
        if (dragDepth.current > 0 && --dragDepth.current === 0) setDragging(false);
      }}
      onDrop={(e) => {
        if (!canAttach || !hasFiles(e)) return;
        e.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        void addPendingFiles(channel.id, [...e.dataTransfer.files]);
      }}
    >
      {dragging && (
        <div className="drop-overlay">
          <div className="drop-card">
            <Upload size={34} />
            <strong>Solte para anexar</strong>
            <span>Os arquivos vão para #{channel.name}</span>
          </div>
        </div>
      )}
      {side ? (
        <header className="main-header chat-side-header">
          <MessageSquare size={20} className="dim" />
          <h1 className="truncate channel-title">Conversa · {channel.name}</h1>
          <div className="spacer" />
          <PinsButton channel={channel} />
          <button className="icon-btn" onClick={() => setVoiceChat(false)} title="Fechar a conversa" aria-label="Fechar a conversa do canal">
            <X size={20} />
          </button>
        </header>
      ) : (
      <header className="main-header">
        <MobileMenuButton />
        {channel.type === 'dm' ? <DmHeaderAvatar channelId={channel.id} /> : deals ? <Tag size={22} className="dim" /> : <Hash size={22} className="dim" />}
        {dmGroup ? <GroupTitle dm={dmGroup} /> : <h1 className="truncate channel-title">{channel.name}</h1>}
        {channel.type === 'dm' ? null : channel.topic ? (
          <button
            className="channel-topic truncate"
            onClick={() => openModal({ type: 'channelTopic', channelId: channel.id, serverId: channel.serverId })}
            title="Ver o tópico completo"
          >
            {plainMentions(channel.topic, details)}
          </button>
        ) : (
          can(access, Perm.MANAGE_CHANNELS) && (
            <button
              className="channel-topic empty"
              onClick={() => openModal({ type: 'editChannel', channelId: channel.id, serverId: channel.serverId })}
            >
              Adicionar um tópico
            </button>
          )
        )}
        <div className="spacer" />
        {channel.type === 'dm' && !inThisCall && !officialDm && (
          <button
            className="icon-btn"
            onClick={() => void startDmCall(channel.id).catch((err) => toast(errorMessage(err)))}
            title={dmCallActive ? 'Entrar na chamada' : 'Iniciar chamada de voz'}
            aria-label={dmCallActive ? 'Entrar na chamada' : 'Iniciar chamada de voz'}
          >
            <Phone size={20} />
          </button>
        )}
        {dmGroup && <GroupHeaderButtons dm={dmGroup} />}
        {channel.type !== 'dm' && <SearchBox details={details} />}
        {!deals && <PinsButton channel={channel} />}
        {!deals && <GalleryButton channel={channel} />}
        {channel.type !== 'dm' && (
          <>
            {!deals && (
              <button
                className={cls('icon-btn', channelMuted && 'active')}
                onClick={() => openModal({ type: 'notifications', serverId: details.server.id, channelId: channel.id })}
                title={channelMuted ? 'Canal silenciado: configurações de notificação' : 'Configurações de notificação do canal'}
                aria-label="Configurações de notificação do canal"
              >
                {channelMuted ? <BellOff size={20} /> : <Bell size={20} />}
              </button>
            )}
            <button
              className={cls('icon-btn', showMembers && 'active')}
              onClick={() => (isMobile() ? showPane('members') : useApp.setState({ showMembers: !showMembers }))}
              title={showMembers ? 'Ocultar membros' : 'Mostrar membros'}
              aria-label={showMembers ? 'Ocultar lista de membros' : 'Mostrar lista de membros'}
            >
              <Users size={20} />
            </button>
          </>
        )}
        {/* No app desktop a caixa de menções fica na barra de título. */}
        {!hasTitleBar() && <InboxButton />}
      </header>
      )}
      {channel.type === 'dm' && (dmCallActive || inThisCall) && <VoiceView details={details} channel={channel} embedded />}
      {channel.type === 'dm' && <MessageRequestBanner channelId={channel.id} />}
      {channel.type === 'dm' && !side && <DmFriendBar channelId={channel.id} />}
      {deals ? (
        <GameDealsList key={channel.id} channelId={channel.id} />
      ) : (
        <>
          <MentionContext.Provider value={details}>
            <MessageList details={details} channel={channel} />
          </MentionContext.Provider>
          <BulkBar channel={channel} />
          <Composer channel={channel} details={details} />
        </>
      )}
    </section>
  );
}

/** MD5: barra do modo de seleção, com quantas estão marcadas e o botão de apagar. */
function BulkBar({ channel }: { channel: Channel }) {
  const sel = useSelection();
  const active = sel.channelId === channel.id;
  const [busy, setBusy] = useState(false);

  // Trocar de canal encerra a seleção.
  useEffect(() => {
    if (sel.channelId && sel.channelId !== channel.id) clearSelection();
  }, [channel.id, sel.channelId]);

  useEffect(() => {
    if (!active) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') clearSelection();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);

  if (!active) return null;
  const n = sel.ids.length;
  return (
    <div className="bulk-bar" role="toolbar" aria-label="Seleção de mensagens">
      <ListChecks size={16} />
      <span>
        {n === 1 ? '1 mensagem selecionada' : `${n} mensagens selecionadas`}
        {n >= BULK_MAX && <span className="dim"> (máximo de {BULK_MAX})</span>}
      </span>
      <div className="spacer" />
      <button className="btn ghost sm" onClick={clearSelection} disabled={busy}>
        Cancelar
      </button>
      <button
        className="btn danger sm"
        disabled={busy || n === 0}
        onClick={() =>
          openModal({
            type: 'confirm',
            title: 'Apagar mensagens',
            message: `Apagar ${n === 1 ? '1 mensagem' : `${n} mensagens`}? Isso não pode ser desfeito.`,
            confirmLabel: 'Apagar',
            danger: true,
            onConfirm: async () => {
              setBusy(true);
              try {
                const deleted = await bulkDeleteMessages(channel.id, sel.ids);
                clearSelection();
                toast(deleted === 1 ? '1 mensagem apagada.' : `${deleted} mensagens apagadas.`);
              } finally {
                setBusy(false);
              }
            },
          })
        }
      >
        <Trash size={14} /> Apagar {n || ''}
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Lista de mensagens
// ---------------------------------------------------------------------------

function MessageList({ details, channel }: { details: ServerDetails; channel: Channel }) {
  const blockChat = useBlockChat();
  const data = useApp((s) => s.messages[channel.id]);
  const me = useApp((s) => s.me)!;
  const members = useMemo(() => new Map(details.members.map((m) => [m.id, m])), [details.members]);
  const access = useAccess(details.server.id, channel.id);
  const canModerate = can(access, Perm.MANAGE_MESSAGES);
  const canPin = canModerate || can(access, Perm.PIN_MESSAGES);
  // MD5: modo de seleção para apagar em lote.
  const selection = useSelection();
  const selecting = selection.channelId === channel.id;
  const selectedIds = useMemo(() => new Set(selection.ids), [selection.ids]);
  const canSend = can(access, Perm.SEND_MESSAGES);
  const canReact = can(access, Perm.ADD_REACTIONS);
  const isGroup = useApp((s) => channel.type === 'dm' && !!s.dms.find((d) => d.id === channel.id)?.group);
  const [reactPicker, setReactPicker] = useState<{ message: Message; style: CSSProperties } | null>(null);
  // Bloqueio (D3): mensagens de quem eu bloqueei ficam recolhidas, em blocos seguidos.
  const relationships = useApp((s) => s.relationships);
  const blockedIds = useMemo(
    () => new Set(Object.values(relationships).filter((r) => r.kind === 'blocked').map((r) => r.user.id)),
    [relationships],
  );
  const [revealed, setRevealed] = useState<Set<number>>(() => new Set());
  const newMarker = useApp((s) => s.newMarker[channel.id]);
  const held = useApp((s) => !!s.heldUnread[channel.id]);
  const firstNewShown = { done: false };

  function openReactPicker(message: Message, anchor: HTMLElement) {
    const r = anchor.getBoundingClientRect();
    const height = Math.min(420, window.innerHeight * 0.7);
    const below = r.bottom + 6 + height < window.innerHeight;
    setReactPicker({
      message,
      style: {
        position: 'fixed',
        right: Math.max(8, window.innerWidth - r.right),
        ...(below ? { top: r.bottom + 6 } : { bottom: Math.max(8, window.innerHeight - r.top + 6) }),
      },
    });
  }

  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const lastTop = useRef(0);
  const prependFrom = useRef<number | null>(null);
  const items = data?.items;
  // Abri a conversa com um "parabéns" ainda não lido: a festa acontece agora.
  useEffect(() => {
    if (newMarker === undefined || !items) return;
    const party = items.findLast((m) => m.id > newMarker && !blockedIds.has(m.author.id) && effectOf(m.content));
    if (party) playMessageEffect(party);
  }, [items, newMarker, blockedIds]);
  useAppear(scrollRef, `${channel.id}:${!!data?.loaded}`);
  // As que acabei de mandar, até a de verdade chegar (pelo socket ela pode vir antes da resposta do envio).
  const sendingAll = useSending((s) => s.list);
  const sending = sendingAll.filter(
    (x) => x.channelId === channel.id && !items?.some((m) => m.id > x.after && m.author.id === me.id && m.content === x.content),
  );

  useLayoutEffect(() => {
    stickToBottom.current = true;
    prependFrom.current = null;
  }, [channel.id]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (prependFrom.current !== null) {
      // Carregou mensagens antigas no topo: mantém o que estava na tela no mesmo lugar.
      el.scrollTop += el.scrollHeight - prependFrom.current;
      prependFrom.current = null;
    } else if (stickToBottom.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [items, sending.length]);

  useEffect(() => {
    // Imagens e vídeos mudam a altura ao carregar: se estava no fim, continua no fim.
    const el = scrollRef.current;
    if (!el) return;
    const onLoad = () => {
      if (stickToBottom.current) el.scrollTop = el.scrollHeight;
    };
    el.addEventListener('load', onLoad, true);
    el.addEventListener('loadedmetadata', onLoad, true);
    // No celular as mensagens podem chegar com o canal ainda escondido atrás da lista de canais: ao
    // aparecer, vai para o fim. O mesmo quando a caixa de texto cresce.
    const ro = new ResizeObserver(onLoad);
    ro.observe(el);
    return () => {
      ro.disconnect();
      el.removeEventListener('load', onLoad, true);
      el.removeEventListener('loadedmetadata', onLoad, true);
    };
  }, []);

  // M10: pular até uma mensagem (resposta, fixadas, busca, link).
  const jump = useApp((s) => (s.jumpTarget?.channelId === channel.id ? s.jumpTarget : null));
  useEffect(() => {
    if (!jump) return;
    let frames = 0;
    let raf = 0;
    const tryFlash = () => {
      if (flashMessage(jump.messageId)) {
        stickToBottom.current = false;
        useApp.setState({ jumpTarget: null });
      } else if (frames++ < 30) raf = requestAnimationFrame(tryFlash);
      else useApp.setState({ jumpTarget: null });
    };
    raf = requestAnimationFrame(tryFlash);
    return () => cancelAnimationFrame(raf);
  }, [jump, items]);

  function onScroll() {
    const el = scrollRef.current;
    if (!el || !data) return;
    // Só quem sobe a conversa sai do fim: conteúdo que cresce embaixo (cartão, imagem) não conta.
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 80) stickToBottom.current = true;
    else if (el.scrollTop < lastTop.current) stickToBottom.current = false;
    lastTop.current = el.scrollTop;
    if (el.scrollTop < 200 && data.hasMore && !data.loading && data.loaded) {
      prependFrom.current = el.scrollHeight;
      void loadMessages(channel.id, true);
    }
  }

  return (
    <div className="messages" ref={scrollRef} onScroll={onScroll}>
      {held && (
        <div className="unread-bar">
          <span>Canal marcado como não lido.</span>
          <button className="link-button" onClick={() => releaseUnread(channel.id)}>
            Marcar como lido
          </button>
        </div>
      )}
      {data?.loaded && !data.hasMore && (
        <div className="channel-intro">
          {channel.type === 'dm' ? (
            <>
              <DmHeaderAvatar channelId={channel.id} size={72} />
              <h2>{channel.name}</h2>
              <p className="dim">
                {isGroup
                  ? `Este é o começo do grupo ${channel.name}. Só quem está no grupo vê estas mensagens.`
                  : `Este é o começo da sua conversa privada com ${channel.name}. Só vocês dois veem estas mensagens.`}
              </p>
              {!isGroup && <DmIntroActions channelId={channel.id} />}
            </>
          ) : (
            <>
              <div className="channel-intro-icon">
                <Hash size={36} />
              </div>
              <h2>Boas-vindas a #{channel.name}!</h2>
              <p className="dim">Este é o começo do canal #{channel.name}.</p>
            </>
          )}
        </div>
      )}
      {!data?.loaded && <MessageSkeletons />}
      {data?.loaded && data.loading && (
        <div className="messages-loading">
          <LoaderCircle size={20} className="spin" />
        </div>
      )}
      {items?.map((m, i) => {
        const prev = items[i - 1];
        // Avisos automáticos (entrada, fixar…) não contam como mensagem da pessoa bloqueada.
        const isBlocked = (x: Message) => blockedIds.has(x.author.id) && (x.type ?? 'default') === 'default';
        const blockedRun = blockedIds.size > 0 && isBlocked(m);
        const runStart = blockedRun && !(prev && isBlocked(prev));
        let runId = m.id;
        if (blockedRun && !runStart) {
          for (let k = i - 1; k >= 0 && isBlocked(items[k]!); k--) runId = items[k]!.id;
        }
        if (blockedRun && !revealed.has(runId)) {
          if (!runStart) return null;
          let n = 0;
          for (let k = i; k < items.length && isBlocked(items[k]!); k++) n++;
          return (
            <div key={m.id} className="blocked-run">
              <span>{n === 1 ? '1 mensagem bloqueada' : `${n} mensagens bloqueadas`}</span>
              <button onClick={() => setRevealed((r) => new Set(r).add(runId))}>Mostrar</button>
            </div>
          );
        }
        const newDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt);
        const grouped =
          !!prev &&
          !newDay &&
          (prev.type ?? 'default') === 'default' &&
          prev.author.id === m.author.id &&
          prev.author.displayName === m.author.displayName &&
          prev.author.avatarUrl === m.author.avatarUrl &&
          m.createdAt - prev.createdAt < 5 * 60_000;
        const showNew =
          newMarker !== undefined && m.id > newMarker && m.author.id !== me.id && !(prev && prev.id > newMarker && prev.author.id !== me.id) && !firstNewShown.done;
        if (showNew) firstNewShown.done = true;
        const newLine = showNew ? (
          <div className="new-divider" role="separator" aria-label="Mensagens novas">
            <span>Novas</span>
          </div>
        ) : null;
        if ((m.type ?? 'default') !== 'default') {
          return (
            <Fragment key={m.id}>
              {newDay && (
                <div className="day-divider">
                  <span>{formatLongDate(m.createdAt)}</span>
                </div>
              )}
              {newLine}
              <SystemMessage message={m} author={members.get(m.author.id) ?? m.author} canDelete={canModerate} />
            </Fragment>
          );
        }
        return (
          <Fragment key={m.id}>
            {newDay && (
              <div className="day-divider">
                <span>{formatLongDate(m.createdAt)}</span>
              </div>
            )}
            {newLine}
            {blockedRun && runStart && (
              <div className="blocked-run">
                <span>Mensagens de alguém que você bloqueou</span>
                <button
                  onClick={() =>
                    setRevealed((r) => {
                      const next = new Set(r);
                      next.delete(runId);
                      return next;
                    })
                  }
                >
                  Ocultar
                </button>
              </div>
            )}
            <MessageRow
              message={m}
              grouped={grouped}
              member={members.get(m.author.id)}
              nameColor={roleColor(details, members.get(m.author.id))}
              canEdit={m.author.id === me.id}
              canDelete={m.author.id === me.id || canModerate}
              canReply={canSend}
              canReact={canReact}
              canModerate={canModerate}
              canPin={canPin}
              selecting={selecting}
              selected={selecting && selectedIds.has(m.id)}
              meId={me.id}
              onAddReaction={openReactPicker}
              mentionsMe={channel.type !== 'dm' && mentionsUser(m, me, details)}
              members={members}
            />
          </Fragment>
        );
      })}
      {data?.loaded &&
        sending.map((x, i) => {
          const last = i ? null : items?.at(-1);
          const grouped = !blockChat && (i > 0 || (!!last && (last.type ?? 'default') === 'default' && last.author.id === me.id && x.at - last.createdAt < 5 * 60_000));
          return (
            <div key={`s${x.key}`} className={cls('msg sending', grouped && 'grouped')} aria-hidden>
              <div className="msg-gutter">{!grouped && <Avatar user={members.get(me.id) ?? me} size={40} />}</div>
              <div className="msg-body">
                {!grouped && (
                  <div className="msg-head">
                    <span className="msg-author" style={{ color: roleColor(details, members.get(me.id)) }}>
                      {members.get(me.id)?.displayName ?? me.displayName}
                    </span>
                    <span className="msg-time">{formatDateTime(x.at)}</span>
                  </div>
                )}
                <div className="msg-content">
                  <RichText text={x.content} />
                </div>
              </div>
            </div>
          );
        })}
      {reactPicker && (
        <EmojiPicker
          style={reactPicker.style}
          onClose={() => setReactPicker(null)}
          custom={details?.emojis}
          onPick={(picked, keepOpen) => {
            const emoji = reactionKey(picked);
            // Usa a versão mais recente da mensagem (as reações podem ter mudado com o painel aberto).
            const latest = items?.find((x) => x.id === reactPicker.message.id) ?? reactPicker.message;
            const already = latest.reactions.some((r) => r.emoji === emoji && r.userIds.includes(me.id));
            if (!already) void toggleReaction(latest, emoji);
            if (!keepOpen) setReactPicker(null);
          }}
        />
      )}
    </div>
  );
}

/** O lugar das mensagens enquanto elas não chegam. */
function MessageSkeletons() {
  return (
    <div className="msg-skeletons" role="status" aria-label="Carregando mensagens">
      {[
        [18, 62],
        [14, 40, 27],
        [22, 74],
        [16, 33],
        [20, 58, 45],
      ].map((widths, i) => (
        <div key={i} className="msg-skeleton">
          <i />
          <div>
            {widths.map((w, k) => (
              <i key={k} style={{ width: `${w}%` }} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function MessageRow({
  message,
  grouped,
  member,
  nameColor,
  canEdit,
  canDelete,
  canReply,
  canReact,
  canModerate,
  canPin,
  selecting,
  selected,
  meId,
  onAddReaction,
  mentionsMe,
  members,
}: {
  message: Message;
  grouped: boolean;
  member?: Member;
  nameColor?: string;
  canEdit: boolean;
  canDelete: boolean;
  canReply: boolean;
  canReact: boolean;
  canModerate: boolean;
  canPin: boolean;
  selecting: boolean;
  selected: boolean;
  meId: string;
  onAddReaction: (message: Message, anchor: HTMLElement) => void;
  mentionsMe: boolean;
  members: Map<string, Member>;
}) {
  const [editing, setEditing] = useState(false);
  // Acabou de chegar: entra com a animação do tema (themeFx.css). Histórico carregado não.
  const [fresh] = useState(() => Math.abs(Date.now() - message.createdAt) < 4000);
  // Uma resposta sempre mostra cabeçalho próprio, mesmo seguida de outra do mesmo autor.
  const blockChat = useBlockChat();
  grouped = grouped && !message.replyTo && !blockChat;
  const author = member ?? message.author;
  const openProfile = member
    ? () => openProfileWhenReady(member.id, () => openModal({ type: 'member', serverId: message.serverId, userId: member.id }))
    : undefined;
  const prefetch = profilePrefetchProps(member?.id);
  const rowRef = useRef<HTMLDivElement>(null);
  const authorMenu = contextMenuProps(() => message.webhookId ? [] : memberMenu(author, message.serverId), author.displayName, { hideTitle: true });
  const copy = (text: string, done: string) =>
    void navigator.clipboard
      .writeText(text)
      .then(() => toast(done))
      .catch(() => toast('Não foi possível copiar.'));

  // I2: as mesmas ações da barra, mais copiar o texto, no clique direito ou toque longo.
  const menu = contextMenuProps(
    () =>
      editing || selecting
        ? []
        : [
            canReact && { label: 'Adicionar reação', icon: <SmilePlus size={15} />, onClick: () => rowRef.current && onAddReaction(message, rowRef.current) },
            canReply && { label: 'Responder', icon: <CornerUpLeft size={15} />, onClick: () => setReplying(message.channelId, { message, mention: true }) },
            canEdit && { label: 'Editar', icon: <Pencil size={15} />, onClick: () => setEditing(true) },
            canPin && {
              label: message.pinned ? 'Desafixar' : 'Fixar',
              icon: message.pinned ? <PinOff size={15} /> : <Pin size={15} />,
              onClick: () => void setPinned(message, !message.pinned).catch((err) => toast(errorMessage(err))),
            },
            'sep',
            !!message.content && { label: 'Copiar texto', icon: <Copy size={15} />, onClick: () => copy(message.content, 'Texto copiado.') },
            { label: 'Copiar link', icon: <Link2 size={15} />, onClick: () => copy(messageLink(message), 'Link da mensagem copiado.') },
            { label: 'Marcar como não lida', icon: <MailWarning size={15} />, onClick: () => void markUnread(message).catch((err) => toast(errorMessage(err))) },
            'sep',
            canModerate && message.reactions.length > 0 && { label: 'Limpar reações', icon: <Eraser size={15} />, onClick: () => confirmClearReactions(message), danger: true },
            canModerate && !!message.serverId && { label: 'Selecionar várias', icon: <ListChecks size={15} />, onClick: () => startSelection(message.channelId, message.id) },
            ...(canDelete && message.attachments.length <= 4
              ? message.attachments.map((a) => ({
                  label: `${IMAGE_MIME.test(a.mime) ? 'Apagar imagem' : 'Apagar anexo'}: ${a.filename}`,
                  icon: <Trash size={15} />,
                  onClick: () => confirmRemoveAttachment(message, a),
                  danger: true,
                }))
              : []),
            canDelete && { label: 'Apagar mensagem', icon: <Trash size={15} />, onClick: () => confirmDeleteMessage(message), danger: true },
          ],
    'Mensagem',
  );

  return (
    <div
      ref={rowRef}
      {...menu}
      id={`msg-${message.id}`}
      className={cls('msg', fresh && 'fresh', grouped && 'grouped', editing && 'editing', mentionsMe && 'mentions-me', selecting && 'selectable', selected && 'selected')}
      aria-selected={selecting ? selected : undefined}
      onClick={(e) => {
        if (selecting) {
          if ((e.target as HTMLElement).closest('a, video, audio')) return;
          e.preventDefault();
          if (!toggleSelected(message.channelId, message.id)) toast(`Dá para selecionar até ${BULK_MAX} mensagens de uma vez.`);
          return;
        }
        // Alt + clique: marca como não lida daqui para baixo (M11).
        if (e.altKey && !editing && !(e.target as HTMLElement).closest('button, a, input, textarea')) {
          e.preventDefault();
          void markUnread(message).catch((err) => toast(errorMessage(err)));
        }
      }}
    >
      {message.replyTo && <ReplyPreview reply={message.replyTo} members={members} at={message} />}
      {selecting && (
        <span className={cls('msg-check', selected && 'on')} role="checkbox" aria-checked={selected} aria-label="Selecionar mensagem">
          {selected && <Check size={12} strokeWidth={3} />}
        </span>
      )}
      <div className="msg-gutter">
        {grouped ? (
          <span className="msg-hover-time">{formatTime(message.createdAt)}</span>
        ) : (
          <button className="msg-avatar" onClick={openProfile} disabled={!openProfile} aria-label={`Perfil de ${author.displayName}`} {...prefetch} {...authorMenu}>
            <Avatar user={author} size={40} />
          </button>
        )}
      </div>
      <div className="msg-body">
        {!grouped && (
          <div className="msg-head">
            <button className="msg-author" style={{ color: nameColor }} onClick={openProfile} disabled={!openProfile} {...prefetch} {...authorMenu}>
              {author.displayName}
            </button>
            {message.webhookId && <span className="webhook-badge">WEBHOOK</span>}
            <BotTag user={author} />
            <span className="msg-time">{formatDateTime(message.createdAt)}</span>
            {message.pinned && (
              <span className="msg-pinned" title="Mensagem fixada">
                <Pin size={12} />
              </span>
            )}
          </div>
        )}
        {editing ? (
          <EditBox message={message} onDone={() => setEditing(false)} />
        ) : (
          <MessageContent message={message} author={author} />
        )}
        {message.attachments.length > 0 && !editing && (
          <Attachments items={message.attachments} onRemove={canDelete && !selecting ? (a) => confirmRemoveAttachment(message, a) : undefined} />
        )}
        {!!message.embeds?.length && !editing && <LinkPreviews message={message} canRemove={canDelete} />}
        {message.reactions.length > 0 && (
          <Reactions
            message={message}
            members={members}
            meId={meId}
            canReact={canReact}
            onAdd={(anchor) => onAddReaction(message, anchor)}
          />
        )}
      </div>
      {!editing && !selecting && (
        <div className="msg-actions">
          {canReact && (
            <button
              className="icon-btn xs"
              onClick={(e) => onAddReaction(message, e.currentTarget)}
              title="Adicionar reação"
              aria-label="Adicionar reação"
            >
              <SmilePlus size={15} />
            </button>
          )}
          {canReply && (
            <button
              className="icon-btn xs"
              data-reply=""
              onClick={() => setReplying(message.channelId, { message, mention: true })}
              title="Responder"
              aria-label="Responder mensagem"
            >
              <CornerUpLeft size={15} />
            </button>
          )}
          <button
            className="icon-btn xs"
            onClick={() => void markUnread(message).catch((err) => toast(errorMessage(err)))}
            title="Marcar como não lida (ou Alt + clique na mensagem)"
            aria-label="Marcar como não lida"
          >
            <MailWarning size={15} />
          </button>
          <button
            className="icon-btn xs"
            onClick={() =>
              void navigator.clipboard
                .writeText(messageLink(message))
                .then(() => toast('Link da mensagem copiado.'))
                .catch(() => toast('Não foi possível copiar o link.'))
            }
            title="Copiar link"
            aria-label="Copiar link da mensagem"
          >
            <Link2 size={15} />
          </button>
          {canEdit && (
            <button className="icon-btn xs" onClick={() => setEditing(true)} title="Editar" aria-label="Editar mensagem">
              <Pencil size={15} />
            </button>
          )}
          {canPin && (
            <button
              className="icon-btn xs"
              onClick={() => void setPinned(message, !message.pinned).catch((err) => toast(errorMessage(err)))}
              title={message.pinned ? 'Desafixar' : 'Fixar'}
              aria-label={message.pinned ? 'Desafixar mensagem' : 'Fixar mensagem'}
            >
              {message.pinned ? <PinOff size={15} /> : <Pin size={15} />}
            </button>
          )}
          {canModerate && message.reactions.length > 0 && (
            <button
              className="icon-btn xs danger-hover"
              onClick={() => confirmClearReactions(message)}
              title="Limpar reações"
              aria-label="Limpar reações"
            >
              <Eraser size={15} />
            </button>
          )}
          {canModerate && message.serverId && (
            <button
              className="icon-btn xs"
              onClick={() => startSelection(message.channelId, message.id)}
              title="Selecionar para apagar várias"
              aria-label="Selecionar mensagens"
            >
              <ListChecks size={15} />
            </button>
          )}
          {canDelete && (
            <button
              className="icon-btn xs danger-hover"
              onClick={() => confirmDeleteMessage(message)}
              title="Apagar"
              aria-label="Apagar mensagem"
            >
              <Trash size={15} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

const IMAGE_MIME = /^image\/(png|jpeg|gif|webp|avif)$/;
const VIDEO_MIME = /^video\/(mp4|webm)$/;
const AUDIO_MIME = /^audio\/(mpeg|ogg|wav|webm|mp4|aac)$/;

/** Cartões de prévia dos links (M7). */
function LinkPreviews({ message, canRemove }: { message: Message; canRemove: boolean }) {
  return (
    <div className="embeds">
      {message.embeds!.map((e, i) => (
        <article key={`${e.url}-${i}`} className={cls('embed', e.largeImage && 'large')} style={e.color ? ({ '--embed-color': e.color } as CSSProperties) : undefined}>
          <div className="embed-text">
            {e.siteName && <span className="embed-site">{e.siteName}</span>}
            {e.title && (
              <a className="embed-title" href={e.url} target="_blank" rel="noopener noreferrer nofollow">
                {e.title}
              </a>
            )}
            {e.description && <p className="embed-desc">{e.description}</p>}
          </div>
          {e.image && (
            <a className="embed-image" href={e.url} target="_blank" rel="noopener noreferrer nofollow" tabIndex={-1}>
              <img src={e.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(ev) => (ev.currentTarget.parentElement!.style.display = 'none')} />
            </a>
          )}
          {canRemove && i === 0 && (
            <button
              className="embed-remove"
              title="Remover prévias"
              aria-label="Remover prévias dos links"
              onClick={() => void removeEmbeds(message.id).catch((err) => toast(errorMessage(err)))}
            >
              <X size={14} />
            </button>
          )}
        </article>
      ))}
    </div>
  );
}

/** Pede confirmação e apaga um anexo da mensagem (a mensagem fica, a não ser que fique vazia). */
function confirmRemoveAttachment(message: Message, a: Attachment) {
  const isImage = IMAGE_MIME.test(a.mime);
  const empty = message.attachments.length === 1 && !message.content.trim();
  openModal({
    type: 'confirm',
    title: isImage ? 'Apagar imagem' : 'Apagar anexo',
    message: `Apagar "${a.filename}"? ${empty ? 'Era o único conteúdo, então a mensagem também some.' : 'O resto da mensagem continua.'} Isso não pode ser desfeito.`,
    confirmLabel: 'Apagar',
    danger: true,
    onConfirm: () => removeAttachment(message, a.id),
  });
}

function Attachments({ items, onRemove }: { items: Attachment[]; onRemove?: (a: Attachment) => void }) {
  const images = items.filter((a) => IMAGE_MIME.test(a.mime));
  const others = items.filter((a) => !IMAGE_MIME.test(a.mime));
  const remove = (a: Attachment) =>
    onRemove && (
      <button
        className="attachment-remove"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onRemove(a);
        }}
        title={IMAGE_MIME.test(a.mime) ? 'Apagar imagem' : 'Apagar anexo'}
        aria-label={`Apagar ${a.filename}`}
      >
        <Trash size={14} />
      </button>
    );
  // Visualizador: na ordem em que aparecem (imagens primeiro), dá para passar de um para outro.
  const ordered = [...images, ...others];
  return (
    <div className="attachments">
      {images.length > 0 && (
        <div className={cls('attachment-images', images.length > 1 && 'grid')}>
          {images.map((a) => (
            <div key={a.id} className="attachment-wrap">
              <a
                className="attachment-image"
                href={a.url}
                target="_blank"
                rel="noopener noreferrer"
                title={`Visualizar ${a.filename}`}
                onClick={(e) => {
                  // Ctrl/Shift/botão do meio continuam abrindo em outra aba.
                  if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
                  e.preventDefault();
                  openAttachmentViewer(ordered, a);
                }}
              >
                <img src={a.url} alt={a.filename} loading="lazy" />
              </a>
              {remove(a)}
            </div>
          ))}
        </div>
      )}
      {others.map((a) =>
        VIDEO_MIME.test(a.mime) ? (
          <div key={a.id} className="attachment-wrap">
            <video className="attachment-video" src={a.url} controls preload="metadata" />
            {remove(a)}
          </div>
        ) : (
          <div key={a.id} className={cls('attachment-file attachment-wrap', AUDIO_MIME.test(a.mime) && 'audio')}>
            <div className="attachment-file-row">
              {AUDIO_MIME.test(a.mime) && a.filename.startsWith('mensagem-de-voz-') ? (
                <Mic size={30} className="attachment-file-icon" />
              ) : previewKind(a) === 'pdf' ? (
                <FileText size={30} className="attachment-file-icon" />
              ) : previewKind(a) === 'text' ? (
                <FileCode size={30} className="attachment-file-icon" />
              ) : (
                <FileIcon size={30} className="attachment-file-icon" />
              )}
              <div className="attachment-file-info">
                {previewKind(a) ? (
                  <button type="button" className="attachment-file-name truncate" onClick={() => openAttachmentViewer(ordered, a)} title={`Visualizar ${a.filename}`}>
                    {a.filename}
                  </button>
                ) : (
                  <a href={a.url} download={a.filename} className="truncate">
                    {AUDIO_MIME.test(a.mime) && a.filename.startsWith('mensagem-de-voz-') ? 'Mensagem de voz' : a.filename}
                  </a>
                )}
                <span className="dim">{formatBytes(a.size)}</span>
              </div>
              {previewKind(a) && (
                <button type="button" className="btn ghost sm attachment-view" onClick={() => openAttachmentViewer(ordered, a)} aria-label={`Visualizar ${a.filename}`}>
                  <Eye size={15} /> Visualizar
                </button>
              )}
              <a className="icon-btn xs" href={a.url} download={a.filename} title="Baixar" aria-label={`Baixar ${a.filename}`}>
                <Download size={18} />
              </a>
              {onRemove && (
                <button className="icon-btn xs danger-hover" onClick={() => onRemove(a)} title="Apagar anexo" aria-label={`Apagar ${a.filename}`}>
                  <Trash size={16} />
                </button>
              )}
            </div>
            {AUDIO_MIME.test(a.mime) && <audio src={a.url} controls preload="metadata" aria-label={a.filename.startsWith('mensagem-de-voz-') ? 'Ouvir mensagem de voz' : `Ouvir ${a.filename}`} />}
          </div>
        ),
      )}
    </div>
  );
}

function Reactions({
  message,
  members,
  meId,
  canReact,
  onAdd,
}: {
  message: Message;
  members: Map<string, Member>;
  meId: string;
  canReact: boolean;
  onAdd: (anchor: HTMLElement) => void;
}) {
  const details = useContext(MentionContext);
  /** c:<id> vira o emoji do servidor; o nome vem da lista (ou "emoji" se foi apagado). */
  const label = (key: string) =>
    key.startsWith('c:') ? `:${details?.emojis?.find((e) => e.id === key.slice(2))?.name ?? 'emoji'}:` : key;
  const who = (r: Reaction) => {
    const names = r.userIds.map((id) => (id === meId ? 'Você' : (members.get(id)?.displayName ?? 'Alguém')));
    const shown = names.slice(0, 10).join(', ');
    return names.length > 10 ? `${shown} e mais ${names.length - 10}` : shown;
  };
  return (
    <div className="reactions">
      {message.reactions.map((r) => {
        const mine = r.userIds.includes(meId);
        return (
          <button
            key={r.emoji}
            className={cls('reaction', mine && 'mine')}
            onClick={(e) => {
              if (!mine) burst(e.currentTarget.querySelector('.reaction-emoji'));
              void toggleReaction(message, r.emoji);
            }}
            title={`${who(r)} reagiu com ${label(r.emoji)}`}
            aria-label={`${label(r.emoji)}: ${r.userIds.length} ${r.userIds.length === 1 ? 'reação' : 'reações'}${mine ? ', incluindo a sua' : ''}`}
            aria-pressed={mine}
          >
            <span className="reaction-emoji">
              {!r.emoji.startsWith('c:') ? (
                r.emoji
              ) : details?.emojis?.some((e) => e.id === r.emoji.slice(2)) ? (
                <CustomEmoji id={r.emoji.slice(2)} name={label(r.emoji).slice(1, -1)} />
              ) : (
                <span className="custom-emoji-missing">{label(r.emoji)}</span>
              )}
            </span>
            <span className="reaction-count">
              <Roll value={r.userIds.length} />
            </span>
          </button>
        );
      })}
      {canReact && message.reactions.length < 20 && (
        <button
          className="reaction add"
          onClick={(e) => onAdd(e.currentTarget)}
          title="Adicionar reação"
          aria-label="Adicionar reação"
        >
          <SmilePlus size={16} />
        </button>
      )}
    </div>
  );
}

/** Linha acima de uma resposta com o trecho da mensagem original. */
function ReplyPreview({ reply, members, at }: { reply: MessageReply; members: Map<string, Member>; at: Message }) {
  const details = useContext(MentionContext);
  if (reply.deleted) {
    return (
      <div className="msg-reply deleted">
        <span className="msg-reply-text">A mensagem original foi apagada.</span>
      </div>
    );
  }
  const author = members.get(reply.author.id) ?? reply.author;
  return (
    <button className="msg-reply" onClick={() => void goToMessage(at.serverId, at.channelId, reply.id)} title="Ir para a mensagem original">
      <Avatar user={author} size={16} />
      <span className="msg-reply-author">{author.displayName}</span>
      <span className="msg-reply-text truncate">{plainMentions(reply.content, details).replace(/\s+/g, ' ')}</span>
    </button>
  );
}

/** Aviso automático no canal (M8: "fixou uma mensagem"). */
function SystemMessage({ message, author, canDelete }: { message: Message; author: { displayName: string }; canDelete: boolean }) {
  const blockChat = useBlockChat();
  if (message.type === 'join') {
    return (
      <div id={`msg-${message.id}`} className="msg system join">
        <span className="system-icon join">
          <ArrowRight size={16} />
        </span>
        <span className="system-text">
          {blockChat ? <><strong>{author.displayName}</strong> entrou no jogo</> : joinPhrase(message.id, <strong>{author.displayName}</strong>)}
          <span className="msg-time"> {formatDateTime(message.createdAt)}</span>
        </span>
        {canDelete && (
          <button className="icon-btn xs system-delete" onClick={() => confirmDeleteMessage(message)} title="Apagar aviso" aria-label="Apagar aviso">
            <Trash size={14} />
          </button>
        )}
      </div>
    );
  }
  if (message.type === 'call') return <CallNotice message={message} author={author} />;
  if (message.type === 'game_invite') return <GameInviteCard message={message} author={author} />;
  if (message.type === 'server_invite') return <ServerInviteCard message={message} author={author} />;
  if (message.type === 'team_call') return <TeamCallCard message={message} author={author} canDelete={canDelete} />;
  if (message.type === 'automod') return <AutomodNotice message={message} author={author} canDelete={canDelete} />;
  if (message.type?.startsWith('group_')) return <GroupNotice message={message} author={author} />;
  if (message.type === 'pin') {
    return (
      <div id={`msg-${message.id}`} className="msg system pin">
        <span className="system-icon">
          <Pin size={16} />
        </span>
        <span className="system-text">
          <strong>{author.displayName}</strong> fixou{' '}
          {message.replyTo && !message.replyTo.deleted ? (
            <button className="link-button" onClick={() => void goToMessage(message.serverId, message.channelId, message.replyTo!.id)}>
              uma mensagem
            </button>
          ) : (
            'uma mensagem'
          )}{' '}
          neste canal.{' '}
          <button className="link-button" onClick={() => document.getElementById('pins-button')?.click()}>
            Ver as fixadas
          </button>
          <span className="msg-time"> {formatDateTime(message.createdAt)}</span>
        </span>
        {canDelete && (
          <button className="icon-btn xs system-delete" onClick={() => confirmDeleteMessage(message)} title="Apagar aviso" aria-label="Apagar aviso">
            <Trash size={14} />
          </button>
        )}
      </div>
    );
  }
  return null;
}

/** Frases de boas-vindas (próprias); a escolha depende do id, então é a mesma para todos. */
const JOIN_PHRASES: ((who: ReactNode) => ReactNode)[] = [
  (w) => <>{w} chegou. Boas-vindas!</>,
  (w) => <>{w} entrou no servidor.</>,
  (w) => <>Que bom ter você aqui, {w}!</>,
  (w) => <>{w} acabou de aparecer. Diga oi!</>,
  (w) => <>{w} puxou uma cadeira e entrou na conversa.</>,
  (w) => <>Olha quem chegou: {w}.</>,
];
const joinPhrase = (id: number, who: ReactNode) => JOIN_PHRASES[id % JOIN_PHRASES.length]!(who);

function formatDuration(ms: number) {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return s === 1 ? '1 segundo' : `${s} segundos`;
  const m = Math.round(s / 60);
  if (m < 60) return m === 1 ? '1 minuto' : `${m} minutos`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return `${h} ${h === 1 ? 'hora' : 'horas'}${rest ? ` e ${rest} min` : ''}`;
}

/** D4: avisos do grupo (entrou, saiu, nome, ícone, dono). */
function GroupNotice({ message, author }: { message: Message; author: { displayName: string } }) {
  const details = useContext(MentionContext);
  let info: { userId?: string; name?: string } = {};
  try {
    info = JSON.parse(message.content || '{}');
  } catch {
    /* sem dados */
  }
  const who = <strong>{author.displayName}</strong>;
  const target = <strong>{details?.members.find((m) => m.id === info.userId)?.displayName ?? 'alguém'}</strong>;
  const [icon, text] =
    message.type === 'group_add'
      ? [<UserPlus size={16} key="i" />, <>{who} adicionou {target} ao grupo.</>]
      : message.type === 'group_remove'
        ? [<UserMinus size={16} key="i" />, <>{who} tirou {target} do grupo.</>]
        : message.type === 'group_leave'
          ? [<LogOut size={16} key="i" />, <>{who} saiu do grupo.</>]
          : message.type === 'group_name'
            ? [<Pencil size={16} key="i" />, info.name ? <>{who} mudou o nome do grupo para <strong>{info.name}</strong>.</> : <>{who} tirou o nome do grupo.</>]
            : message.type === 'group_icon'
              ? [<ImageIcon size={16} key="i" />, <>{who} trocou o ícone do grupo.</>]
              : [<Crown size={16} key="i" />, <>{who} passou o grupo para {target}.</>];
  return (
    <div id={`msg-${message.id}`} className={cls('msg system group', message.type)}>
      <span className={cls('system-icon', message.type === 'group_add' && 'join', (message.type === 'group_remove' || message.type === 'group_leave') && 'leave')}>
        {icon}
      </span>
      <span className="system-text">
        {text}
        <span className="msg-time"> {formatDateTime(message.createdAt)}</span>
      </span>
    </div>
  );
}

/** M12: aviso de chamada na conversa privada. */
/** MD6: aviso do filtro automático no canal da moderação. */
function AutomodNotice({ message, author, canDelete }: { message: Message; author: { displayName: string }; canDelete: boolean }) {
  let d: { ruleName?: string; reason?: string; channelId?: string; channelName?: string; content?: string; blocked?: boolean; timeoutUntil?: number | null } = {};
  try {
    d = JSON.parse(message.content);
  } catch {
    /* aviso antigo ou corrompido */
  }
  return (
    <div id={`msg-${message.id}`} className="msg system automod">
      <span className="system-icon automod">
        <ShieldAlert size={16} />
      </span>
      <div className="system-text">
        <div>
          Filtro automático {d.blocked ? 'bloqueou' : 'sinalizou'} uma mensagem de <strong>{author.displayName}</strong> em{' '}
          {d.channelId ? (
            <button className="link-button" onClick={() => selectChannel(message.serverId, d.channelId!)}>
              #{d.channelName ?? '?'}
            </button>
          ) : (
            <strong>#?</strong>
          )}
          <span className="msg-time"> {formatDateTime(message.createdAt)}</span>
        </div>
        <blockquote className="automod-quote">{d.content}</blockquote>
        <small className="dim">
          Regra: {d.ruleName ?? '?'} ({d.reason ?? 'sem detalhe'})
          {d.timeoutUntil ? ` · castigo até ${formatDateTime(d.timeoutUntil)}` : ''}
        </small>
      </div>
      {canDelete && (
        <button className="icon-btn xs system-delete" onClick={() => confirmDeleteMessage(message)} title="Apagar aviso" aria-label="Apagar aviso">
          <Trash size={14} />
        </button>
      )}
    </div>
  );
}

function CallNotice({ message, author }: { message: Message; author: { id?: string; displayName: string } }) {
  const meId = useApp((s) => s.me?.id);
  let info: { startedAt?: number; endedAt?: number; answered?: boolean } = {};
  try {
    info = JSON.parse(message.content || '{}');
  } catch {
    /* conteúdo antigo ou inválido */
  }
  const mine = message.author.id === meId;
  const ended = !!info.endedAt;
  const missed = ended && !info.answered;
  return (
    <div id={`msg-${message.id}`} className={cls('msg system call', missed && 'missed', !ended && 'live')}>
      <span className="system-icon">{missed ? <PhoneMissed size={16} /> : <Phone size={16} />}</span>
      <span className="system-text">
        {missed && !mine ? (
          <>
            Chamada perdida de <strong>{author.displayName}</strong>.
          </>
        ) : (
          <>
            <strong>{author.displayName}</strong> iniciou uma chamada
            {ended && info.startedAt ? (missed ? ' que ninguém atendeu.' : ` que durou ${formatDuration(info.endedAt! - info.startedAt)}.`) : '.'}
          </>
        )}
        <span className="msg-time"> {formatDateTime(message.createdAt)}</span>
      </span>
      {!ended && (
        <button className="btn sm call-join" onClick={() => void startDmCall(message.channelId).catch((err) => toast(errorMessage(err)))}>
          Entrar
        </button>
      )}
    </div>
  );
}

/** D6: conversa de alguém que não é amigo, esperando aceitar. Responder também aceita. */
function MessageRequestBanner({ channelId }: { channelId: string }) {
  const dm = useApp((s) => s.dms.find((d) => d.id === channelId && d.request));
  if (!dm) return null;
  const name = dm.recipient.displayName;
  const run = (fn: () => Promise<unknown>) => void fn().catch((err) => toast(errorMessage(err)));
  return (
    <div className="request-banner" role="region" aria-label="Solicitação de mensagem">
      <span>
        <strong>{name}</strong> não é seu amigo e quer conversar. Você não recebe avisos desta conversa até aceitar.
      </span>
      <div className="request-actions">
        <button className="btn ghost sm" onClick={() => run(() => closeDm(channelId))}>
          Ignorar
        </button>
        <button
          className="btn ghost sm danger-text"
          onClick={() =>
            openModal({
              type: 'confirm',
              title: `Bloquear ${name}`,
              message: 'A pessoa não consegue mais mandar mensagens nem pedidos para você.',
              confirmLabel: 'Bloquear',
              danger: true,
              onConfirm: async () => {
                await blockUser(dm.recipient.id);
                await closeDm(channelId);
              },
            })
          }
        >
          Bloquear
        </button>
        <button className="btn primary sm" onClick={() => run(() => acceptMessageRequest(channelId))}>
          Aceitar
        </button>
      </div>
    </div>
  );
}

/** A conversa com o perfil oficial do Concord: só avisos, sem resposta nem chamada. */
const useOfficialDm = (channel: Channel) =>
  useApp((s) => channel.type === 'dm' && !!s.dms.find((d) => d.id === channel.id && !d.group)?.recipient.official);

/** O texto da mensagem; de um bot, no cartão ou no balão dele (o Concord oficial escreve como gente). */
function MessageContent({ message, author }: { message: Message; author: User }) {
  const suffix = message.editedAt ? <span className="msg-edited">(editado)</span> : undefined;
  const bot = message.author.bot && !message.author.official;
  if (bot && message.card) return <BotCard bot={author} card={message.card} suffix={suffix} />;
  const text = <RichText text={message.content} suffix={suffix} />;
  if (bot && message.content) return <BotBubble bot={author} text={message.content}>{text}</BotBubble>;
  const capsule = message.author.official ? message.card?.capsule : undefined;
  return (
    <div className="msg-content">
      {text}
      {capsule !== undefined && <CapsuleCard year={capsule} />}
    </div>
  );
}

/** D7: estado da amizade com a outra pessoa da conversa a dois (null = não mostrar nada). */
function useDmFriendship(channelId: string) {
  const dm = useApp((s) => s.dms.find((d) => d.id === channelId));
  const kind = useApp((s) => (dm ? s.relationships[dm.recipient.id]?.kind : undefined));
  if (!dm || dm.group || dm.recipient.deleted || dm.recipient.bot) return null;
  return { dm, other: dm.recipient, kind: kind ?? null };
}

function useFriendAction() {
  const [busy, setBusy] = useState(false);
  const act = (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    void fn()
      .then(() => done && toast(done))
      .catch((err) => toast(errorMessage(err)))
      .finally(() => setBusy(false));
  };
  return { busy, act };
}

/**
 * D7: na conversa com quem ainda não é amigo, uma faixa para mandar o pedido de amizade (ou
 * aceitar/recusar o que chegou, ou cancelar o enviado) sem sair da conversa.
 */
function DmFriendBar({ channelId }: { channelId: string }) {
  const f = useDmFriendship(channelId);
  const { busy, act } = useFriendAction();
  // Pedido de mensagem (D6) já tem a sua faixa; amizade feita ou bloqueio não pedem nada.
  if (!f || f.dm.request || f.kind === 'friend' || f.kind === 'blocked') return null;
  const { other, kind } = f;
  const name = <strong>{other.displayName}</strong>;
  return (
    <div className="dm-friend-bar" role="region" aria-label="Amizade">
      <UserPlus size={18} className="dm-friend-bar-icon" />
      <span className="dm-friend-bar-text">
        {kind === 'incoming' ? (
          <>{name} quer ser seu amigo.</>
        ) : kind === 'outgoing' ? (
          <>Pedido de amizade enviado para {name}. Aguardando a resposta.</>
        ) : (
          <>Vocês ainda não são amigos. Adicione {name} para ver quando está online e conversar mais fácil.</>
        )}
      </span>
      <div className="dm-friend-bar-actions">
        {kind === 'incoming' && (
          <>
            <button className="btn ghost sm" disabled={busy} onClick={() => act(() => removeRelationship(other.id))}>
              Recusar
            </button>
            <button className="btn primary sm" disabled={busy} onClick={() => act(() => acceptFriend(other.id), `Agora você e ${other.displayName} são amigos.`)}>
              <Check size={15} /> Aceitar pedido
            </button>
          </>
        )}
        {kind === 'outgoing' && (
          <button className="btn ghost sm" disabled={busy} onClick={() => act(() => removeRelationship(other.id), 'Pedido de amizade cancelado.')}>
            Cancelar pedido
          </button>
        )}
        {kind === null && (
          <button className="btn primary sm" disabled={busy} onClick={() => act(() => sendFriendRequest(other.username), `Pedido de amizade enviado para ${other.displayName}.`)}>
            {busy ? <LoaderCircle size={15} className="spin" /> : <UserPlus size={15} />} Adicionar amigo
          </button>
        )}
      </div>
    </div>
  );
}

/** D7: no começo da conversa a dois, os botões de amizade e de bloquear. */
function DmIntroActions({ channelId }: { channelId: string }) {
  const f = useDmFriendship(channelId);
  const { busy, act } = useFriendAction();
  if (!f || f.kind === 'blocked') return null;
  const { other, kind } = f;
  return (
    <div className="dm-intro-actions">
      {kind === 'friend' ? (
        <span className="dm-intro-state">
          <Check size={15} /> Vocês são amigos
        </span>
      ) : kind === 'outgoing' ? (
        <button className="btn ghost sm" disabled={busy} onClick={() => act(() => removeRelationship(other.id), 'Pedido de amizade cancelado.')}>
          Pedido enviado · cancelar
        </button>
      ) : kind === 'incoming' ? (
        <button className="btn primary sm" disabled={busy} onClick={() => act(() => acceptFriend(other.id), `Agora você e ${other.displayName} são amigos.`)}>
          <Check size={15} /> Aceitar pedido de amizade
        </button>
      ) : (
        <button className="btn primary sm" disabled={busy} onClick={() => act(() => sendFriendRequest(other.username), `Pedido de amizade enviado para ${other.displayName}.`)}>
          <UserPlus size={15} /> Adicionar amigo
        </button>
      )}
      <button
        className="btn ghost sm danger-text"
        disabled={busy}
        onClick={() =>
          openModal({
            type: 'confirm',
            title: `Bloquear ${other.displayName}?`,
            message: 'A pessoa não consegue mais mandar mensagens nem pedidos para você, e a amizade (se houver) é desfeita.',
            confirmLabel: 'Bloquear',
            danger: true,
            onConfirm: () => blockUser(other.id),
          })
        }
      >
        Bloquear
      </button>
    </div>
  );
}

/** Botão do cabeçalho com a lista de mensagens fixadas do canal (M8). */
function PinsButton({ channel }: { channel: Channel }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="pins-anchor">
      <button
        id="pins-button"
        className={cls('icon-btn', open && 'active')}
        onClick={() => setOpen((o) => !o)}
        title="Mensagens fixadas"
        aria-label="Mensagens fixadas"
        aria-expanded={open}
      >
        <Pin size={20} />
      </button>
      {open && <PinsPanel channel={channel} onClose={() => setOpen(false)} />}
    </span>
  );
}

function PinsPanel({ channel, onClose }: { channel: Channel; onClose: () => void }) {
  const details = useContext(MentionContext);
  const rev = useApp((s) => s.pinsRev[channel.id] ?? 0);
  const access = useAccess(channel.serverId, channel.id);
  const canPin = can(access, Perm.MANAGE_MESSAGES) || can(access, Perm.PIN_MESSAGES);
  const [items, setItems] = useState<Message[] | null>(null);
  useEffect(() => {
    let alive = true;
    loadPins(channel.id)
      .then((list) => alive && setItems(list))
      .catch((err) => toast(errorMessage(err)));
    return () => {
      alive = false;
    };
  }, [channel.id, rev]);
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <>
      <div className="menu-backdrop" onClick={onClose} />
      <div className="pins-panel" role="dialog" aria-label="Mensagens fixadas">
        <header>
          <Pin size={16} /> Mensagens fixadas
          {items && <span className="dim small">{items.length}</span>}
        </header>
        <div className="pins-list">
          {!items && <LoaderCircle size={20} className="spin dim" />}
          {items?.length === 0 && (
            <div className="pins-empty">
              <Pin size={28} />
              <p>Nenhuma mensagem fixada neste canal ainda.</p>
              {canPin && <p className="dim small">Passe o mouse numa mensagem e use o alfinete para fixá-la.</p>}
            </div>
          )}
          {items?.map((m) => {
            const author = details?.members.find((x) => x.id === m.author.id) ?? m.author;
            return (
              <article key={m.id} className="pin-item">
                <div className="pin-head">
                  <Avatar user={author} size={24} />
                  <strong>{author.displayName}</strong>
                  <span className="msg-time">{formatDateTime(m.createdAt)}</span>
                  <div className="spacer" />
                  <button
                    className="btn ghost sm"
                    onClick={() => {
                      onClose();
                      void goToMessage(m.serverId, m.channelId, m.id);
                    }}
                  >
                    Ir para
                  </button>
                  {canPin && (
                    <button
                      className="icon-btn xs"
                      title="Desafixar"
                      aria-label="Desafixar mensagem"
                      onClick={() => void setPinned(m, false).catch((err) => toast(errorMessage(err)))}
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
                <div className="msg-content pin-content">
                  <RichText text={m.content} />
                  {m.attachments.length > 0 && <span className="dim small">📎 {m.attachments.length === 1 ? '1 anexo' : `${m.attachments.length} anexos`}</span>}
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </>
  );
}

/** Rola até a mensagem e pisca o destaque. */
function flashMessage(id: number): boolean {
  const el = document.getElementById(`msg-${id}`);
  if (!el) return false;
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el.classList.remove('flash');
  void el.offsetWidth; // reinicia a animação se clicar de novo
  el.classList.add('flash');
  window.setTimeout(() => el.classList.remove('flash'), 2500);
  return true;
}

function EditBox({ message, onDone }: { message: Message; onDone: () => void }) {
  const details = useContext(MentionContext);
  // Na edição, os marcadores viram nomes de novo ("@Ana") e voltam a ser marcadores ao salvar.
  const [initial] = useState(() =>
    details ? decodeForEdit(message.content, details) : { text: message.content, picks: new Map() as Picks },
  );
  const [value, setValue] = useState(initial.text);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const caret = useCaret(ref, value);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
    autosize(el);
  }, []);

  async function save() {
    const content = details ? encodeMentions(value.trim(), initial.picks, details) : value.trim();
    if (!content || content === message.content) {
      onDone();
      return;
    }
    setBusy(true);
    try {
      await editMessage(message.id, content);
      onDone();
    } catch (err) {
      toast(errorMessage(err));
      setBusy(false);
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Escape') onDone();
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void save();
    }
  }

  return (
    <div className="edit-box">
      <textarea
        ref={ref}
        value={value}
        disabled={busy}
        onChange={(e) => {
          const r = expandShortcode(e.target, details?.emojis);
          caret.current = r.caret;
          setValue(r.value);
          autosize(e.target);
        }}
        onKeyDown={onKeyDown}
        maxLength={2000}
      />
      <div className="edit-hint">
        Esc para <button onClick={onDone}>cancelar</button> · Enter para <button onClick={() => void save()}>salvar</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Formatação: ver Markdown.tsx (M6)
// ---------------------------------------------------------------------------

export { MentionContext, RichText };

/** Troca os marcadores pelos nomes e tira a formatação (para trechos de texto puro). */
export function plainMentions(text: string, details: ServerDetails | null | undefined): string {
  return toPlainText(text, details);
}

// ---------------------------------------------------------------------------
// Emoji na caixa de mensagem: :codigo: e sugestões
// ---------------------------------------------------------------------------

const COMPLETE_SHORTCODE = /:([a-z0-9_+-]+):$/i;

type SuggestItem = { kind: 'custom'; emoji: ServerEmoji } | { kind: 'unicode'; entry: EmojiEntry };
const PARTIAL_SHORTCODE = /(^|\s):([a-z0-9_+-]{2,})$/i;

/**
 * Se o texto antes do cursor termina num código completo (`:coracao_vermelho:`), troca pelo emoji.
 * Devolve o novo texto e, se mudou, onde o cursor deve ficar.
 */
function expandShortcode(el: HTMLTextAreaElement, custom: ServerEmoji[] = []): { value: string; caret: number | null } {
  const value = el.value;
  const caret = el.selectionStart ?? value.length;
  const before = value.slice(0, caret);
  if (before.endsWith(':')) void loadEmojiData();
  const m = COMPLETE_SHORTCODE.exec(before);
  // :nome: de um emoji do servidor fica como texto; vira emoji ao enviar.
  if (m && custom.some((e) => e.name.toLowerCase() === m[1]!.toLowerCase())) return { value, caret: null };
  const data = emojiDataSync();
  const entry = m && data?.byShortcode.get(normalize(m[1]!));
  if (!m || !entry) return { value, caret: null };
  const emoji = withSkin(entry, getSkinTone());
  pushRecent(entry.unicode);
  return {
    value: before.slice(0, before.length - m[0].length) + emoji + value.slice(caret),
    caret: caret - m[0].length + emoji.length,
  };
}

/** Posiciona o cursor logo depois de o React aplicar o novo texto (antes da próxima tecla). */
function useCaret(ref: RefObject<HTMLTextAreaElement | null>, value: string) {
  const pending = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (pending.current !== null && ref.current) {
      ref.current.setSelectionRange(pending.current, pending.current);
      pending.current = null;
    }
  }, [ref, value]);
  return pending;
}

function shortcodeQuery(el: HTMLTextAreaElement): string | null {
  const caret = el.selectionStart ?? el.value.length;
  if (caret !== el.selectionEnd) return null;
  return PARTIAL_SHORTCODE.exec(el.value.slice(0, caret))?.[2] ?? null;
}

// ---------------------------------------------------------------------------
// Caixa de mensagem
// ---------------------------------------------------------------------------

function autosize(el: HTMLTextAreaElement) {
  el.style.height = 'auto';
  // Escondida (no celular, o chat fica oculto enquanto a lista de canais aparece) a medida é 0:
  // deixa a altura natural de uma linha em vez de sumir com a caixa e o texto de dica.
  if (!el.scrollHeight) {
    el.style.height = '';
    return;
  }
  el.style.height = `${Math.min(el.scrollHeight, window.innerHeight * 0.4)}px`;
}

/** Foto da outra pessoa da conversa privada (cabeçalho e início da conversa). */
function DmHeaderAvatar({ channelId, size = 26 }: { channelId: string; size?: number }) {
  const dm = useApp((s) => s.dms.find((d) => d.id === channelId));
  if (!dm) return null;
  return <DmAvatar dm={dm} size={size} />;
}

/** Fim do meu castigo neste servidor (ou null). Ao acabar, libera sozinho. */
function useMyTimeout(details: ServerDetails): number | null {
  const meId = useApp((s) => s.me?.id);
  const until = details.members.find((m) => m.id === meId)?.timeoutUntil ?? null;
  const active = until !== null && until > Date.now() ? until : null;
  useEffect(() => {
    if (!active || !meId) return;
    const t = window.setTimeout(() => applyTimeout(details.server.id, meId, null), Math.min(active - Date.now() + 250, 2 ** 31 - 1));
    return () => window.clearTimeout(t);
  }, [active, meId, details.server.id]);
  return active;
}

function Composer({ channel, details }: { channel: Channel; details: ServerDetails }) {
  const [text, setText] = useState(() => drafts.get(channel.id) ?? '');
  const ref = useRef<HTMLTextAreaElement>(null);
  const lastTypingSent = useRef(0);
  const isGroupChat = useApp((s) => channel.type === 'dm' && !!s.dms.find((d) => d.id === channel.id)?.group);
  const blockedDm = useApp((s) => {
    if (channel.type !== 'dm') return false;
    const dm = s.dms.find((d) => d.id === channel.id);
    if (dm?.group) return false;
    const other = dm?.recipient.id;
    return !!other && s.relationships[other]?.kind === 'blocked';
  });
  // O Concord só avisa: ele não lê respostas.
  const officialDm = useOfficialDm(channel);
  const canSend = can(useAccess(details.server.id, channel.id), Perm.SEND_MESSAGES) && !blockedDm && !officialDm;
  const myTimeout = useMyTimeout(details);
  const replying = useApp((s) => s.replying[channel.id]);
  const me = useApp((s) => s.me);
  const access = useAccess(details.server.id, channel.id);
  const canAttach = canSend && can(access, Perm.ATTACH_FILES);
  const files = useApp((s) => s.pendingFiles[channel.id]);
  // MD4: modo lento (quem gerencia mensagens ou o canal não espera).
  const slowSecs = channel.slowmode ?? 0;
  const slowExempt = can(access, Perm.MANAGE_MESSAGES) || can(access, Perm.MANAGE_CHANNELS);
  const slowLeft = useSlowmodeLeft(channel.id);
  const slowWait = slowSecs > 0 && !slowExempt ? slowLeft : 0;
  const [progress, setProgress] = useState<{ loaded: number; total: number } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const sending = progress !== null;
  // Celular: botão de enviar; com tela de toque, Enter pula linha (como nos apps de mensagem).
  const mobile = useIsMobile();
  const touchKeyboard = mobile && window.matchMedia('(pointer: coarse)').matches;

  useEffect(() => {
    if (replying) ref.current?.focus();
  }, [replying]);

  useEffect(() => {
    setText(drafts.get(channel.id) ?? '');
    lastTypingSent.current = 0;
    // No celular, focar abriria o teclado por cima das mensagens assim que o canal abre.
    if (!isMobile()) ref.current?.focus();
  }, [channel.id]);

  useEffect(() => {
    if (ref.current) autosize(ref.current);
  }, [text]);

  const [pickerOpen, setPickerOpen] = useState(false);
  const caret = useCaret(ref, text);

  useEffect(() => {
    // Baixa os dados de emoji em segundo plano para :codigo: funcionar de primeira.
    const t = window.setTimeout(() => void loadEmojiData(), 1500);
    return () => window.clearTimeout(t);
  }, []);
  const [suggest, setSuggest] = useState<{ query: string; items: SuggestItem[]; index: number } | null>(null);
  const [mention, setMention] = useState<{ query: string; items: MentionItem[]; index: number } | null>(null);
  const picks = picksFor(channel.id);

  function refreshSuggestions(el: HTMLTextAreaElement) {
    const mq = mentionQuery(el);
    if (mq) {
      const items = searchMentions(details, mq.trigger, mq.query, {
        canMentionAll: can(access, Perm.MENTION_EVERYONE),
        visibleChannels: details.channels,
      });
      setMention(items.length ? { query: mq.query, items, index: 0 } : null);
      setSuggest(null);
      return;
    }
    setMention(null);
    const query = shortcodeQuery(el);
    if (!query) {
      setSuggest(null);
      return;
    }
    void loadEmojiData().then((data) => {
      // A pessoa pode ter continuado digitando enquanto os dados carregavam.
      if (ref.current && shortcodeQuery(ref.current) !== query) return;
      const ql = query.toLowerCase();
      const custom: SuggestItem[] = (details.emojis ?? [])
        .filter((e) => e.name.toLowerCase().includes(ql))
        .sort((a, b) => Number(!a.name.toLowerCase().startsWith(ql)) - Number(!b.name.toLowerCase().startsWith(ql)))
        .slice(0, 4)
        .map((emoji) => ({ kind: 'custom', emoji }));
      const items = [...custom, ...searchEmoji(data, query, 8 - custom.length).map((entry): SuggestItem => ({ kind: 'unicode', entry }))];
      setSuggest(items.length ? { query, items, index: 0 } : null);
    });
  }

  /** Insere texto na posição do cursor (ou no lugar de `replace` caracteres antes dele). */
  function insertAtCaret(str: string, replace = 0) {
    const el = ref.current;
    const start = el ? el.selectionStart - replace : text.length;
    const end = el ? el.selectionEnd : text.length;
    const next = text.slice(0, start) + str + text.slice(end);
    caret.current = start + str.length;
    update(next);
    el?.focus();
  }

  // I2: "Mencionar" no menu de uma pessoa insere o @nome aqui.
  const insertRef = useRef(insertAtCaret);
  insertRef.current = insertAtCaret;
  useEffect(() => {
    const onInsert = (e: Event) => insertRef.current((e as CustomEvent<string>).detail);
    window.addEventListener('od:composer-insert', onInsert);
    return () => window.removeEventListener('od:composer-insert', onInsert);
  }, []);

  function chooseMention(item: MentionItem) {
    if (!mention) return;
    picks.set(item.label, tokenOf(item));
    insertAtCaret(item.label + ' ', mention.query.length + 1);
    setMention(null);
  }

  function chooseSuggestion(item: SuggestItem) {
    if (!suggest) return;
    if (item.kind === 'custom') {
      insertAtCaret(`:${item.emoji.name}: `, suggest.query.length + 1);
    } else {
      pushRecent(item.entry.unicode);
      insertAtCaret(withSkin(item.entry, getSkinTone()) + ' ', suggest.query.length + 1);
    }
    setSuggest(null);
  }

  function update(value: string) {
    setText(value);
    drafts.set(channel.id, value);
    const now = Date.now();
    if (value && now - lastTypingSent.current > 2500) {
      lastTypingSent.current = now;
      emitTyping(channel.id);
    }
  }

  async function sendVoice(file: File) {
    if (!canAttach || sending) throw new Error('Você não pode enviar áudio neste canal agora.');
    if (slowWait > 0) throw new Error(`Modo lento: espere ${countdown(slowWait)} para enviar o áudio.`);
    const reply = replying ? { messageId: replying.message.id, mention: replying.mention } : null;
    setProgress({ loaded: 0, total: file.size });
    try {
      await sendMessage(channel.id, '', reply, [{ key: `voice-${Date.now()}`, file, preview: null }], (loaded, total) => setProgress({ loaded, total }));
      if (slowSecs > 0 && !slowExempt) startSlowmode(channel.id, slowSecs * 1000);
      setReplying(channel.id, null);
    } catch (err) { slowmodeFromError(channel.id, err); throw err; }
    finally { setProgress(null); }
  }

  async function send() {
    const raw = text.trim();
    const content = encodeMentions(raw, picks, details);
    const pending = files ?? [];
    if ((!content && !pending.length) || sending) return;
    if (slowWait > 0) {
      toast(`Modo lento: espere ${countdown(slowWait)} para mandar outra mensagem.`);
      return;
    }
    const startSlow = () => {
      if (slowSecs > 0 && !slowExempt) startSlowmode(channel.id, slowSecs * 1000);
    };
    const reply = replying;
    const replyArg = reply ? { messageId: reply.message.id, mention: reply.mention } : null;
    if (pending.length) {
      // Com anexos, nada some da caixa até o envio terminar (dá para tentar de novo se falhar).
      setProgress({ loaded: 0, total: 1 });
      try {
        await sendMessage(channel.id, content, replyArg, pending, (loaded, total) => setProgress({ loaded, total }));
        startSlow();
        update('');
        setReplying(channel.id, null);
        clearPendingFiles(channel.id);
        lastTypingSent.current = 0;
      } catch (err) {
        slowmodeFromError(channel.id, err);
        toast(errorMessage(err));
      } finally {
        setProgress(null);
        ref.current?.focus();
      }
      return;
    }
    update('');
    setReplying(channel.id, null);
    lastTypingSent.current = 0;
    const sent = showSending(channel.id, content, useApp.getState().messages[channel.id]?.items.at(-1)?.id ?? 0);
    try {
      await sendMessage(channel.id, content, replyArg);
      startSlow();
    } catch (err) {
      slowmodeFromError(channel.id, err);
      setText(raw);
      drafts.set(channel.id, raw);
      if (reply) setReplying(channel.id, reply);
      toast(errorMessage(err));
    } finally {
      sent();
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (mention) {
      const n = mention.items.length;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setMention({ ...mention, index: (mention.index + (e.key === 'ArrowDown' ? 1 : n - 1)) % n });
        return;
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) {
        e.preventDefault();
        chooseMention(mention.items[mention.index]!);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setMention(null);
        return;
      }
    }
    if (suggest) {
      const n = suggest.items.length;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setSuggest({ ...suggest, index: (suggest.index + (e.key === 'ArrowDown' ? 1 : n - 1)) % n });
        return;
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) {
        e.preventDefault();
        chooseSuggestion(suggest.items[suggest.index]!);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setSuggest(null);
        return;
      }
    }
    if (e.key === 'Escape' && replying) {
      e.preventDefault();
      setReplying(channel.id, null);
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !touchKeyboard) {
      e.preventDefault();
      void send();
    }
  }

  return (
    <div className="composer-wrap">
      {replying && canSend && (
        <div className="reply-bar">
          <span className="truncate">
            Respondendo a <strong>{details.members.find((m) => m.id === replying.message.author.id)?.displayName ?? replying.message.author.displayName}</strong>
          </span>
          <div className="spacer" />
          {replying.message.author.id !== me?.id && !replying.message.webhookId && (
            <button
              className={cls('reply-mention', replying.mention && 'on')}
              onClick={() => setReplying(channel.id, { ...replying, mention: !replying.mention })}
              title={replying.mention ? 'O autor será avisado. Clique para não avisar.' : 'O autor não será avisado. Clique para avisar.'}
              aria-pressed={replying.mention}
            >
              <AtSign size={14} />
              {replying.mention ? 'mencionar' : 'sem menção'}
            </button>
          )}
          <button
            className="icon-btn xs"
            onClick={() => setReplying(channel.id, null)}
            title="Cancelar resposta (Esc)"
            aria-label="Cancelar resposta"
          >
            <X size={15} />
          </button>
        </div>
      )}
      {canSend && files && files.length > 0 && (
        <div className={cls('pending-files', replying && 'below-reply')}>
          {files.map((f) => (
            <div key={f.key} className="pending-file" title={f.file.name}>
              {f.preview ? (
                <img src={f.preview} alt="" />
              ) : (
                <div className="pending-file-icon">
                  <FileIcon size={30} />
                </div>
              )}
              <span className="pending-file-name truncate">{f.file.name}</span>
              <span className="pending-file-size">{formatBytes(f.file.size)}</span>
              {!sending && (
                <button
                  className="pending-file-remove"
                  onClick={() => removePendingFile(channel.id, f.key)}
                  title="Remover anexo"
                  aria-label={`Remover ${f.file.name}`}
                >
                  <Trash size={14} />
                </button>
              )}
            </div>
          ))}
          {progress && (
            <div className="upload-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((progress.loaded / Math.max(1, progress.total)) * 100)}>
              <div style={{ width: `${(progress.loaded / Math.max(1, progress.total)) * 100}%` }} />
            </div>
          )}
        </div>
      )}
      <div
        className={cls(
          'composer',
          !canSend && 'locked',
          ((replying && canSend) || (canSend && files && files.length > 0)) && 'replying',
        )}
      >
        {canAttach && (
          <>
            <button
              className="composer-btn attach"
              onClick={() => fileInput.current?.click()}
              disabled={sending}
              title="Anexar arquivos"
              aria-label="Anexar arquivos"
            >
              <Paperclip size={20} />
            </button>
            <input
              ref={fileInput}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                void addPendingFiles(channel.id, [...(e.target.files ?? [])]);
                e.target.value = '';
              }}
            />
          </>
        )}
        <textarea
          ref={ref}
          rows={1}
          value={canSend ? text : ''}
          maxLength={2000}
          disabled={!canSend}
          placeholder={
            canSend
              ? channel.type === 'dm'
                ? isGroupChat
                  ? `Mensagem para ${channel.name}`
                  : `Mensagem para @${channel.name}`
                : `Conversar em #${channel.name}`
              : officialDm
                ? 'O Concord só manda avisos por aqui.'
              : blockedDm
                ? 'Você bloqueou esta pessoa. Desbloqueie pelo cartão dela para conversar.'
                : myTimeout
                ? `Você está de castigo até ${formatUntil(myTimeout)}.`
                : 'Você não tem permissão para enviar mensagens neste canal.'
          }
          onChange={(e) => {
            const r = expandShortcode(e.target, details?.emojis);
            caret.current = r.caret;
            update(r.value);
            refreshSuggestions(e.target);
          }}
          onKeyDown={onKeyDown}
          enterKeyHint={touchKeyboard ? 'enter' : 'send'}
          onBlur={() => {
            setSuggest(null);
            setMention(null);
          }}
          readOnly={sending}
          onPaste={(e) => {
            const pasted = [...e.clipboardData.files];
            if (!pasted.length || !canAttach) return;
            e.preventDefault();
            void addPendingFiles(channel.id, pasted);
          }}
          onClick={(e) => refreshSuggestions(e.currentTarget)}
        />
        {canAttach && <VoiceRecorder key={channel.id} disabled={sending || slowWait > 0} onSend={sendVoice} />}
        {canSend && channel.type === 'dm' && <NudgeButton channelId={channel.id} />}
        {/* No celular o espaço é pouco: o botão dá lugar ao texto. */}
        {canSend && channel.type !== 'dm' && !(mobile && text) && <TeamCallButton serverId={channel.serverId} channelId={channel.id} />}
        {canSend && (
          <button
            className={cls('composer-btn', pickerOpen && 'active')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setPickerOpen((o) => !o)}
            title="Emoji"
            aria-label="Escolher emoji"
            aria-expanded={pickerOpen}
          >
            <Smile size={22} />
          </button>
        )}
        {canSend && mobile && (
          <button
            type="button"
            className={cls('composer-btn send', (!!text.trim() || !!files?.length) && 'ready')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void send()}
            disabled={sending || (!text.trim() && !files?.length)}
            title="Enviar"
            aria-label="Enviar mensagem"
          >
            <SendHorizontal size={20} />
          </button>
        )}
        {pickerOpen && (
          <EmojiPicker
            className="composer-picker"
            onClose={() => setPickerOpen(false)}
            custom={details.emojis}
            onPick={(emoji, keepOpen) => {
              const custom = /^<a?:([A-Za-z0-9_]+):[a-f0-9]{32}>$/.exec(emoji);
              insertAtCaret(custom ? `:${custom[1]}: ` : emoji);
              if (!keepOpen) setPickerOpen(false);
            }}
          />
        )}
        {suggest && (
          <div className="emoji-suggest" role="listbox" aria-label="Sugestões de emoji">
            <div className="emoji-suggest-title">Emojis com “:{suggest.query}”</div>
            {suggest.items.map((item, i) => (
              <button
                key={item.kind === 'custom' ? item.emoji.id : item.entry.unicode}
                role="option"
                aria-selected={i === suggest.index}
                className={cls('emoji-suggest-item', i === suggest.index && 'active')}
                onMouseDown={(ev) => {
                  ev.preventDefault();
                  chooseSuggestion(item);
                }}
                onMouseEnter={() => setSuggest({ ...suggest, index: i })}
              >
                {item.kind === 'custom' ? (
                  <>
                    <span className="emoji-suggest-emoji">
                      <CustomEmoji id={item.emoji.id} name={item.emoji.name} />
                    </span>
                    <span>:{item.emoji.name}:</span>
                    <span className="dim truncate">deste servidor</span>
                  </>
                ) : (
                  <>
                    <span className="emoji-suggest-emoji">{withSkin(item.entry, getSkinTone())}</span>
                    <span>:{item.entry.shortcodes.find((c) => c.startsWith(normalize(suggest.query))) ?? item.entry.shortcodes[0]}:</span>
                    <span className="dim truncate">{item.entry.label}</span>
                  </>
                )}
              </button>
            ))}
          </div>
        )}
        {mention && (
          <div className="emoji-suggest mention-suggest" role="listbox" aria-label="Sugestões de menção">
            <div className="emoji-suggest-title">Mencionar</div>
            {mention.items.map((item, i) => (
              <button
                key={`${item.kind}:${item.id}`}
                role="option"
                aria-selected={i === mention.index}
                className={cls('emoji-suggest-item', i === mention.index && 'active')}
                onMouseDown={(ev) => {
                  ev.preventDefault();
                  chooseMention(item);
                }}
                onMouseEnter={() => setMention({ ...mention, index: i })}
              >
                <span className="mention-suggest-icon">
                  {item.kind === 'member' ? (
                    <Avatar user={item.member} size={22} />
                  ) : item.kind === 'channel' ? (
                    <Hash size={18} />
                  ) : (
                    <AtSign size={18} style={item.kind === 'role' && item.color ? { color: item.color } : undefined} />
                  )}
                </span>
                <span className="truncate">{item.label.slice(1)}</span>
                <span className="dim truncate">{item.sub}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <TypingIndicator
        channelId={channel.id}
        details={details}
        extra={
          slowSecs > 0 && canSend ? (
            <span className={cls('slowmode', slowWait > 0 && 'waiting')} title={`Modo lento: ${slowmodeLabel(slowSecs)} entre mensagens`}>
              <Timer size={14} />
              {slowWait > 0 ? countdown(slowWait) : slowExempt ? 'Modo lento (você não espera)' : `Modo lento: ${slowmodeLabel(slowSecs)}`}
            </span>
          ) : null
        }
      />
    </div>
  );
}

/** Nomes escolhidos nas sugestões de menção, por canal (como o rascunho). */
const mentionPicks = new Map<string, Picks>();
function picksFor(channelId: string): Picks {
  let p = mentionPicks.get(channelId);
  if (!p) mentionPicks.set(channelId, (p = new Map()));
  return p;
}

function TypingIndicator({ channelId, details, extra }: { channelId: string; details: ServerDetails; extra?: ReactNode }) {
  const typing = useApp((s) => s.typing[channelId]);
  const [now, setNow] = useState(() => Date.now());

  const people = Object.entries(typing ?? {})
    .filter(([, until]) => until > now)
    .map(([userId]) => details.members.find((m) => m.id === userId));
  const active = people.map((m) => m?.displayName ?? 'Alguém');

  useEffect(() => {
    if (!typing || Object.keys(typing).length === 0) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [typing]);

  useEffect(() => setNow(Date.now()), [typing]);

  let label = '';
  if (active.length === 1) label = `${active[0]} está digitando…`;
  else if (active.length === 2) label = `${active[0]} e ${active[1]} estão digitando…`;
  else if (active.length > 2) label = 'Várias pessoas estão digitando…';

  return (
    <div className="typing" aria-live="polite">
      {label && (
        <span className="typing-line">
          <span className="typing-who">{people.slice(0, 3).map((m) => m && <Avatar key={m.id} user={m} size={20} />)}</span>
          <span className="typing-dots">
            <i />
            <i />
            <i />
          </span>
          <span className="truncate">{label}</span>
        </span>
      )}
      {extra && (
        <>
          <div className="spacer" />
          {extra}
        </>
      )}
    </div>
  );
}
