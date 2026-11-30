import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { AtSign, CornerUpLeft, Hash, LoaderCircle, Pencil, Trash, Users, X } from 'lucide-react';
import { confirmDeleteMessage, editMessage, emitTyping, loadMessages, sendMessage } from '../actions';
import { can, Perm, roleColor, useAccess } from '../permissions';
import { openModal, setReplying, toast, useApp } from '../state';
import type { Channel, Member, Message, MessageReply, ServerDetails } from '../types';
import { cls, dayKey, errorMessage, formatDateTime, formatLongDate, formatTime } from '../util';
import { Avatar } from './Avatar';

export function ChatView({ details, channel }: { details: ServerDetails; channel: Channel }) {
  const showMembers = useApp((s) => s.showMembers);
  return (
    <section className="chat">
      <header className="main-header">
        <Hash size={22} className="dim" />
        <h1 className="truncate">{channel.name}</h1>
        <div className="spacer" />
        <button
          className={cls('icon-btn', showMembers && 'active')}
          onClick={() => useApp.setState({ showMembers: !showMembers })}
          title={showMembers ? 'Ocultar membros' : 'Mostrar membros'}
          aria-label={showMembers ? 'Ocultar lista de membros' : 'Mostrar lista de membros'}
        >
          <Users size={20} />
        </button>
      </header>
      <MessageList details={details} channel={channel} />
      <Composer channel={channel} details={details} />
    </section>
  );
}

// ---------------------------------------------------------------------------
// Lista de mensagens
// ---------------------------------------------------------------------------

