// Conector do Claude local do superadmin: token (só superadmin, revogável, de cada um), conector MCP
// com as ferramentas de insígnias, itens, fontes e Turbo, níveis dos itens (normal, turbo, superadmin),
// SVG desenhado, e os pedidos do painel passando pelo script de verdade
// (server/claude/opendiscord-claude.mjs) com um Claude falso (tests/fake-claude.mjs).
// Rode contra um banco e um app isolados, nunca um banco de produção. O app de teste precisa de
// ICONIFY_API=http://127.0.0.1:3399 (o catálogo de ícones falso que este teste sobe):
// DATABASE_URL=postgres://.../opendiscord_claude_test CLAUDE_BASE_URL=http://127.0.0.1:3312 node tests/api-claude.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { io } from 'socket.io-client';

const database = process.env.DATABASE_URL;
assert.ok(database && new URL(database).pathname.endsWith('_test'), 'Use a database whose name ends with _test.');
const base = process.env.CLAUDE_BASE_URL ?? 'http://127.0.0.1:3312';
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(base).hostname), 'Rode só contra um servidor local.');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(root, 'server', 'claude', 'opendiscord-claude.mjs');
const FAKE = path.join(root, 'tests', 'fake-claude.mjs');
const pool = new pg.Pool({ connectionString: database });
let checks = 0;

const WOFF2 = Buffer.concat([Buffer.from('wOF2'), Buffer.alloc(60, 1)]);
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
/** WAV PCM 16 bits mono com `seconds` de silêncio (o som de entrada do Turbo, como o app recorta). */
function wav(seconds, rate = 24000) {
  const n = Math.round(seconds * rate);
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0, 'latin1');
  b.writeUInt32LE(36 + n * 2, 4);
  b.write('WAVEfmt ', 8, 'latin1');
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); // PCM
  b.writeUInt16LE(1, 22); // mono
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36, 'latin1');
  b.writeUInt32LE(n * 2, 40);
  return b;
}

async function request(path, { token, body, method = 'GET', status = 200, file, name } = {}) {
  const headers = { ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  let payload;
  if (file) {
    headers['Content-Type'] = 'application/octet-stream';
    headers['X-Filename'] = encodeURIComponent(name ?? 'arquivo');
    payload = file;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${base}/api${path}`, { method, headers, body: payload });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  assert.equal(res.status, status, `${method} ${path}: ${text.slice(0, 300)}`);
  checks++;
  return data;
}
const equal = (a, b, msg) => {
  assert.deepEqual(a, b, msg);
  checks++;
};
const ok = (v, msg) => {
  assert.ok(v, msg);
  checks++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let rpcId = 0;
async function rpc(token, method, params, { status = 200, notification = false } = {}) {
  const body = { jsonrpc: '2.0', method, ...(params ? { params } : {}), ...(notification ? {} : { id: ++rpcId }) };
  return request('/mcp', { method: 'POST', token, body, status });
}
/** Chama uma ferramenta: devolve o JSON do resultado (ou o texto do erro com `error: true`). */
async function call(token, name, args, { error = false } = {}) {
  const r = await rpc(token, 'tools/call', { name, arguments: args });
  ok(r.result, `${name}: ${JSON.stringify(r)}`);
  equal(!!r.result.isError, error, `${name} ${error ? 'deveria falhar' : 'falhou'}: ${r.result.content?.[0]?.text}`);
  const text = r.result.content[0].text;
  return error ? text : JSON.parse(text);
}

function connect(token) {
  const socket = io(base, { auth: { token }, transports: ['websocket'], reconnection: false });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Socket connection timeout')), 5000);
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once('connect_error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}
function nextEvent(socket, name, filter = () => true, ms = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Missing ${name} event`)), ms);
    const on = (payload) => {
      if (!filter(payload)) return;
      clearTimeout(timer);
      socket.off(name, on);
      resolve(payload);
    };
    socket.on(name, on);
  });
}

// Catálogo de ícones falso no lugar do Iconify (o servidor de teste roda com ICONIFY_API apontando para cá).
const ICONIFY_PORT = Number(process.env.ICONIFY_TEST_PORT ?? 3399);
const iconifyHits = [];
const ICON_SVG = {
  'game-icons/dragon-head': '<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 512 512"><path fill="currentColor" d="M10 10h492v492H10z"/></svg>',
  'tabler/sword': '<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="2" d="M4 20L20 4"/></svg>',
  'game-icons/evil-script': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><script>alert(1)</script></svg>',
};
// As prévias do painel vêm em lote (/<coleção>.json?icons=a,b), como no Iconify; "dragon" no tabler é apelido de "sword".
const ICON_JSON = {
  'game-icons': {
    width: 512,
    height: 512,
    icons: { 'dragon-head': { body: '<path fill="currentColor" d="M10 10h492v492H10z"/>' }, 'evil-script': { body: '<script>alert(1)</script>' } },
  },
  tabler: { width: 24, height: 24, icons: { sword: { body: '<path fill="none" stroke="currentColor" d="M4 20L20 4"/>' } }, aliases: { dragon: { parent: 'sword' } } },
};
const SEARCH = {
  dragon: ['game-icons:dragon-head', 'tabler:dragon', 'fora:dragon', 'mal formado'],
  evil: ['game-icons:evil-script', 'game-icons:dragon-head'],
};
const iconify = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://catalogo');
  iconifyHits.push(url.pathname + url.search);
  const send = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (url.pathname === '/search') {
    const icons = SEARCH[url.searchParams.get('query')] ?? [];
    return send(200, { icons, total: icons.length });
  }
  const json = /^\/([a-z0-9-]+)\.json$/.exec(url.pathname);
  if (json) {
    const data = ICON_JSON[json[1]];
    if (!data) return send(404, 404);
    const names = (url.searchParams.get('icons') ?? '').split(',');
    const icons = Object.fromEntries(names.filter((n) => data.icons[n]).map((n) => [n, data.icons[n]]));
    const aliases = Object.fromEntries(names.filter((n) => data.aliases?.[n]).map((n) => [n, data.aliases[n]]));
    for (const a of Object.values(aliases)) icons[a.parent] = data.icons[a.parent];
    return send(200, { prefix: json[1], width: data.width, height: data.height, icons, aliases });
  }
  const svg = ICON_SVG[url.pathname.slice(1).replace(/\.svg$/, '')];
  res.writeHead(svg ? 200 : 404, { 'Content-Type': svg ? 'image/svg+xml' : 'text/plain' });
  res.end(svg ?? '404');
});
await new Promise((resolve) => iconify.listen(ICONIFY_PORT, '127.0.0.1', resolve));

const sockets = [];
let bridge = null;
let bridgeLog = '';
const work = mkdtempSync(path.join(tmpdir(), 'opendiscord-claude-test-'));

function startBridge(token) {
  bridgeLog = '';
  const child = spawn(process.execPath, [SCRIPT, '--url', base, '--pasta', work], {
    env: { ...process.env, OPENDISCORD_TOKEN: token, CLAUDE_BIN: FAKE },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => (bridgeLog += d));
  child.stderr.on('data', (d) => (bridgeLog += d));
  child.exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
  return child;
}
async function waitFor(fn, ms, what) {
  const until = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > until) throw new Error(`Tempo esgotado: ${what}`);
    await sleep(250);
  }
}
const jobOf = async (token, id) => (await request('/admin/claude', { token })).jobs.find((j) => j.id === id);
const finished = (token, id, ms = 20_000) =>
  waitFor(async () => {
    const j = await jobOf(token, id);
    return j && !['pending', 'running'].includes(j.status) ? j : null;
  }, ms, `pedido ${id} terminar`);
const fakeInfo = (job) => {
  const t = job.output.find((e) => e.type === 'text' && e.text.startsWith('FAKE '));
  assert.ok(t, `saída sem o FAKE: ${JSON.stringify(job.output)}`);
  return JSON.parse(t.text.slice(5));
};

