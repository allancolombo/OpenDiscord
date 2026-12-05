// "Fulano iniciou tal jogo" (estilo Steam): o evento friend:game que o servidor manda aos amigos
// conectados quando alguém que já está numa chamada abre um jogo aprovado pelo app desktop.
// Rode contra um banco e um app isolados (banco terminado em _test), nunca um banco de produção:
// DATABASE_URL=postgres://.../opendiscord_amigojogo_test FRIEND_GAME_BASE_URL=http://127.0.0.1:3313 node tests/api-amigo-jogando.mjs
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { io } from 'socket.io-client';

const database = process.env.DATABASE_URL;
assert.ok(database && new URL(database).pathname.endsWith('_test'), 'Use a database whose name ends with _test.');
const base = process.env.FRIEND_GAME_BASE_URL ?? 'http://127.0.0.1:3313';
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(base).hostname), 'Só contra um servidor local.');
const pool = new pg.Pool({ connectionString: database });
const VIEW_CHANNEL = 1 << 19;
const QUIET_MS = 900; // tempo esperando para afirmar que nada chegou
let checks = 0;

async function request(path, { token, body, method = 'GET', status = 200 } = {}) {
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json().catch(() => null);
  assert.equal(res.status, status, `${method} ${path}: ${JSON.stringify(data)}`);
  checks++;
  return data;
}
const equal = (a, b, msg) => {
  assert.deepEqual(a, b, msg);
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

const sockets = [];
try {
  const suffix = randomUUID().slice(0, 8);
  const reg = (name) => request('/auth/register', { method: 'POST', status: 201, body: { username: `fg_${name}_${suffix}`, password: 'test-password-123' } });
  const joao = await reg('joao'); // quem joga (dono do servidor)
  const ana = await reg('ana'); // amiga, no mesmo servidor
  const caio = await reg('caio'); // amigo, sem servidor em comum
  const duda = await reg('duda'); // no mesmo servidor, mas não é amiga
  const S = await request('/servers', { method: 'POST', token: joao.token, status: 201, body: { name: `Jogatina ${suffix}` } });
  const now = Date.now();
  for (const u of [ana, duda]) await pool.query('INSERT INTO members (server_id, user_id, joined_at) VALUES ($1, $2, $3)', [S.id, u.user.id, now]);
  const full = await request(`/servers/${S.id}`, { token: joao.token });
  const geral = full.channels.find((c) => c.type === 'voice');
  assert.ok(geral, 'o servidor novo tem um canal de voz');
  const secreto = await request(`/servers/${S.id}/channels`, { method: 'POST', token: joao.token, status: 201, body: { name: 'Secreto', type: 'voice' } });
  // A Ana não vê o canal Secreto (mas continua no servidor).
  await pool.query(`INSERT INTO channel_overwrites (channel_id, target_type, target_id, allow, deny) VALUES ($1, 'member', $2, 0, $3)`, [secreto.id, ana.user.id, VIEW_CHANNEL]);

  // Amizades: João ↔ Ana e João ↔ Caio.
  for (const friend of [ana, caio]) {
    await request('/me/relationships', { method: 'POST', token: joao.token, status: 201, body: { username: friend.user.username } });
    await request(`/me/relationships/${joao.user.id}`, { method: 'PUT', token: friend.token });
  }

  // Jogos já aprovados e já pesquisados (sem ir à Steam/IGDB). O primeiro activity:set de cada um
  // relê a linha do banco para o cache do servidor.
  const games = { alpha: 'Alpha Arena', beta: 'Beta Blast', gama: 'Gama Rally', delta: 'Delta Duel', eps: 'Epsilon Ops', zeta: 'Zeta Zone', eta: 'Eta Escape', teta: 'Teta Tactics' };
  const exe = (k) => `fg-${k}-${suffix}.exe`;
  for (const [k, name] of Object.entries(games)) {
    await pool.query(
      `INSERT INTO games (exe, name, status, first_seen, last_seen, seen_count, looked_up_at, color) VALUES ($1, $2, 'approved', $3, $3, 0, $3, '#e76624')`,
      [exe(k), name, now],
    );
  }
  await pool.query(`INSERT INTO games (exe, name, status, first_seen, last_seen, seen_count, looked_up_at) VALUES ($1, 'Pendente', 'pending', $2, $2, 0, $2)`, [exe('pend'), now]);

  const joaoSocket = await connect(joao.token);
  const received = { joao: [], ana: [], caio: [], duda: [] };
  for (const [name, u] of Object.entries({ joao, ana, caio, duda })) {
    const s = name === 'joao' ? joaoSocket : await connect(u.token);
    if (s !== joaoSocket) sockets.push(s);
    s.on('friend:game', (msg) => received[name].push(msg));
  }
  sockets.push(joaoSocket);
  const clear = () => Object.values(received).forEach((l) => l.splice(0));
  const play = (k) => joaoSocket.emit('activity:set', { exe: k ? exe(k) : null, title: k ? games[k] : null });
  const join = (channelId) => new Promise((resolve) => joaoSocket.emit('voice:join', { channelId }, resolve));
  const setStatus = (status) => request('/me/status', { method: 'PATCH', token: joao.token, body: { status } });
  async function waitFor(name, n = 1) {
    for (let i = 0; i < 40 && received[name].length < n; i++) await sleep(50);
    return received[name];
  }
  const nothing = async (msg) => {
    await sleep(QUIET_MS);
    equal({ ana: received.ana.length, caio: received.caio.length, duda: received.duda.length, joao: received.joao.length }, { ana: 0, caio: 0, duda: 0, joao: 0 }, msg);
  };

  // --- Abriu o jogo antes de entrar na chamada: ninguém é avisado -----------------------
  play('alpha');
  await nothing('jogo aberto fora de chamada não avisa');
  const joined = await join(geral.id);
  assert.ok(joined?.ok, `entrou na chamada: ${JSON.stringify(joined)}`);
  checks++;
  await nothing('entrar na chamada com o jogo já aberto não avisa');

  // --- Na chamada, abriu um jogo: amigos avisados, com o lugar que cada um pode ver -------
  play(null);
  await sleep(200);
  play('beta');
  const [toAna] = await waitFor('ana');
  const [toCaio] = await waitFor('caio');
  equal(toAna?.game?.name, 'Beta Blast', 'a amiga recebe o jogo');
  equal(toAna.game.color, '#e76624');
  equal(toAna.user.id, joao.user.id);
  equal(toAna.user.displayName, joao.user.displayName);
  equal(toAna.place, { serverId: S.id, serverName: `Jogatina ${suffix}`, channelId: geral.id, channelName: geral.name }, 'mesmo servidor: canal e servidor');
  equal(toCaio?.game?.name, 'Beta Blast', 'o amigo sem servidor em comum também recebe');
  equal(toCaio.place, null, '…mas sem servidor nem canal');
  await sleep(300);
  equal(received.duda, [], 'quem não é amigo não recebe (mesmo no mesmo servidor)');
  equal(received.joao, [], 'quem jogou não recebe o próprio aviso');
  equal(received.ana.length, 1, 'um aviso só');
  clear();

  // Fechou e abriu de novo logo em seguida (jogo reiniciado, app reconectado): não repete.
  play(null);
  await sleep(200);
  play('beta');
  await nothing('reabrir o mesmo jogo em seguida não avisa de novo');

  // Trocou direto para outro jogo: avisa.
  play('gama');
  equal((await waitFor('ana'))[0]?.game?.name, 'Gama Rally', 'trocar de jogo na chamada avisa');
  clear();

  // Jogo ainda não aprovado pelo admin: ninguém fica sabendo.
  play('pend');
  await nothing('jogo pendente não avisa');

  // --- Status de quem joga -----------------------------------------------------------------
  await setStatus('dnd');
  await sleep(200);
  play('delta');
  await nothing('não perturbe: não avisa');
  await setStatus('invisible');
  await sleep(200);
  play('eps');
  await nothing('invisível: não avisa');
  await setStatus('idle');
  await sleep(200);
  clear();
  play('zeta');
  equal((await waitFor('ana'))[0]?.game?.name, 'Zeta Zone', 'ausente: avisa');
  await setStatus('online');
  await sleep(200);
  clear();

  // --- Canal que a amiga não vê: só o servidor ---------------------------------------------
  const moved = await join(secreto.id);
  assert.ok(moved?.ok, `trocou de canal: ${JSON.stringify(moved)}`);
  checks++;
  await sleep(200);
  clear();
  play('eta');
  equal((await waitFor('ana'))[0]?.place, { serverId: S.id, serverName: `Jogatina ${suffix}`, channelId: null, channelName: null }, 'canal escondido: só o servidor');
  equal((await waitFor('caio'))[0]?.place, null);
  clear();

  // --- Saiu da chamada: não avisa mais -----------------------------------------------------
  joaoSocket.emit('voice:leave');
  await sleep(200);
  play('teta');
  await nothing('fora da chamada não avisa');

  console.log(`ok - amigo iniciou jogo (${checks} verificações)`);
} finally {
  for (const s of sockets) s.disconnect();
  await pool.end();
}
