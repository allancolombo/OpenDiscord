/**
 * Busca de mensagens do servidor (M9): caixa no cabeçalho do canal, filtros e painel
 * de resultados com contexto. Clicar num resultado leva até a mensagem (M10).
 */
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, LoaderCircle, Search as SearchIcon, SlidersHorizontal, X } from 'lucide-react';
import { goToMessage, searchMessages, type SearchParams, type SearchResult } from '../actions';
import { toPlainText } from '../markdown';
import { showPane } from '../mobile';
import { useApp } from '../state';
import type { Message, ServerDetails } from '../types';
import { cls, errorMessage, formatDateTime } from '../util';
import { Avatar } from './Avatar';
import { matchesShortcut } from '../shortcuts';

const strip = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

/** Marca os termos buscados no texto (sem diferenciar acentos nem maiúsculas). */
function highlight(text: string, terms: string[]): ReactNode {
  if (!terms.length) return text;
  const folded = strip(text);
  const marks: [number, number][] = [];
  for (const t of terms) {
    let i = 0;
    while ((i = folded.indexOf(t, i)) !== -1) {
      marks.push([i, i + t.length]);
      i += t.length;
    }
  }
  if (!marks.length) return text;
  marks.sort((a, b) => a[0] - b[0]);
  const out: ReactNode[] = [];
  let last = 0;
  for (const [s, e] of marks) {
    if (s < last) continue;
    if (s > last) out.push(text.slice(last, s));
    out.push(<mark key={s}>{text.slice(s, e)}</mark>);
    last = e;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function SearchBox({ details }: { details: ServerDetails }) {
  const current = useApp((s) => (s.search?.serverId === details.server.id ? s.search : null));
  const [text, setText] = useState(current?.params.q ?? '');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [draft, setDraft] = useState<SearchParams>(current?.params ?? {});
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (matchesShortcut(e, 'search')) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  function run(params: SearchParams) {
    const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== '')) as SearchParams;
    if (!Object.keys(clean).some((k) => k !== 'sort')) return;
    useApp.setState({ search: { serverId: details.server.id, params: clean, page: 0 } });
    setFiltersOpen(false);
    showPane('members');
  }
  function submit(e?: FormEvent) {
    e?.preventDefault();
    run({ ...draft, q: text.trim() || undefined });
  }
  const activeFilters = ['authorId', 'channelId', 'mentions', 'has', 'before', 'after'].filter((k) => draft[k as keyof SearchParams]).length;

  return (
    <form className="search-box" onSubmit={submit} role="search" onClick={() => inputRef.current?.focus()}>
      <SearchIcon size={15} className="dim" />
      <input
        ref={inputRef}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={`Buscar em ${details.server.name}`}
        aria-label="Buscar mensagens"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setText('');
            useApp.setState({ search: null });
          }
        }}
      />
      <button
        type="button"
        className={cls('search-filter-btn', (filtersOpen || activeFilters > 0) && 'active')}
        onClick={() => setFiltersOpen((o) => !o)}
        aria-label="Filtros da busca"
        title="Filtros"
      >
        <SlidersHorizontal size={15} />
        {activeFilters > 0 && <span className="search-filter-count">{activeFilters}</span>}
      </button>
      {filtersOpen && (
        <>
          <div className="menu-backdrop" onClick={() => setFiltersOpen(false)} />
          <SearchFilters details={details} value={draft} onChange={setDraft} onApply={() => submit()} onClear={() => setDraft({})} />
        </>
      )}
    </form>
  );
}

const toDateInput = (ms?: number) => (ms ? new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 10) : '');
const fromDateInput = (v: string, endOfDay = false) => {
  if (!v) return undefined;
  const [y, m, d] = v.split('-').map(Number);
  return new Date(y!, m! - 1, d! + (endOfDay ? 1 : 0)).getTime();
};

