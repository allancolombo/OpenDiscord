/** Painel de admin: jogos que o app desktop detectou, para aprovar (com o nome certo) ou rejeitar. */
import { useCallback, useEffect, useState } from 'react';
import { Check, Gamepad2, ImagePlus, LoaderCircle, Plus, RefreshCw, Search, Sparkles, Trash, X } from 'lucide-react';
import { pickImageFile } from '../image';
import { api } from '../api';
import { toast } from '../state';
import { cls, errorMessage } from '../util';

type GameStatus = 'pending' | 'approved' | 'rejected';
interface AdminGame {
  exe: string;
  name: string;
  status: GameStatus;
  firstSeen: number;
  lastSeen: number;
  seenCount: number;
  lastTitle: string | null;
  firstUser: string | null;
  playingNow: string[];
  iconUrl: string | null;
  iconCustom: boolean;
  color: string | null;
  externalId: string | null;
  nameCustom: boolean;
  suggestions: Candidate[];
  lookedUpAt: number | null;
}

/** Resultado da Steam/IGDB (ou de uma palavra-chave) para um executável. */
interface Candidate {
  id: string;
  source: 'steam' | 'igdb' | 'alias';
  name: string;
  image: string | null;
  score: number;
}
interface Alias {
  keyword: string;
  name: string;
}

const SOURCE_LABEL: Record<Candidate['source'], string> = { steam: 'Steam', igdb: 'IGDB', alias: 'Palavra-chave' };

const STATUS_LABEL: Record<GameStatus, string> = { pending: 'Pendente', approved: 'Aprovado', rejected: 'Rejeitado' };
const FILTERS: { id: GameStatus | 'all'; label: string }[] = [
  { id: 'pending', label: 'Pendentes' },
  { id: 'approved', label: 'Aprovados' },
  { id: 'rejected', label: 'Rejeitados' },
  { id: 'all', label: 'Todos' },
];

