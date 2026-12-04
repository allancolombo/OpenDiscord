#!/usr/bin/env node
/**
 * OpenDiscord: liga o painel do superadmin ao Claude Code desta máquina.
 *
 * Fica perguntando ao servidor se há pedidos novos (feitos em Configurações > Admin > Claude). Para
 * cada um, roda o Claude Code (`claude -p`) numa pasta própria, com a skill "opendiscord-admin" (o
 * texto vem do servidor a cada pedido) e o conector MCP do OpenDiscord (mesmo token), e manda de
 * volta o que o Claude vai fazendo. Um arquivo só, sem dependências: precisa do Node 18 ou mais novo
 * e do Claude Code instalado e logado nesta máquina.
 *
 * Uso (PowerShell):
 *   $env:OPENDISCORD_TOKEN = 'odc_...'
 *   node opendiscord-claude.mjs --url https://seu-concord
 *
 * Opções:
 *   --url <endereço>     endereço do OpenDiscord (ou OPENDISCORD_URL)
 *   --token <odc_...>    token gerado no painel (ou OPENDISCORD_TOKEN; prefira a variável)
 *   --pasta <caminho>    pasta de trabalho do Claude (padrão: ~/.opendiscord-claude)
 *   --liberar <lista>    ferramentas a mais para o Claude, separadas por vírgula (ex.: Bash,Write,WebFetch).
 *                        Por padrão ele só usa o conector do OpenDiscord e lê arquivos.
 *   --modelo <nome>      modelo do Claude Code (ex.: opus, sonnet)
 *   --limite-min <n>     tempo máximo de cada pedido, em minutos (padrão: 15)
 *   --claude <caminho>   onde está o Claude Code, se não for o "claude" do PATH (ou CLAUDE_BIN)
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir, hostname } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

const VERSION = '1.0.0';

let opts;
try {
  opts = parseArgs({
    options: {
      url: { type: 'string' },
      token: { type: 'string' },
      pasta: { type: 'string' },
      liberar: { type: 'string' },
      modelo: { type: 'string' },
      'limite-min': { type: 'string' },
      claude: { type: 'string' },
      ajuda: { type: 'boolean', short: 'h' },
    },
  }).values;
} catch (err) {
  console.error(String(err.message ?? err));
  process.exit(1);
}

const usage = 'Uso: node opendiscord-claude.mjs --url https://seu-concord   (com o token em $env:OPENDISCORD_TOKEN)';
if (opts.ajuda) {
  console.log(usage);
  process.exit(0);
}

const base = String(opts.url ?? process.env.OPENDISCORD_URL ?? '').trim().replace(/\/+$/, '');
const token = String(opts.token ?? process.env.OPENDISCORD_TOKEN ?? '').trim();
const work = path.resolve(opts.pasta ?? process.env.OPENDISCORD_CLAUDE_DIR ?? path.join(homedir(), '.opendiscord-claude'));
const extraTools = String(opts.liberar ?? process.env.OPENDISCORD_CLAUDE_TOOLS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter((s) => /^[\w*().:-]+$/.test(s));
const limitMs = Math.max(1, Number(opts['limite-min'] ?? 15) || 15) * 60_000;

if (!/^https?:\/\/[^/\s]+/.test(base)) {
  console.error(`Informe o endereço do OpenDiscord com --url (ex.: https://seu-concord).\n${usage}`);
  process.exit(1);
}
if (!/^odc_[\w-]{20,80}$/.test(token)) {
  console.error(`Token ausente ou inválido. Gere um no painel (Admin > Claude) e use $env:OPENDISCORD_TOKEN.\n${usage}`);
  process.exit(1);
}

const headers = {
  Authorization: `Bearer ${token}`,
  'X-Bridge-Host': hostname().slice(0, 80),
  'X-Bridge-Version': VERSION,
  'User-Agent': `opendiscord-claude/${VERSION}`,
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const time = () => new Date().toLocaleTimeString('pt-BR');
const log = (msg) => console.log(`[${time()}] ${msg}`);
const short = (v, max) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v ?? '');
  return s.length > max ? `${s.slice(0, max)}…` : s;
};

// --- Claude Code ---------------------------------------------------------------------

/** Como chamar o Claude Code: o .exe direto; o .cmd do npm (Windows) precisa do shell. */
function resolveClaude() {
  const bin = opts.claude ?? process.env.CLAUDE_BIN;
  if (bin) {
    if (/\.(m?js|cjs)$/i.test(bin)) return { cmd: process.execPath, pre: [bin], shell: false };
    return { cmd: bin, pre: [], shell: process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin) };
  }
  if (process.platform !== 'win32') return { cmd: 'claude', pre: [], shell: false };
  try {
    const found = execFileSync('where.exe', ['claude'], { encoding: 'utf8', windowsHide: true })
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    const exe = found.find((f) => /\.exe$/i.test(f));
    if (exe) return { cmd: exe, pre: [], shell: false };
    const cmd = found.find((f) => /\.(cmd|bat)$/i.test(f));
    if (cmd) return { cmd, pre: [], shell: true };
  } catch {
    /* não está no PATH */
  }
  return { cmd: 'claude', pre: [], shell: true };
}

