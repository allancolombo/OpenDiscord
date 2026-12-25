import { readTeamCall, teamCallText } from '../teamCall';
import { useCallback, useEffect, useState } from 'react';
import { AtSign, Inbox, LoaderCircle, X } from 'lucide-react';
import { dismissMention, goToMessage, loadDetails, loadMentions, type MentionFilters } from '../actions';
import { toast, useApp } from '../state';
import type { Message } from '../types';
import { cls, errorMessage, formatDateTime } from '../util';
import { Avatar } from './Avatar';
import { MentionContext, RichText } from './Markdown';
import { matchesShortcut } from '../shortcuts';

const FILTERS_KEY = 'od:inbox-filters';

function readFilters(): MentionFilters {
  try {
    return { everyone: true, roles: true, thisServer: false, ...JSON.parse(localStorage.getItem(FILTERS_KEY) ?? '{}') };
  } catch {
    return { everyone: true, roles: true, thisServer: false };
  }
}

/** "Chamar pro time" guarda um JSON no conteúdo: na caixa vira uma frase. */
const inboxText = (m: Message) => {
  const team = readTeamCall(m);
  return team ? teamCallText(team) : m.content;
};

/** Caixa de menções (N4): botão do cabeçalho; Ctrl+I também abre. */
export function InboxButton({ compact = false }: { compact?: boolean } = {}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (matchesShortcut(e, 'mentions')) {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <span className="pins-anchor">
      <button
        className={cls('icon-btn', compact && 'titlebar-btn', open && 'active')}
        onClick={() => setOpen((o) => !o)}
        title="Menções (Ctrl+I)"
        aria-label="Caixa de menções"
        aria-expanded={open}
      >
        <Inbox size={compact ? 16 : 20} />
      </button>
      {open && <InboxPanel onClose={() => setOpen(false)} />}
    </span>
  );
}

function InboxPanel({ onClose }: { onClose: () => void }) {
  const activeServerId = useApp((s) => s.activeServerId);
  const servers = useApp((s) => s.servers);
  const allDetails = useApp((s) => s.details);
  const [filters, setFilters] = useState(readFilters);
  const [items, setItems] = useState<Message[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const serverFilter = filters.thisServer && activeServerId ? activeServerId : undefined;

  const load = useCallback(
    async (before?: number) => {
      setLoading(true);
      try {
        const page = await loadMentions({ ...filters, serverId: serverFilter, before });
        setItems((old) => (before && old ? [...old, ...page.messages] : page.messages));
        setHasMore(page.hasMore);
        // Nomes das menções e dos canais vêm dos detalhes de cada servidor.
        const missing = new Set(page.messages.map((m) => m.serverId).filter((id) => !useApp.getState().details[id]));
        for (const id of missing) void loadDetails(id);
      } catch (err) {
        toast(errorMessage(err));
      } finally {
        setLoading(false);
      }
    },
    [filters, serverFilter],
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  function setFilter(patch: Partial<MentionFilters>) {
    const next = { ...filters, ...patch };
    setFilters(next);
    localStorage.setItem(FILTERS_KEY, JSON.stringify(next));
  }

  async function dismiss(m: Message) {
    setItems((list) => list?.filter((x) => x.id !== m.id) ?? null);
    await dismissMention(m.id).catch((err) => toast(errorMessage(err)));
  }

  return (
    <>
      <div className="menu-backdrop" onClick={onClose} />
      <div className="pins-panel inbox-panel" role="dialog" aria-label="Caixa de menções">
        <header>
          <AtSign size={16} /> Menções
        </header>
        <div className="inbox-filters">
          <label>
            <input type="checkbox" checked={filters.everyone} onChange={(e) => setFilter({ everyone: e.target.checked })} />
            @everyone e @here
          </label>
          <label>
            <input type="checkbox" checked={filters.roles} onChange={(e) => setFilter({ roles: e.target.checked })} />
            Cargos
          </label>
          <label className={cls(!activeServerId && 'disabled')}>
            <input
              type="checkbox"
              checked={filters.thisServer}
              disabled={!activeServerId}
              onChange={(e) => setFilter({ thisServer: e.target.checked })}
            />
            Só este servidor
          </label>
        </div>
        <div className="pins-list">
          {!items && <LoaderCircle size={20} className="spin dim" />}
          {items?.length === 0 && (
            <div className="pins-empty">
              <Inbox size={28} />
              <p>Nenhuma menção por aqui.</p>
              <p className="dim small">Quando alguém mencionar você, a mensagem aparece nesta caixa.</p>
            </div>
          )}
          {items?.map((m, i) => {
            const details = allDetails[m.serverId];
            const server = servers.find((s) => s.id === m.serverId);
            const channel = details?.channels.find((c) => c.id === m.channelId);
            const prev = items[i - 1];
            const newGroup = !prev || prev.channelId !== m.channelId;
            const author = details?.members.find((x) => x.id === m.author.id) ?? m.author;
            return (
              <div key={m.id}>
                {newGroup && (
                  <div className="inbox-where">
                    <strong>#{channel?.name ?? 'canal'}</strong>
                    <span className="dim"> · {server?.name ?? 'servidor'}</span>
                  </div>
                )}
                <article className="pin-item inbox-item" id={`inbox-${m.id}`}>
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
                    <button className="icon-btn xs" title="Tirar da caixa" aria-label="Tirar da caixa" onClick={() => void dismiss(m)}>
                      <X size={14} />
                    </button>
                  </div>
                  <div className="msg-content pin-content">
                    <MentionContext.Provider value={details ?? null}>
                      <RichText text={inboxText(m)} />
                    </MentionContext.Provider>
                    {m.attachments.length > 0 && (
                      <span className="dim small">📎 {m.attachments.length === 1 ? '1 anexo' : `${m.attachments.length} anexos`}</span>
                    )}
                  </div>
                </article>
              </div>
            );
          })}
          {hasMore && items && (
            <button className="btn ghost inbox-more" disabled={loading} onClick={() => void load(items.at(-1)?.id)}>
              {loading ? <LoaderCircle size={16} className="spin" /> : 'Carregar mais'}
            </button>
          )}
        </div>
      </div>
    </>
  );
}
