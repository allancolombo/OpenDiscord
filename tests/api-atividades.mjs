// Atividades (jogos web na chamada): envio, jogos por link, limites, permissões, arquivos e a
// partida na chamada. Rode contra um app e um banco de teste, nunca os de produção, com o
// servidor subido com LINK_PREVIEW_ALLOW_PRIVATE=1 (o "site" dos jogos por link é local):
//   ATIVIDADES_BASE_URL=http://127.0.0.1:3330 node tests/api-atividades.mjs
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { deflateRawSync } from 'node:zlib';
import { io } from 'socket.io-client';

const base = process.env.ATIVIDADES_BASE_URL ?? 'http://127.0.0.1:3330';
assert.ok(
  ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(base).hostname) || process.env.ATIVIDADES_ALLOW_REMOTE === '1',
  'Rode contra um app local de teste (ou defina ATIVIDADES_ALLOW_REMOTE=1).',
);
let checks = 0;
const equal = (a, b, msg) => {
  assert.deepEqual(a, b, msg);
  checks++;
};
const ok = (v, msg) => {
  assert.ok(v, msg);
  checks++;
};

async function request(path, { token, body, method = 'GET', status = 200 } = {}) {
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json().catch(() => null);
  const want = Array.isArray(status) ? status : [status];
  assert.ok(want.includes(res.status), `${method} ${path}: ${res.status} ${JSON.stringify(data)}`);
  checks++;
  return data;
}