/** Com shell (cmd.exe), cada argumento vai entre aspas (os nossos nunca têm aspas dentro). */
const quote = (a) => (/^[\w.\-=:/\\]+$/.test(a) ? a : `"${a.replace(/"/g, '')}"`);

const claude = resolveClaude();

function spawnClaude(args, env) {
  const all = [...claude.pre, ...args];
  return claude.shell
    ? spawn(quote(claude.cmd), all.map(quote), { cwd: work, env, shell: true, windowsHide: true })
    : spawn(claude.cmd, all, { cwd: work, env, windowsHide: true });
}

function killTree(child) {
  if (!child.pid || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } catch {
      child.kill();
    }
  } else child.kill('SIGTERM');
}

// --- Servidor ----------------------------------------------------------------------

async function post(pathname, body) {
  const res = await fetch(`${base}/api/claude-link${pathname}`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 401) throw Object.assign(new Error('Token recusado.'), { fatal: true });
  if (!res.ok) throw new Error(`O servidor respondeu ${res.status}.`);
  return res.json();
}

function promptFor(job) {
  const files = job.files ?? [];
  const lines = ['Pedido do painel do OpenDiscord (superadmin):', '', job.prompt.trim(), ''];
  if (files.length) {
    lines.push('Anexos deste pedido (use o id nas ferramentas):');
    for (const f of files) lines.push(`- ${f.name} (${f.mime}, ${Math.max(1, Math.round(f.size / 1024))} KB): id ${f.id}`);
    lines.push('');
  }
  if (extraTools.some((t) => /^Bash/i.test(t))) {
    lines.push(
      'Para enviar um arquivo que você gerou ou baixou nesta máquina, rode:',
      `curl -s -X POST --data-binary @<arquivo> -H "Authorization: Bearer $OPENDISCORD_TOKEN" -H "X-Filename: <nome>" ${base}/api/claude-link/files`,
      'A resposta traz o id do anexo para usar nas ferramentas.',
      '',
    );
  }
  lines.push('Use a skill opendiscord-admin e as ferramentas do conector "opendiscord".');
  return lines.join('\n');
}

