/**
 * Conector do Claude local do superadmin. O superadmin gera um token no painel e roda na própria
 * máquina o script server/claude/opendiscord-claude.mjs com ele. O script pergunta aqui por pedidos
 * (long-polling), roda o Claude Code com a skill do OpenDiscord e o conector MCP (/api/mcp, mesmo
 * token) e devolve a saída, que o painel mostra ao vivo (evento `claude:job`).
 *
 * O token só vale enquanto não for revogado E o dono continuar superadmin (conferido no banco a cada
 * chamada). O banco guarda só o hash.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { ideasApproved } from './badges.js';
import { PANEL_USERNAMES, PUBLIC_URL, SERVER_ROOT } from './config.js';
import { newId, q } from './db.js';
import { HttpError } from './http.js';
import { detectImage } from './media.js';
import { detectFont } from './profileItems.js';
import { looksLikeSvg } from './svg.js';
import * as rt from './realtime.js';
import { DEFAULT_SKILL } from './claudeSkill.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** conector do Claude: token usado nesta chamada */
      claudeTokenId?: string;
    }
  }
}

export const CLAUDE_DIR = path.join(SERVER_ROOT, 'claude');
export const SCRIPT_FILE = path.join(CLAUDE_DIR, 'opendiscord-claude.mjs');

const MAX_TOKENS = 10;
/** Anexo do pedido: fonte ou imagem, como no painel de personalização. */
export const MAX_CLAUDE_FILE_BYTES = 8 * 1024 * 1024;
/** Sem sinal do script por este tempo, o pedido em andamento é dado como perdido. */
const STALE_MS = 3 * 60_000;
/** O script conta como conectado se perguntou por pedidos há menos que isto. */
const ONLINE_MS = 45_000;
const MAX_EVENTS = 400;

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

// --- Tokens ----------------------------------------------------------------------

type TokenRow = {
  id: string;
  user_id: string;
  name: string;
  last4: string;
  created_at: number;
  last_used_at: number | null;
  revoked_at: number | null;
};

export interface ClaudeToken {
  id: string;
  name: string;
  last4: string;
  createdAt: number;
  lastUsedAt: number | null;
  /** o script está perguntando por pedidos com este token agora */
  online: boolean;
  host: string | null;
  version: string | null;
  /** o script desta máquina pode mexer no código (permissão dada na máquina, com --repo) */
  code: boolean;
}

/** tokenId → último pedido de trabalho do script (para mostrar "conectado"). */
const bridges = new Map<string, { at: number; host: string | null; version: string | null; waiting: number; code: boolean }>();

const isOnline = (tokenId: string) => {
  const b = bridges.get(tokenId);
  return !!b && (b.waiting > 0 || Date.now() - b.at < ONLINE_MS);
};

const toToken = (r: TokenRow): ClaudeToken => ({
  id: r.id,
  name: r.name,
  last4: r.last4,
  createdAt: Number(r.created_at),
  lastUsedAt: r.last_used_at === null ? null : Number(r.last_used_at),
  online: isOnline(r.id),
  host: bridges.get(r.id)?.host ?? null,
  version: bridges.get(r.id)?.version ?? null,
  code: !!bridges.get(r.id)?.code,
});

export async function listTokens(userId: string): Promise<ClaudeToken[]> {
  const rows = await q.all<TokenRow>('SELECT * FROM claude_tokens WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC', userId);
  return rows.map(toToken);
}