try {
  const suffix = randomUUID().slice(0, 8);
  const reg = (who) => request('/auth/register', { method: 'POST', status: 201, body: { username: `cl_${who}_${suffix}`, password: 'test-password-123' } });
  const adm = await reg('adm');
  const adm2 = await reg('adm2');
  const ana = await reg('ana');
  // Perfil só aparece para quem divide um servidor.
  const S = await request('/servers', { method: 'POST', token: ana.token, status: 201, body: { name: `Claude ${suffix}` } });
  await pool.query('INSERT INTO members (server_id, user_id, joined_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [S.id, adm.user.id, Date.now()]);

  // --- Só superadmin ---------------------------------------------------------------
  await request('/admin/claude', { token: ana.token, status: 403 });
  await request('/admin/claude/tokens', { method: 'POST', token: ana.token, status: 403, body: { name: 'x' } });
  await request('/admin/claude/script', { token: ana.token, status: 403 });
  await pool.query('UPDATE users SET is_superadmin = TRUE WHERE id = ANY($1)', [[adm.user.id, adm2.user.id]]);
  // A lista de superadmins é relida a cada minuto.
  await waitFor(async () => (await fetch(`${base}/api/admin/claude`, { headers: { Authorization: `Bearer ${adm.token}` } })).status === 200, 75_000, 'virar superadmin');
  checks++;
  await request('/admin/claude', { token: adm2.token });

  // --- Token --------------------------------------------------------------------------
  await request('/admin/claude/tokens', { method: 'POST', token: adm.token, status: 400, body: { name: '  ' } });
  const created = await request('/admin/claude/tokens', { method: 'POST', token: adm.token, status: 201, body: { name: 'Notebook' } });
  const token = created.token;
  ok(/^odc_[\w-]{40,}$/.test(token), 'formato do token');
  equal(created.info.last4, token.slice(-4));
  const listed = await request('/admin/claude/tokens', { token: adm.token });
  equal(listed.length, 1);
  ok(!JSON.stringify(listed).includes(token), 'a lista não traz o token');
  const { rows: stored } = await pool.query('SELECT token_hash FROM claude_tokens WHERE id = $1', [created.info.id]);
  ok(stored[0].token_hash !== token && !stored[0].token_hash.includes(token.slice(4, 20)), 'o banco guarda só o hash');

  // --- MCP: autenticação e protocolo ----------------------------------------------------
  await rpc(undefined, 'ping', {}, { status: 401 });
  await rpc('odc_' + 'x'.repeat(43), 'ping', {}, { status: 401 });
  await rpc(adm.token, 'ping', {}, { status: 401 }); // o login do app não vale aqui
  const init = await rpc(token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'teste', version: '1' } });
  equal(init.result.protocolVersion, '2025-06-18');
  equal(init.result.serverInfo.name, 'opendiscord');
  ok(init.result.capabilities.tools, 'anuncia ferramentas');
  equal((await rpc(token, 'initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion, '2025-11-25');
  await rpc(token, 'notifications/initialized', undefined, { status: 202, notification: true });
  const tools = (await rpc(token, 'tools/list', {})).result.tools;
  equal(
    tools.map((t) => t.name).sort(),
    [
      'alterar_insignia',
      'alterar_item',
      'buscar_icone',
      'criar_insignia',
      'criar_item',
      'dar_insignia',
      'dar_turbo',
      'excluir_insignia',
      'excluir_item',
      'listar_anexos',
      'listar_insignias',
      'listar_itens',
      'listar_turbo',
      'subir_fonte',
      'tirar_insignia',
      'tirar_turbo',
    ],
  );
  ok(tools.find((t) => t.name === 'criar_item').inputSchema.properties.nivel.enum.includes('turbo'), 'nível no esquema');
  // O conector é de cada superadmin: o token de um não aparece para o outro.
  equal(await request('/admin/claude/tokens', { token: adm2.token }), []);
  ok(tools.every((t) => t.inputSchema?.type === 'object' && t.description), 'cada ferramenta tem descrição e esquema');
  ok(tools.find((t) => t.name === 'criar_insignia').inputSchema.properties.simbolo.enum.includes('trophy'), 'símbolos no esquema');
  equal((await rpc(token, 'metodo/inexistente', {})).error.code, -32601);
  equal((await rpc(token, 'tools/call', { name: 'nada', arguments: {} })).error.code, -32602);
  const batch = await request('/mcp', { method: 'POST', token, body: [{ jsonrpc: '2.0', id: 'a', method: 'ping' }, { jsonrpc: '2.0', id: 'b', method: 'ping' }] });
  equal(batch.map((r) => r.id), ['a', 'b']);
  await request('/mcp', { token, status: 405 });
  const prompt = (await rpc(token, 'prompts/get', { name: 'opendiscord', arguments: { pedido: 'um tema' } })).result;
  ok(prompt.messages[0].content.text.includes('## Pedido') && !prompt.messages[0].content.text.startsWith('---'), 'prompt com a skill');

  // --- Anexos ---------------------------------------------------------------------------
  const font = await request('/admin/claude/files', { method: 'POST', token: adm.token, status: 201, file: WOFF2, name: 'Fonte Teste.woff2' });
  equal(font.mime, 'font/woff2');
  equal(font.name, 'Fonte Teste.woff2');
  const png = await request('/admin/claude/files', { method: 'POST', token: adm.token, status: 201, file: PNG, name: 'moldura.png' });
  equal(png.mime, 'image/png');
  await request('/admin/claude/files', { method: 'POST', token: adm.token, status: 400, file: Buffer.from('só texto'), name: 'x.txt' });
  await request('/admin/claude/files', { method: 'POST', token: ana.token, status: 403, file: PNG, name: 'x.png' });
  const anexos = await call(token, 'listar_anexos', {});
  ok(anexos.some((f) => f.id === font.id) && anexos.some((f) => f.id === png.id), 'listar_anexos');

  // --- Itens de personalização ---------------------------------------------------------
  const theme = (await call(token, 'criar_item', { tipo: 'theme', nome: `Natal ${suffix}`, cor1: '#B91C1C', cor2: '#166534' })).criado;
  equal(theme.data, { primary: '#b91c1c', accent: '#166534' });
  ok((await call(token, 'criar_item', { tipo: 'gradient', nome: 'Sem cor', cor1: '#ffffff' }, { error: true })).includes('cor2'), 'degradê sem cor2');
  await call(token, 'criar_item', { tipo: 'theme', nome: 'x'.repeat(41), cor1: '#000000', cor2: '#ffffff' }, { error: true });
  await call(token, 'criar_item', { tipo: 'theme', nome: 'Cor ruim', cor1: 'vermelho', cor2: '#ffffff' }, { error: true });
  const deco = (await call(token, 'criar_item', { tipo: 'decoration', nome: `Moldura ${suffix}`, anexo: png.id })).criado;
  ok(deco.url?.startsWith('/api/media/'), 'decoração com arquivo');
  await call(token, 'criar_item', { tipo: 'effect', nome: 'Sem arquivo' }, { error: true });
  ok((await call(token, 'criar_item', { tipo: 'effect', nome: 'Fonte no efeito', anexo: font.id }, { error: true })).includes('Imagem'), 'efeito recusa fonte');
  const typeface = (await call(token, 'subir_fonte', { nome: `Fonte ${suffix}`, anexo: font.id })).criada;
  equal(typeface.kind, 'font');
  ok(typeface.url, 'fonte com arquivo');
  ok((await call(token, 'subir_fonte', { nome: 'Imagem', anexo: png.id }, { error: true })).includes('não é uma fonte'), 'fonte recusa imagem');
  await call(token, 'subir_fonte', { nome: 'As duas', anexo: font.id, google: 'Pacifico' }, { error: true });
  await call(token, 'subir_fonte', { nome: 'Nome ruim', google: '../etc' }, { error: true });
  await call(token, 'criar_item', { tipo: 'decoration', nome: 'Anexo de outro', anexo: '0'.repeat(32) }, { error: true });
  // Nada sobrou dos que falharam.
  const { rows: leftovers } = await pool.query("SELECT label FROM profile_items WHERE label IN ('Fonte no efeito', 'Imagem', 'Sem arquivo')");
  equal(leftovers, []);
  let publicItems = await request('/profile-items', { token: ana.token });
  let anaStyle;
  let anaProfile;
  ok([theme.id, deco.id, typeface.id].every((id) => publicItems.some((i) => i.id === id)), 'itens no editor de todo mundo');
  const changed = (await call(token, 'alterar_item', { id: theme.id, cor1: '#000000', nome: `Natal escuro ${suffix}` })).alterado;
  equal(changed.data, { primary: '#000000', accent: '#166534' });
  equal(changed.label, `Natal escuro ${suffix}`);
  await call(token, 'alterar_item', { id: theme.id, ativo: false });
  publicItems = await request('/profile-items', { token: ana.token });
  ok(!publicItems.some((i) => i.id === theme.id), 'item escondido sai do editor');
  await call(token, 'alterar_item', { id: deco.id, cor1: '#000000' }, { error: true });
  equal((await call(token, 'listar_itens', { tipo: 'theme' })).find((i) => i.id === theme.id).ativo, false);
  await call(token, 'excluir_item', { id: deco.id });
  await call(token, 'excluir_item', { id: deco.id }, { error: true });
  const { rows: decoMedia } = await pool.query('SELECT 1 FROM media WHERE id = $1', [deco.url.split('/').pop()]);
  equal(decoMedia.length, 0, 'arquivo do item excluído sai do banco');

  // --- Níveis (normal, turbo, superadmin), Turbo e SVG -------------------------------------
  const RING =
    '<svg viewBox="0 0 140 140"><style>@keyframes g{to{transform:rotate(1turn)}}circle{transform-origin:70px 70px;animation:g 6s linear infinite}</style>' +
    '<circle cx="70" cy="70" r="56" fill="none" stroke="#f5b83d" stroke-width="6" stroke-dasharray="20 10"/></svg>';
  const ring = (await call(token, 'criar_item', { tipo: 'decoration', nome: `Anel ${suffix}`, nivel: 'turbo', svg: RING })).criado;
  equal(ring.tier, 'turbo');
  const svgRes = await fetch(`${base}${ring.url}`);
  equal(svgRes.headers.get('content-type'), 'image/svg+xml');
  const csp = svgRes.headers.get('content-security-policy');
  ok(csp.includes("style-src 'unsafe-inline'") && csp.includes('sandbox') && !csp.includes('script'), `CSP do SVG: ${csp}`);
  ok((await svgRes.text()).startsWith('<svg xmlns="http://www.w3.org/2000/svg"'), 'xmlns acrescentado');
  for (const bad of [
    '<svg><script>alert(1)</script></svg>',
    '<svg onload="x()"></svg>',
    '<svg><image href="https://x.test/a.png"/></svg>',
    '<svg><rect fill="url(https://x.test/a)"/></svg>',
    '<svg><foreignObject></foreignObject></svg>',
    '<svg><style>@import url(x.css);</style></svg>',
    '<!DOCTYPE svg><svg></svg>',
    'não é svg',
  ]) {
    await call(token, 'criar_item', { tipo: 'effect', nome: `Ruim ${suffix}`, svg: bad }, { error: true });
  }
  await call(token, 'criar_item', { tipo: 'theme', nome: 'SVG no tema', cor1: '#000000', cor2: '#ffffff', svg: RING }, { error: true });
  await call(token, 'criar_item', { tipo: 'effect', nome: 'Os dois', svg: RING, anexo: png.id }, { error: true });
  equal((await pool.query('SELECT 1 FROM profile_items WHERE label = $1', [`Ruim ${suffix}`])).rows.length, 0, 'SVG recusado não deixa item');
  // Acima dos 100 KB do JSON comum: o conector aceita SVG de até 512 KB.
  const bigSvg = `<svg viewBox="0 0 340 480" preserveAspectRatio="xMidYMid slice">${'<circle cx="10" cy="10" r="2" fill="#fff" opacity="0.5"/>'.repeat(2800)}</svg>`;
  ok(bigSvg.length > 140_000, 'SVG grande');
  const snow = (await call(token, 'criar_item', { tipo: 'effect', nome: `Neve ${suffix}`, nivel: 'turbo', svg: bigSvg })).criado;
  ok(snow.url, 'efeito SVG grande');
  const svgFile = await request('/admin/claude/files', { method: 'POST', token: adm.token, status: 201, file: Buffer.from(RING), name: 'anel.svg' });
  equal(svgFile.mime, 'image/svg+xml');
  const fromFile = (await call(token, 'alterar_item', { id: snow.id, anexo: svgFile.id })).alterado;
  ok(fromFile.url && fromFile.url !== snow.url, 'SVG anexado troca o arquivo');
  const staffFont = (await call(token, 'subir_fonte', { nome: `Fonte Equipe ${suffix}`, anexo: font.id, nivel: 'superadmin' })).criada;
  equal(staffFont.tier, 'superadmin');
  equal((await call(token, 'listar_itens', { tipo: 'decoration' })).find((i) => i.id === ring.id).nivel, 'turbo');
  equal(typeface.tier, 'normal', 'nível padrão');

  publicItems = await request('/profile-items', { token: ana.token });
  equal(publicItems.find((i) => i.id === ring.id)?.tier, 'turbo', 'o Turbo aparece (bloqueado) para todo mundo');
  ok(!publicItems.some((i) => i.id === staffFont.id), 'o de superadmin não aparece para os outros');
  ok((await request('/profile-items', { token: adm.token })).some((i) => i.id === staffFont.id), 'o superadmin vê');

  equal(await request('/turbo/me', { token: ana.token }), { active: false, superadmin: false, since: null, until: null, grantedBy: null, note: null, sound: null });
  ok((await request('/me/profile-style', { method: 'PUT', token: ana.token, status: 403, body: { decoration: `c:${ring.id}` } })).error.includes('Turbo'), 'sem Turbo não aplica');
  await request('/me/profile-style', { method: 'PUT', token: ana.token, status: 403, body: { nameFont: `c:${staffFont.id}` } });
  await request('/admin/turbo', { token: ana.token, status: 403 });
  await request('/admin/turbo', { method: 'POST', token: ana.token, status: 403, body: { username: ana.user.username } });
  await request(`/admin/turbo/${ana.user.id}`, { method: 'DELETE', token: ana.token, status: 403 });
  ok((await request('/turbo/sound', { method: 'PUT', token: ana.token, status: 403, file: wav(1) })).error.includes('Turbo'), 'som de entrada é do Turbo');
  // Os itens Turbo que vêm no app (efeitos, decorações, fontes) e o GIF no banner também travam.
  for (const body of [{ effect: 'confete' }, { decoration: 'prisma' }, { nameFont: 'caligrafia' }]) {
    ok((await request('/me/profile-style', { method: 'PUT', token: ana.token, status: 403, body })).error.includes('Turbo'), `sem Turbo: ${JSON.stringify(body)}`);
  }
  await request('/me/profile-style', { method: 'PUT', token: ana.token, body: { effect: 'neve', decoration: 'neon', nameFont: 'caneta' } });
  ok((await request('/me/banner', { method: 'PUT', token: ana.token, status: 403, file: GIF })).error.includes('Turbo'), 'GIF no banner é do Turbo');
  ok((await request('/me/banner', { method: 'PUT', token: ana.token, file: PNG })).bannerUrl, 'banner parado continua liberado');
  let anaCard = await request(`/users/${ana.user.id}/profile`, { token: adm.token });
  equal(anaCard.turbo, false);
  ok(!anaCard.badges.some((b) => b.id === 'turbo'), 'sem Turbo, sem selo');

  const turboSocket = await connect(ana.token);
  sockets.push(turboSocket);
  const gotTurbo = nextEvent(turboSocket, 'turbo:changed', (p) => p.active);
  const gotTurboBadge = nextEvent(turboSocket, 'badge:unlocked', (p) => p.badge === 'turbo');
  equal((await request('/admin/turbo', { method: 'POST', token: adm.token, status: 201, body: { username: `@${ana.user.username}`, note: 'Teste' } })).isNew, true);
  equal((await gotTurbo).note, 'Teste');
  equal((await gotTurboBadge).tier, 1, 'avisa o selo Turbo como insígnia nova');
  equal((await request('/admin/turbo', { token: adm.token })).find((m) => m.userId === ana.user.id).expiresAt, null, 'sem dias: sem prazo');
  // Dar de novo troca o recado e o prazo (dias contados de hoje).
  for (const days of [0, 3651, 1.5]) await request('/admin/turbo', { method: 'POST', token: adm.token, status: 400, body: { username: ana.user.username, days } });
  const grantedAt30 = Date.now();
  equal((await request('/admin/turbo', { method: 'POST', token: adm.token, body: { username: ana.user.username, note: 'Outro recado', days: 30 } })).isNew, false);
  await request('/admin/turbo', { method: 'POST', token: adm.token, status: 404, body: { username: 'ninguem_mesmo' } });
  const member = (await request('/admin/turbo', { token: adm.token })).find((m) => m.userId === ana.user.id);
  equal(member.note, 'Outro recado');
  ok(member.grantedBy && member.grantedAt, 'quem deu e quando');
  ok(Math.abs(member.expiresAt - (grantedAt30 + 30 * 86_400_000)) < 60_000, `prazo de 30 dias: ${member.expiresAt}`);
  const anaTurbo = await request('/turbo/me', { token: ana.token });
  equal([anaTurbo.active, anaTurbo.until], [true, member.expiresAt], 'ela vê até quando vale');

  // Som de entrada na chamada: WAV de até 2 s (medido pelo cabeçalho); trocar apaga o anterior.
  equal((await request('/turbo/me', { token: ana.token })).sound, null, 'sem som próprio: o espirro padrão');
  ok((await request('/turbo/sound', { method: 'PUT', token: ana.token, status: 400, file: wav(2.5) })).error.includes('2 segundos'), 'mais de 2 s não');
  ok((await request('/turbo/sound', { method: 'PUT', token: ana.token, status: 400, file: GIF })).error.includes('WAV'), 'só WAV');
  await request('/turbo/sound', { method: 'PUT', token: ana.token, status: 400, file: wav(0.05) });
  const gotSoundEvent = nextEvent(turboSocket, 'turbo:changed', (p) => !!p.sound);
  const firstSound = (await request('/turbo/sound', { method: 'PUT', token: ana.token, file: wav(1) })).sound;
  ok(firstSound?.startsWith('/api/media/'), 'som guardado');
  equal((await gotSoundEvent).sound, firstSound, 'avisa as outras abas');
  const soundRes = await fetch(base + firstSound);
  equal([soundRes.status, soundRes.headers.get('content-type')], [200, 'audio/wav']);
  const anaSound = (await request('/turbo/sound', { method: 'PUT', token: ana.token, file: wav(2, 48000) })).sound;
  ok(anaSound && anaSound !== firstSound, '2 s em 48 kHz cabe');
  equal((await fetch(base + firstSound)).status, 404, 'o som anterior é apagado');
  equal((await request('/turbo/me', { token: ana.token })).sound, anaSound);

  // Quem tem Turbo entra na chamada: a sala toda (ela também) recebe voice:turbo-join antes da entrada.
  const voiceChannel = (await request(`/servers/${S.id}`, { token: ana.token })).channels.find((c) => c.type === 'voice');
  const joinVoice = (socket) => new Promise((resolve) => socket.emit('voice:join', { channelId: voiceChannel.id }, resolve));
  const admVoice = await connect(adm.token);
  sockets.push(admVoice);
  ok((await joinVoice(admVoice)).ok, 'superadmin entrou na chamada');
  const heard = [];
  admVoice.on('voice:turbo-join', (p) => heard.push(['espirro', p.userId, p.sound]));
  admVoice.on('voice:peer-joined', (p) => heard.push(['entrou', p.userId]));
  const ownTurbo = [];
  turboSocket.on('voice:turbo-join', (p) => ownTurbo.push(p));
  ok((await joinVoice(turboSocket)).ok, 'ela entrou na chamada');
  equal(ownTurbo, [{ socketId: turboSocket.id, userId: ana.user.id, sound: anaSound }], 'ela recebe o próprio espirro antes da resposta');
  await waitFor(() => heard.length >= 2, 5000, 'aviso na sala');
  equal(heard, [['espirro', ana.user.id, anaSound], ['entrou', ana.user.id]], 'na sala, o aviso chega antes da entrada');
  // Sai e entra de novo logo: só a entrada (o espirro é uma vez a cada 15 s).
  let left = nextEvent(admVoice, 'voice:peer-left');
  turboSocket.emit('voice:leave');
  await left;
  heard.length = 0;
  ok((await joinVoice(turboSocket)).ok);
  await waitFor(() => heard.length >= 1, 5000, 'entrada de novo');
  await sleep(200);
  equal(heard, [['entrou', ana.user.id]], 'sem espirro de novo em seguida');
  // Quem não tem Turbo (nem o superadmin) entra sem espirro.
  left = nextEvent(turboSocket, 'voice:peer-left');
  admVoice.emit('voice:leave');
  await left;
  const admBack = nextEvent(turboSocket, 'voice:peer-joined');
  ok((await joinVoice(admVoice)).ok);
  equal((await admBack).userId, adm.user.id);
  await sleep(200);
  equal(ownTurbo.length, 1, 'sem Turbo, sem espirro');
  // Live: quem transmite ouve quando alguém começa a assistir (um aviso por pessoa a cada 10 s).
  const pings = [];
  admVoice.on('voice:viewer-joined', (p) => pings.push(p));
  const anaPings = [];
  turboSocket.on('voice:viewer-joined', (p) => anaPings.push(p));
  turboSocket.emit('voice:watch', { watching: [admVoice.id] });
  await sleep(300);
  equal(pings, [], 'sem transmissão, sem aviso');
  admVoice.emit('voice:update', { screen: true });
  await sleep(300);
  turboSocket.emit('voice:watch', { watching: [admVoice.id] });
  await waitFor(() => pings.length >= 1, 5000, 'aviso de quem assiste');
  equal(pings, [{ socketId: turboSocket.id, userId: ana.user.id }], 'quem transmite sabe quem entrou na live');
  turboSocket.emit('voice:watch', { watching: [] });
  await sleep(150);
  turboSocket.emit('voice:watch', { watching: [admVoice.id] });
  await sleep(400);
  equal(pings.length, 1, 'fechar e abrir de novo logo não avisa outra vez');
  equal(anaPings, [], 'só quem transmite ouve');
  admVoice.emit('voice:leave');
  turboSocket.emit('voice:leave');
  // Com Turbo: selo e borda no cartão, insígnia Turbo primeiro, itens Turbo do app e GIF no banner.
  anaCard = await request(`/users/${ana.user.id}/profile`, { token: adm.token });
  equal(anaCard.turbo, true);
  equal(anaCard.badges[0]?.id, 'turbo', 'a insígnia Turbo vem primeiro');
  equal(anaCard.badges[0].grantedAt, member.grantedAt);
  await request('/me/profile-style', { method: 'PUT', token: ana.token, body: { effect: 'confete', decoration: 'prisma', nameFont: 'caligrafia' } });
  const gifBanner = (await request('/me/banner', { method: 'PUT', token: ana.token, file: GIF })).bannerUrl;
  ok(gifBanner, 'com Turbo, GIF no banner');
  equal((await request(`/users/${ana.user.id}/profile`, { token: adm.token })).bannerUrl, gifBanner);
  // Esconder a insígnia Turbo: some para os outros, a dona ainda vê (marcada).
  await request('/me/profile-style', { method: 'PUT', token: ana.token, body: { hiddenBadges: ['turbo'] } });
  ok(!(await request(`/users/${ana.user.id}/profile`, { token: adm.token })).badges.some((b) => b.id === 'turbo'), 'selo escondido');
  equal((await request(`/users/${ana.user.id}/profile`, { token: ana.token })).badges.find((b) => b.id === 'turbo')?.hidden, true);
  await request('/me/profile-style', { method: 'PUT', token: ana.token, body: { hiddenBadges: [] } });
  await request('/me/profile-style', { method: 'PUT', token: ana.token, body: { decoration: `c:${ring.id}`, effect: `c:${snow.id}` } });
  anaStyle = (await request(`/users/${ana.user.id}/profile`, { token: adm.token })).style;
  equal([anaStyle.decoration, anaStyle.effect], [`c:${ring.id}`, `c:${snow.id}`]);
  await request('/me/profile-style', { method: 'PUT', token: ana.token, status: 403, body: { nameFont: `c:${staffFont.id}` } });
  equal((await call(token, 'listar_turbo', {})).find((m) => m.usuario === ana.user.username).recado, 'Outro recado');

  // Tirar o Turbo: o que era Turbo sai do perfil dela.
  const lostTurbo = nextEvent(turboSocket, 'turbo:changed', (p) => !p.active);
  equal((await call(token, 'tirar_turbo', { usuario: ana.user.username })).sem_turbo, ana.user.username);
  await lostTurbo;
  // O som de entrada fica guardado sem Turbo (não toca); voltar ao espirro vale sempre.
  equal((await request('/turbo/me', { token: ana.token })).sound, anaSound, 'sem Turbo, o som fica guardado');
  await request('/turbo/sound', { method: 'PUT', token: ana.token, status: 403, file: wav(1) });
  equal((await request('/turbo/sound', { method: 'DELETE', token: ana.token })).sound, null, 'voltou ao espirro');
  equal((await fetch(base + anaSound)).status, 404, 'o som é apagado');
  await call(token, 'tirar_turbo', { usuario: ana.user.username }, { error: true });
  const saved = (await pool.query('SELECT profile_style FROM users WHERE id = $1', [ana.user.id])).rows[0].profile_style;
  equal([saved.decoration, saved.effect, saved.nameFont], [null, null, null], 'itens Turbo saem do perfil salvo');
  // Sem Turbo: sem selo, e o GIF do banner fica guardado mas não aparece (a dona vê o aviso).
  anaCard = await request(`/users/${ana.user.id}/profile`, { token: adm.token });
  equal([anaCard.turbo, anaCard.badges.some((b) => b.id === 'turbo'), anaCard.bannerUrl, anaCard.bannerHidden], [false, false, null, undefined]);
  const ownCard = await request(`/users/${ana.user.id}/profile`, { token: ana.token });
  equal([ownCard.bannerUrl, ownCard.bannerHidden], [null, true]);

  // Dar pelo conector; mudar o nível do item esconde do perfil (sem apagar) e voltar mostra de novo.
  const byClaude = await call(token, 'dar_turbo', { usuario: ana.user.id, recado: 'Pelo Claude', dias: 7 });
  equal(byClaude.novo, true);
  ok(Math.abs(Date.parse(byClaude.ate) - (Date.now() + 7 * 86_400_000)) < 60_000, `dar_turbo por 7 dias: ${byClaude.ate}`);
  ok(Math.abs(Date.parse((await call(token, 'listar_turbo', {})).find((m) => m.usuario === ana.user.username).ate) - Date.parse(byClaude.ate)) < 1000, 'listar mostra até quando');
  equal((await request(`/users/${ana.user.id}/profile`, { token: adm.token })).bannerUrl, gifBanner, 'com Turbo de novo, o GIF volta');
  await request('/me/profile-style', { method: 'PUT', token: ana.token, body: { decoration: `c:${ring.id}` } });
  await call(token, 'alterar_item', { id: ring.id, nivel: 'superadmin' });
  equal((await request(`/users/${ana.user.id}/profile`, { token: adm.token })).style.decoration, null, 'nível subiu: some do perfil');
  await call(token, 'alterar_item', { id: ring.id, nivel: 'turbo' });
  equal((await request(`/users/${ana.user.id}/profile`, { token: adm.token })).style.decoration, `c:${ring.id}`, 'nível voltou: aparece');
  // Um item apagado não zera o resto do estilo.
  await pool.query(`UPDATE users SET profile_style = jsonb_set(profile_style, '{nameFont}', '"c:nao-existe"') WHERE id = $1`, [ana.user.id]);
  anaStyle = (await request(`/users/${ana.user.id}/profile`, { token: adm.token })).style;
  equal([anaStyle.decoration, anaStyle.nameFont], [`c:${ring.id}`, null]);
  // Prazo vencido: o Turbo sai sozinho (o laço de cada minuto confere o banco) e o que era Turbo sai do perfil.
  const expired = nextEvent(turboSocket, 'turbo:changed', (p) => !p.active, 75_000);
  await pool.query('UPDATE turbo_members SET expires_at = $2 WHERE user_id = $1', [ana.user.id, Date.now() - 1000]);
  await expired;
  checks++;
  await request(`/admin/turbo/${ana.user.id}`, { method: 'DELETE', token: adm.token, status: 404 });
  equal((await request(`/users/${ana.user.id}/profile`, { token: adm.token })).style.decoration, null, 'prazo vencido: sai do perfil');
  ok(!(await request('/admin/turbo', { token: adm.token })).some((m) => m.userId === ana.user.id), 'sai da lista');
  // Tirar pelo painel.
  equal((await request('/admin/turbo', { method: 'POST', token: adm.token, status: 201, body: { username: ana.user.username, days: 1 } })).isNew, true);
  await request(`/admin/turbo/${ana.user.id}`, { method: 'DELETE', token: adm.token, status: 204 });
  await request(`/admin/turbo/${ana.user.id}`, { method: 'DELETE', token: adm.token, status: 404 });
  // Superadmin usa todos os níveis sem precisar de Turbo.
  equal((await request('/turbo/me', { token: adm.token })).superadmin, true);
  await request('/me/profile-style', { method: 'PUT', token: adm.token, body: { decoration: `c:${ring.id}`, nameFont: `c:${staffFont.id}` } });
  await request('/me/profile-style', { method: 'PUT', token: adm.token, body: { effect: 'boreal', nameFont: 'letreiro' } });
  ok((await request('/me/banner', { method: 'PUT', token: adm.token, file: GIF })).bannerUrl, 'superadmin põe GIF no banner');
  equal((await request(`/users/${adm.user.id}/profile`, { token: ana.token })).turbo, false, 'superadmin sem Turbo não ganha o selo');

  // --- Insígnias -------------------------------------------------------------------------
  const listedBadges = await call(token, 'listar_insignias', {});
  equal(listedBadges.do_app.length, 9);
  ok(listedBadges.simbolos.includes('trophy'), 'lista de símbolos');
  await call(token, 'criar_insignia', { nome: 'Sem ícone', descricao: 'x', como_ganhar: 'x' }, { error: true });
  await call(token, 'criar_insignia', { nome: 'Símbolo ruim', descricao: 'x', como_ganhar: 'x', simbolo: 'nao-existe' }, { error: true });
  const champ = (
    await call(token, 'criar_insignia', {
      nome: `Campeão ${suffix}`,
      descricao: 'Venceu o torneio de teste.',
      como_ganhar: 'Dada a quem vence um torneio da comunidade.',
      simbolo: 'trophy',
      cor1: '#FFE38A',
      cor2: '#7A2BB8',
    })
  ).criada;
  equal(champ.id, `c_campeao-${suffix}`);
  equal(champ.colors, ['#ffe38a', '#7a2bb8']);
  const twin = (await call(token, 'criar_insignia', { nome: `Campeão ${suffix}`, descricao: 'x', como_ganhar: 'x', simbolo: 'crown' })).criada;
  equal(twin.id, `c_campeao-${suffix}-2`, 'id repetido ganha número');
  const pic = (await call(token, 'criar_insignia', { nome: `Retrato ${suffix}`, descricao: 'Com imagem.', como_ganhar: 'x', anexo: png.id })).criada;
  ok(pic.image?.startsWith('/api/media/'), 'insígnia com imagem');
  let catalog = await request('/badges', { token: ana.token });
  const champDef = catalog.badges.find((b) => b.id === champ.id);
  equal(champDef.icon, { glyph: 'trophy', colors: ['#ffe38a', '#7a2bb8'], image: null, symbol: null, credit: null });
  equal(champDef.grantable, true);
  equal(champDef.kind, 'special');

  // Ícones do catálogo (Iconify falso): busca só nas coleções liberadas, o ícone baixado vira símbolo
  // guardado no banco, o crédito do game-icons vai junto e não sai; SVG desenhado como símbolo ou imagem.
  const GAME_CREDIT = 'Game Icons (game-icons.net), licença CC BY 3.0';
  const found = await call(token, 'buscar_icone', { busca: 'dragon', ver_svg: true });
  ok(iconifyHits.some((h) => h.startsWith('/search?query=dragon') && h.includes('prefixes=game-icons')), 'o app de teste usa o catálogo falso (ICONIFY_API)');
  equal(found.icones.map((i) => i.id), ['game-icons:dragon-head', 'tabler:dragon'], 'só coleções liberadas');
  equal([found.icones[0].credito, found.icones[1].credito, found.icones[1].licenca], [GAME_CREDIT, null, 'MIT']);
  ok(found.icones[0].svg.includes('<path'), 'traz o SVG');
  equal('svg' in found.icones[1], false, 'ícone que não baixou fica sem svg');
  ok(found.colecoes.some((c) => c.id === 'game-icons'), 'lista as coleções');
  equal((await call(token, 'buscar_icone', { busca: 'nada-aqui' })).icones, []);
  await call(token, 'buscar_icone', { busca: 'x' }, { error: true });
  await call(token, 'buscar_icone', { busca: 'dragon', colecao: 'fora' }, { error: true });
  // Catálogo do painel (Admin > Personalização): prévias prontas, um pedido por coleção, só superadmin.
  const noSearch = await request('/admin/icons', { token: adm.token });
  equal([noSearch.icons, noSearch.sets.some((x) => x.id === 'game-icons' && x.credit === GAME_CREDIT)], [[], true]);
  const panel = await request('/admin/icons?q=dragon', { token: adm.token });
  equal(panel.icons.map((i) => i.id), ['game-icons:dragon-head', 'tabler:dragon']);
  ok(panel.icons[0].svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">'), 'prévia com o tamanho da coleção');
  ok(panel.icons[1].svg.includes('M4 20L20 4'), 'apelido usa o desenho do original');
  ok(iconifyHits.some((h) => h.startsWith('/game-icons.json?icons=dragon-head')), 'um pedido por coleção');
  const hitsBefore = iconifyHits.length;
  await request('/admin/icons?q=dragon', { token: adm.token });
  equal(iconifyHits.length, hitsBefore, 'a segunda busca vem do cache');
  equal((await request('/admin/icons?q=evil', { token: adm.token })).icons.map((i) => i.id), ['game-icons:dragon-head'], 'prévia com script fica de fora');
  equal((await request('/admin/icons?q=dragon&set=tabler', { token: adm.token })).icons.map((i) => i.id), ['tabler:dragon']);
  await request('/admin/icons?q=dragon', { token: ana.token, status: 403 });
  await request('/admin/icons?q=dragon&set=fora', { token: adm.token, status: 400 });

  const dragon = (
    await call(token, 'criar_insignia', { nome: `Dragão ${suffix}`, descricao: 'x', como_ganhar: 'x', icone: 'game-icons:dragon-head', cor1: '#ffd27a', cor2: '#7a1f12' })
  ).criada;
  ok(dragon.symbol?.startsWith('/api/media/'), 'símbolo do catálogo');
  equal([dragon.icone, dragon.credit, dragon.image, dragon.glyph], ['game-icons:dragon-head', GAME_CREDIT, null, null]);
  const symbolRes = await fetch(base + dragon.symbol);
  equal(symbolRes.headers.get('content-type'), 'image/svg+xml');
  ok((await symbolRes.text()).includes('M10 10h492'), 'o desenho do catálogo fica guardado');
  for (const bad of [
    { icone: 'fora:dragon' },
    { icone: 'game-icons:nao-tem' },
    { icone: 'game-icons:evil-script' },
    { icone: 'sem-colecao' },
    { simbolo_svg: '<svg><script>x()</script></svg>' },
    { svg: '<svg onload="x()"></svg>' },
    { icone: 'tabler:sword', simbolo_svg: '<svg></svg>' },
    { svg: '<svg></svg>', anexo: png.id },
  ]) {
    await call(token, 'criar_insignia', { nome: 'Ruim', descricao: 'x', como_ganhar: 'x', ...bad }, { error: true });
  }
  const adapted = 'Adaptado de Game Icons (game-icons.net), licença CC BY 3.0';
  const drawn = (
    await call(token, 'criar_insignia', { nome: `Desenho ${suffix}`, descricao: 'x', como_ganhar: 'x', simbolo_svg: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/></svg>', credito: adapted })
  ).criada;
  equal([drawn.icone, drawn.credit], ['desenhado (simbolo_svg)', adapted]);
  ok((await (await fetch(base + drawn.symbol)).text()).includes('xmlns="http://www.w3.org/2000/svg"'), 'xmlns acrescentado');
  const painted = (
    await call(token, 'criar_insignia', { nome: `Pintura ${suffix}`, descricao: 'x', como_ganhar: 'x', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#f0a"/></svg>' })
  ).criada;
  ok(painted.image?.startsWith('/api/media/') && painted.symbol === null, 'SVG colorido vira a imagem');
  equal((await fetch(base + painted.image)).headers.get('content-type'), 'image/svg+xml');
  catalog = await request('/badges', { token: ana.token });
  equal(catalog.badges.find((b) => b.id === dragon.id).icon, { glyph: null, colors: ['#ffd27a', '#7a1f12'], image: null, symbol: dragon.symbol, credit: GAME_CREDIT });
  const listedDragon = (await call(token, 'listar_insignias', {})).criadas.find((b) => b.id === dragon.id);
  equal([listedDragon.icone, listedDragon.credito], ['game-icons:dragon-head', GAME_CREDIT]);
  // Alterar: ícone novo tira a imagem e o crédito antigo; o crédito do game-icons não sai; sem ícone nenhum, não.
  let iconChange = (await call(token, 'alterar_insignia', { id: painted.id, icone: 'tabler:sword', credito: 'qualquer' })).alterada;
  equal([iconChange.image, iconChange.icone, iconChange.credit], [null, 'tabler:sword', 'qualquer']);
  iconChange = (await call(token, 'alterar_insignia', { id: painted.id, icone: 'game-icons:dragon-head' })).alterada;
  equal(iconChange.credit, GAME_CREDIT);
  equal((await call(token, 'alterar_insignia', { id: painted.id, credito: '' })).alterada.credit, GAME_CREDIT, 'crédito obrigatório fica');
  await call(token, 'alterar_insignia', { id: painted.id, remover_icone: true }, { error: true });
  await call(token, 'alterar_insignia', { id: painted.id, remover_icone: true, icone: 'tabler:sword' }, { error: true });
  iconChange = (await call(token, 'alterar_insignia', { id: painted.id, remover_icone: true, simbolo: 'gem' })).alterada;
  equal([iconChange.symbol, iconChange.icone, iconChange.glyph, iconChange.credit], [null, null, 'gem', null]);
  equal((await call(token, 'alterar_insignia', { id: drawn.id, credito: '' })).alterada.credit, null, 'crédito escrito sai');
  const oldSymbol = dragon.symbol.split('/').pop();
  equal((await call(token, 'alterar_insignia', { id: dragon.id, simbolo_svg: '<svg viewBox="0 0 8 8"><rect width="8" height="8"/></svg>' })).alterada.credit, null);
  equal((await pool.query('SELECT 1 FROM media WHERE id = $1', [oldSymbol])).rowCount, 0, 'o símbolo antigo sai do banco');
  const drawnSymbol = drawn.symbol.split('/').pop();
  await call(token, 'excluir_insignia', { id: drawn.id });
  equal((await pool.query('SELECT 1 FROM media WHERE id = $1', [drawnSymbol])).rowCount, 0, 'excluir apaga o símbolo');

  // Período de resgate automático: quem entra no Concord dentro dele ganha sozinho.
  const party0 = { descricao: 'Estava na festa.', como_ganhar: 'Entre no Concord durante a festa.', simbolo: 'party-popper' };
  await call(token, 'criar_insignia', { ...party0, nome: 'Só início', inicio: '2026-12-01' }, { error: true });
  await call(token, 'criar_insignia', { ...party0, nome: 'Ao contrário', inicio: '2026-12-10', fim: '2026-12-01T10:00' }, { error: true });
  await call(token, 'criar_insignia', { ...party0, nome: 'Data ruim', inicio: 'amanhã', fim: '2026-12-01' }, { error: true });
  await call(token, 'criar_insignia', { ...party0, nome: 'Longa demais', inicio: '2027-01-01', fim: '2028-06-01' }, { error: true });
  const t0 = Date.now();
  const party = (
    await call(token, 'criar_insignia', { ...party0, nome: `Festa ${suffix}`, inicio: new Date(t0 - 3_600_000).toISOString(), fim: new Date(t0 + 3_600_000).toISOString() })
  ).criada;
  equal(party.claim, { start: t0 - 3_600_000, end: t0 + 3_600_000 });
  equal(party.resgate_automatico.aberto_agora, true);
  const later = (await call(token, 'criar_insignia', { ...party0, nome: `Depois ${suffix}`, inicio: '2099-01-01', fim: '2099-01-02' })).criada;
  equal(later.claim, { start: Date.UTC(2099, 0, 1, 3), end: Date.UTC(2099, 0, 3, 3) }, 'dia sem hora: Brasília, fim até o fim do dia');
  equal((await call(token, 'alterar_insignia', { id: later.id, inicio: '2099-01-01T18:30' })).alterada.claim.start, Date.UTC(2099, 0, 1, 21, 30));
  catalog = await request('/badges', { token: ana.token });
  equal(catalog.badges.find((b) => b.id === party.id).claim, party.claim, 'período no catálogo');
  ok(!('claim' in catalog.badges.find((b) => b.id === champ.id)), 'sem período: só à mão');
  ok((await call(token, 'listar_insignias', {})).criadas.find((b) => b.id === later.id).resgate_automatico.inicio.startsWith('2099-01-01T18:30'), 'listar mostra o período');

  const bia = await reg('bia');
  const biaSocket = io(base, { auth: { token: bia.token }, transports: ['websocket'], reconnection: false });
  sockets.push(biaSocket);
  equal((await nextEvent(biaSocket, 'badge:unlocked', (p) => p.badge === party.id, 10_000)).tier, 1, 'ganha ao entrar no período');
  const biaBadges = (await pool.query('SELECT badge, tier FROM user_badges WHERE user_id = $1', [bia.user.id])).rows;
  ok(!biaBadges.some((r) => r.badge === later.id), 'período futuro não dá');
  // Tirada pela administração não volta, nem depois de mudar o período.
  await call(token, 'tirar_insignia', { usuario: bia.user.id, insignia: party.id });
  await call(token, 'alterar_insignia', { id: party.id, fim: new Date(t0 + 7_200_000).toISOString() });
  biaSocket.disconnect();
  await sleep(500);
  const biaAgain = await connect(bia.token);
  sockets.push(biaAgain);
  await sleep(1500);
  equal((await pool.query('SELECT tier FROM user_badges WHERE user_id = $1 AND badge = $2', [bia.user.id, party.id])).rows[0].tier, 0, 'tirada não volta');
  await call(token, 'alterar_insignia', { id: champ.id, fim: '2099-01-02' }, { error: true });
  await call(token, 'alterar_insignia', { id: party.id, remover_periodo: true, fim: '2099-01-02' }, { error: true });
  equal((await call(token, 'alterar_insignia', { id: party.id, remover_periodo: true })).alterada.claim, null);
  await call(token, 'excluir_insignia', { id: later.id });

  const anaSocket = await connect(ana.token);
  sockets.push(anaSocket);
  const unlocked = nextEvent(anaSocket, 'badge:unlocked', (p) => p.badge === champ.id);
  equal((await call(token, 'dar_insignia', { usuario: `@${ana.user.username}`, insignia: champ.id })).nova, true);
  equal((await unlocked).tier, 1);
  anaProfile = await request(`/users/${ana.user.id}/profile`, { token: adm.token });
  ok(anaProfile.badges.some((b) => b.id === champ.id), 'a pessoa tem a insígnia criada');
  // A rota do painel (a mesma da Honraria) também vale para as criadas.
  await request(`/admin/users/${ana.user.id}/badges/${champ.id}`, { method: 'DELETE', token: adm.token, status: 204 });
  await request(`/admin/users/${ana.user.id}/badges/${champ.id}`, { method: 'PUT', token: adm.token, body: {} });
  // Esconder no próprio perfil (e uma criada que foi apagada não estraga o estilo).
  await request('/me/profile-style', { method: 'PUT', token: ana.token, body: { hiddenBadges: [champ.id, 'c_ja-apagada'] } });
  anaProfile = await request(`/users/${ana.user.id}/profile`, { token: adm.token });
  ok(!anaProfile.badges.some((b) => b.id === champ.id), 'oculta não aparece para os outros');
  await request('/me/profile-style', { method: 'PUT', token: ana.token, body: { hiddenBadges: [] } });

  await call(token, 'alterar_insignia', { id: champ.id, ativa: false });
  catalog = await request('/badges', { token: ana.token });
  ok(!catalog.badges.some((b) => b.id === champ.id), 'desativada sai do catálogo');
  anaProfile = await request(`/users/${ana.user.id}/profile`, { token: adm.token });
  ok(!anaProfile.badges.some((b) => b.id === champ.id), 'desativada sai do perfil');
  const back = (await call(token, 'alterar_insignia', { id: champ.id, ativa: true, nome: `Campeã ${suffix}`, cor2: '#123456', anexo: png.id })).alterada;
  equal(back.colors, ['#ffe38a', '#123456']);
  ok(back.image, 'imagem trocada');
  equal((await call(token, 'alterar_insignia', { id: champ.id, remover_imagem: true })).alterada.image, null);
  await call(token, 'alterar_insignia', { id: 'honor', nome: 'Outra' }, { error: true });
  await call(token, 'dar_insignia', { usuario: ana.user.username, insignia: 'star' }, { error: true });
  await call(token, 'dar_insignia', { usuario: 'ninguem_mesmo', insignia: champ.id }, { error: true });
  await call(token, 'tirar_insignia', { usuario: ana.user.id, insignia: champ.id });
  await call(token, 'tirar_insignia', { usuario: ana.user.id, insignia: champ.id }, { error: true });
  await call(token, 'dar_insignia', { usuario: ana.user.id, insignia: twin.id });
  equal((await call(token, 'excluir_insignia', { id: twin.id })).pessoas_que_tinham, 1);
  await call(token, 'excluir_insignia', { id: 'honor' }, { error: true });
  catalog = await request('/badges', { token: ana.token });
  ok(!catalog.badges.some((b) => b.id === twin.id), 'excluída sai do catálogo');
  const { rows: twinRows } = await pool.query('SELECT 1 FROM user_badges WHERE badge = $1', [twin.id]);
  equal(twinRows.length, 0, 'quem tinha deixa de ter');

  // --- Pedidos do painel pelo script --------------------------------------------------------
  const admSocket = await connect(adm.token);
  sockets.push(admSocket);
  await request('/admin/claude/jobs', { method: 'POST', token: adm.token, status: 400, body: { prompt: ' ' } });
  await request('/admin/claude/jobs', { method: 'POST', token: adm.token, status: 404, body: { prompt: 'x', threadId: '0'.repeat(32) } });
  await request('/admin/claude/jobs', { method: 'POST', token: adm.token, status: 400, body: { prompt: 'x', files: ['f'.repeat(32)] } });
  equal((await request('/admin/claude/tokens', { token: adm.token }))[0].online, false);
  // O pedido fica na fila até o script conectar.
  const job1 = await request('/admin/claude/jobs', { method: 'POST', token: adm.token, status: 201, body: { prompt: `Crie um tema TEMA:Script-${suffix}`, files: [png.id] } });
  equal(job1.status, 'pending');
  equal(job1.files.map((f) => f.id), [png.id]);
  const done1 = nextEvent(admSocket, 'claude:job', (p) => p.id === job1.id && p.status === 'done', 20_000);
  bridge = startBridge(token);
  await done1;
  const j1 = await jobOf(adm.token, job1.id);
  const info1 = fakeInfo(j1);
  equal(info1.resume, null);
  equal(info1.allowed, 'mcp__opendiscord,Skill,Read');
  equal(info1.strict, true);
  equal(info1.print, true);
  equal(info1.skill, '# OpenDiscord: personalização pelo superadmin');
  equal(info1.tools, 16);
  equal(info1.created, true);
  equal(info1.env, true);
  equal(info1.attachment, true);
  ok(j1.output.some((e) => e.type === 'tool' && e.name === 'mcp__opendiscord__criar_item'), 'ferramenta na saída');
  equal(j1.output.at(-1), { type: 'result', text: 'Pronto: tema criado.', cost: 0.01, turns: 2 });
  ok((await request('/admin/profile-items', { token: adm.token })).some((i) => i.label === `Script-${suffix}`), 'o Claude criou pelo conector');
  const online = (await request('/admin/claude/tokens', { token: adm.token }))[0];
  equal(online.online, true);
  equal(online.version, '1.0.0');
  ok(online.lastUsedAt, 'último uso');

  // Continuação da conversa: mesma sessão do Claude.
  const job2 = await request('/admin/claude/jobs', { method: 'POST', token: adm.token, status: 201, body: { prompt: 'E outro TEMA:Segundo', threadId: j1.threadId } });
  equal(job2.threadId, j1.threadId);
  const j2 = await finished(adm.token, job2.id);
  equal(j2.status, 'done');
  ok(fakeInfo(j2).resume?.startsWith('fake-'), 'continua com --resume');

  // Skill mudada no painel vale no próximo pedido.
  const customSkill = `---\nname: opendiscord-admin\ndescription: teste\n---\n# Skill de teste ${suffix}\n\nFaça o pedido.\n`;
  equal((await request('/admin/claude/skill', { method: 'PUT', token: adm.token, body: { text: customSkill } })).custom, true);
  equal((await request('/admin/claude/skill', { token: adm2.token })).custom, false, 'a skill é de cada superadmin');
  equal((await request('/admin/claude', { token: adm2.token })).jobs, [], 'os pedidos também');
  const job3 = await request('/admin/claude/jobs', { method: 'POST', token: adm.token, status: 201, body: { prompt: 'Conversa nova' } });
  const j3 = await finished(adm.token, job3.id);
  equal(fakeInfo(j3).skill, `# Skill de teste ${suffix}`);
  equal(fakeInfo(j3).resume, null);
  const resetSkill = await request('/admin/claude/skill', { method: 'DELETE', token: adm.token });
  equal(resetSkill.custom, false);

  // Cancelar no painel derruba o Claude daquele pedido; o script segue atendendo.
  const job4 = await request('/admin/claude/jobs', { method: 'POST', token: adm.token, status: 201, body: { prompt: 'DEMORE bastante' } });
  await nextEvent(admSocket, 'claude:job', (p) => p.id === job4.id && p.events?.some((e) => e.text === 'vou demorar'), 15_000);
  equal((await request(`/admin/claude/jobs/${job4.id}/cancel`, { method: 'POST', token: adm.token })).status, 'canceled');
  await waitFor(() => bridgeLog.includes('Pedido cancelado no painel.'), 20_000, 'o script parar o Claude');
  await request(`/admin/claude/jobs/${job4.id}/cancel`, { method: 'POST', token: adm.token, status: 404 });
  const job5 = await request('/admin/claude/jobs', { method: 'POST', token: adm.token, status: 201, body: { prompt: 'Depois do cancelamento TEMA:Quinto' } });
  equal((await finished(adm.token, job5.id)).status, 'done');

  // Claude que falha: o erro chega ao painel.
  const job6 = await request('/admin/claude/jobs', { method: 'POST', token: adm.token, status: 201, body: { prompt: 'FALHE agora' } });
  const j6 = await finished(adm.token, job6.id);
  equal(j6.status, 'error');
  ok(j6.error.includes('falha simulada'), `erro do Claude no painel: ${j6.error}`);

  const script = await request('/admin/claude/script', { token: adm.token });
  ok(typeof script === 'string' && script.includes('opendiscord-claude') && script.includes('/api/claude-link/next'), 'download do script');

  // --- Revogar e perder o superadmin -------------------------------------------------------
  await request(`/admin/claude/tokens/${created.info.id}`, { method: 'DELETE', token: adm.token, status: 204 });
  const code = await Promise.race([bridge.exited, sleep(15_000).then(() => 'vivo')]);
  equal(code, 2, `o script para com o token revogado (log: ${bridgeLog.slice(-300)})`);
  ok(bridgeLog.includes('Token recusado'), 'o script explica o motivo');
  await rpc(token, 'ping', {}, { status: 401 });
  await request(`/admin/claude/tokens/${created.info.id}`, { method: 'DELETE', token: adm.token, status: 404 });
  const second = await request('/admin/claude/tokens', { method: 'POST', token: adm.token, status: 201, body: { name: 'Desktop' } });
  await rpc(second.token, 'ping', {});
  await pool.query('UPDATE users SET is_superadmin = FALSE WHERE id = $1', [adm.user.id]);
  await rpc(second.token, 'ping', {}, { status: 401 });
  await pool.query('UPDATE users SET is_superadmin = TRUE WHERE id = $1', [adm.user.id]);
  await rpc(second.token, 'ping', {});

  ok((await request('/admin/claude/jobs', { method: 'DELETE', token: adm.token })).removed >= 6, 'limpar o histórico');
  equal((await request('/admin/claude', { token: adm.token })).jobs, []);

  console.log(`ok - conector do Claude (${checks} verificações)`);
} finally {
  iconify.close();
  if (bridge && bridge.exitCode === null) bridge.kill();
  for (const s of sockets) s.disconnect();
  await pool.end();
  rmSync(work, { recursive: true, force: true });
}
