// Claude Code de mentira para tests/api-claude.mjs. O script do conector roda este arquivo no lugar
// do `claude` (CLAUDE_BIN). Ele lê o pedido no stdin, confere os argumentos que o script passou, usa o
// conector MCP de verdade (cria um tema) e responde no formato stream-json do Claude Code.
// "DEMORE" no pedido: fica esperando (para testar o cancelamento). "FALHE": sai com erro.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const prompt = readFileSync(0, 'utf8');
const session = arg('--resume') ?? `fake-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const say = (text) => out({ type: 'assistant', session_id: session, message: { content: [{ type: 'text', text }] } });

out({ type: 'system', subtype: 'init', session_id: session, tools: [] });

if (prompt.includes('FALHE')) {
  process.stderr.write('falha simulada do Claude falso\n');
  process.exit(3);
}
if (prompt.includes('DEMORE')) {
  say('vou demorar');
  setTimeout(() => process.exit(0), 120_000);
} else {
  const cfg = JSON.parse(readFileSync(arg('--mcp-config'), 'utf8')).mcpServers.opendiscord;
  let id = 0;
  const rpc = (method, params) =>
    fetch(cfg.url, {
      method: 'POST',
      headers: { ...cfg.headers, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
    }).then((r) => r.json());

  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-falso', version: '0' } });
  const tools = (await rpc('tools/list', {})).result.tools.map((t) => t.name);
  const name = /TEMA:(\S+)/.exec(prompt)?.[1] ?? 'Tema falso';
  const input = { tipo: 'theme', nome: name, cor1: '#112233', cor2: '#445566' };
  out({ type: 'assistant', session_id: session, message: { content: [{ type: 'tool_use', id: 't1', name: 'mcp__opendiscord__criar_item', input }] } });
  const created = await rpc('tools/call', { name: 'criar_item', arguments: input });

  const skillFile = path.join(process.cwd(), '.claude', 'skills', 'opendiscord-admin', 'SKILL.md');
  const info = {
    resume: arg('--resume'),
    allowed: arg('--allowedTools'),
    strict: args.includes('--strict-mcp-config'),
    print: args.includes('-p') && arg('--output-format') === 'stream-json',
    skill: existsSync(skillFile) ? readFileSync(skillFile, 'utf8').split('\n').find((l) => l.startsWith('# ')) : null,
    tools: tools.length,
    created: !created.result?.isError,
    env: process.env.OPENDISCORD_TOKEN?.startsWith('odc_') ?? false,
    attachment: /id [0-9a-f]{32}/.test(prompt),
  };
  say(`FAKE ${JSON.stringify(info)}`);
  out({ type: 'result', subtype: 'success', is_error: false, result: 'Pronto: tema criado.', session_id: session, total_cost_usd: 0.01, num_turns: 2 });
}