/** Cria um token. O valor só existe nesta resposta. */
export async function createToken(userId: string, name: string): Promise<{ token: string; info: ClaudeToken }> {
  const count = await q.one<{ n: number }>('SELECT COUNT(*)::int AS n FROM claude_tokens WHERE user_id = $1 AND revoked_at IS NULL', userId);
  if ((count?.n ?? 0) >= MAX_TOKENS) throw new HttpError(400, `Você já tem ${MAX_TOKENS} tokens ativos. Revogue um antes de gerar outro.`);
  const token = `odc_${randomBytes(32).toString('base64url')}`;
  const row = await q.one<TokenRow>(
    `INSERT INTO claude_tokens (id, user_id, name, token_hash, last4, created_at) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    newId(),
    userId,
    name,
    hash(token),
    token.slice(-4),
    Date.now(),
  );
  return { token, info: toToken(row!) };
}

export async function revokeToken(userId: string, id: string): Promise<boolean> {
  const done = (await q.run('UPDATE claude_tokens SET revoked_at = $3 WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL', id, userId, Date.now())) > 0;
  if (done) {
    bridges.delete(id);
    // O script que estava esperando pedidos com ele recebe a recusa na hora.
    wake(userId);
  }
  return done;
}

/** Confere o token: não revogado, dono ativo e ainda com acesso ao painel. Devolve o id do token e do dono. */
export async function verifyClaudeToken(token: string): Promise<{ tokenId: string; userId: string } | null> {
  if (!/^odc_[\w-]{20,80}$/.test(token)) return null;
  const hashed = hash(token);
  const row = await q.one<{ id: string; user_id: string; token_hash: string; last_used_at: number | null }>(
    `SELECT t.id, t.user_id, t.token_hash, t.last_used_at FROM claude_tokens t JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = $1 AND t.revoked_at IS NULL AND u.deleted_at IS NULL
        AND (u.is_superadmin OR lower(u.username) = ANY($2))`,
    hashed,
    [...PANEL_USERNAMES],
  );
  if (!row || !timingSafeEqual(Buffer.from(row.token_hash, 'hex'), Buffer.from(hashed, 'hex'))) return null;
  // "Último uso" com precisão de um minuto (o script pergunta a cada poucos segundos).
  if (!row.last_used_at || Date.now() - Number(row.last_used_at) > 60_000) {
    await q.run('UPDATE claude_tokens SET last_used_at = $2 WHERE id = $1', row.id, Date.now());
  }
  return { tokenId: row.id, userId: row.user_id };
}

/** Middleware das rotas do script e do MCP: `Authorization: Bearer odc_...`. */
export async function requireClaudeToken(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const info = token ? await verifyClaudeToken(token) : null;
  if (!info) {
    next(new HttpError(401, 'Token do conector inválido, revogado ou de quem não é mais superadmin.'));
    return;
  }
  req.userId = info.userId;
  req.claudeTokenId = info.tokenId;
  next();
}

// --- Skill -----------------------------------------------------------------------

/** Cada superadmin tem a sua (o conector é por pessoa: o de um não mexe no do outro). */
const skillKey = (userId: string) => `claude_skill:${userId}`;

/** A skill que o script entrega ao Claude: a que a pessoa editou no painel, ou a padrão. */
export async function currentSkill(userId: string): Promise<{ text: string; custom: boolean }> {
  const row = await q.one<{ value: string }>('SELECT value FROM app_settings WHERE key = $1', skillKey(userId));
  return row ? { text: row.value, custom: true } : { text: DEFAULT_SKILL, custom: false };
}

export async function saveSkill(userId: string, text: string | null) {
  if (text === null) await q.run('DELETE FROM app_settings WHERE key = $1', skillKey(userId));
  else await q.run('INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2', skillKey(userId), text);
}

export const readScript = () => readFile(SCRIPT_FILE, 'utf8');
/** Instalador para Windows (server/claude/install.ps1), pedido pelo comando que o painel mostra. */
export const readInstaller = () => readFile(path.join(CLAUDE_DIR, 'install.ps1'), 'utf8');

// --- Anexos ----------------------------------------------------------------------

export interface ClaudeFile {
  id: string;
  name: string;
  mime: string;
  size: number;
  createdAt: number;
}

/** Guarda um anexo (fonte ou imagem). Some sozinho depois de 7 dias. */
export async function saveFile(userId: string, name: string, body: unknown): Promise<ClaudeFile> {
  if (!Buffer.isBuffer(body) || body.length === 0) throw new HttpError(400, 'Envie o arquivo.');
  const mime = detectFont(body) ?? detectImage(body) ?? (looksLikeSvg(body) ? 'image/svg+xml' : null);
  if (!mime) throw new HttpError(400, 'Arquivo não suportado. Envie uma fonte (WOFF2, WOFF, TTF, OTF), uma imagem (PNG, GIF, WEBP, JPG) ou um SVG.');
  const clean = name.replace(/[\\/\u0000-\u001f]/g, '').trim().slice(0, 120) || 'arquivo';
  const now = Date.now();
  await q.run('DELETE FROM claude_files WHERE created_at < $1', now - 7 * 24 * 3_600_000);
  const id = newId();
  await q.run('INSERT INTO claude_files (id, user_id, name, mime, size, data, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)', id, userId, clean, mime, body.length, body, now);
  return { id, name: clean, mime, size: body.length, createdAt: now };
}

export async function listFiles(userId: string): Promise<ClaudeFile[]> {
  const rows = await q.all<{ id: string; name: string; mime: string; size: number; created_at: number }>(
    'SELECT id, name, mime, size, created_at FROM claude_files WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50',
    userId,
  );
  return rows.map((r) => ({ id: r.id, name: r.name, mime: r.mime, size: r.size, createdAt: Number(r.created_at) }));
}

/** Os bytes de um anexo do próprio superadmin (as ferramentas copiam para a mídia do item). */
export async function fileData(userId: string, id: string): Promise<{ name: string; mime: string; data: Buffer }> {
  const row = await q.one<{ name: string; mime: string; data: Buffer }>('SELECT name, mime, data FROM claude_files WHERE id = $1 AND user_id = $2', id, userId);
  if (!row) throw new HttpError(404, `Anexo ${id} não encontrado (os anexos somem depois de 7 dias).`);
  return row;
}

// --- Pedidos ---------------------------------------------------------------------

export type JobStatus = 'pending' | 'running' | 'done' | 'error' | 'canceled';

/** O que o painel mostra da saída do Claude. */
export type JobEvent =
  | { type: 'text'; text: string }
  | { type: 'tool'; name: string; input?: string }
  | { type: 'tool_error'; text: string }
  | { type: 'result'; text: string; cost?: number; turns?: number }
  | { type: 'log'; text: string };

/** admin: pedido do painel; code: implementar ideias numa branch; publish: merge na master e push. */
export type JobKind = 'admin' | 'code' | 'publish';
export type JobMeta = {
  ideaIds?: string[];
  branch?: string;
  commits?: number;
  diffstat?: string;
  /** resultado do typecheck que o script roda depois do Claude */
  checks?: 'ok' | 'falhou';
  /** pedido 'code' cuja branch este 'publish' publica */
  codeJobId?: string;
  published?: boolean;
};

type JobRow = {
  id: string;
  kind: JobKind;
  meta: JobMeta;
  user_id: string;
  thread_id: string;
  prompt: string;
  files: Pick<ClaudeFile, 'id' | 'name' | 'mime' | 'size'>[];
  status: JobStatus;
  token_id: string | null;
  session_id: string | null;
  output: JobEvent[];
  error: string | null;
  created_at: number;
  started_at: number | null;
  seen_at: number | null;
  finished_at: number | null;
};

export interface ClaudeJob {
  id: string;
  kind: JobKind;
  meta: JobMeta;
  threadId: string;
  prompt: string;
  files: Pick<ClaudeFile, 'id' | 'name' | 'mime' | 'size'>[];
  status: JobStatus;
  output: JobEvent[];
  error: string | null;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
}

const toJob = (r: JobRow): ClaudeJob => ({
  id: r.id,
  kind: r.kind ?? 'admin',
  meta: r.meta ?? {},
  threadId: r.thread_id,
  prompt: r.prompt,
  files: r.files ?? [],
  status: r.status,
  output: r.output ?? [],
  error: r.error,
  createdAt: Number(r.created_at),
  startedAt: r.started_at === null ? null : Number(r.started_at),
  finishedAt: r.finished_at === null ? null : Number(r.finished_at),
});

const emit = (userId: string, payload: { id: string; status?: JobStatus; events?: JobEvent[]; error?: string | null; job?: ClaudeJob }) =>
  rt.emitToUser(userId, 'claude:job', payload);

export async function listJobs(userId: string, limit = 40): Promise<ClaudeJob[]> {
  const rows = await q.all<JobRow>('SELECT * FROM claude_jobs WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2', userId, limit);
  return rows.map(toJob).reverse();
}

export async function createJob(
  userId: string,
  prompt: string,
  fileIds: string[],
  threadId: string | null,
  kind: JobKind = 'admin',
  meta: JobMeta = {},
): Promise<ClaudeJob> {
  let thread = threadId;
  if (thread) {
    const owner = await q.one('SELECT 1 FROM claude_jobs WHERE thread_id = $1 AND user_id = $2 LIMIT 1', thread, userId);
    if (!owner) throw new HttpError(404, 'Conversa não encontrada.');
  }
  const files = fileIds.length
    ? await q.all<{ id: string; name: string; mime: string; size: number }>(
        'SELECT id, name, mime, size FROM claude_files WHERE user_id = $1 AND id = ANY($2)',
        userId,
        fileIds,
      )
    : [];
  if (files.length !== new Set(fileIds).size) throw new HttpError(400, 'Algum anexo não existe mais. Envie de novo.');
  const id = newId();
  const row = await q.one<JobRow>(
    `INSERT INTO claude_jobs (id, user_id, thread_id, prompt, files, created_at, kind, meta) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    id,
    userId,
    thread ?? id,
    prompt,
    JSON.stringify(files),
    Date.now(),
    kind,
    JSON.stringify(meta),
  );
  const job = toJob(row!);
  emit(userId, { id, job });
  wake(userId);
  return job;
}

