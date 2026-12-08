/**
 * Galeria do canal: tudo que já mandaram no canal num lugar só, em abas (fotos e vídeos,
 * arquivos, links), do mais novo para o mais antigo. Clicar abre a foto ou pula até a mensagem.
 */
import { useContext, useEffect, useRef, useState } from 'react';
import { FileText, Film, Images, Link2, LoaderCircle, MessageSquareShare } from 'lucide-react';
import { api } from '../api';
import { goToMessage } from '../actions';
import { toast } from '../state';
import type { Attachment, Channel } from '../types';
import { cls, errorMessage, formatBytes, formatDateTime } from '../util';
import { MentionContext } from './Markdown';
import { openAttachmentViewer, previewKind } from './AttachmentViewer';

type Kind = 'media' | 'files' | 'links';

interface FileItem {
  messageId: number;
  authorId: string | null;
  createdAt: number;
  attachment: Attachment;
}
interface LinkItem {
  messageId: number;
  authorId: string | null;
  createdAt: number;
  url: string;
}
type Item = FileItem | LinkItem;

const TABS: { kind: Kind; label: string; icon: typeof Images }[] = [
  { kind: 'media', label: 'Fotos e vídeos', icon: Images },
  { kind: 'files', label: 'Arquivos', icon: FileText },
  { kind: 'links', label: 'Links', icon: Link2 },
];

/** Botão do cabeçalho do canal. */
export function GalleryButton({ channel }: { channel: Channel }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="pins-anchor">
      <button
        className={cls('icon-btn', open && 'active')}
        onClick={() => setOpen((o) => !o)}
        title="Galeria do canal"
        aria-label="Galeria do canal"
        aria-expanded={open}
      >
        <Images size={20} />
      </button>
      {open && <GalleryPanel channel={channel} onClose={() => setOpen(false)} />}
    </span>
  );
}

function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function GalleryPanel({ channel, onClose }: { channel: Channel; onClose: () => void }) {
  const details = useContext(MentionContext);
  const [kind, setKind] = useState<Kind>('media');
  const [items, setItems] = useState<Item[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const req = useRef(0);

  async function load(k: Kind, before: number | null) {
    const id = ++req.current;
    setLoading(true);
    try {
      const qs = new URLSearchParams({ kind: k });
      if (before) qs.set('before', String(before));
      const res = await api<{ items: Item[]; next: number | null }>(`/channels/${channel.id}/gallery?${qs}`);
      if (id !== req.current) return;
      setItems((cur) => (before && cur ? [...cur, ...res.items] : res.items));
      setNext(res.next);
    } catch (err) {
      if (id === req.current) toast(errorMessage(err));
    } finally {
      if (id === req.current) setLoading(false);
    }
  }

  useEffect(() => {
    setItems(null);
    setNext(null);
    void load(kind, null);
  }, [channel.id, kind]);
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const author = (id: string | null) => (id && details?.members.find((m) => m.id === id)?.displayName) || 'Alguém';
  const jump = (messageId: number) => {
    onClose();
    void goToMessage(channel.serverId, channel.id, messageId);
  };
  const files = (items ?? []).filter((i): i is FileItem => 'attachment' in i);
  const viewable = files.map((f) => f.attachment).filter((a) => previewKind(a));

  return (
    <>
      <div className="menu-backdrop" onClick={onClose} />
      <div className="pins-panel gallery-panel" role="dialog" aria-label="Galeria do canal">
        <header>
          <Images size={16} /> Galeria do canal
        </header>
        <div className="gallery-tabs" role="tablist">
          {TABS.map((t) => (
            <button key={t.kind} role="tab" aria-selected={kind === t.kind} className={cls('gallery-tab', kind === t.kind && 'active')} onClick={() => setKind(t.kind)}>
              <t.icon size={14} /> {t.label}
            </button>
          ))}
        </div>
        <div className="pins-list gallery-list">
          {!items && <LoaderCircle size={20} className="spin dim" />}
          {items?.length === 0 && (
            <div className="pins-empty">
              <Images size={28} />
              <p>{kind === 'media' ? 'Ninguém mandou fotos ou vídeos aqui ainda.' : kind === 'files' ? 'Nenhum arquivo neste canal ainda.' : 'Nenhum link neste canal ainda.'}</p>
            </div>
          )}
          {kind === 'media' && items && items.length > 0 && (
            <div className="gallery-grid">
              {files.map((f) => {
                const a = f.attachment;
                const video = a.mime.startsWith('video/');
                return (
                  <button
                    key={a.id}
                    type="button"
                    className="gallery-cell"
                    title={`${a.filename}\n${author(f.authorId)} · ${formatDateTime(f.createdAt)}`}
                    onClick={() => (video ? jump(f.messageId) : openAttachmentViewer(viewable, a))}
                  >
                    {video ? (
                      <>
                        <video src={`${a.url}#t=0.5`} preload="metadata" muted playsInline />
                        <Film size={16} className="gallery-video-icon" />
                      </>
                    ) : (
                      <img src={a.url} alt={a.filename} loading="lazy" />
                    )}
                  </button>
                );
              })}
            </div>
          )}
          {kind === 'files' &&
            files.map((f) => (
              <div key={f.attachment.id} className="gallery-row">
                <FileText size={20} className="dim" />
                <span className="gallery-row-text">
                  <a href={f.attachment.url} download={f.attachment.filename} className="truncate">
                    {f.attachment.filename}
                  </a>
                  <span className="dim small truncate">
                    {formatBytes(f.attachment.size)} · {author(f.authorId)} · {formatDateTime(f.createdAt)}
                  </span>
                </span>
                <button className="icon-btn xs" title="Ir para a mensagem" aria-label="Ir para a mensagem" onClick={() => jump(f.messageId)}>
                  <MessageSquareShare size={15} />
                </button>
              </div>
            ))}
          {kind === 'links' &&
            (items as LinkItem[] | null)?.map((l, i) => (
              <div key={`${l.messageId}-${i}`} className="gallery-row">
                <Link2 size={20} className="dim" />
                <span className="gallery-row-text">
                  <a href={l.url} target="_blank" rel="noreferrer noopener" className="truncate">
                    {l.url}
                  </a>
                  <span className="dim small truncate">
                    {hostOf(l.url)} · {author(l.authorId)} · {formatDateTime(l.createdAt)}
                  </span>
                </span>
                <button className="icon-btn xs" title="Ir para a mensagem" aria-label="Ir para a mensagem" onClick={() => jump(l.messageId)}>
                  <MessageSquareShare size={15} />
                </button>
              </div>
            ))}
          {next && (
            <button type="button" className="btn ghost sm gallery-more" disabled={loading} onClick={() => void load(kind, next)}>
              {loading ? <LoaderCircle size={14} className="spin" /> : null} Carregar mais
            </button>
          )}
        </div>
      </div>
    </>
  );
}