/** Roda o Claude uma vez e repassa a saída ao servidor. */
function runClaude(job, resume) {
  return new Promise((resolve) => {
    const allowed = ['mcp__opendiscord', 'Skill', 'Read', ...extraTools];
    const args = ['-p', '--output-format', 'stream-json', '--verbose', '--mcp-config', path.join(work, 'opendiscord-mcp.json'), '--strict-mcp-config', '--allowedTools', allowed.join(',')];
    if (resume) args.push('--resume', resume);
    if (opts.modelo) args.push('--model', opts.modelo);
    const env = { ...process.env, OPENDISCORD_URL: base, OPENDISCORD_TOKEN: token };
    const child = spawnClaude(args, env);
    const state = { sessionId: null, result: null, stderr: '', canceled: false, timedOut: false, events: [] };
    let buf = '';

    const push = (ev) => state.events.push(ev);
    const onLine = (line) => {
      let m;
      try {
        m = JSON.parse(line);
      } catch {
        return;
      }
      if (typeof m.session_id === 'string') state.sessionId = m.session_id;
      if (m.type === 'assistant') {
        for (const c of m.message?.content ?? []) {
          if (c.type === 'text' && c.text?.trim()) {
            push({ type: 'text', text: c.text });
            log(`Claude: ${short(c.text.replace(/\s+/g, ' '), 160)}`);
          } else if (c.type === 'tool_use') {
            push({ type: 'tool', name: c.name, input: short(c.input, 400) });
            log(`ferramenta: ${c.name}`);
          }
        }
      } else if (m.type === 'user') {
        for (const c of m.message?.content ?? []) {
          if (c.type === 'tool_result' && c.is_error) {
            const text = Array.isArray(c.content) ? c.content.map((x) => x.text ?? '').join(' ') : c.content;
            push({ type: 'tool_error', text: short(text, 1000) });
          }
        }
      } else if (m.type === 'result') {
        state.result = m;
        push({ type: 'result', text: String(m.result ?? ''), cost: m.total_cost_usd, turns: m.num_turns });
      }
    };

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) onLine(line);
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      state.stderr = (state.stderr + chunk).slice(-4000);
    });

    // Manda a saída aos poucos e, de 10 em 10 segundos, o sinal de vida (e vê se cancelaram).
    let lastSent = Date.now();
    let sending = false;
    const flush = async (force) => {
      if (sending || (!state.events.length && !force)) return;
      sending = true;
      const events = state.events.splice(0, 100);
      try {
        const r = await post(`/jobs/${job.id}/events`, { events, sessionId: state.sessionId });
        lastSent = Date.now();
        if (r.canceled && !state.canceled) {
          state.canceled = true;
          log('Pedido cancelado no painel.');
          killTree(child);
        }
      } catch (err) {
        state.events.unshift(...events);
        if (err.fatal) {
          state.canceled = true;
          killTree(child);
        }
      } finally {
        sending = false;
      }
    };
    const ticker = setInterval(() => void flush(Date.now() - lastSent > 10_000), 700);
    const limit = setTimeout(() => {
      state.timedOut = true;
      log('Passou do tempo máximo do pedido; parando o Claude.');
      killTree(child);
    }, limitMs);
    stopCurrent = () => {
      state.canceled = true;
      killTree(child);
    };

    child.stdin.on('error', () => undefined);
    child.stdin.end(promptFor(job));

    let spawnError = null;
    child.on('error', (err) => {
      spawnError = err;
    });
    child.on('close', async (code) => {
      clearInterval(ticker);
      clearTimeout(limit);
      stopCurrent = null;
      if (buf.trim()) onLine(buf.trim());
      while (sending) await sleep(50);
      while (state.events.length) {
        const before = state.events.length;
        await flush(true);
        if (state.events.length >= before) break;
      }
      resolve({ code, spawnError, ...state });
    });
  });
}

let stopCurrent = null;

