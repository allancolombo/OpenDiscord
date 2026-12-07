/**
 * O Claude da máquina do superadmin. Cada superadmin tem os próprios tokens, pedidos e skill: o de um
 * não mexe no do outro. Em Configurações > Admin > Claude ele gera o token, baixa o script
 * (server/claude/opendiscord-claude.mjs) e ajusta a skill; em Admin > Personalização faz os pedidos
 * (ClaudeChat): o script leva ao Claude Code, que cria temas, efeitos, fontes, decorações e insígnias
 * pelo conector do OpenDiscord. A saída chega ao vivo pelo evento `claude:job`.
 */
import { useEffect, useRef, useState } from 'react';
import { Bot, Copy, Download, KeyRound, LoaderCircle, Paperclip, RotateCcw, Send, Settings2, Shapes, Sparkles, Square, Trash, Wrench, X } from 'lucide-react';
import { api, getToken, uploadFile } from '../api';
import { getSocket } from '../socket';
import { toast } from '../state';
import { cls, errorMessage } from '../util';
import { IconCatalog } from './IconCatalog';

type JobStatus = 'pending' | 'running' | 'done' | 'error' | 'canceled';
type JobEvent =
  | { type: 'text'; text: string }
  | { type: 'tool'; name: string; input?: string }
  | { type: 'tool_error'; text: string }
  | { type: 'result'; text: string; cost?: number; turns?: number }
  | { type: 'log'; text: string };
interface ClaudeFile {
  id: string;
  name: string;
  mime: string;
  size: number;
}
interface ClaudeJob {
  id: string;
  threadId: string;
  prompt: string;
  files: ClaudeFile[];
  status: JobStatus;
  output: JobEvent[];
  error: string | null;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  kind?: 'admin' | 'code' | 'publish';
}
interface ClaudeToken {
  id: string;
  name: string;
  last4: string;
  createdAt: number;
  lastUsedAt: number | null;
  online: boolean;
  host: string | null;
  version: string | null;
}
interface Skill {
  text: string;
  custom: boolean;
}
type JobUpdate = { id: string; job?: ClaudeJob; status?: JobStatus; events?: JobEvent[]; error?: string | null };

const STATUS: Record<JobStatus, string> = {
  pending: 'na fila',
  running: 'trabalhando',
  done: 'concluído',
  error: 'erro',
  canceled: 'cancelado',
};

const when = (ts: number) => new Date(ts).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const kb = (n: number) => `${Math.max(1, Math.round(n / 1024)).toLocaleString('pt-BR')} KB`;
const toolName = (name: string) => name.replace(/^mcp__opendiscord__/, '');

function copy(text: string, what: string) {
  void navigator.clipboard
    .writeText(text)
    .then(() => toast(`${what} copiado.`))
    .catch(() => toast(`Selecione e copie o ${what.toLowerCase()} manualmente.`));
}

function pickFiles(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = '.woff2,.woff,.ttf,.otf,image/png,image/gif,image/webp,image/jpeg,.svg,image/svg+xml';
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.oncancel = () => resolve([]);
    input.click();
  });
}