export async function cancelJob(userId: string, id: string): Promise<ClaudeJob | null> {
  const row = await q.one<JobRow>(
    `UPDATE claude_jobs SET status = 'canceled', finished_at = $3 WHERE id = $1 AND user_id = $2 AND status IN ('pending', 'running') RETURNING *`,
    id,
    userId,
    Date.now(),
  );
  if (row) emit(userId, { id, status: 'canceled' });
  return row ? toJob(row) : null;
}

/** Apaga as conversas terminadas (o histórico do painel). */
export async function clearJobs(userId: string): Promise<number> {
  return q.run(`DELETE FROM claude_jobs WHERE user_id = $1 AND status NOT IN ('pending', 'running')`, userId);
}

// --- Lado do script ----------------------------------------------------------------

/** userId → quem está esperando pedido (long-polling). */
const waiters = new Map<string, Set<() => void>>();

function wake(userId: string) {
  for (const fn of waiters.get(userId) ?? []) fn();
}

export function bridgeSeen(tokenId: string, host: string | null, version: string | null, waitingDelta = 0, code = false) {
  const b = bridges.get(tokenId) ?? { at: 0, host: null, version: null, waiting: 0, code: false };
  b.code = code;
  b.at = Date.now();
  b.host = host?.slice(0, 80) || b.host;
  b.version = version?.slice(0, 20) || b.version;
  b.waiting = Math.max(0, b.waiting + waitingDelta);
  bridges.set(tokenId, b);
}