async function upload(serverId, token, data, filename, meta, status = 201) {
  const res = await fetch(`${base}/api/servers/${serverId}/activities?${new URLSearchParams(meta)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(filename) },
    body: data,
  });
  const body = await res.json().catch(() => null);
  assert.equal(res.status, status, `enviar ${filename}: ${JSON.stringify(body)}`);
  checks++;
  return body;
}

// Zip mínimo (sem dependências): arquivos guardados ou comprimidos (deflate).
const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (buf) => {
  let c = -1;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
function makeZip(entries) {
  const parts = [];
  const dir = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const data = Buffer.from(e.data ?? '');
    const comp = e.deflate ? deflateRawSync(data) : data;
    const method = e.deflate ? 8 : 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    parts.push(local, name, comp);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    dir.push(central, name);
    offset += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(dir);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

function connect(token) {
  const socket = io(base, { auth: { token }, transports: ['websocket'], reconnection: false });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('O socket não conectou')), 5000);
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
/** Próximo evento que passa no filtro. */
function next(socket, event, filter = () => true, ms = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, on);
      reject(new Error(`Faltou ${event}: ${String(filter).slice(0, 120)}`));
    }, ms);
    function on(data) {
      if (!filter(data)) return;
      clearTimeout(timer);
      socket.off(event, on);
      resolve(data);
    }
    socket.on(event, on);
  });
}
/** Garante que o evento NÃO chega (no tempo dado). */
async function never(socket, event, filter = () => true, ms = 600) {
  const got = await next(socket, event, filter, ms).then(
    () => true,
    () => false,
  );
  ok(!got, `não devia chegar ${event}`);
}
const ack = (socket, event, payload = {}) => socket.timeout(5000).emitWithAck(event, payload);

// "Site" dos jogos por link: outro endereço de loopback (127.0.0.2, nome diferente do app) numa
// porta que o servidor aceita buscar (80, 443, 8080 ou 8443). Cada página manda outros cabeçalhos.
const SITE_PORT = Number(process.env.ATIVIDADES_SITE_PORT ?? 8080);
const site = `http://127.0.0.2:${SITE_PORT}`;
const siteServer = http.createServer((req, res) => {
  const page = (headers = {}, status = 200) => {
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', ...headers });
    res.end('<!doctype html><title>Jogo</title><p>jogo</p>');
  };
  switch (new URL(req.url ?? '/', site).pathname) {
    case '/ok':
      return page();
    case '/xfo':
      return page({ 'X-Frame-Options': 'SAMEORIGIN' });
    case '/csp-none':
      return page({ 'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'" });
    case '/csp-star': // frame-ancestors vale mais que X-Frame-Options
      return page({ 'Content-Security-Policy': 'frame-ancestors *', 'X-Frame-Options': 'DENY' });
    case '/csp-app':
      return page({ 'Content-Security-Policy': `frame-ancestors 'self' ${new URL(base).origin}` });
    case '/csp-other':
      return page({ 'Content-Security-Policy': 'frame-ancestors https://outro.exemplo' });
    case '/redir':
      res.writeHead(302, { Location: '/sumiu' });
      return res.end();
    default:
      return page({}, 404);
  }
});
await new Promise((resolve, reject) => {
  siteServer.once('error', reject);
  siteServer.listen(SITE_PORT, '127.0.0.2', resolve);
});

const sockets = [];
try {
  const suffix = randomUUID().slice(0, 8);
  const reg = (name) =>
    request('/auth/register', { method: 'POST', status: 201, body: { username: `at_${name}_${suffix}`, password: 'test-password-123' } });
  const owner = await reg('dona');
  const member = await reg('membro');
  const member2 = await reg('outro');
  const outsider = await reg('fora');
  const server = await request('/servers', { method: 'POST', token: owner.token, status: 201, body: { name: `Atividades ${suffix}` } });
  const serverId = server.id;
  const invite = await request(`/servers/${serverId}/invites`, { method: 'POST', token: owner.token, status: 201, body: { maxAge: 0, maxUses: 0 } });
  for (const u of [member, member2]) await request('/servers/join', { method: 'POST', token: u.token, body: { inviteCode: invite.code }, status: [200, 201] });
  const details = await request(`/servers/${serverId}`, { token: owner.token });
  const voice = details.channels.find((c) => c.type === 'voice');
  ok(voice, 'o servidor novo tem um canal de voz');

  // --- Lista: os de fábrica primeiro; só membros veem a do servidor ---------------------
  const builtin = await request('/activities/builtin', { token: member.token });
  ok(builtin.some((g) => g.id === 'builtin-choque-de-aura' && g.builtin && g.serverId === null), 'Choque de Aura vem de fábrica');
  let list = await request(`/servers/${serverId}/activities`, { token: member.token });
  equal(list.map((g) => g.id), builtin.map((g) => g.id), 'servidor novo: só os de fábrica');
  await request(`/servers/${serverId}/activities`, { token: outsider.token, status: [403, 404] });
  await request(`/servers/${serverId}/activities`, { status: 401 });

  // --- Enviar ----------------------------------------------------------------------------
  const html = Buffer.from('<!doctype html><title>Velha</title><script src="/api/activities/sdk.js"></script><p>oi</p>');
  const velha = await upload(serverId, member.token, html, 'velha.html', { name: 'Jogo da Velha', description: 'Dois jogadores' });
  equal([velha.entry, velha.builtin, velha.createdBy, velha.size], ['index.html', false, member.user.id, html.length]);

  // Zip com tudo numa pasta (vira a raiz), lixo do macOS (pulado), ícone e um arquivo comprimido.
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6300010000050001', 'hex');
  const zip = makeZip([
    { name: 'corrida/index.html', data: '<!doctype html><script src="js/jogo.js"></script>', deflate: true },
    { name: 'corrida/js/jogo.js', data: 'console.log("vrum")'.repeat(50), deflate: true },
    { name: 'corrida/icon.png', data: png },
    { name: '__MACOSX/corrida/._index.html', data: 'lixo' },
    { name: 'corrida/.DS_Store', data: 'lixo' },
  ]);
  const corrida = await upload(serverId, member.token, zip, 'corrida.zip', { name: 'Corrida' });
  equal([corrida.entry, corrida.icon, corrida.description], ['index.html', 'icon.png', '']);

  // Envios recusados
  await upload(serverId, member.token, html, 'sem-nome.html', {}, 400);
  await upload(serverId, member.token, html, 'longo.html', { name: 'x'.repeat(41) }, 400);
  await upload(serverId, member.token, Buffer.from('não é jogo'), 'leia.txt', { name: 'Texto' }, 400);
  await upload(serverId, member.token, makeZip([{ name: '../fora.html', data: '<p>' }]), 'mal.zip', { name: 'Mal' }, 400);
  await upload(serverId, member.token, makeZip([{ name: 'a/x.js', data: '1' }, { name: 'b/y.js', data: '2' }]), 'sem.zip', { name: 'Sem html' }, 400);
  await upload(serverId, member.token, makeZip([{ name: 'index.html', data: '1' }, { name: 'INDEX.html', data: '2' }]), 'dup.zip', { name: 'Dup' }, 400);
  await upload(serverId, member.token, Buffer.concat([zip.subarray(0, 40)]), 'quebrado.zip', { name: 'Quebrado' }, 400);
  await upload(serverId, outsider.token, html, 'fora.html', { name: 'Fora' }, 404);

  // Limite por pessoa (5): mais 3 passam, o sexto não.
  const extras = [];
  for (let i = 0; i < 3; i++) extras.push(await upload(serverId, member.token, html, `e${i}.html`, { name: `Extra ${i}` }));
  await upload(serverId, member.token, html, 'demais.html', { name: 'Demais' }, 400);
  list = await request(`/servers/${serverId}/activities`, { token: owner.token });
  equal(list.length, builtin.length + 5);
  ok(list.slice(0, builtin.length).every((g) => g.builtin), 'os de fábrica vêm primeiro');

  // --- Arquivos (públicos, isolados) -------------------------------------------------------
  let res = await fetch(`${base}/api/activities/files/${corrida.id}/index.html`);
  equal(res.status, 200);
  ok(res.headers.get('content-security-policy')?.includes('sandbox allow-scripts allow-pointer-lock'), 'página do jogo isolada (sandbox)');
  ok(!res.headers.get('content-security-policy')?.includes('allow-same-origin'), 'sem a origem do app');
  equal(res.headers.get('content-type'), 'text/html; charset=utf-8');
  ok(res.headers.get('cache-control')?.includes('immutable'), 'jogo enviado guarda em cache');
  equal(res.headers.get('x-content-type-options'), 'nosniff');
  res = await fetch(`${base}/api/activities/files/${corrida.id}/js/jogo.js`);
  equal([res.status, (await res.text()).length], [200, 'console.log("vrum")'.length * 50]);
  for (const bad of ['__MACOSX/corrida/._index.html', 'corrida/index.html', '.DS_Store', 'nada.js']) {
    equal((await fetch(`${base}/api/activities/files/${corrida.id}/${bad}`)).status, 404, bad);
  }
  equal((await fetch(`${base}/api/activities/files/xyz/index.html`)).status, 404);
  res = await fetch(`${base}/api/activities/files/builtin-choque-de-aura/index.html`);
  equal(res.status, 200);
  ok(res.headers.get('cache-control')?.includes('no-cache'), 'de fábrica confere a cada vez');
  equal((await fetch(`${base}/api/activities/files/builtin-choque-de-aura/manifest.json`)).status, 404);
  equal((await fetch(`${base}/api/activities/files/builtin-choque-de-aura/..%2f..%2fpackage.json`)).status, 404);
  res = await fetch(`${base}/api/activities/sdk.js`);
  equal(res.status, 200);
  ok((await res.text()).includes('OpenDiscordActivity'), 'SDK servido');

  // --- Apagar: quem enviou ou quem gerencia o servidor ------------------------------------
  await request(`/activities/${extras[0].id}`, { method: 'DELETE', token: member2.token, status: 403 });
  await request(`/activities/${extras[0].id}`, { method: 'DELETE', token: outsider.token, status: 404 });
  await request(`/activities/builtin-choque-de-aura`, { method: 'DELETE', token: owner.token, status: 404 });
  await request(`/activities/${extras[0].id}`, { method: 'DELETE', token: member.token, status: 204 });
  await request(`/activities/${extras[1].id}`, { method: 'DELETE', token: owner.token, status: 204 });
  equal((await fetch(`${base}/api/activities/files/${extras[1].id}/index.html`)).status, 404);
  const audit = await request(`/servers/${serverId}/audit-log`, { token: owner.token, status: [200, 404] });
  if (audit) {
    const actions = (audit.entries ?? audit).map((e) => e.action);
    ok(actions.includes('activity.create') && actions.includes('activity.delete'), 'registro de auditoria');
  }

  // --- Jogos por link -----------------------------------------------------------------------
  const addLink = (token, body, status = 201) =>
    request(`/servers/${serverId}/activities/link`, { method: 'POST', token, body, status });
  const first = await addLink(member2.token, { url: `${site}/ok`, name: 'Site', description: 'pelo link' }, [201, 400]);
  assert.ok(first?.id, `Suba o servidor com LINK_PREVIEW_ALLOW_PRIVATE=1 (o site do teste é local): ${JSON.stringify(first)}`);
  equal(
    [first.url, first.embed, first.entry, first.icon, first.size, first.builtin, first.createdBy, first.description],
    [`${site}/ok`, true, '', null, 0, false, member2.user.id, 'pelo link'],
  );
  const xfo = await addLink(member2.token, { url: `${site}/xfo`, name: 'Sem moldura' });
  equal(xfo.embed, false, 'X-Frame-Options SAMEORIGIN: abre à parte');
  equal((await addLink(member2.token, { url: `${site}/csp-none`, name: 'CSP none' })).embed, false, "frame-ancestors 'none'");
  equal((await addLink(member2.token, { url: `${site}/csp-star`, name: 'CSP estrela' })).embed, true, 'frame-ancestors * vale mais que o X-Frame-Options');
  equal((await addLink(member2.token, { url: `${site}/csp-app`, name: 'CSP app' })).embed, true, 'frame-ancestors com o endereço do app');
  equal((await addLink(owner.token, { url: `${site}/csp-other`, name: 'CSP outro' })).embed, false, 'frame-ancestors só de outro site');

  // Recusados (nenhum conta no limite).
  for (const [url, why] of [
    ['', 'vazio'],
    ['não é link', 'inválido'],
    ['ftp://127.0.0.2/jogo', 'ftp'],
    ['javascript:alert(1)', 'javascript:'],
    [`http://eu:senha@127.0.0.2:${SITE_PORT}/ok`, 'com usuário e senha'],
    [`${base}/`, 'o próprio servidor'],
    [`${new URL(base).protocol}//${new URL(base).hostname}:9/`, 'o próprio servidor em outra porta'],
    [`${site}/sumiu`, 'página que não existe'],
    [`${site}/redir`, 'redireciona para uma página que não existe'],
    ['http://127.0.0.2:1/', 'porta não aceita'],
    [`${site}/ok`, 'link repetido'],
  ]) {
    const err = await addLink(member.token, { url, name: 'Recusado' }, 400);
    ok(typeof err?.error === 'string' && err.error.length > 0, `recusado (${why}): ${err?.error}`);
  }
  await addLink(member2.token, { url: `${site}/ok?outro=1` }, 400); // sem nome
  await addLink(outsider.token, { url: `${site}/ok?fora=1`, name: 'Fora' }, 404);
  await request(`/servers/${serverId}/activities/link`, { method: 'POST', body: { url: `${site}/ok?x=1`, name: 'Sem login' }, status: 401 });

  // O link conta no limite por pessoa (5): o sexto não entra.
  await addLink(member2.token, { url: `${site}/ok?sexto=1`, name: 'Sexto' }, 400);
  list = await request(`/servers/${serverId}/activities`, { token: member.token });
  const links = list.filter((g) => g.url);
  equal(links.length, 6, 'os jogos por link aparecem na lista');
  ok(list.filter((g) => !g.url).every((g) => g.embed === true && g.url === null), 'jogos de arquivo: sem link');
  equal((await fetch(`${base}/api/activities/files/${first.id}/index.html`)).status, 404, 'jogo por link não tem arquivos');

  // Buscar o site tem limite: 10 por minuto por pessoa (a dona já buscou 1).
  let limited = null;
  for (let i = 0; i < 12 && !limited; i++) {
    const res = await fetch(`${base}/api/servers/${serverId}/activities/link`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: `${site}/sumiu?${i}`, name: 'Repetindo' }),
    });
    if (res.status === 429) limited = i + 1;
    else equal(res.status, 400);
  }
  equal(limited, 10, 'a décima primeira busca do minuto espera');

  // Apagar: só quem adicionou ou quem gerencia.
  await request(`/activities/${first.id}`, { method: 'DELETE', token: member.token, status: 403 });
  const csp = list.find((g) => g.name === 'CSP none');
  await request(`/activities/${csp.id}`, { method: 'DELETE', token: member2.token, status: 204 });

  // --- A partida na chamada -----------------------------------------------------------------
  const sOwner = await connect(owner.token);
  const sMember = await connect(member.token);
  const sMember2 = await connect(member2.token);
  sockets.push(sOwner, sMember, sMember2);
  for (const s of [sOwner, sMember, sMember2]) ok((await ack(s, 'voice:join', { channelId: voice.id })).ok, 'entrou na chamada');

  // Fora da chamada não abre; jogo inexistente também não.
  const loose = await connect(outsider.token);
  sockets.push(loose);
  ok((await ack(loose, 'act:start', { gameId: 'builtin-choque-de-aura' })).error, 'sem chamada não abre');
  ok((await ack(sMember, 'act:start', { gameId: 'nao-existe' })).error, 'jogo inexistente');

  // A membro abre o Choque de Aura: todos na chamada veem a partida.
  const seen = next(sOwner, 'act:state', (d) => d.session?.gameId === 'builtin-choque-de-aura');
  ok((await ack(sMember, 'act:start', { gameId: 'builtin-choque-de-aura' })).ok, 'abriu');
  let state = await seen;
  equal([state.channelId, state.session.name, state.session.entry, state.session.icon], [voice.id, 'Choque de Aura', 'index.html', 'icon.png']);
  equal(state.session.players.map((p) => p.userId), [member.user.id]);
  equal(state.session.hostSocketId, sMember.id);
  const sessionId = state.session.id;

  // Outro jogo enquanto este está aberto: recusado. O mesmo jogo: entra nele.
  ok((await ack(sOwner, 'act:start', { gameId: corrida.id })).error, 'um jogo por canal');
  ok((await ack(sOwner, 'act:start', { gameId: 'builtin-choque-de-aura' })).ok, 'abrir o mesmo = entrar');
  const three = next(sMember, 'act:state', (d) => d.session?.players.length === 3);
  ok((await ack(sMember2, 'act:join')).ok, 'entrou');
  state = await three;
  equal(state.session.id, sessionId);

  // Quem entra aparece jogando para o canal (voice:states traz o nome do jogo).
  const vs = await request(`/servers/${serverId}`, { token: owner.token });
  ok((vs.voice?.[voice.id] ?? []).filter((p) => p.activity === 'Choque de Aura').length === 3, 'participantes marcados como jogando');

  // Mensagens: para todos os outros, ou só para um; quem mandou não recebe de volta.
  let got = Promise.all([next(sOwner, 'act:msg'), next(sMember2, 'act:msg')]);
  sMember.emit('act:send', { data: { tipo: 'jogada', x: 3 } });
  for (const m of await got) equal(m, { sessionId, from: member.user.id, data: { tipo: 'jogada', x: 3 } });
  got = next(sMember2, 'act:msg');
  const notOwner = never(sOwner, 'act:msg');
  sMember.emit('act:send', { data: 'só pra você', to: member2.user.id });
  equal((await got).data, 'só pra você');
  await notOwner;
  await never(sMember, 'act:msg'); // não volta para quem mandou
  // Grande demais (16 KB) não passa.
  const bigGone = never(sOwner, 'act:msg');
  sMember.emit('act:send', { data: 'x'.repeat(17 * 1024) });
  await bigGone;
  // Quem está fora da partida não manda nada.
  ok((await ack(loose, 'act:join')).error, 'fora da chamada não entra');

  // Encerrar: quem não abriu, não é anfitrião nem modera (Membro 2) não consegue.
  sMember2.emit('act:stop');
  await never(sOwner, 'act:state', (d) => d.session === null);

  // O anfitrião sai: passa para quem entrou depois.
  sMember.emit('act:leave');
  state = await next(sOwner, 'act:state', (d) => d.session && !d.session.players.some((p) => p.userId === member.user.id));
  equal(state.session.hostSocketId, sOwner.id);

  // A dona (gerencia o servidor) encerra para todos.
  const ended = next(sMember2, 'act:state', (d) => d.session === null);
  sOwner.emit('act:stop');
  await ended;
  ok(true, 'encerrou');

  // Apagar um jogo no meio da partida encerra a partida.
  const opened = next(sOwner, 'act:state', (d) => d.session?.gameId === corrida.id);
  ok((await ack(sMember, 'act:start', { gameId: corrida.id })).ok, 'abriu o jogo enviado');
  await opened;
  const gone = next(sOwner, 'act:state', (d) => d.session === null);
  await request(`/activities/${corrida.id}`, { method: 'DELETE', token: member.token, status: 204 });
  await gone;

  // Jogo por link na chamada: todos recebem o link e se abre dentro do app ou à parte.
  const linked = next(sOwner, 'act:state', (d) => d.session?.gameId === xfo.id);
  ok((await ack(sMember2, 'act:start', { gameId: xfo.id })).ok, 'abriu o jogo por link');
  state = await linked;
  equal([state.session.url, state.session.embed, state.session.entry, state.session.name], [`${site}/xfo`, false, '', 'Sem moldura']);
  const linkOver = next(sOwner, 'act:state', (d) => d.session === null);
  sOwner.emit('act:stop');
  await linkOver;
  const linked2 = next(sOwner, 'act:state', (d) => d.session?.gameId === first.id);
  ok((await ack(sMember2, 'act:start', { gameId: first.id })).ok, 'abriu o que abre dentro do app');
  equal([(await linked2).session.url, (await linked2).session.embed], [`${site}/ok`, true]);
  const linkOver2 = next(sOwner, 'act:state', (d) => d.session === null);
  sOwner.emit('act:stop');
  await linkOver2;

  // Sair da chamada tira do jogo; sem ninguém, a partida acaba.
  ok((await ack(sMember, 'act:start', { gameId: velha.id })).ok, 'abriu de novo');
  const over = next(sOwner, 'act:state', (d) => d.session === null);
  sMember.emit('voice:leave');
  await over;

  console.log(`atividades: ${checks} verificações ok`);
} catch (err) {
  console.error(`falhou depois de ${checks} verificações`);
  throw err;
} finally {
  for (const s of sockets) s.disconnect();
  siteServer.close();
}
