/**
 * Conector do Claude local (claudeLink.ts e claudeTools.ts).
 * - claudeAdminRouter (com login, só superadmin): tokens, pedidos, anexos, skill e o script.
 * - claudeLinkRouter (/api/claude-link, token do conector): o script pega pedidos e devolve a saída.
 * - mcpRouter (/api/mcp, token do conector): as ferramentas para o Claude Code.
 */
import express, { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  bridgeSeen,
  cancelJob,
  cleanEvents,
  clearJobs,
  createJob,
  createToken,
  currentSkill,
  finishJob,
  jobEvents,
  listJobs,
  listTokens,
  MAX_CLAUDE_FILE_BYTES,
  nextJob,
  readInstaller,
  readScript,
  requireClaudeToken,
  revokeToken,
  saveFile,
  saveSkill,
  verifyClaudeToken,
  type JobMeta,
} from '../claudeLink.js';
import { q } from '../db.js';
import { DEFAULT_SKILL } from '../claudeSkill.js';
import { mcpNotAllowed, mcpPost } from '../claudeTools.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import { isSuperadmin } from '../superadmin.js';

const rawFile = express.raw({ type: () => true, limit: MAX_CLAUDE_FILE_BYTES });
const fileName = (req: Request) => {
  const raw = req.headers['x-filename'];
  try {
    return decodeURIComponent(typeof raw === 'string' ? raw : 'arquivo');
  } catch {
    return 'arquivo';
  }
};

// --- Painel (superadmin) -----------------------------------------------------------

export const claudeAdminRouter = Router();

function requireSuperadmin(req: Request, _res: Response, next: NextFunction) {
  if (!isSuperadmin(currentUserId(req))) throw new HttpError(403, 'Só para a administração do Concord.');
  next();
}

claudeAdminRouter.use('/admin/claude', requireSuperadmin);

/** Tudo o que a tela precisa de uma vez. */
claudeAdminRouter.get('/admin/claude', async (req, res) => {
  const me = currentUserId(req);
  const [tokens, jobs, skill] = await Promise.all([listTokens(me), listJobs(me), currentSkill(me)]);
  res.json({ tokens, jobs, skill });
});

/** Só os tokens (o painel confere de tempos em tempos se o script está conectado). */
claudeAdminRouter.get('/admin/claude/tokens', async (req, res) => {
  res.json(await listTokens(currentUserId(req)));
});

claudeAdminRouter.post('/admin/claude/tokens', async (req, res) => {
  const { name } = parse(z.object({ name: z.string().trim().min(1, 'Dê um nome ao token (ex.: Notebook)').max(40, 'Nome muito longo') }), req.body);
  res.status(201).json(await createToken(currentUserId(req), name));
});

claudeAdminRouter.delete('/admin/claude/tokens/:id', async (req, res) => {
  if (!(await revokeToken(currentUserId(req), param(req, 'id')))) throw new HttpError(404, 'Token não encontrado.');
  res.status(204).end();
});

claudeAdminRouter.post('/admin/claude/jobs', async (req, res) => {
  const body = parse(
    z.object({
      prompt: z.string().trim().min(1, 'Escreva o pedido').max(4000, 'Pedido muito longo (até 4000 caracteres)'),
      files: z.array(z.string().regex(/^[0-9a-f]{32}$/)).max(10, 'No máximo 10 anexos').default([]),
      threadId: z.string().regex(/^[0-9a-f]{32}$/).nullable().default(null),
    }),
    req.body,
  );
  res.status(201).json(await createJob(currentUserId(req), body.prompt, body.files, body.threadId));
});

/**
 * Publicar a versão de um pedido de código que deu certo: um pedido 'publish' para o script (merge
 * da branch na master e push). Só com o clique do superadmin no painel.
 */
claudeAdminRouter.post('/admin/claude/jobs/:id/publish', async (req, res) => {
  const me = currentUserId(req);
  const code = await q.one<{ status: string; kind: string; meta: JobMeta }>(
    'SELECT status, kind, meta FROM claude_jobs WHERE id = $1 AND user_id = $2',
    param(req, 'id'),
    me,
  );
  if (!code || code.kind !== 'code') throw new HttpError(404, 'Pedido de código não encontrado.');
  if (code.status !== 'done' || !code.meta.branch) throw new HttpError(400, 'Esse pedido não terminou com uma branch pronta para publicar.');
  if (code.meta.published) throw new HttpError(400, 'Essa versão já foi publicada.');
  const busy = await q.one(
    `SELECT 1 FROM claude_jobs WHERE user_id = $1 AND kind = 'publish' AND status IN ('pending', 'running') AND meta->>'codeJobId' = $2`,
    me,
    param(req, 'id'),
  );
  if (busy) throw new HttpError(400, 'A publicação dessa versão já está na fila.');
  const job = await createJob(me, `Publicar a versão da branch ${code.meta.branch} (merge na master e push).`, [], null, 'publish', {
    branch: code.meta.branch,
    codeJobId: param(req, 'id'),
    ideaIds: code.meta.ideaIds ?? [],
  });
  res.status(201).json(job);
});