async function downloadScript() {
  const res = await fetch('/api/admin/claude/script', { headers: { Authorization: `Bearer ${getToken() ?? ''}` } });
  if (!res.ok) throw new Error(`Não consegui baixar o script (${res.status}).`);
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = 'opendiscord-claude.mjs';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function applyUpdate(list: ClaudeJob[], p: JobUpdate): ClaudeJob[] {
  if (p.job && p.job.kind && p.job.kind !== 'admin') return list;
  if (p.job) return list.some((j) => j.id === p.job!.id) ? list : [...list, p.job];
  return list.map((j) =>
    j.id !== p.id
      ? j
      : {
          ...j,
          ...(p.status ? { status: p.status } : {}),
          ...(p.error !== undefined ? { error: p.error } : {}),
          output: p.events ? [...j.output, ...p.events] : j.output,
        },
  );
}

/** Tokens do superadmin (e quais scripts estão conectados agora), relidos a cada 10 s. */
function useClaudeTokens() {
  const [tokens, setTokens] = useState<ClaudeToken[] | null>(null);
  useEffect(() => {
    const read = (quiet: boolean) =>
      api<ClaudeToken[]>('/admin/claude/tokens').then(setTokens, (err) => {
        if (!quiet) toast(errorMessage(err));
      });
    void read(false);
    // O script pergunta por pedidos a cada 25 s: "conectado" = perguntou há pouco.
    const t = window.setInterval(() => void read(true), 10_000);
    return () => window.clearInterval(t);
  }, []);
  return [tokens, setTokens] as const;
}

function LinkStatus({ tokens, onSetup }: { tokens: ClaudeToken[] | null; onSetup?: () => void }) {
  const online = (tokens ?? []).filter((t) => t.online);
  return (
    <div className={cls('claude-link-status', online.length > 0 && 'on')}>
      <span className="claude-dot" />
      <span>
        {online.length > 0
          ? `Script conectado: ${online.map((t) => `${t.name}${t.host ? ` (${t.host})` : ''}`).join(', ')}`
          : tokens && tokens.length === 0
            ? 'O Claude desta conta ainda não foi conectado.'
            : 'Nenhum script conectado. Os pedidos ficam na fila até ele conectar.'}
      </span>
      {onSetup && (
        <button type="button" className="btn ghost sm" onClick={onSetup}>
          <Settings2 size={14} /> {tokens && tokens.length === 0 ? 'Conectar' : 'Conexão'}
        </button>
      )}
    </div>
  );
}

/** Admin > Claude: conectar o Claude desta máquina (tokens e script) e a skill que ele segue. */
export function AdminClaudePanel({ onOpenRequests }: { onOpenRequests?: () => void }) {
  const [tokens, setTokens] = useClaudeTokens();
  const [skill, setSkill] = useState<Skill | null>(null);
  const [skillDraft, setSkillDraft] = useState('');
  const [tokenName, setTokenName] = useState('');
  const [created, setCreated] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Skill>('/admin/claude/skill').then(
      (s) => {
        setSkill(s);
        setSkillDraft(s.text);
      },
      (err) => toast(errorMessage(err)),
    );
  }, []);

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try {
      await fn();
      if (ok) toast(ok);
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const newToken = () =>
    run(async () => {
      const r = await api<{ token: string; info: ClaudeToken }>('/admin/claude/tokens', { method: 'POST', body: { name: tokenName.trim() } });
      setCreated(r.token);
      setTokenName('');
      setTokens((list) => [r.info, ...(list ?? [])]);
    });

  const revoke = (t: ClaudeToken) => {
    if (!confirm(`Revogar o token "${t.name}"? O script que usa ele para na hora.`)) return;
    void run(async () => {
      await api(`/admin/claude/tokens/${t.id}`, { method: 'DELETE' });
      setTokens((list) => (list ?? []).filter((x) => x.id !== t.id));
    }, 'Token revogado.');
  };

  const saveSkill = () =>
    run(async () => {
      setSkill(await api<Skill>('/admin/claude/skill', { method: 'PUT', body: { text: skillDraft } }));
    }, 'Skill salva. Vale a partir do próximo pedido.');

  const resetSkill = () => {
    if (!confirm('Voltar a skill para o texto padrão?')) return;
    void run(async () => {
      const s = await api<Skill>('/admin/claude/skill', { method: 'DELETE' });
      setSkill(s);
      setSkillDraft(s.text);
    }, 'Skill padrão restaurada.');
  };

  const origin = window.location.origin;
  const tokenText = created ?? 'odc_SEU_TOKEN';
  const runCmd = `$env:OPENDISCORD_TOKEN = '${tokenText}'\nnode opendiscord-claude.mjs --url ${origin}`;
  // Instalação em um comando: baixa o script com o token, cria o iniciador e pergunta se roda com o Windows.
  const installCmd = `$OdToken='${tokenText}'; $OdUrl='${origin}'; irm "$OdUrl/api/claude-link/install.ps1" -Headers @{Authorization="Bearer $OdToken"} | iex`;
  const mcpCmd = `claude mcp add --transport http opendiscord ${origin}/api/mcp --header "Authorization: Bearer ${tokenText}"`;

  return (
    <div className="admin-games admin-claude">
      <h3>
        <Bot size={18} /> Claude
      </h3>
      <p className="field-note">
        O Claude Code do seu computador cria temas, efeitos, fontes, decorações e insígnias sem publicar o app. Um script na sua máquina leva os
        pedidos até ele. A conexão é só sua: os tokens, os pedidos e a skill daqui não aparecem para os outros superadmins.
      </p>

      <LinkStatus tokens={tokens} />
      {onOpenRequests && (
        <p className="field-note">
          Os pedidos ficam em{' '}
          <button type="button" className="link-btn" onClick={onOpenRequests}>
            Admin &gt; Personalização
          </button>
          .
        </p>
      )}

      <details className="claude-setup" open={!tokens || tokens.length === 0 || !!created}>
        <summary>
          <KeyRound size={15} /> Conectar o Claude desta máquina ({tokens?.length ?? 0} {tokens?.length === 1 ? 'token' : 'tokens'})
        </summary>
        <ol className="claude-steps">
          <li>
            Gere um token para a máquina.
            <div className="admin-item-new">
              <input className="admin-search-input" placeholder="Nome da máquina (ex.: Notebook)" value={tokenName} maxLength={40} onChange={(e) => setTokenName(e.target.value)} />
              <button type="button" className="btn primary sm" disabled={busy || !tokenName.trim()} onClick={() => void newToken()}>
                Gerar token
              </button>
            </div>
            {created && (
              <div className="claude-secret">
                <code>{created}</code>
                <button type="button" className="icon-btn" title="Copiar token" onClick={() => copy(created, 'Token')}>
                  <Copy size={15} />
                </button>
                <button type="button" className="icon-btn" title="Esconder" onClick={() => setCreated(null)}>
                  <X size={15} />
                </button>
                <p className="field-note">Copie agora: o token não aparece de novo. Ele vale até você revogar.</p>
              </div>
            )}
          </li>
          <li>
            <b>Jeito rápido:</b> cole no PowerShell. Ele baixa o script já com o token, confere o Node e o Claude Code e pergunta se deve rodar
            automaticamente quando o Windows iniciar.
            {created ? (
              <div className="claude-cmd">
                <pre>{installCmd}</pre>
                <button type="button" className="icon-btn" title="Copiar comando de instalação" onClick={() => copy(installCmd, 'Comando')}>
                  <Copy size={15} />
                </button>
              </div>
            ) : (
              <p className="field-note">Gere um token acima: o comando aparece aqui, pronto para colar.</p>
            )}
            <p className="field-note">
              Fica tudo em <code>%LOCALAPPDATA%\OpenDiscordClaude</code> (o token vai no <code>iniciar.cmd</code>, só na pasta do seu usuário). Para
              desinstalar, apague essa pasta e o atalho “OpenDiscord Claude” de <code>shell:startup</code>.
            </p>
          </li>
          <li>
            Ou, à mão: baixe o script (precisa do Node 18+ e do Claude Code instalado e logado).
            <div>
              <button type="button" className="btn sm" disabled={busy} onClick={() => void run(downloadScript)}>
                <Download size={14} /> opendiscord-claude.mjs
              </button>
            </div>
          </li>
          <li>
            Na pasta do script, rode no PowerShell e deixe a janela aberta (não precisa no jeito rápido):
            <div className="claude-cmd">
              <pre>{runCmd}</pre>
              <button type="button" className="icon-btn" title="Copiar comando" onClick={() => copy(runCmd, 'Comando')}>
                <Copy size={15} />
              </button>
            </div>
            <p className="field-note">
              Por padrão o Claude só usa as ferramentas do OpenDiscord e lê arquivos. Para liberar mais (baixar e gerar arquivos), acrescente{' '}
              <code>--liberar Bash,Write,WebFetch</code>.
            </p>
          </li>
          <li>
            Opcional: usar as mesmas ferramentas direto no Claude Code, no terminal:
            <div className="claude-cmd">
              <pre>{mcpCmd}</pre>
              <button type="button" className="icon-btn" title="Copiar comando" onClick={() => copy(mcpCmd, 'Comando')}>
                <Copy size={15} />
              </button>
            </div>
          </li>
        </ol>
        {tokens && tokens.length > 0 && (
          <ul className="admin-game-list claude-tokens">
            {tokens.map((t) => (
              <li key={t.id} className="admin-game">
                <div className="admin-item-row">
                  <span className={cls('claude-dot', t.online && 'on')} title={t.online ? 'Conectado agora' : 'Desconectado'} />
                  <strong>{t.name}</strong>
                  <code className="dim">…{t.last4}</code>
                  <span className="dim claude-token-meta">
                    criado {when(t.createdAt)}
                    {t.lastUsedAt ? ` · último uso ${when(t.lastUsedAt)}` : ' · nunca usado'}
                    {t.online && t.host ? ` · ${t.host}` : ''}
                  </span>
                  <button type="button" className="btn danger sm" disabled={busy} onClick={() => revoke(t)}>
                    Revogar
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </details>

      <details className="claude-skill">
        <summary>
          <Wrench size={15} /> Skill que o Claude segue {skill?.custom ? '(personalizada)' : '(padrão)'}
        </summary>
        <p className="field-note">O script entrega este texto ao Claude a cada pedido. Mudar aqui vale no próximo pedido, sem publicar o app nem trocar o script.</p>
        <textarea className="claude-skill-text" rows={16} value={skillDraft} onChange={(e) => setSkillDraft(e.target.value)} spellCheck={false} />
        <div className="claude-compose-bar">
          <button type="button" className="btn primary sm" disabled={busy || !skill || skillDraft === skill.text} onClick={() => void saveSkill()}>
            Salvar skill
          </button>
          {skill?.custom && (
            <button type="button" className="btn sm" disabled={busy} onClick={resetSkill}>
              <RotateCcw size={14} /> Restaurar padrão
            </button>
          )}
        </div>
      </details>
    </div>
  );
}

type Tier = 'normal' | 'turbo' | 'superadmin';
const TIER_NOTE: Record<Tier, string> = { normal: 'Normal (todo mundo)', turbo: 'Turbo (só quem tem Turbo)', superadmin: 'SuperAdmin (só a administração)' };

/** Atalhos que começam o pedido (o resto a pessoa completa). */
const PRESETS: { label: string; text: string }[] = [
  { label: 'Novo tema', text: 'Crie um novo tema chamado "" com as cores ' },
  { label: 'Novo efeito', text: 'Crie um novo efeito do perfil em SVG animado chamado "" com ' },
  { label: 'Nova fonte', text: 'Suba a fonte "" do Google Fonts para o nome de exibição.' },
  { label: 'Nova decoração', text: 'Crie uma nova decoração da foto em SVG animado chamada "" com ' },
  { label: 'Nova insígnia', text: 'Crie uma insígnia chamada "" com o símbolo ' },
  { label: 'Kit combinando', text: 'Crie um tema, um efeito e uma decoração combinando, no clima de ' },
];

/** Admin > Personalização: pedir ao Claude (com atalhos e o nível dos itens novos) e a conversa. */
export function ClaudeRequests({ onSetup }: { onSetup: () => void }) {
  const [tokens] = useClaudeTokens();
  const [jobs, setJobs] = useState<ClaudeJob[]>([]);
  const [prompt, setPrompt] = useState('');
  const [tier, setTier] = useState<Tier>('normal');
  const [files, setFiles] = useState<ClaudeFile[]>([]);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [catalog, setCatalog] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    api<{ jobs: ClaudeJob[] }>('/admin/claude').then(
      (d) => setJobs(d.jobs.filter((j) => !j.kind || j.kind === 'admin')),
      (err) => toast(errorMessage(err)),
    );
  }, []);

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;
    const on = (p: JobUpdate) => setJobs((list) => applyUpdate(list, p));
    socket.on('claude:job', on);
    return () => {
      socket.off('claude:job', on);
    };
  }, []);

  // A conversa rola sozinha para o fim quando chega coisa nova.
  const lastLen = jobs.reduce((n, j) => n + j.output.length, jobs.length);
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lastLen]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const usePreset = (text: string) => {
    setPrompt(text);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      // Cursor dentro das aspas do nome, quando houver.
      const at = text.indexOf('""');
      const pos = at >= 0 ? at + 1 : text.length;
      el.setSelectionRange(pos, pos);
    });
  };

  /** Ícone escolhido no catálogo: começa um pedido de insígnia ou entra no que já está escrito. */
  const applyIcon = ({ id, colors }: { id: string; colors: [string, string] }) => {
    setCatalog(false);
    const piece = `ícone ${id} do catálogo, com as cores ${colors[0]} e ${colors[1]}`;
    if (!prompt.trim()) {
      usePreset(`Crie uma insígnia chamada "" com o ${piece}.`);
      return;
    }
    const next = `${prompt.trimEnd()} Use o ${piece}.`;
    setPrompt(next);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(next.length, next.length);
    });
  };

  const attach = () =>
    run(async () => {
      const picked = await pickFiles();
      for (const f of picked) {
        const saved = await uploadFile<ClaudeFile>('/admin/claude/files', f, () => undefined);
        setFiles((list) => [...list, saved]);
      }
    });

  const send = () =>
    run(async () => {
      const text = prompt.trim();
      if (!text) throw new Error('Escreva o pedido.');
      const full = tier === 'normal' ? text : `${text}\n\nNível dos itens novos: ${tier}.`;
      const job = await api<ClaudeJob>('/admin/claude/jobs', { method: 'POST', body: { prompt: full, files: files.map((f) => f.id), threadId } });
      setJobs((list) => applyUpdate(list, { id: job.id, job }));
      setPrompt('');
      setFiles([]);
      setThreadId(job.threadId);
    });

  const cancel = (j: ClaudeJob) => run(() => api(`/admin/claude/jobs/${j.id}/cancel`, { method: 'POST' }));

  const clear = () => {
    if (!confirm('Apagar o histórico dos pedidos terminados?')) return;
    void run(async () => {
      await api('/admin/claude/jobs', { method: 'DELETE' });
      setJobs((list) => list.filter((j) => j.status === 'pending' || j.status === 'running'));
      setThreadId(null);
    });
  };

  const thread = threadId ? jobs.find((j) => j.threadId === threadId) : undefined;

  return (
    <div className="admin-games admin-claude">
      <h3>
        <Sparkles size={18} /> Pedir ao Claude
      </h3>
      <p className="field-note">
        Descreva o que quer: o Claude da sua máquina cria o tema, o efeito, a fonte, a decoração ou a insígnia e já aparece no editor de perfil. Dá para
        continuar a conversa para ajustar.
      </p>
      <LinkStatus tokens={tokens} onSetup={onSetup} />

      <div className="claude-presets" role="group" aria-label="Atalhos de pedido">
        {PRESETS.map((p) => (
          <button key={p.label} type="button" className="pe-chip" onClick={() => usePreset(p.text)}>
            {p.label}
          </button>
        ))}
        <button type="button" className={cls('pe-chip', catalog && 'active')} aria-expanded={catalog} onClick={() => setCatalog((v) => !v)}>
          <Shapes size={13} /> Catálogo de ícones
        </button>
      </div>
      {catalog && <IconCatalog onUse={applyIcon} onClose={() => setCatalog(false)} />}

      <div className="claude-chat">
        {jobs.length === 0 ? (
          <p className="dim claude-empty">Nenhum pedido ainda. Ex.: “crie um efeito de neve caindo em SVG, nível Turbo, e um tema azul-gelo combinando”.</p>
        ) : (
          <ul className="claude-jobs" ref={listRef}>
            {jobs.map((j) => (
              <JobCard key={j.id} job={j} onCancel={() => void cancel(j)} onContinue={() => setThreadId(j.threadId)} active={j.threadId === threadId} />
            ))}
          </ul>
        )}

        <div className="claude-compose">
          {thread && (
            <div className="claude-thread">
              Continuando a conversa “{thread.prompt.length > 60 ? `${thread.prompt.slice(0, 60)}…` : thread.prompt}”
              <button type="button" className="icon-btn" title="Começar uma conversa nova" onClick={() => setThreadId(null)}>
                <X size={14} />
              </button>
            </div>
          )}
          <textarea
            ref={inputRef}
            className="claude-input"
            rows={3}
            maxLength={3900}
            placeholder="O que o Claude deve criar ou mudar? (Ctrl+Enter envia)"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <div className="claude-compose-bar">
            <button
              type="button"
              className="btn sm"
              disabled={busy}
              onClick={() => void attach()}
              title="Fonte (WOFF2, WOFF, TTF, OTF), imagem (PNG, GIF, WEBP, JPG) ou SVG, até 8 MB"
            >
              <Paperclip size={14} /> Anexar
            </button>
            <label className="claude-tier" title="Quem vai poder usar os itens que o Claude criar neste pedido">
              Nível
              <select value={tier} onChange={(e) => setTier(e.target.value as Tier)}>
                {(Object.keys(TIER_NOTE) as Tier[]).map((t) => (
                  <option key={t} value={t}>
                    {TIER_NOTE[t]}
                  </option>
                ))}
              </select>
            </label>
            {files.map((f) => (
              <span key={f.id} className="claude-file">
                {f.name} <span className="dim">{kb(f.size)}</span>
                <button type="button" className="icon-btn" title="Tirar anexo" onClick={() => setFiles((list) => list.filter((x) => x.id !== f.id))}>
                  <X size={12} />
                </button>
              </span>
            ))}
            <span className="claude-spacer" />
            {jobs.some((j) => j.status !== 'pending' && j.status !== 'running') && (
              <button type="button" className="btn ghost sm" disabled={busy} onClick={clear} title="Apagar o histórico">
                <Trash size={14} />
              </button>
            )}
            <button type="button" className="btn primary sm" disabled={busy || !prompt.trim()} onClick={() => void send()}>
              {busy ? <LoaderCircle size={14} className="spin" /> : <Send size={14} />} Enviar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function JobCard({ job, onCancel, onContinue, active }: { job: ClaudeJob; onCancel: () => void; onContinue: () => void; active: boolean }) {
  const live = job.status === 'pending' || job.status === 'running';
  const lastText = [...job.output].reverse().find((e) => e.type === 'text');
  return (
    <li className={cls('claude-job', `is-${job.status}`, active && 'active')}>
      <div className="claude-ask">
        <div className="claude-ask-head">
          <strong>Você</strong>
          <span className="dim">{when(job.createdAt)}</span>
          <span className={cls('admin-status', job.status === 'done' ? 'approved' : job.status === 'error' ? 'rejected' : 'pending')}>{STATUS[job.status]}</span>
        </div>
        <p>{job.prompt}</p>
        {job.files.length > 0 && (
          <div className="claude-files">
            {job.files.map((f) => (
              <span key={f.id} className="claude-file">
                <Paperclip size={12} /> {f.name}
              </span>
            ))}
          </div>
        )}
      </div>
      <div className="claude-out">
        {job.status === 'pending' && <p className="dim">Esperando o script da sua máquina pegar o pedido…</p>}
        {job.output.map((ev, i) => {
          if (ev.type === 'text') return <div key={i} className="claude-text">{ev.text}</div>;
          if (ev.type === 'tool')
            return (
              <span key={i} className="claude-tool" title={ev.input}>
                <Wrench size={12} /> {toolName(ev.name)}
              </span>
            );
          if (ev.type === 'tool_error') return <div key={i} className="claude-error">{ev.text}</div>;
          if (ev.type === 'log') return <div key={i} className="claude-log">{ev.text}</div>;
          return (
            <div key={i} className="claude-result">
              {ev.text && ev.text !== (lastText?.type === 'text' ? lastText.text : '') && <div className="claude-text">{ev.text}</div>}
              <span className="dim">
                {ev.turns ? `${ev.turns} ${ev.turns === 1 ? 'passo' : 'passos'}` : ''}
                {typeof ev.cost === 'number' ? ` · US$ ${ev.cost.toFixed(2).replace('.', ',')}` : ''}
              </span>
            </div>
          );
        })}
        {job.status === 'running' && (
          <p className="dim">
            <LoaderCircle size={13} className="spin" /> O Claude está trabalhando…
          </p>
        )}
        {job.status === 'error' && job.error && <div className="claude-error">{job.error}</div>}
        {job.status === 'canceled' && <p className="dim">Cancelado.</p>}
      </div>
      <div className="claude-job-actions">
        {live ? (
          <button type="button" className="btn ghost sm" onClick={onCancel}>
            <Square size={12} /> Cancelar
          </button>
        ) : (
          <button type="button" className="btn ghost sm" onClick={onContinue} disabled={active}>
            Continuar esta conversa
          </button>
        )}
      </div>
    </li>
  );
}
