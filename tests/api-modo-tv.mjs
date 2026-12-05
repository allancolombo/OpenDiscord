// Modo TV: parear uma TV pelo código, o token dela só servir para o modo TV, a lista de lives que
// cada conta pode ver, o repasse da sinalização entre a TV e quem transmite e o fim da live.
// Rode contra um banco e um app isolados (banco terminado em _test), nunca um banco de produção:
// DATABASE_URL=postgres://.../opendiscord_tv_test TV_BASE_URL=http://127.0.0.1:3314 node tests/api-modo-tv.mjs
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { io } from 'socket.io-client';

const database = process.env.DATABASE_URL;
assert.ok(database && new URL(database).pathname.endsWith('_test'), 'Use a database whose name ends with _test.');
const base = process.env.TV_BASE_URL ?? 'http://127.0.0.1:3314';
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(base).hostname), 'Só contra um servidor local.');
const pool = new pg.Pool({ connectionString: database });
const VIEW_CHANNEL = 1 << 19;
const QUIET_MS = 700; // tempo esperando para afirmar que nada chegou
const TV_AGENT = 'Mozilla/5.0 (SMART-TV; Linux; Tizen 7.0) AppleWebKit/537.36 SamsungBrowser/5.0 TV Safari/537.36';
let checks = 0;

async function request(path, { token, body, method = 'GET', status = 200, agent } = {}) {
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(agent ? { 'User-Agent': agent } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  assert.equal(res.status, status, `${method} ${path}: ${JSON.stringify(data)}`);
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

/** Guarda os eventos que chegam num socket, para conferir depois. */
function record(socket, events) {
  const got = Object.fromEntries(events.map((e) => [e, []]));
  for (const e of events) socket.on(e, (msg) => got[e].push(msg));
  return got;
}
async function waitFor(list, pred = () => true, ms = 3000) {
  for (let t = 0; t < ms; t += 50) {
    const hit = list.find(pred);
    if (hit) return hit;
    await sleep(50);
  }
  return undefined;
}
const ack = (socket, event, payload, ms = QUIET_MS) =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve('sem resposta'), ms);
    socket.emit(event, payload, (res) => {
      clearTimeout(timer);
      resolve(res);
    });
  });

/** Pareia uma TV com a conta de `user` e devolve o token da TV. */
async function pairTv(user) {
  const pair = await request('/tv/pair', { method: 'POST', status: 201, body: {}, agent: TV_AGENT });
  const done = await request('/tv/link', { method: 'POST', token: user.token, body: { code: pair.code } });
  equal(done.device, 'Samsung (Tizen)');
  const poll = await request('/tv/pair/poll', { method: 'POST', body: { secret: pair.secret } });
  equal(poll.status, 'approved');
  return poll.token;
}