/** Pega o pedido mais antigo que está esperando (dois scripts nunca pegam o mesmo). */
async function claim(userId: string, tokenId: string, canCode: boolean): Promise<JobRow | null> {
  const now = Date.now();
  // Pedidos de código e de publicar só vão para o script que tem a permissão na máquina.
  const row = await q.one<JobRow>(
    `UPDATE claude_jobs SET status = 'running', token_id = $2, started_at = $3, seen_at = $3
      WHERE id = (SELECT id FROM claude_jobs WHERE user_id = $1 AND status = 'pending' AND (kind = 'admin' OR $4)
                   ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING *`,
    userId,
    tokenId,
    now,
    canCode,
  );
  return row ?? null;
}

export interface BridgeJob {
  id: string;
  threadId: string;
  prompt: string;
  files: ClaudeJob['files'];
  /** sessão do Claude Code do pedido anterior da mesma conversa (para --resume) */
  resume: string | null;
  kind: JobKind;
  meta: JobMeta;
}

/**
 * Espera um pedido por até `waitMs`. `stillValid` confere de novo o token quando alguém acorda a
 * espera (um token revogado recebe a recusa na hora).
 */
export async function nextJob(
  userId: string,
  tokenId: string,
  waitMs: number,
  closed: () => boolean,
  stillValid: () => Promise<boolean>,
  canCode = false,
): Promise<{ job: BridgeJob; skill: string } | null> {
  const until = Date.now() + waitMs;
  for (;;) {
    const row = await claim(userId, tokenId, canCode);
    if (row) {
      emit(userId, { id: row.id, status: 'running' });
      const prev = await q.one<{ session_id: string }>(
        `SELECT session_id FROM claude_jobs WHERE thread_id = $1 AND id <> $2 AND session_id IS NOT NULL ORDER BY created_at DESC LIMIT 1`,
        row.thread_id,
        row.id,
      );
      return {
        job: {
          id: row.id,
          threadId: row.thread_id,
          prompt: row.prompt,
          files: row.files ?? [],
          resume: row.kind === 'admin' ? (prev?.session_id ?? null) : null,
          kind: row.kind ?? 'admin',
          meta: row.meta ?? {},
        },
        skill: (await currentSkill(userId)).text,
      };
    }
    const left = until - Date.now();
    if (left <= 0 || closed()) return null;
    await new Promise<void>((resolve) => {
      const set = waiters.get(userId) ?? new Set();
      const done = () => {
        clearTimeout(timer);
        set.delete(done);
        if (set.size === 0) waiters.delete(userId);
        resolve();
      };
      const timer = setTimeout(done, left);
      set.add(done);
      waiters.set(userId, set);
    });
    if (closed()) return null;
    if (!(await stillValid())) throw new HttpError(401, 'Token do conector revogado.');
  }
}