function MessageList({ details, channel }: { details: ServerDetails; channel: Channel }) {
  const data = useApp((s) => s.messages[channel.id]);
  const me = useApp((s) => s.me)!;
  const members = useMemo(() => new Map(details.members.map((m) => [m.id, m])), [details.members]);
  const access = useAccess(details.server.id);
  const canModerate = can(access, Perm.MANAGE_MESSAGES);
  const canSend = can(access, Perm.SEND_MESSAGES);

  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const prependFrom = useRef<number | null>(null);
  const items = data?.items;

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
  }, [items]);

  function onScroll() {
    const el = scrollRef.current;
    if (!el || !data) return;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (el.scrollTop < 200 && data.hasMore && !data.loading && data.loaded) {
      prependFrom.current = el.scrollHeight;
      void loadMessages(channel.id, true);
    }
  }

  return (
    <div className="messages" ref={scrollRef} onScroll={onScroll}>
      {data?.loaded && !data.hasMore && (
        <div className="channel-intro">
          <div className="channel-intro-icon">
            <Hash size={36} />
          </div>
          <h2>Boas-vindas a #{channel.name}!</h2>
          <p className="dim">Este é o começo do canal #{channel.name}.</p>
        </div>
      )}
      {(!data?.loaded || data.loading) && (
        <div className="messages-loading">
          <LoaderCircle size={20} className="spin" />
        </div>
      )}
      {items?.map((m, i) => {
        const prev = items[i - 1];
        const newDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt);
        const grouped =
          !!prev && !newDay && prev.author.id === m.author.id && m.createdAt - prev.createdAt < 5 * 60_000;
        return (
          <Fragment key={m.id}>
            {newDay && (
              <div className="day-divider">
                <span>{formatLongDate(m.createdAt)}</span>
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
              mentionsMe={
                m.author.id !== me.id && m.replyMention && m.replyTo?.deleted === false && m.replyTo.author.id === me.id
              }
              members={members}
            />
          </Fragment>
        );
      })}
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
  mentionsMe: boolean;
  members: Map<string, Member>;
}) {
  const [editing, setEditing] = useState(false);
  // Uma resposta sempre mostra cabeçalho próprio, mesmo seguida de outra do mesmo autor.
  grouped = grouped && !message.replyTo;
  const author = member ?? message.author;
  const openProfile = member
    ? () => openModal({ type: 'member', serverId: message.serverId, userId: member.id })
    : undefined;

  return (
    <div
      id={`msg-${message.id}`}
      className={cls('msg', grouped && 'grouped', editing && 'editing', mentionsMe && 'mentions-me')}
    >
      {message.replyTo && <ReplyPreview reply={message.replyTo} members={members} />}
      <div className="msg-gutter">
        {grouped ? (
          <span className="msg-hover-time">{formatTime(message.createdAt)}</span>
        ) : (
          <button className="msg-avatar" onClick={openProfile} disabled={!openProfile} aria-label={`Perfil de ${author.displayName}`}>
            <Avatar user={author} size={40} />
          </button>
        )}
      </div>
      <div className="msg-body">
        {!grouped && (
          <div className="msg-head">
            <button className="msg-author" style={{ color: nameColor }} onClick={openProfile} disabled={!openProfile}>
              {author.displayName}
            </button>
            <span className="msg-time">{formatDateTime(message.createdAt)}</span>
          </div>
        )}
        {editing ? (
          <EditBox message={message} onDone={() => setEditing(false)} />
        ) : (
          <div className="msg-content">
            <RichText text={message.content} />
            {message.editedAt && <span className="msg-edited">(editado)</span>}
          </div>
        )}
      </div>
      {!editing && (canReply || canEdit || canDelete) && (
        <div className="msg-actions">
          {canReply && (
            <button
              className="icon-btn xs"
              onClick={() => setReplying(message.channelId, { message, mention: true })}
              title="Responder"
              aria-label="Responder mensagem"
            >
              <CornerUpLeft size={15} />
            </button>
          )}
          {canEdit && (
            <button className="icon-btn xs" onClick={() => setEditing(true)} title="Editar" aria-label="Editar mensagem">
              <Pencil size={15} />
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

/** Linha acima de uma resposta com o trecho da mensagem original. */
function ReplyPreview({ reply, members }: { reply: MessageReply; members: Map<string, Member> }) {
  if (reply.deleted) {
    return (
      <div className="msg-reply deleted">
        <span className="msg-reply-text">A mensagem original foi apagada.</span>
      </div>
    );
  }
  const author = members.get(reply.author.id) ?? reply.author;
  return (
    <button className="msg-reply" onClick={() => jumpToMessage(reply.id)} title="Ir para a mensagem original">
      <Avatar user={author} size={16} />
      <span className="msg-reply-author">{author.displayName}</span>
      <span className="msg-reply-text truncate">{reply.content.replace(/\s+/g, ' ')}</span>
    </button>
  );
}

function jumpToMessage(id: number) {
  const el = document.getElementById(`msg-${id}`);
  if (!el) {
    toast('A mensagem original é antiga demais e não está carregada. Role para cima para encontrá-la.');
    return;
  }
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el.classList.remove('flash');
  void el.offsetWidth; // reinicia a animação se clicar de novo
  el.classList.add('flash');
  window.setTimeout(() => el.classList.remove('flash'), 2500);
}

function EditBox({ message, onDone }: { message: Message; onDone: () => void }) {
  const [value, setValue] = useState(message.content);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
    autosize(el);
  }, []);

  async function save() {
    const content = value.trim();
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
          setValue(e.target.value);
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
// Formatação: ```bloco```, `código`, **negrito**, links e imagens
// ---------------------------------------------------------------------------

const INLINE = /(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])|`([^`\n]+)`|\*\*([^*\n]+)\*\*/g;
const IMAGE_URL = /\.(png|jpe?g|gif|webp|avif)(\?.*)?$/i;

function renderInline(text: string, keyPrefix: string): { nodes: ReactNode[]; images: string[] } {
  const nodes: ReactNode[] = [];
  const images: string[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  INLINE.lastIndex = 0;
  while ((match = INLINE.exec(text))) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const key = `${keyPrefix}-${match.index}`;
    if (match[1]) {
      nodes.push(
        <a key={key} href={match[1]} target="_blank" rel="noopener noreferrer nofollow">
          {match[1]}
        </a>,
      );
      if (IMAGE_URL.test(match[1])) images.push(match[1]);
    } else if (match[2]) {
      nodes.push(<code key={key}>{match[2]}</code>);
    } else if (match[3]) {
      nodes.push(<strong key={key}>{match[3]}</strong>);
    }
    last = match.index + match[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return { nodes, images };
}

function RichText({ text }: { text: string }) {
  const parts = text.split(/```(?:[a-zA-Z0-9]*\n)?([\s\S]*?)```/g);
  const out: ReactNode[] = [];
  const images: string[] = [];
  parts.forEach((part, i) => {
    if (i % 2 === 1) {
      out.push(<pre key={`pre-${i}`}>{part.replace(/\n$/, '')}</pre>);
    } else if (part) {
      const r = renderInline(part, `t${i}`);
      out.push(<Fragment key={`t-${i}`}>{r.nodes}</Fragment>);
      images.push(...r.images);
    }
  });
  return (
    <>
      <span className="msg-text">{out}</span>
      {images.slice(0, 4).map((src) => (
        <a key={src} className="msg-image" href={src} target="_blank" rel="noopener noreferrer nofollow">
          <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" />
        </a>
      ))}
    </>
  );
}

// ---------------------------------------------------------------------------
// Caixa de mensagem
// ---------------------------------------------------------------------------

const drafts = new Map<string, string>();

function autosize(el: HTMLTextAreaElement) {
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, window.innerHeight * 0.4)}px`;
}

function Composer({ channel, details }: { channel: Channel; details: ServerDetails }) {
  const [text, setText] = useState(() => drafts.get(channel.id) ?? '');
  const ref = useRef<HTMLTextAreaElement>(null);
  const lastTypingSent = useRef(0);
  const canSend = can(useAccess(details.server.id), Perm.SEND_MESSAGES);
  const replying = useApp((s) => s.replying[channel.id]);
  const me = useApp((s) => s.me);

  useEffect(() => {
    if (replying) ref.current?.focus();
  }, [replying]);

  useEffect(() => {
    setText(drafts.get(channel.id) ?? '');
    lastTypingSent.current = 0;
    ref.current?.focus();
  }, [channel.id]);

  useEffect(() => {
    if (ref.current) autosize(ref.current);
  }, [text]);

  function update(value: string) {
    setText(value);
    drafts.set(channel.id, value);
    const now = Date.now();
    if (value && now - lastTypingSent.current > 2500) {
      lastTypingSent.current = now;
      emitTyping(channel.id);
    }
  }

  async function send() {
    const content = text.trim();
    if (!content) return;
    const reply = replying;
    update('');
    setReplying(channel.id, null);
    lastTypingSent.current = 0;
    try {
      await sendMessage(channel.id, content, reply ? { messageId: reply.message.id, mention: reply.mention } : null);
    } catch (err) {
      setText(content);
      drafts.set(channel.id, content);
      if (reply) setReplying(channel.id, reply);
      toast(errorMessage(err));
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Escape' && replying) {
      e.preventDefault();
      setReplying(channel.id, null);
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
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
          {replying.message.author.id !== me?.id && (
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
      <div className={cls('composer', !canSend && 'locked', replying && canSend && 'replying')}>
        <textarea
          ref={ref}
          rows={1}
          value={canSend ? text : ''}
          maxLength={2000}
          disabled={!canSend}
          placeholder={
            canSend ? `Conversar em #${channel.name}` : 'Você não tem permissão para enviar mensagens neste servidor.'
          }
          onChange={(e) => update(e.target.value)}
          onKeyDown={onKeyDown}
        />
      </div>
      <TypingIndicator channelId={channel.id} details={details} />
    </div>
  );
}

function TypingIndicator({ channelId, details }: { channelId: string; details: ServerDetails }) {
  const typing = useApp((s) => s.typing[channelId]);
  const [now, setNow] = useState(() => Date.now());

  const active = Object.entries(typing ?? {})
    .filter(([, until]) => until > now)
    .map(([userId]) => details.members.find((m) => m.id === userId)?.displayName ?? 'Alguém');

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
        <>
          <span className="typing-dots">
            <i />
            <i />
            <i />
          </span>
          <span>{label}</span>
        </>
      )}
    </div>
  );
}