const sockets = [];
try {
  const suffix = randomUUID().slice(0, 8);
  const reg = (name) => request('/auth/register', { method: 'POST', status: 201, body: { username: `tv_${name}_${suffix}`, password: 'test-password-123' } });
  const joao = await reg('joao'); // transmite (dono do servidor)
  const ana = await reg('ana'); // amiga, no servidor
  const bia = await reg('bia'); // no servidor, mas não vê o canal da live
  const caio = await reg('caio'); // fora do servidor
  const S = await request('/servers', { method: 'POST', token: joao.token, status: 201, body: { name: `Sala ${suffix}` } });
  const now = Date.now();
  for (const u of [ana, bia]) await pool.query('INSERT INTO members (server_id, user_id, joined_at) VALUES ($1, $2, $3)', [S.id, u.user.id, now]);
  const full = await request(`/servers/${S.id}`, { token: joao.token });
  const voz = full.channels.find((c) => c.type === 'voice');
  ok(voz, 'o servidor novo tem um canal de voz');
  await pool.query(`INSERT INTO channel_overwrites (channel_id, target_type, target_id, allow, deny) VALUES ($1, 'member', $2, 0, $3)`, [voz.id, bia.user.id, VIEW_CHANNEL]);
  await request('/me/relationships', { method: 'POST', token: joao.token, status: 201, body: { username: ana.user.username } });
  await request(`/me/relationships/${joao.user.id}`, { method: 'PUT', token: ana.token });

  // --- Pareamento -------------------------------------------------------------------------
  const pair = await request('/tv/pair', { method: 'POST', status: 201, body: {}, agent: TV_AGENT });
  ok(/^[A-HJ-NP-Z2-9]{8}$/.test(pair.code), `código legível: ${pair.code}`);
  equal((await request('/tv/pair/poll', { method: 'POST', body: { secret: pair.secret } })).status, 'pending', 'antes de confirmar: esperando');
  await request('/tv/link/ZZZZ9999', { token: ana.token, status: 404 });
  await request('/tv/link/ABCD', { status: 401 }); // sem login não confere código
  const typed = `${pair.code.slice(0, 4).toLowerCase()}-${pair.code.slice(4).toLowerCase()}`;
  const lookup = await request(`/tv/link/${typed}`, { token: ana.token });
  equal([lookup.code, lookup.device], [pair.code, 'Samsung (Tizen)'], 'o código digitado com traço e minúsculas vale');
  await request('/tv/link', { method: 'POST', token: ana.token, body: { code: typed } });
  await request('/tv/link', { method: 'POST', token: ana.token, status: 409, body: { code: pair.code } });
  const approved = await request('/tv/pair/poll', { method: 'POST', body: { secret: pair.secret } });
  equal(approved.status, 'approved');
  ok(typeof approved.token === 'string' && approved.token.length > 20, 'a TV recebe o token');
  equal((await request('/tv/pair/poll', { method: 'POST', body: { secret: pair.secret } })).status, 'expired', 'o token sai uma vez só');
  const anaTv = approved.token;

  // --- O token da TV só serve para o modo TV -------------------------------------------------
  await request('/servers', { token: anaTv, status: 403 });
  await request('/auth/me', { token: anaTv, status: 403 });
  await request('/tv/link', { method: 'POST', token: anaTv, status: 403, body: { code: 'ABCDEFGH' } });
  equal((await request('/tv/me', { token: anaTv })).user.id, ana.user.id, 'a TV sabe de quem é');
  await request('/tv/me', { token: ana.token, status: 401 }); // token do app não é de TV
  const sessions = await request('/auth/sessions', { token: ana.token });
  equal(sessions.filter((s) => s.tv).map((s) => s.device), ['TV · Samsung (Tizen)'], 'a TV aparece nos aparelhos da conta');

  // --- Lives que cada TV vê --------------------------------------------------------------------
  const joaoSocket = await connect(joao.token);
  sockets.push(joaoSocket);
  const joaoGot = record(joaoSocket, ['voice:tv-viewer', 'voice:signal', 'voice:states']);
  const tvA = await connect(anaTv);
  sockets.push(tvA);
  const tvAGot = record(tvA, ['tv:lives', 'tv:ended', 'voice:signal', 'session:revoked']);
  const biaTv = await connect(await pairTv(bia));
  const caioTv = await connect(await pairTv(caio));
  sockets.push(biaTv, caioTv);
  const biaGot = record(biaTv, ['tv:lives']);
  const caioGot = record(caioTv, ['tv:lives']);

  equal(await ack(tvA, 'voice:join', { channelId: voz.id }), 'sem resposta', 'a TV não entra em chamada');
  const joined = await ack(joaoSocket, 'voice:join', { channelId: voz.id }, 3000);
  ok(joined?.ok, `João entrou na chamada: ${JSON.stringify(joined)}`);
  joaoSocket.emit('voice:update', { screen: true });
  const withLive = await waitFor(tvAGot['tv:lives'], (m) => m.lives.length > 0);
  ok(withLive, 'a live aparece sozinha na TV da amiga');
  const live = withLive.lives[0];
  equal(
    { user: live.user.id, server: live.serverName, channel: live.channelName, friend: live.friend, self: live.self, viewers: live.viewers },
    { user: joao.user.id, server: `Sala ${suffix}`, channel: voz.name, friend: true, self: false, viewers: 0 },
  );
  ok(typeof live.since === 'number', 'a live diz desde quando está no ar');
  await sleep(QUIET_MS);
  equal(biaGot['tv:lives'].flatMap((m) => m.lives), [], 'quem não vê o canal não vê a live');
  equal(caioGot['tv:lives'].flatMap((m) => m.lives), [], 'quem não está no servidor não vê a live');
  equal((await ack(caioTv, 'tv:watch', { socketId: live.socketId }, 3000)).error, 'Você não pode assistir a esta transmissão.');

  // --- Assistir ---------------------------------------------------------------------------------
  const watch = await ack(tvA, 'tv:watch', { socketId: live.socketId }, 3000);
  ok(watch?.ok && Array.isArray(watch.iceServers), `a TV começa a assistir: ${JSON.stringify(watch)}`);
  const viewer = await waitFor(joaoGot['voice:tv-viewer'], (m) => m.on);
  equal({ socketId: viewer?.socketId, userId: viewer?.userId }, { socketId: tvA.id, userId: ana.user.id }, 'quem transmite fica sabendo da TV');
  const states = await waitFor(joaoGot['voice:states'], (m) => m.channels[voz.id]?.some((p) => p.tvWatchers?.includes(ana.user.id)));
  ok(states, 'a chamada mostra quem assiste pela TV');
  equal((await waitFor(tvAGot['tv:lives'], (m) => m.lives[0]?.viewers === 1))?.lives[0].viewers, 1, 'a TV conta como espectador');

  // Sinalização: só entre a TV e quem ela assiste.
  joaoSocket.emit('voice:signal', { to: tvA.id, data: { description: { type: 'offer', sdp: 'v=0' } } });
  const offer = await waitFor(tvAGot['voice:signal']);
  equal({ from: offer?.from, type: offer?.data?.description?.type }, { from: joaoSocket.id, type: 'offer' }, 'a oferta chega na TV');
  tvA.emit('voice:signal', { to: joaoSocket.id, data: { description: { type: 'answer', sdp: 'v=0' } } });
  const answer = await waitFor(joaoGot['voice:signal']);
  equal({ from: answer?.from, type: answer?.data?.description?.type }, { from: tvA.id, type: 'answer' }, 'a resposta da TV chega em quem transmite');
  joaoGot['voice:signal'].splice(0);
  biaTv.emit('voice:signal', { to: joaoSocket.id, data: { candidate: {} } });
  await sleep(QUIET_MS);
  equal(joaoGot['voice:signal'], [], 'TV que não assiste não manda sinal');

  // --- Fim da live -------------------------------------------------------------------------------
  joaoGot['voice:tv-viewer'].splice(0);
  joaoSocket.emit('voice:update', { screen: false });
  const ended = await waitFor(tvAGot['tv:ended']);
  equal(ended, { socketId: live.socketId, reason: 'A transmissão terminou.' }, 'a TV fica sabendo que acabou');
  equal((await waitFor(joaoGot['voice:tv-viewer'], (m) => !m.on))?.socketId, tvA.id, 'quem transmitia fica sabendo que a TV saiu');
  ok(await waitFor(tvAGot['tv:lives'], (m) => m.lives.length === 0), 'a lista da TV esvazia');
  equal((await ack(tvA, 'tv:watch', { socketId: live.socketId }, 3000)).error, 'Essa transmissão já terminou.');

  // --- Desconectar a TV ----------------------------------------------------------------------------
  const gone = new Promise((resolve) => tvA.once('disconnect', resolve));
  await request('/tv/logout', { method: 'POST', token: anaTv, status: 204 });
  ok(await Promise.race([gone.then(() => true), sleep(3000).then(() => false)]), 'desconectar derruba a conexão da TV');
  await request('/tv/me', { token: anaTv, status: 401 });
  equal((await request('/auth/sessions', { token: ana.token })).filter((s) => s.tv), [], 'a TV some dos aparelhos');
  await request('/auth/me', { token: ana.token }); // o app da Ana continua conectado

  console.log(`ok - modo TV (${checks} verificações)`);
} finally {
  for (const s of sockets) s.disconnect();
  await pool.end();
}