const clip = (s: unknown, max: number) => (typeof s === 'string' ? (s.length > max ? `${s.slice(0, max)}…` : s) : '');

/** Limpa o que o script mandou (só os tipos conhecidos, textos com tamanho máximo). */
export function cleanEvents(raw: unknown): JobEvent[] {
  if (!Array.isArray(raw)) return [];
  const out: JobEvent[] = [];
  for (const e of raw.slice(0, 100)) {
    if (!e || typeof e !== 'object') continue;
    const ev = e as Record<string, unknown>;
    if (ev.type === 'text' && ev.text) out.push({ type: 'text', text: clip(ev.text, 8000) });
    else if (ev.type === 'tool' && ev.name) out.push({ type: 'tool', name: clip(ev.name, 80), ...(ev.input ? { input: clip(ev.input, 400) } : {}) });
    else if (ev.type === 'tool_error' && ev.text) out.push({ type: 'tool_error', text: clip(ev.text, 1000) });
    else if (ev.type === 'log' && ev.text) out.push({ type: 'log', text: clip(ev.text, 1000) });
    else if (ev.type === 'result')
      out.push({
        type: 'result',
        text: clip(ev.text ?? '', 8000),
        ...(typeof ev.cost === 'number' ? { cost: ev.cost } : {}),
        ...(typeof ev.turns === 'number' ? { turns: ev.turns } : {}),
      });
  }
  return out;
}

const SESSION_RE = /^[\w-]{8,80}$/;

/** O script manda a saída (e o sinal de vida). Devolve se o pedido foi cancelado no painel. */
export async function jobEvents(userId: string, tokenId: string, id: string, events: JobEvent[], sessionId: unknown): Promise<{ canceled: boolean }> {
  const row = await q.one<{ status: JobStatus; n: number }>(
    'SELECT status, jsonb_array_length(output) AS n FROM claude_jobs WHERE id = $1 AND user_id = $2 AND token_id = $3',
    id,
    userId,
    tokenId,
  );
  if (!row) throw new HttpError(404, 'Pedido não encontrado.');
  if (row.status !== 'running') return { canceled: row.status === 'canceled' };
  const room = Math.max(0, MAX_EVENTS - row.n);
  const kept = events.slice(0, room);
  await q.run(
    `UPDATE claude_jobs SET seen_at = $2, output = output || $3::jsonb, session_id = COALESCE($4, session_id) WHERE id = $1`,
    id,
    Date.now(),
    JSON.stringify(kept),
    typeof sessionId === 'string' && SESSION_RE.test(sessionId) ? sessionId : null,
  );
  if (kept.length) emit(userId, { id, events: kept });
  return { canceled: false };
}

const BRANCH_RE = /^ideias\/[\w.-]{1,60}$/;

/** O que o script devolve ao terminar um pedido de código (só campos conhecidos). */
function cleanMeta(raw: unknown): JobMeta {
  if (!raw || typeof raw !== 'object') return {};
  const m = raw as Record<string, unknown>;
  const out: JobMeta = {};
  if (typeof m.branch === 'string' && BRANCH_RE.test(m.branch)) out.branch = m.branch;
  if (typeof m.commits === 'number' && Number.isFinite(m.commits)) out.commits = Math.max(0, Math.min(999, Math.round(m.commits)));
  if (typeof m.diffstat === 'string') out.diffstat = clip(m.diffstat, 4000);
  if (m.checks === 'ok' || m.checks === 'falhou') out.checks = m.checks;
  return out;
}

