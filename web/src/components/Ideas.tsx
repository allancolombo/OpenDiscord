/**
 * Ideias da comunidade: a estrela no topo abre o mural (mandar ideia + ver as de todos, as feitas
 * com check). Na administração (Configurações > Admin > Ideias): marcar como feita, apagar e
 * copiar um prompt pronto com as ideias em aberto.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Bot, Check, CheckCircle2, Circle, Copy, GitBranch, ImagePlus, Lightbulb, Rocket, Sparkles, Star, Trash2, VenetianMask, X } from 'lucide-react';
import { api } from '../api';
import { openModal, toast, useApp } from '../state';
import type { User } from '../types';
import { cls, errorMessage } from '../util';
import { Avatar } from './Avatar';
import { Modal } from './Modals';

export type Idea = {
  id: string;
  text: string;
  createdAt: number;
  doneAt: number | null;
  mine: boolean;
  /** anônima: author vem null e aparece @anônimo para todos */
  anonymous: boolean;
  /** ids de mídia das imagens anexadas (servidas em /api/media/<id>) */
  images?: string[];
  author: Pick<User, 'id' | 'username' | 'displayName' | 'avatarColor' | 'avatarUrl'> | null;
};

/** "@alan" ou "@anônimo". */
const handle = (i: Idea) => (i.author ? `@${i.author.username}` : '@anônimo');

const imageUrl = (id: string) => `/api/media/${id}`;

/** Imagens anexadas a uma ideia: mesmos limites do servidor. */
const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
type PendingImage = { file: File; url: string };

const date = (ms: number) => new Date(ms).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });

function useIdeas() {
  const [ideas, setIdeas] = useState<Idea[] | null>(null);
  const load = useCallback(() => {
    api<Idea[]>('/ideas').then(setIdeas, (err) => toast(errorMessage(err)));
  }, []);
  useEffect(load, [load]);
  return { ideas, setIdeas, load };
}

function IdeaRow({ idea, actions }: { idea: Idea; actions?: React.ReactNode }) {
  const done = idea.doneAt !== null;
  return (
    <li className={cls('idea', done && 'done')}>
      <span className="idea-check" title={done ? `Feita em ${date(idea.doneAt!)}` : 'Em aberto'} aria-label={done ? 'Feita' : 'Em aberto'}>
        {done ? <CheckCircle2 size={18} /> : <Circle size={18} />}
      </span>
      <div className="idea-body">
        <p className="idea-text">{idea.text}</p>
        {!!idea.images?.length && (
          <div className="idea-images">
            {idea.images.map((id) => (
              <a key={id} href={imageUrl(id)} target="_blank" rel="noreferrer" title="Abrir a imagem">
                <img src={imageUrl(id)} alt="Imagem da ideia" loading="lazy" />
              </a>
            ))}
          </div>
        )}
        <span className="idea-meta">
          {idea.author ? (
            <Avatar user={idea.author} size={16} />
          ) : (
            <span className="idea-anon-icon" aria-hidden>
              <VenetianMask size={11} />
            </span>
          )}
          {handle(idea)}
          {idea.mine && idea.anonymous && <span className="idea-you"> (você)</span>} · {date(idea.createdAt)}
          {done && <b className="idea-done-tag">Feita</b>}
        </span>
      </div>
      {actions}
    </li>
  );
}