function SearchFilters({
  details,
  value,
  onChange,
  onApply,
  onClear,
}: {
  details: ServerDetails;
  value: SearchParams;
  onChange: (v: SearchParams) => void;
  onApply: () => void;
  onClear: () => void;
}) {
  const members = useMemo(() => [...details.members].sort((a, b) => a.displayName.localeCompare(b.displayName)), [details.members]);
  const channels = details.channels.filter((c) => c.type === 'text');
  const set = (patch: Partial<SearchParams>) => onChange({ ...value, ...patch });
  return (
    <div className="search-filters" role="dialog" aria-label="Filtros da busca">
      <label className="field">
        <span>De</span>
        <select value={value.authorId ?? ''} onChange={(e) => set({ authorId: e.target.value || undefined })}>
          <option value="">Qualquer pessoa</option>
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.displayName} (@{m.username})
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Em</span>
        <select value={value.channelId ?? ''} onChange={(e) => set({ channelId: e.target.value || undefined })}>
          <option value="">Todos os canais</option>
          {channels.map((c) => (
            <option key={c.id} value={c.id}>
              #{c.name}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Menciona</span>
        <select value={value.mentions ?? ''} onChange={(e) => set({ mentions: e.target.value || undefined })}>
          <option value="">Ninguém em especial</option>
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.displayName}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Contém</span>
        <select value={value.has ?? ''} onChange={(e) => set({ has: (e.target.value || undefined) as SearchParams['has'] })}>
          <option value="">Qualquer coisa</option>
          <option value="file">Arquivo</option>
          <option value="image">Imagem</option>
          <option value="link">Link</option>
        </select>
      </label>
      <div className="search-dates">
        <label className="field">
          <span>Depois de</span>
          <input type="date" value={toDateInput(value.after)} onChange={(e) => set({ after: fromDateInput(e.target.value) })} />
        </label>
        <label className="field">
          <span>Antes de</span>
          <input
            type="date"
            value={value.before ? toDateInput(value.before - 1) : ''}
            onChange={(e) => set({ before: fromDateInput(e.target.value, true) })}
          />
        </label>
      </div>
      <label className="field">
        <span>Ordem</span>
        <select value={value.sort ?? 'new'} onChange={(e) => set({ sort: e.target.value as 'new' | 'old' })}>
          <option value="new">Mais novas primeiro</option>
          <option value="old">Mais antigas primeiro</option>
        </select>
      </label>
      <div className="modal-actions">
        <button type="button" className="btn ghost" onClick={onClear}>
          Limpar
        </button>
        <div className="spacer" />
        <button type="button" className="btn primary" onClick={onApply}>
          Buscar
        </button>
      </div>
    </div>
  );
}

export function SearchPanel({ details }: { details: ServerDetails }) {
  const search = useApp((s) => s.search)!;
  const [data, setData] = useState<{ total: number; capped: boolean; pageSize: number; results: SearchResult[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const terms = useMemo(
    () =>
      strip(search.params.q ?? '')
        .split(/[^\p{L}\p{N}_]+/u)
        .filter(Boolean),
    [search.params.q],
  );

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    searchMessages(search.serverId, search.params, search.page)
      .then((r) => alive && setData(r))
      .catch((err) => alive && setError(errorMessage(err)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [search]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const close = () => {
    useApp.setState({ search: null });
    showPane('main');
  };

  return (
    <aside className="search-panel" aria-label="Resultados da busca">
      <header>
        <strong>
          {loading && !data ? 'Buscando…' : data ? `${data.capped ? 'Mais de ' : ''}${data.total} ${data.total === 1 ? 'resultado' : 'resultados'}` : 'Busca'}
        </strong>
        {loading && data && <LoaderCircle size={14} className="spin dim" />}
        <div className="spacer" />
        <button className="icon-btn xs" onClick={close} aria-label="Fechar a busca" title="Fechar">
          <X size={16} />
        </button>
      </header>
      <div className="search-results">
        {error && <div className="form-error">{error}</div>}
        {data?.results.length === 0 && !loading && (
          <div className="search-empty">
            <SearchIcon size={28} />
            <p>Nada encontrado. Tente outras palavras ou menos filtros.</p>
          </div>
        )}
        {data?.results.map((r) => (
          <ResultCard key={r.message.id} result={r} details={details} terms={terms} />
        ))}
      </div>
      {data && pages > 1 && (
        <footer className="search-pages">
          <button
            className="btn ghost sm"
            disabled={search.page === 0}
            onClick={() => useApp.setState({ search: { ...search, page: search.page - 1 } })}
            aria-label="Página anterior"
          >
            <ChevronLeft size={16} />
          </button>
          <span className="dim small">
            Página {search.page + 1} de {pages}
          </span>
          <button
            className="btn ghost sm"
            disabled={search.page + 1 >= pages}
            onClick={() => useApp.setState({ search: { ...search, page: search.page + 1 } })}
            aria-label="Próxima página"
          >
            <ChevronRight size={16} />
          </button>
        </footer>
      )}
    </aside>
  );
}

function ResultCard({ result, details, terms }: { result: SearchResult; details: ServerDetails; terms: string[] }) {
  const m = result.message;
  const channel = details.channels.find((c) => c.id === m.channelId);
  return (
    <button className="search-result" onClick={() => {
        showPane('main');
        void goToMessage(m.serverId, m.channelId, m.id);
      }}
      aria-label={`Ir para a mensagem em #${channel?.name ?? ''}`}>
      <span className="search-result-channel">#{channel?.name ?? 'canal'}</span>
      {result.before && <ContextLine message={result.before} details={details} />}
      <ResultMessage message={m} details={details} terms={terms} />
      {result.after && <ContextLine message={result.after} details={details} />}
    </button>
  );
}

function ResultMessage({ message, details, terms }: { message: Message; details: ServerDetails; terms: string[] }) {
  const author = details.members.find((x) => x.id === message.author.id) ?? message.author;
  const text = toPlainText(message.content, details);
  return (
    <span className="search-hit">
      <Avatar user={author} size={32} />
      <span className="search-hit-body">
        <span className="search-hit-head">
          <strong>{author.displayName}</strong>
          <span className="msg-time">{formatDateTime(message.createdAt)}</span>
        </span>
        <span className="search-hit-text">{highlight(text, terms)}</span>
        {message.attachments.length > 0 && (
          <span className="dim small">📎 {message.attachments.map((a) => a.filename).join(', ')}</span>
        )}
      </span>
    </span>
  );
}

function ContextLine({ message, details }: { message: Message; details: ServerDetails }) {
  const author = details.members.find((x) => x.id === message.author.id) ?? message.author;
  return (
    <span className="search-context">
      <strong>{author.displayName}</strong> {toPlainText(message.content, details) || (message.attachments.length ? '📎 anexo' : '')}
    </span>
  );
}