async function runJob(job, skill) {
  log(`Pedido novo: ${short(job.prompt.replace(/\s+/g, ' '), 120)}`);
  await mkdir(path.join(work, '.claude', 'skills', 'opendiscord-admin'), { recursive: true });
  await writeFile(path.join(work, '.claude', 'skills', 'opendiscord-admin', 'SKILL.md'), skill, 'utf8');
  const mcp = { mcpServers: { opendiscord: { type: 'http', url: `${base}/api/mcp`, headers: { Authorization: `Bearer ${token}` } } } };
  await writeFile(path.join(work, 'opendiscord-mcp.json'), JSON.stringify(mcp, null, 2), { encoding: 'utf8', mode: 0o600 });

  let run = await runClaude(job, job.resume);
  // A conversa anterior pode não existir nesta máquina/pasta: começa uma nova.
  if (job.resume && !run.result && !run.canceled && !run.timedOut && /no conversation found|not found|session/i.test(run.stderr)) {
    await post(`/jobs/${job.id}/events`, { events: [{ type: 'log', text: 'A conversa anterior não existe nesta pasta; comecei uma nova.' }] }).catch(() => undefined);
    run = await runClaude(job, null);
  }
  if (run.canceled) {
    // Ctrl+C no script: o pedido não fica "rodando" no painel até cair por falta de sinal.
    if (stopping) await post(`/jobs/${job.id}/finish`, { ok: false, error: 'O script foi encerrado na máquina.' }).catch(() => undefined);
    return;
  }
  const ok = !run.spawnError && run.code === 0 && !!run.result && !run.result.is_error;
  let error = null;
  if (!ok) {
    if (run.spawnError) error = `Não consegui abrir o Claude Code (${run.spawnError.code ?? run.spawnError.message}). Instale e faça login, ou use --claude <caminho>.`;
    else if (run.timedOut) error = `O pedido passou de ${Math.round(limitMs / 60_000)} minutos e foi interrompido.`;
    else if (run.result?.is_error) error = String(run.result.result ?? run.result.subtype ?? 'O Claude terminou com erro.');
    else error = run.stderr.trim().split(/\r?\n/).slice(-6).join('\n') || `O Claude Code saiu com o código ${run.code}.`;
  }
  await post(`/jobs/${job.id}/finish`, { ok, error, sessionId: run.sessionId });
  log(ok ? 'Pedido concluído.' : `Pedido terminou com erro: ${short(error, 200)}`);
}

// --- Laço principal ---------------------------------------------------------------------

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (stopping) process.exit(1);
    stopping = true;
    log('Encerrando…');
    stopCurrent?.();
    setTimeout(() => process.exit(0), 3000).unref();
  });
}

await mkdir(work, { recursive: true });
log(`OpenDiscord + Claude Code ${VERSION}. Servidor: ${base}. Pasta: ${work}`);
let announced = false;
let backoff = 1000;
while (!stopping) {
  let res;
  try {
    res = await fetch(`${base}/api/claude-link/next?wait=25`, { headers, signal: AbortSignal.timeout(45_000) });
  } catch (err) {
    log(`Sem conexão com o servidor (${err.cause?.code ?? err.name}). Tentando de novo em ${backoff / 1000}s.`);
    await sleep(backoff);
    backoff = Math.min(backoff * 2, 30_000);
    continue;
  }
  if (res.status === 401) {
    console.error(`[${time()}] Token recusado: foi revogado no painel ou a conta não é mais superadmin. Gere outro.`);
    process.exit(2);
  }
  if (!res.ok && res.status !== 204) {
    log(`O servidor respondeu ${res.status}. Tentando de novo em ${backoff / 1000}s.`);
    await sleep(backoff);
    backoff = Math.min(backoff * 2, 30_000);
    continue;
  }
  backoff = 1000;
  if (!announced) {
    announced = true;
    log('Conectado. Esperando pedidos do painel (Ctrl+C para sair).');
  }
  if (res.status === 204) continue;
  const { job, skill } = await res.json();
  try {
    await runJob(job, skill);
  } catch (err) {
    if (err.fatal) {
      console.error(`[${time()}] Token recusado durante o pedido. Gere outro no painel.`);
      process.exit(2);
    }
    log(`Falha no pedido: ${err.message ?? err}`);
    await post(`/jobs/${job.id}/finish`, { ok: false, error: `Falha no script: ${err.message ?? err}` }).catch(() => undefined);
  }
}