/** Mural aberto pela estrela do topo. */
export function IdeasModal() {
  const me = useApp((s) => s.me);
  const { ideas, setIdeas } = useIdeas();
  const [text, setText] = useState('');
  const [anonymous, setAnonymous] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [images, setImages] = useState<PendingImage[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const open = ideas?.filter((i) => i.doneAt === null) ?? [];
  const done = ideas?.filter((i) => i.doneAt !== null) ?? [];

  // Libera as prévias quando o mural fecha.
  const imagesRef = useRef(images);
  imagesRef.current = images;
  useEffect(() => () => imagesRef.current.forEach((i) => URL.revokeObjectURL(i.url)), []);

  /** Anexa imagens (botão, colar ou arrastar), conferindo tipo, tamanho e quantidade. */
  const addImages = (files: File[]) => {
    const list = files.filter((f) => f.type.startsWith('image/'));
    if (!list.length) return;
    const room = MAX_IMAGES - images.length;
    if (room <= 0) return setError(`No máximo ${MAX_IMAGES} imagens por ideia.`);
    const added: PendingImage[] = [];
    for (const file of list.slice(0, room)) {
      if (!IMAGE_TYPES.includes(file.type)) {
        setError('Formato não suportado. Use PNG, JPG, WEBP ou GIF.');
        continue;
      }
      if (file.size > MAX_IMAGE_BYTES) {
        setError('Imagem grande demais (máximo de 2 MB).');
        continue;
      }
      added.push({ file, url: URL.createObjectURL(file) });
    }
    if (list.length > room) setError(`No máximo ${MAX_IMAGES} imagens por ideia.`);
    if (added.length) setImages((cur) => [...cur, ...added]);
  };
  const removeImage = (img: PendingImage) => {
    URL.revokeObjectURL(img.url);
    setImages((cur) => cur.filter((i) => i !== img));
    setError(null);
  };

  const send = async () => {
    const t = text.trim();
    if (t.length < 5) return setError('Conte um pouco mais (pelo menos 5 letras).');
    setBusy(true);
    setError(null);
    try {
      // Cada imagem sobe antes; a ideia leva só os ids.
      const ids: string[] = [];
      for (const img of images) ids.push((await api<{ id: string }>('/ideas/images', { method: 'POST', file: img.file })).id);
      setIdeas(await api<Idea[]>('/ideas', { method: 'POST', body: { text: t, anonymous, images: ids } }));
      setText('');
      images.forEach((i) => URL.revokeObjectURL(i.url));
      setImages([]);
      toast(anonymous ? 'Ideia enviada como @anônimo. Obrigado!' : 'Ideia enviada. Obrigado!');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (i: Idea) => {
    if (!confirm('Apagar a sua ideia?')) return;
    try {
      setIdeas(await api<Idea[]>(`/ideas/${i.id}`, { method: 'DELETE' }));
    } catch (err) {
      toast(errorMessage(err));
    }
  };

  return (
    <Modal title="Ideias da comunidade" subtitle="Conte o que deixaria o Concord melhor. As ideias feitas ganham um check." wide className="ideas-modal">
      <form
        className="idea-form"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) e.preventDefault();
        }}
        onDrop={(e) => {
          if (!e.dataTransfer.files.length) return;
          e.preventDefault();
          addImages([...e.dataTransfer.files]);
        }}
      >
        <textarea
          value={text}
          maxLength={1000}
          rows={3}
          placeholder="Ex.: mostrar o placar do Fortnite na chamada (dá para colar um print aqui)"
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
          onPaste={(e) => {
            const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
            if (!files.length) return;
            e.preventDefault();
            addImages(files);
          }}
          aria-label="Sua ideia"
        />
        {images.length > 0 && (
          <div className="idea-images pending">
            {images.map((img) => (
              <span key={img.url} className="idea-image-pending">
                <img src={img.url} alt={img.file.name || 'Imagem anexada'} />
                <button type="button" onClick={() => removeImage(img)} title="Tirar a imagem" aria-label="Tirar a imagem">
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        )}
        <input
          ref={fileInput}
          type="file"
          accept={IMAGE_TYPES.join(',')}
          multiple
          hidden
          onChange={(e) => {
            addImages([...(e.target.files ?? [])]);
            e.target.value = '';
          }}
        />
        <div className="idea-form-row">
          <div className="idea-who" role="radiogroup" aria-label="Como a ideia aparece">
            <span className="dim">Aparecer como:</span>
            <button type="button" role="radio" aria-checked={!anonymous} className={cls('pe-chip', !anonymous && 'active')} onClick={() => setAnonymous(false)}>
              {me ? `@${me.username}` : 'Meu nome'}
            </button>
            <button type="button" role="radio" aria-checked={anonymous} className={cls('pe-chip', anonymous && 'active')} onClick={() => setAnonymous(true)}>
              <VenetianMask size={13} /> @anônimo
            </button>
          </div>
        </div>
        <div className="idea-form-row">
          <span className={cls('field-note', error && 'error')}>
            {error ?? (anonymous ? 'Ninguém vai saber que foi você, nem a administração.' : `${text.length}/1000`)}
          </span>
          <span className="idea-form-actions">
            <button
              type="button"
              className="btn sm"
              disabled={busy || images.length >= MAX_IMAGES}
              onClick={() => fileInput.current?.click()}
              title={`Anexar imagem (até ${MAX_IMAGES}, 2 MB cada). Também dá para colar ou arrastar.`}
            >
              <ImagePlus size={14} /> Imagem
            </button>
            <button type="submit" className="btn primary sm" disabled={busy}>
              <Lightbulb size={14} /> {busy ? 'Enviando…' : 'Mandar ideia'}
            </button>
          </span>
        </div>
      </form>
      {ideas === null ? (
        <p className="field-note">Carregando…</p>
      ) : ideas.length === 0 ? (
        <p className="field-note">Nenhuma ideia ainda. Que tal ser a primeira?</p>
      ) : (
        <>
          <h3 className="ideas-heading">Em aberto ({open.length})</h3>
          <ul className="ideas-list">
            {open.map((i) => (
              <IdeaRow
                key={i.id}
                idea={i}
                actions={
                  i.mine && (
                    <button type="button" className="icon-btn" onClick={() => void remove(i)} title="Apagar" aria-label="Apagar a ideia">
                      <Trash2 size={15} />
                    </button>
                  )
                }
              />
            ))}
          </ul>
          {done.length > 0 && (
            <>
              <h3 className="ideas-heading">Feitas ({done.length})</h3>
              <ul className="ideas-list">
                {done.map((i) => (
                  <IdeaRow key={i.id} idea={i} />
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </Modal>
  );
}

/** Prompt pronto para pedir ao Claude (ou a quem for implementar) as ideias escolhidas. */
function buildPrompt(list: Idea[]) {
  const items = list
    .map((i, n) => {
      const imgs = i.images?.length ? ` Imagens: ${i.images.map((id) => `${location.origin}${imageUrl(id)}`).join(' ')}` : '';
      return `${n + 1}. ${i.text.replace(/\s+/g, ' ').trim()} (ideia de ${handle(i)})${imgs}`;
    })
    .join('\n');
  return [
    'Você está trabalhando no Concord (OpenDiscord): servidor em Node/TypeScript (server/), página em React (web/) e app desktop em Tauri (desktop/).',
    'A comunidade sugeriu as melhorias abaixo. Para cada uma: diga se faz sentido, como ficaria na tela, o que muda no código e implemente, mantendo o estilo do projeto (textos em português).',
    '',
    items,
  ].join('\n');
}

/** Configurações > Admin > Ideias. */
export function AdminIdeasPanel() {
  const isAdmin = useApp((s) => s.isAdmin);
  const { ideas, setIdeas } = useIdeas();
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const open = useMemo(() => ideas?.filter((i) => i.doneAt === null) ?? [], [ideas]);
  // Por padrão, todas as em aberto entram no prompt.
  const chosen = open.filter((i) => !picked || picked.has(i.id));
  const prompt = buildPrompt(chosen);

  if (!isAdmin) return null;
  const toggleDone = async (i: Idea) => {
    try {
      setIdeas(await api<Idea[]>(`/admin/ideas/${i.id}`, { method: 'PATCH', body: { done: i.doneAt === null } }));
    } catch (err) {
      toast(errorMessage(err));
    }
  };
  const remove = async (i: Idea) => {
    if (!confirm('Apagar esta ideia?')) return;
    try {
      setIdeas(await api<Idea[]>(`/ideas/${i.id}`, { method: 'DELETE' }));
    } catch (err) {
      toast(errorMessage(err));
    }
  };
  const pick = (id: string) =>
    setPicked((p) => {
      const next = new Set(p ?? open.map((i) => i.id));
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="admin-games admin-ideas">
      <h3>
        <Star size={18} /> Ideias da comunidade
      </h3>
      <p className="field-note">
        O que as pessoas mandaram pela estrela do topo. Marque o check quando fizer: a ideia aparece como feita no mural de todos. O prompt junta as ideias
        em aberto que estiverem selecionadas.
      </p>
      <div className="idea-prompt">
        <div className="idea-form-row">
          <b>Prompt ({chosen.length} {chosen.length === 1 ? 'ideia' : 'ideias'})</b>
          <button
            type="button"
            className="btn sm"
            disabled={!chosen.length}
            onClick={() => navigator.clipboard.writeText(prompt).then(() => toast('Prompt copiado.'), () => toast('Não deu para copiar.'))}
          >
            <Copy size={14} /> Copiar prompt
          </button>
        </div>
        <textarea readOnly rows={7} value={chosen.length ? prompt : 'Nenhuma ideia em aberto selecionada.'} aria-label="Prompt com as ideias" />
      </div>
      <IdeaVersions chosen={chosen} />
      {ideas === null ? (
        <p className="field-note">Carregando…</p>
      ) : (
        <ul className="ideas-list">
          {ideas.map((i) => (
            <IdeaRow
              key={i.id}
              idea={i}
              actions={
                <span className="idea-actions">
                  {i.doneAt === null && (
                    <label className="idea-pick" title="Entra no prompt">
                      <input type="checkbox" checked={!picked || picked.has(i.id)} onChange={() => pick(i.id)} /> no prompt
                    </label>
                  )}
                  <button type="button" className={cls('btn sm', i.doneAt !== null && 'primary')} onClick={() => void toggleDone(i)}>
                    <Check size={14} /> {i.doneAt === null ? 'Marcar feita' : 'Feita'}
                  </button>
                  <button type="button" className="icon-btn" onClick={() => void remove(i)} title="Apagar" aria-label="Apagar a ideia">
                    <Trash2 size={15} />
                  </button>
                </span>
              }
            />
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Versões pelo Claude: implementa numa branch e só publica quando você clicar
// ---------------------------------------------------------------------------

interface VersionJob {
  id: string;
  kind: 'admin' | 'code' | 'publish';
  status: 'pending' | 'running' | 'done' | 'error' | 'canceled';
  error: string | null;
  createdAt: number;
  output: { type: string; text?: string }[];
  meta: { ideaIds?: string[]; branch?: string; commits?: number; diffstat?: string; checks?: 'ok' | 'falhou'; codeJobId?: string; published?: boolean };
}
const VSTATUS: Record<VersionJob['status'], string> = { pending: 'na fila', running: 'trabalhando', done: 'pronto', error: 'erro', canceled: 'cancelado' };

function IdeaVersions({ chosen }: { chosen: Idea[] }) {
  const [jobs, setJobs] = useState<VersionJob[]>([]);
  const [canCode, setCanCode] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  const read = useCallback(
    () =>
      api<{ tokens: { online: boolean; code?: boolean }[]; jobs: VersionJob[] }>('/admin/claude').then(
        (d) => {
          setCanCode(d.tokens.some((t) => t.online && t.code));
          setJobs(d.jobs.filter((j) => j.kind === 'code' || j.kind === 'publish').sort((a, b) => b.createdAt - a.createdAt));
        },
        () => setCanCode(false),
      ),
    [],
  );
  useEffect(() => {
    void read();
    const t = setInterval(() => void read(), 5000);
    return () => clearInterval(t);
  }, [read]);

  const implement = async () => {
    if (!confirm(`O Claude vai implementar ${chosen.length} ${chosen.length === 1 ? 'ideia' : 'ideias'} numa branch nova, na sua máquina. Nada vai para a master até você clicar em Publicar. Continuar?`)) return;
    setBusy(true);
    try {
      await api('/admin/ideas/implement', { method: 'POST', body: { ideaIds: chosen.map((i) => i.id) } });
      toast('Pedido enviado ao Claude.');
      await read();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const publish = async (j: VersionJob) => {
    const warn = j.meta.checks === 'falhou' ? '\n\nATENÇÃO: o typecheck FALHOU nesta branch.' : '';
    if (!confirm(`Publicar a branch ${j.meta.branch}? Ela entra na master e vai para produção.${warn}`)) return;
    try {
      await api(`/admin/claude/jobs/${j.id}/publish`, { method: 'POST' });
      toast('Publicação enviada ao Claude.');
      await read();
    } catch (err) {
      toast(errorMessage(err));
    }
  };
  const lastText = (j: VersionJob) => [...j.output].reverse().find((e) => e.text)?.text ?? '';
  const pendingPublish = (j: VersionJob) => jobs.some((p) => p.kind === 'publish' && p.meta.codeJobId === j.id && (p.status === 'pending' || p.status === 'running'));

  return (
    <div className="idea-prompt">
      <div className="idea-form-row">
        <b>
          <Bot size={15} /> Versão pelo Claude
        </b>
        <button type="button" className="btn sm primary" disabled={!chosen.length || !canCode || busy} onClick={() => void implement()}>
          <Sparkles size={14} /> Implementar com o Claude
        </button>
      </div>
      <p className="field-note">
        {canCode === null
          ? 'Conferindo o conector…'
          : canCode
            ? 'Conector com permissão de código online. O Claude trabalha numa branch ideias/…; você revisa e clica em Publicar.'
            : 'Nenhum conector com permissão de código online. Rode o instalador do Admin > Claude e responda S para "alterar o código" (ou inicie o script com --repo).'}
      </p>
      {jobs.length > 0 && (
        <ul className="ideas-list">
          {jobs.slice(0, 8).map((j) => (
            <li key={j.id} className="idea-row">
              <div>
                <b>{j.kind === 'code' ? 'Implementação' : 'Publicação'}</b> · {VSTATUS[j.status]}
                {j.meta.branch && (
                  <span className="field-note">
                    {' '}
                    <GitBranch size={12} /> {j.meta.branch}
                    {j.meta.commits !== undefined && ` · ${j.meta.commits} commit(s)`}
                    {j.meta.checks && ` · typecheck ${j.meta.checks}`}
                  </span>
                )}
                {j.error && <div className="field-note">{j.error}</div>}
                {j.status === 'running' && <div className="field-note">{lastText(j).slice(0, 200)}</div>}
                {j.meta.diffstat && <pre className="field-note">{j.meta.diffstat}</pre>}
              </div>
              {j.kind === 'code' && j.status === 'done' && j.meta.branch && (
                <button type="button" className={cls('btn sm', !j.meta.published && 'primary')} disabled={!!j.meta.published || pendingPublish(j)} onClick={() => void publish(j)}>
                  <Rocket size={14} /> {j.meta.published ? 'Publicada' : pendingPublish(j) ? 'Publicando…' : 'Publicar versão'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Primeira vez: balão animado apontando para a estrela ("Algo novo te espera")
// ---------------------------------------------------------------------------

const coachKey = (userId: string) => `concord.ideasCoach.${userId}`;

/** A estrela visível agora (barra de título no app desktop, barra de servidores no navegador). */
function findStar(): HTMLElement | null {
  for (const el of document.querySelectorAll<HTMLElement>('[data-ideas-star]')) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return el;
  }
  return null;
}

/**
 * Aparece uma vez por conta (guardado no navegador/app). A estrela pulsa e o balão aponta para ela;
 * se a estrela não estiver na tela (celular com a barra fechada), o balão fica no centro, sem seta.
 */
export function IdeasCoach() {
  const me = useApp((s) => s.me);
  const modal = useApp((s) => s.modal);
  const [show, setShow] = useState(false);
  const [pos, setPos] = useState<{ style: CSSProperties; side: 'below' | 'right' | 'center' } | null>(null);

  // Espera o app assentar um pouco antes de chamar a atenção.
  useEffect(() => {
    if (!me) return;
    let seen = false;
    try {
      seen = localStorage.getItem(coachKey(me.id)) === '1';
    } catch {
      /* sem localStorage: mostra mesmo assim */
    }
    if (seen) return;
    const t = window.setTimeout(() => setShow(true), 1800);
    return () => window.clearTimeout(t);
  }, [me]);

  useEffect(() => {
    if (!show) return;
    const place = () => {
      const star = findStar();
      document.querySelectorAll('[data-ideas-star]').forEach((el) => el.classList.toggle('ideas-pulse', el === star));
      if (!star) return setPos({ side: 'center', style: { left: '50%', top: '50%', transform: 'translate(-50%, -50%)' } });
      const r = star.getBoundingClientRect();
      // Estrela no topo (barra de título): balão embaixo. Na barra de servidores (esquerda): à direita.
      if (r.top < 80) {
        const right = Math.max(8, window.innerWidth - r.right - 8);
        setPos({ side: 'below', style: { top: r.bottom + 12, right, '--arrow-x': `${window.innerWidth - right - (r.left + r.width / 2)}px` } as CSSProperties });
      } else {
        setPos({ side: 'right', style: { left: r.right + 14, top: Math.max(8, Math.min(r.top + r.height / 2 - 40, window.innerHeight - 200)), '--arrow-y': `${r.top + r.height / 2 - Math.max(8, Math.min(r.top + r.height / 2 - 40, window.innerHeight - 200))}px` } as CSSProperties });
      }
    };
    place();
    window.addEventListener('resize', place);
    const t = window.setInterval(place, 1000);
    return () => {
      window.removeEventListener('resize', place);
      window.clearInterval(t);
      document.querySelectorAll('.ideas-pulse').forEach((el) => el.classList.remove('ideas-pulse'));
    };
  }, [show]);

  if (!show || !me || !pos || modal) return null;
  const done = (open: boolean) => {
    try {
      localStorage.setItem(coachKey(me.id), '1');
    } catch {
      /* ignora */
    }
    setShow(false);
    if (open) openModal({ type: 'ideas' });
  };
  return createPortal(
    <>
      {pos.side === 'center' && <div className="ideas-coach-dim" onClick={() => done(false)} />}
      <div className={cls('ideas-coach', pos.side)} style={pos.style} role="dialog" aria-label="Algo novo te espera">
        <button type="button" className="ideas-coach-x" onClick={() => done(false)} aria-label="Fechar">
          <X size={14} />
        </button>
        <span className="ideas-coach-badge">
          <Sparkles size={13} /> Novidade
        </span>
        <b className="ideas-coach-title">Algo novo te espera</b>
        <p className="ideas-coach-text">
          Tem uma ideia para deixar o Concord melhor? Clique na <Star size={12} className="ideas-coach-star" /> e mande. Você acompanha o que a comunidade
          sugeriu e vê o check quando a ideia sai do papel.
        </p>
        <div className="ideas-coach-actions">
          <button type="button" className="btn sm" onClick={() => done(false)}>
            Agora não
          </button>
          <button type="button" className="btn primary sm" onClick={() => done(true)}>
            <Lightbulb size={14} /> Ver ideias
          </button>
        </div>
      </div>
    </>,
    document.body,
  );
}
