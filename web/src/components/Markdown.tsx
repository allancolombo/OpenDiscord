/** Mostra a formatação das mensagens (M6); a sintaxe e o parser estão em ../markdown.ts. */
import { createContext, useContext, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { goToMessage, openVoiceChannel, parseMessageLink, selectChannel } from '../actions';
import { openModal, useApp } from '../state';
import { openProfileWhenReady, profilePrefetchProps } from '../profilePrefetch';
import type { ServerDetails } from '../types';
import { cls } from '../util';
import { customEmojiUrl, formatTimestamp, isEmojiOnly, parseBlocks, type Block, type Inline, type TimeStyle } from '../markdown';
import { highlight } from './highlight';

/** Servidor da conversa, para mostrar nomes nas menções. */
export const MentionContext = createContext<ServerDetails | null>(null);

function Timestamp({ at, style }: { at: number; style: TimeStyle }) {
  // Relativo ("há 5 minutos") se atualiza enquanto a mensagem está na tela.
  const [, tick] = useState(0);
  useStateInterval(style === 'R' ? 30_000 : 0, () => tick((x) => x + 1));
  return (
    <time className="md-time" dateTime={Number.isFinite(new Date(at).getTime()) ? new Date(at).toISOString() : undefined} title={formatTimestamp(at, 'F')}>
      {formatTimestamp(at, style)}
    </time>
  );
}

function useStateInterval(ms: number, fn: () => void) {
  useEffect(() => {
    if (!ms) return;
    const id = window.setInterval(fn, ms);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ms]);
}

// ---------------------------------------------------------------------------
// Renderização
// ---------------------------------------------------------------------------

/** Link para mensagem desta instância (M10): vira um atalho "#canal › mensagem". */
function MessageLinkChip({ target, label }: { target: { serverId: string; channelId: string; messageId: number }; label: ReactNode }) {
  const where = useApp((s) => {
    const d = s.details[target.serverId];
    const c = d?.channels.find((x) => x.id === target.channelId);
    if (target.serverId === '@me') return 'conversa privada';
    if (c) return `#${c.name}`;
    const srv = s.servers.find((x) => x.id === target.serverId);
    return srv ? srv.name : null;
  });
  return (
    <button
      className="mention message-link"
      onClick={() => void goToMessage(target.serverId, target.channelId, target.messageId)}
      title="Ir para a mensagem"
    >
      {label ?? (
        <>
          {where ?? 'sem acesso'} <span aria-hidden>›</span> mensagem
        </>
      )}
    </button>
  );
}

function Spoiler({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <span
      className={cls('spoiler', open && 'open')}
      role={open ? undefined : 'button'}
      tabIndex={open ? undefined : 0}
      aria-label={open ? undefined : 'Spoiler: clique para revelar'}
      onClick={(e) => {
        if (!open) {
          e.preventDefault();
          e.stopPropagation();
          setOpen(true);
        }
      }}
      onKeyDown={(e) => !open && (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setOpen(true))}
    >
      <span className="spoiler-content" aria-hidden={!open}>
        {children}
      </span>
    </span>
  );
}

interface Ctx {
  details: ServerDetails | null;
  meId: string | undefined;
  images: string[];
}

function renderInlines(nodes: Inline[], ctx: Ctx, key: string): ReactNode[] {
  return nodes.map((n, i) => renderInlineNode(n, ctx, `${key}.${i}`));
}

function renderInlineNode(n: Inline, ctx: Ctx, key: string): ReactNode {
  const { details, meId } = ctx;
  switch (n.t) {
    case 'text':
      return n.v;
    case 'code':
      return <code key={key}>{n.v}</code>;
    case 'b':
      return <strong key={key}>{renderInlines(n.c, ctx, key)}</strong>;
    case 'i':
      return <em key={key}>{renderInlines(n.c, ctx, key)}</em>;
    case 'u':
      return <u key={key}>{renderInlines(n.c, ctx, key)}</u>;
    case 's':
      return <s key={key}>{renderInlines(n.c, ctx, key)}</s>;
    case 'spoiler':
      return <Spoiler key={key}>{renderInlines(n.c, ctx, key)}</Spoiler>;
    case 'link': {
      const target = parseMessageLink(n.href);
      if (target) return <MessageLinkChip key={key} target={target} label={n.masked ? renderInlines(n.c, ctx, key) : null} />;
      if (n.embed && isImageLink(n.href)) ctx.images.push(n.href);
      return (
        <a
          key={key}
          href={n.href}
          target="_blank"
          rel="noopener noreferrer nofollow"
          // Link com texto: mostra para onde vai de verdade.
          title={n.masked ? n.href : undefined}
          className={n.masked ? 'masked-link' : undefined}
        >
          {renderInlines(n.c, ctx, key)}
        </a>
      );
    }
    case 'time':
      return <Timestamp key={key} at={n.at} style={n.style} />;
    case 'user': {
      const member = details?.members.find((m) => m.id === n.id);
      return (
        <button
          key={key}
          className={cls('mention', n.id === meId && 'me')}
          onClick={() => details && member && openProfileWhenReady(n.id, () => openModal({ type: 'member', serverId: details.server.id, userId: n.id }))}
          {...profilePrefetchProps(member?.id)}
        >
          @{member?.displayName ?? 'usuário desconhecido'}
        </button>
      );
    }
    case 'role': {
      const role = details?.roles.find((r) => r.id === n.id);
      const mine = !!role && !!details?.members.find((m) => m.id === meId)?.roleIds.includes(role.id);
      return (
        <span
          key={key}
          className={cls('mention role', mine && 'me')}
          style={role?.color ? ({ '--mention-color': role.color } as CSSProperties) : undefined}
        >
          @{role?.name ?? 'cargo excluído'}
        </span>
      );
    }
    case 'channel': {
      const c = details?.channels.find((x) => x.id === n.id);
      return c ? (
        <button
          key={key}
          className="mention channel"
          onClick={() => (c.type === 'voice' ? void openVoiceChannel(c.serverId, c.id) : selectChannel(c.serverId, c.id))}
        >
          {c.type === 'voice' ? '🔊' : '#'}
          {c.name}
        </button>
      ) : (
        <span key={key} className="mention channel unknown" title="Você não tem acesso a este canal">
          #sem-acesso
        </span>
      );
    }
    case 'everyone':
      return (
        <span key={key} className="mention everyone">
          @{n.v}
        </span>
      );
    case 'emoji':
      // Apagado (ou de outro servidor): mostra o :nome:. A imagem pode continuar no cache do navegador.
      if (details?.emojis && !details.emojis.some((e) => e.id === n.id)) {
        return (
          <span key={key} className="custom-emoji-missing">
            :{n.name}:
          </span>
        );
      }
      return <CustomEmoji key={key} id={n.id} name={n.name} />;
  }
}

function renderBlocks(blocks: Block[], ctx: Ctx, key: string): ReactNode[] {
  return blocks.map((b, i) => {
    const k = `${key}.${i}`;
    switch (b.t) {
      case 'p':
        return (
          <div key={k} className="md-p">
            {renderInlines(b.c, ctx, k)}
            {b.suffix as ReactNode}
          </div>
        );
      case 'h': {
        const H = (`h${b.level + 2}` as 'h3' | 'h4' | 'h5');
        return (
          <H key={k} className={`md-h md-h${b.level}`}>
            {renderInlines(b.c, ctx, k)}
          </H>
        );
      }
      case 'quote':
        return (
          <blockquote key={k} className="md-quote">
            {renderBlocks(b.c, ctx, k)}
          </blockquote>
        );
      case 'list': {
        const items = b.items.map((it, j) => <li key={j}>{renderInlines(it, ctx, `${k}.${j}`)}</li>);
        return b.ordered ? (
          <ol key={k} className="md-list" start={b.start}>
            {items}
          </ol>
        ) : (
          <ul key={k} className="md-list">
            {items}
          </ul>
        );
      }
      case 'pre':
        return (
          <pre key={k} className={cls('md-pre', b.lang && `lang-${b.lang}`)} data-lang={b.lang || undefined}>
            <code>{highlight(b.v, b.lang)}</code>
          </pre>
        );
    }
  });
}

const IMAGE_URL = /\.(png|jpe?g|gif|webp|avif)(\?.*)?$/i;
/** Imagem guardada no Concord (foto de perfil, ícone, emoji): `/api/media/<id>`, sem extensão. */
const MEDIA_URL = /^https?:\/\/[^/?#]+\/api\/media\/[A-Za-z0-9_-]+\/?(\?[^#]*)?$/i;

/** Link que aparece como imagem embaixo da mensagem. */
const isImageLink = (href: string) => IMAGE_URL.test(href) || MEDIA_URL.test(href);

/** `suffix` (ex.: "(editado)") vai no fim do último parágrafo, na mesma linha. */
/** Emoji do servidor (M13). Se foi apagado, a imagem falha e fica o :nome:. */
export function CustomEmoji({ id, name, className }: { id: string; name: string; className?: string }) {
  const [broken, setBroken] = useState(false);
  if (broken) return <span className="custom-emoji-missing">:{name}:</span>;
  return (
    <img
      className={cls('custom-emoji', className)}
      src={customEmojiUrl(id)}
      alt={`:${name}:`}
      title={`:${name}:`}
      draggable={false}
      loading="lazy"
      onError={() => setBroken(true)}
    />
  );
}

export function RichText({ text, suffix }: { text: string; suffix?: ReactNode }) {
  const details = useContext(MentionContext);
  const meId = useApp((s) => s.me?.id);
  const ctx: Ctx = { details, meId, images: [] };
  const blocks = parseBlocks(text);
  const last = blocks.at(-1);
  if (suffix && last?.t === 'p') blocks[blocks.length - 1] = { ...last, suffix };
  const content = renderBlocks(blocks, ctx, 'b');
  return (
    <>
      <div className={cls('msg-text', isEmojiOnly(text) && 'emoji-only')}>
        {content}
        {suffix && last?.t !== 'p' && suffix}
      </div>
      {ctx.images.slice(0, 4).map((src) => (
        <a key={src} className="msg-image" href={src} target="_blank" rel="noopener noreferrer nofollow">
          <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" />
        </a>
      ))}
    </>
  );
}