/** Cor predominante da imagem (ignora pixels transparentes e acinzentados). */
async function dominantColor(file: Blob): Promise<string | null> {
  try {
    const bmp = await createImageBitmap(file);
    const c = document.createElement('canvas');
    c.width = c.height = 48;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(bmp, 0, 0, 48, 48);
    bmp.close();
    const d = ctx.getImageData(0, 0, 48, 48).data;
    const buckets = new Map<number, [number, number, number, number]>();
    let ar = 0, ag = 0, ab = 0, an = 0;
    for (let i = 0; i < d.length; i += 4) {
      const [r, g, b, a] = [d[i], d[i + 1], d[i + 2], d[i + 3]];
      if (a < 128) continue;
      ar += r; ag += g; ab += b; an++;
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      if (max < 40 || max - min < 40) continue;
      const k = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
      const e = buckets.get(k) ?? [0, 0, 0, 0];
      e[0] += r; e[1] += g; e[2] += b; e[3]++;
      buckets.set(k, e);
    }
    let best: [number, number, number, number] | null = null;
    for (const e of buckets.values()) if (!best || e[3] > best[3]) best = e;
    const [r, g, b]: number[] = best ? [best[0] / best[3], best[1] / best[3], best[2] / best[3]] : an ? [ar / an, ag / an, ab / an] : [];
    if (r === undefined || g === undefined || b === undefined) return null;
    return '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}

const when = (ms: number) => new Date(ms).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

export function AdminGamesPanel() {
  const [games, setGames] = useState<AdminGame[] | null>(null);
  const [filter, setFilter] = useState<GameStatus | 'all'>('pending');
  const [names, setNames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    api<AdminGame[]>('/admin/games')
      .then((list) => {
        setGames(list);
        setNames(Object.fromEntries(list.map((g) => [g.exe, g.name])));
      })
      .catch((err) => toast(errorMessage(err)));
  }, []);

  useEffect(() => {
    load();
    // Quem está jogando muda o tempo todo: atualiza sozinho.
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [load]);

  const save = async (g: AdminGame, status?: GameStatus) => {
    const name = (names[g.exe] ?? g.name).trim();
    setBusy(g.exe);
    try {
      await api(`/admin/games/${encodeURIComponent(g.exe)}`, { method: 'PATCH', body: { name: name || g.name, ...(status ? { status } : {}) } });
      load();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const setColor = async (g: AdminGame, color: string | null) => {
    setBusy(g.exe);
    try {
      await api(`/admin/games/${encodeURIComponent(g.exe)}`, { method: 'PATCH', body: { color } });
      load();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (g: AdminGame) => {
    setBusy(g.exe);
    try {
      await api(`/admin/games/${encodeURIComponent(g.exe)}`, { method: 'DELETE' });
      load();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const changeIcon = async (g: AdminGame) => {
    const file = await pickImageFile();
    if (!file) return;
    setBusy(g.exe);
    try {
      const color = await dominantColor(file);
      const qs = color ? `?color=${encodeURIComponent(color)}` : '';
      await api(`/admin/games/${encodeURIComponent(g.exe)}/icon${qs}`, { method: 'PUT', file });
      load();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const removeIcon = async (g: AdminGame) => {
    setBusy(g.exe);
    try {
      await api(`/admin/games/${encodeURIComponent(g.exe)}/icon`, { method: 'DELETE' });
      load();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  /** Executável com a busca manual aberta, o texto e os resultados. */
  const [searching, setSearching] = useState<{ exe: string; text: string; results: Candidate[] | null } | null>(null);

  const apply = async (g: AdminGame, c: Candidate) => {
    setBusy(g.exe);
    try {
      await api(`/admin/games/${encodeURIComponent(g.exe)}/apply`, { method: 'POST', body: c });
      setSearching(null);
      load();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const lookup = async (g: AdminGame) => {
    setBusy(g.exe);
    try {
      await api(`/admin/games/${encodeURIComponent(g.exe)}/lookup`, { method: 'POST' });
      load();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const runSearch = async () => {
    if (!searching || searching.text.trim().length < 2) return;
    const { exe, text } = searching;
    setSearching({ exe, text, results: null });
    try {
      const results = await api<Candidate[]>(`/admin/games-search?q=${encodeURIComponent(text.trim())}`);
      setSearching((s) => (s && s.exe === exe ? { ...s, results } : s));
    } catch (err) {
      toast(errorMessage(err));
      setSearching((s) => (s && s.exe === exe ? { ...s, results: [] } : s));
    }
  };

  const count = (id: GameStatus | 'all') => (games ?? []).filter((g) => id === 'all' || g.status === id).length;
  const shown = (games ?? []).filter((g) => filter === 'all' || g.status === filter);

  return (
    <div className="field admin-games">
      <span>Jogos detectados</span>
      <p className="field-note">
        Programas que o app para Windows viu em tela cheia. Só os aprovados aparecem para os outros como "Jogando …", com o
        nome que você der aqui. Rejeite o que não for jogo.
      </p>
      <div className="admin-games-bar">
        <div className="admin-filters" role="tablist">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} className={cls('admin-filter', filter === f.id && 'active')} onClick={() => setFilter(f.id)}>
              {f.label} <span className="admin-count">{count(f.id)}</span>
            </button>
          ))}
        </div>
        <button type="button" className="btn ghost sm" onClick={load} title="Atualizar">
          <RefreshCw size={14} /> Atualizar
        </button>
      </div>
      {!games ? (
        <LoaderCircle size={18} className="spin dim" />
      ) : shown.length === 0 ? (
        <p className="field-note">Nada por aqui.</p>
      ) : (
        <ul className="admin-game-list">
          {shown.map((g) => (
            <li key={g.exe} className={cls('admin-game', g.status)}>
              <div className="admin-game-head">
                <button
                  type="button"
                  className="admin-game-icon"
                  disabled={busy === g.exe}
                  onClick={() => void changeIcon(g)}
                  title={g.iconUrl ? (g.iconCustom ? 'Imagem enviada por você. Clique para trocar.' : 'Ícone do executável. Clique para trocar.') : 'Enviar imagem'}
                  aria-label={`Trocar a imagem de ${g.name}`}
                >
                  {g.iconUrl ? <img src={g.iconUrl} alt="" /> : <Gamepad2 size={18} />}
                  <span className="admin-game-icon-edit"><ImagePlus size={14} /></span>
                </button>
                <input
                  className="admin-game-name"
                  value={names[g.exe] ?? g.name}
                  maxLength={64}
                  aria-label={`Nome de ${g.exe}`}
                  onChange={(e) => setNames((n) => ({ ...n, [g.exe]: e.target.value }))}
                  onKeyDown={(e) => e.key === 'Enter' && void save(g)}
                />
                <input
                  type="color"
                  className="admin-game-color"
                  value={g.color ?? '#5865f2'}
                  disabled={busy === g.exe}
                  title="Cor do degradê (calculada da imagem; clique para trocar)"
                  aria-label={`Cor de ${g.name}`}
                  onChange={(e) => void setColor(g, e.target.value)}
                />
                <span className={cls('admin-status', g.status)}>{STATUS_LABEL[g.status]}</span>
              </div>
              <div className="admin-game-meta">
                <code>{g.exe}</code>
                {g.lastTitle && g.lastTitle !== g.name && <span title="Título da janela">“{g.lastTitle}”</span>}
                <span>
                  visto {g.seenCount}× · último {when(g.lastSeen)}
                  {g.firstUser && <> · primeiro: {g.firstUser}</>}
                </span>
                {g.playingNow.length > 0 && <span className="admin-playing">Jogando agora: {g.playingNow.join(', ')}</span>}
                {g.externalId && !g.externalId.startsWith('alias:') && (
                  <span className="admin-linked" title={g.externalId}>
                    <Sparkles size={12} /> {g.externalId.startsWith('steam:') ? 'Steam' : 'IGDB'}
                  </span>
                )}
              </div>
              {(() => {
                // Sugestões que ainda não são o que está aplicado.
                const list = g.suggestions.filter((c) => c.id !== g.externalId || c.name !== g.name).slice(0, 4);
                if (!list.length) return null;
                return (
                  <div className="admin-suggest">
                    <span className="admin-suggest-label">Sugestões</span>
                    {list.map((c) => (
                      <CandidateChip key={c.id} c={c} disabled={busy === g.exe} onPick={() => void apply(g, c)} />
                    ))}
                  </div>
                );
              })()}
              {searching?.exe === g.exe && (
                <div className="admin-search">
                  <form
                    className="admin-search-row"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void runSearch();
                    }}
                  >
                    <input
                      className="admin-search-input"
                      autoFocus
                      placeholder="Nome do jogo na Steam/IGDB"
                      value={searching.text}
                      onChange={(e) => setSearching({ ...searching, text: e.target.value })}
                    />
                    <button className="btn primary sm" disabled={searching.text.trim().length < 2}>
                      <Search size={14} /> Buscar
                    </button>
                    <button type="button" className="btn ghost sm" onClick={() => setSearching(null)}>
                      Fechar
                    </button>
                  </form>
                  {searching.results === null ? (
                    searching.text && <LoaderCircle size={16} className="spin dim" />
                  ) : searching.results.length === 0 ? (
                    <p className="field-note">Nada encontrado.</p>
                  ) : (
                    <div className="admin-suggest">
                      {searching.results.map((c) => (
                        <CandidateChip key={c.id} c={c} disabled={busy === g.exe} onPick={() => void apply(g, c)} />
                      ))}
                    </div>
                  )}
                </div>
              )}
              <div className="admin-game-actions">
                {g.status !== 'approved' && (
                  <button type="button" className="btn primary sm" disabled={busy === g.exe} onClick={() => void save(g, 'approved')}>
                    <Check size={14} /> Aprovar
                  </button>
                )}
                {g.status === 'approved' && (names[g.exe] ?? g.name) !== g.name && (
                  <button type="button" className="btn primary sm" disabled={busy === g.exe} onClick={() => void save(g)}>
                    Salvar nome
                  </button>
                )}
                {g.status !== 'rejected' && (
                  <button type="button" className="btn ghost sm" disabled={busy === g.exe} onClick={() => void save(g, 'rejected')}>
                    <X size={14} /> Rejeitar
                  </button>
                )}
                <button type="button" className="btn ghost sm" disabled={busy === g.exe} onClick={() => setSearching({ exe: g.exe, text: g.name, results: [] })} title="Procurar o jogo pelo nome">
                  <Search size={14} /> Procurar
                </button>
                <button type="button" className="btn ghost sm" disabled={busy === g.exe} onClick={() => void lookup(g)} title="Buscar de novo na Steam/IGDB pelo executável e título">
                  {busy === g.exe ? <LoaderCircle size={14} className="spin" /> : <Sparkles size={14} />} Reconhecer
                </button>
                {g.iconUrl && (
                  <button type="button" className="btn ghost sm" disabled={busy === g.exe} onClick={() => void removeIcon(g)} title="O ícone do executável volta quando alguém jogar">
                    Tirar imagem
                  </button>
                )}
                <button type="button" className="btn ghost sm danger-text" disabled={busy === g.exe} onClick={() => void remove(g)} title="Esquecer (volta como pendente se aparecer de novo)">
                  <Trash size={14} /> Excluir
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <AliasesPanel />
    </div>
  );
}

function CandidateChip({ c, disabled, onPick }: { c: Candidate; disabled: boolean; onPick: () => void }) {
  return (
    <button type="button" className="admin-candidate" disabled={disabled} onClick={onPick} title={`Usar "${c.name}" (${SOURCE_LABEL[c.source]}, semelhança ${Math.round(c.score * 100)}%)`}>
      {c.image ? <img src={c.image} alt="" loading="lazy" /> : <span className="admin-candidate-noimg"><Gamepad2 size={14} /></span>}
      <span className="admin-candidate-name">{c.name}</span>
      <span className="admin-candidate-score">
        {SOURCE_LABEL[c.source]} · {Math.round(c.score * 100)}%
      </span>
    </button>
  );
}

/** Palavras-chave: pedaço do executável ou do título → nome do jogo (vale para os próximos). */
function AliasesPanel() {
  const [list, setList] = useState<Alias[] | null>(null);
  const [keyword, setKeyword] = useState('');
  const [name, setName] = useState('');
  const load = useCallback(() => {
    api<Alias[]>('/admin/game-aliases')
      .then(setList)
      .catch((err) => toast(errorMessage(err)));
  }, []);
  useEffect(load, [load]);

  const add = async () => {
    try {
      setList(await api<Alias[]>('/admin/game-aliases', { method: 'PUT', body: { keyword, name } }));
      setKeyword('');
      setName('');
    } catch (err) {
      toast(errorMessage(err));
    }
  };
  const remove = async (k: string) => {
    try {
      await api(`/admin/game-aliases/${encodeURIComponent(k)}`, { method: 'DELETE' });
      load();
    } catch (err) {
      toast(errorMessage(err));
    }
  };

  return (
    <div className="admin-aliases">
      <span>Palavras-chave</span>
      <p className="field-note">
        Quando um executável começar com a palavra (ou o título da janela tiver ela), o jogo é procurado por este nome. Ex.: <code>aoe2de</code> →
        Age of Empires II: Definitive Edition.
      </p>
      <form
        className="admin-search-row"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <input className="admin-search-input admin-alias-key" placeholder="palavra-chave" value={keyword} maxLength={40} onChange={(e) => setKeyword(e.target.value)} />
        <input className="admin-search-input" placeholder="Nome do jogo" value={name} maxLength={64} onChange={(e) => setName(e.target.value)} />
        <button className="btn primary sm" disabled={keyword.trim().length < 2 || !name.trim()}>
          <Plus size={14} /> Adicionar
        </button>
      </form>
      {!list ? (
        <LoaderCircle size={16} className="spin dim" />
      ) : (
        <ul className="admin-alias-list">
          {list.map((a) => (
            <li key={a.keyword}>
              <code>{a.keyword}</code>
              <span>{a.name}</span>
              <button type="button" className="btn ghost sm danger-text" onClick={() => void remove(a.keyword)} aria-label={`Remover ${a.keyword}`}>
                <X size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