export async function finishJob(
  userId: string,
  tokenId: string,
  id: string,
  ok: boolean,
  error: unknown,
  sessionId: unknown,
  rawMeta?: unknown,
): Promise<void> {
  const row = await q.one<{ status: JobStatus; kind: JobKind; meta: JobMeta }>(
    `UPDATE claude_jobs SET status = $4, error = $5, finished_at = $6, session_id = COALESCE($7, session_id), meta = meta || $8::jsonb
      WHERE id = $1 AND user_id = $2 AND token_id = $3 AND status = 'running' RETURNING status, kind, meta`,
    id,
    userId,
    tokenId,
    ok ? 'done' : 'error',
    ok ? null : clip(error, 2000) || 'O Claude terminou com erro.',
    Date.now(),
    typeof sessionId === 'string' && SESSION_RE.test(sessionId) ? sessionId : null,
    JSON.stringify(cleanMeta(rawMeta)),
  );
  if (!row) return;
  // Versão publicada: as ideias do pedido ganham o check e a branch fica marcada como publicada.
  if (ok && row.kind === 'publish') {
    const ideaIds = (row.meta.ideaIds ?? []).filter((x) => typeof x === 'string');
    if (ideaIds.length) {
      await q.run(`UPDATE ideas SET done_at = $2, done_by = $3 WHERE id = ANY($1) AND done_at IS NULL`, ideaIds, Date.now(), userId);
      void ideasApproved(ideaIds).catch((err) => console.error('[insígnias] ideias publicadas', err));
    }
    if (row.meta.codeJobId) await q.run(`UPDATE claude_jobs SET meta = meta || '{"published": true}'::jsonb WHERE id = $1 AND user_id = $2`, row.meta.codeJobId, userId);
  }
  const job = await q.one<JobRow>('SELECT * FROM claude_jobs WHERE id = $1', id);
  emit(userId, { id, status: row.status, error: ok ? null : clip(error, 2000) || 'O Claude terminou com erro.', ...(job ? { job: toJob(job) } : {}) });
}

/** Painel de ideias: o prompt que vai ao Claude para implementar as ideias escolhidas. */
export function ideasPrompt(ideas: { text: string; handle: string; images?: string[] }[]): string {
  return [
    'Implemente no OpenDiscord (Concord) as ideias da comunidade abaixo. Você está na raiz do repositório, numa branch nova criada para isto.',
    'Servidor em Node/TypeScript (server/), página em React (web/) e app desktop em Tauri (desktop/). Siga o estilo do projeto: textos da interface em português, comentários curtos.',
    'Para cada ideia: entenda onde ela entra, implemente o mínimo bem feito e, se uma ideia não fizer sentido ou for arriscada, pule e explique no fim.',
    'Migrações: nunca altere uma migração existente em server/src/migrations.ts; crie uma versão nova, com SQL que aguente rodar duas vezes.',
    'Antes de terminar, rode "npm run typecheck" e corrija o que quebrar. Faça commit (git add e git commit) com uma mensagem em português.',
    'Não faça push, não troque de branch e não mexa na master: o painel publica depois que o superadmin aprovar.',
    'No fim, escreva um resumo curto do que mudou em cada ideia.',
    '',
    ...ideas.map((i, n) => {
      const imgs = i.images?.length ? ` Imagens anexadas pela pessoa: ${i.images.map((id) => `${PUBLIC_URL}/api/media/${id}`).join(' ')}` : '';
      return `${n + 1}. ${i.text.replace(/\s+/g, ' ').trim()} (ideia de ${i.handle})${imgs}`;
    }),
  ].join('\n');
}

/** Pedidos em andamento sem sinal do script viram erro (o script caiu ou a máquina desligou). */
async function sweepStale() {
  const rows = await q.all<{ id: string; user_id: string }>(
    `UPDATE claude_jobs SET status = 'error', error = 'O script parou de responder.', finished_at = $1
      WHERE status = 'running' AND seen_at < $2 RETURNING id, user_id`,
    Date.now(),
    Date.now() - STALE_MS,
  );
  for (const r of rows) emit(r.user_id, { id: r.id, status: 'error', error: 'O script parou de responder.' });
}

export function startClaudeLink() {
  setInterval(() => void sweepStale().catch((err) => console.error('[claude]', err)), 60_000).unref();
}