claudeAdminRouter.post('/admin/claude/jobs/:id/cancel', async (req, res) => {
  const job = await cancelJob(currentUserId(req), param(req, 'id'));
  if (!job) throw new HttpError(404, 'Pedido não encontrado ou já terminado.');
  res.json(job);
});

/** Limpa o histórico (os pedidos que ainda estão rodando ficam). */
claudeAdminRouter.delete('/admin/claude/jobs', async (req, res) => {
  res.json({ removed: await clearJobs(currentUserId(req)) });
});

claudeAdminRouter.post('/admin/claude/files', rawFile, async (req, res) => {
  res.status(201).json(await saveFile(currentUserId(req), fileName(req), req.body));
});

claudeAdminRouter.get('/admin/claude/skill', async (req, res) => {
  res.json({ ...(await currentSkill(currentUserId(req))), default: DEFAULT_SKILL });
});

claudeAdminRouter.put('/admin/claude/skill', async (req, res) => {
  const me = currentUserId(req);
  const { text } = parse(z.object({ text: z.string().trim().min(20, 'A skill está curta demais').max(20_000, 'Skill longa demais (até 20 mil caracteres)') }), req.body);
  await saveSkill(me, text);
  res.json(await currentSkill(me));
});

claudeAdminRouter.delete('/admin/claude/skill', async (req, res) => {
  const me = currentUserId(req);
  await saveSkill(me, null);
  res.json(await currentSkill(me));
});

/** O script para rodar na máquina do superadmin (um arquivo só, sem dependências). */
claudeAdminRouter.get('/admin/claude/script', async (_req, res) => {
  res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="opendiscord-claude.mjs"');
  res.send(await readScript());
});

// --- Script na máquina do superadmin -------------------------------------------------

export const claudeLinkRouter = Router();
claudeLinkRouter.use(requireClaudeToken);

const header = (req: Request, name: string) => {
  const v = req.headers[name];
  return typeof v === 'string' ? v : null;
};

/** Long-polling: devolve um pedido (200) ou nada depois de `wait` segundos (204). */
claudeLinkRouter.get('/next', async (req, res) => {
  const userId = currentUserId(req);
  const tokenId = req.claudeTokenId!;
  const token = (req.headers.authorization ?? '').slice(7).trim();
  const wait = Math.min(Math.max(Number(req.query.wait) || 0, 0), 30) * 1000;
  let closed = false;
  res.on('close', () => {
    closed = true;
  });
  const host = header(req, 'x-bridge-host');
  const version = header(req, 'x-bridge-version');
  // Permissão dada na máquina (o script rodando com --repo): só então recebe pedidos de código.
  const canCode = header(req, 'x-bridge-code') === '1';
  bridgeSeen(tokenId, host, version, 1, canCode);
  try {
    const found = await nextJob(userId, tokenId, wait, () => closed, async () => (await verifyClaudeToken(token))?.tokenId === tokenId, canCode);
    if (closed) return;
    if (!found) {
      res.status(204).end();
      return;
    }
    res.json(found);
  } finally {
    bridgeSeen(tokenId, host, version, -1, canCode);
  }
});

/** Instalação em um comando (PowerShell): o instalador e o script, com o token do conector. */
claudeLinkRouter.get('/install.ps1', async (_req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.send(await readInstaller());
});
claudeLinkRouter.get('/script', async (_req, res) => {
  res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.send(await readScript());
});

claudeLinkRouter.post('/jobs/:id/events', async (req, res) => {
  const body = (req.body ?? {}) as { events?: unknown; sessionId?: unknown };
  res.json(await jobEvents(currentUserId(req), req.claudeTokenId!, param(req, 'id'), cleanEvents(body.events), body.sessionId));
});

claudeLinkRouter.post('/jobs/:id/finish', async (req, res) => {
  const body = (req.body ?? {}) as { ok?: unknown; error?: unknown; sessionId?: unknown; meta?: unknown };
  await finishJob(currentUserId(req), req.claudeTokenId!, param(req, 'id'), body.ok === true, body.error, body.sessionId, body.meta);
  res.json({ ok: true });
});

/** O Claude (com o terminal liberado no script) envia um arquivo que ele mesmo gerou ou baixou. */
claudeLinkRouter.post('/files', rawFile, async (req, res) => {
  res.status(201).json(await saveFile(currentUserId(req), fileName(req), req.body));
});

// --- MCP -----------------------------------------------------------------------------

export const mcpRouter = Router();
mcpRouter.use(requireClaudeToken);
mcpRouter.post('/', mcpPost);
mcpRouter.get('/', mcpNotAllowed);
mcpRouter.delete('/', mcpNotAllowed);
