// Painel geral do superadmin (Início › Comunidades › Admin): GET /api/admin/stats, o tempo de uso por
// hora (user_usage) e o online por servidor sem contar superadmin e bots.
// Rode contra um banco e um app isolados (banco terminado em _test), nunca um banco de produção:
// DATABASE_URL=postgres://.../opendiscord_adminstats_test ADMIN_STATS_BASE_URL=http://127.0.0.1:3312 node tests/api-painel-admin.mjs
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { io } from 'socket.io-client';

const database = process.env.DATABASE_URL;
assert.ok(database && new URL(database).pathname.endsWith('_test'), 'Use a database whose name ends with _test.');
const base = process.env.ADMIN_STATS_BASE_URL ?? 'http://127.0.0.1:3312';
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(base).hostname), 'Só contra um servidor local.');
const pool = new pg.Pool({ connectionString: database });
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const SAMPLE = 5 * MIN;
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
const stats = (token, q, status) =>
  request(`/admin/stats?from=${q.from}&to=${q.to}&prevFrom=${q.prevFrom}&prevTo=${q.prevTo}&tz=${q.tz ?? 0}`, { token, status });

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
  const reg = (name) => request('/auth/register', { method: 'POST', status: 201, body: { username: `pa_${name}_${suffix}`, password: 'test-password-123' } });
  const ana = await reg('ana');
  const beto = await reg('beto');
  const adm = await reg('adm');
  const S1 = await request('/servers', { method: 'POST', token: ana.token, status: 201, body: { name: `Painel um ${suffix}` } });
  const S2 = await request('/servers', { method: 'POST', token: ana.token, status: 201, body: { name: `Painel dois ${suffix}` } });
  await pool.query('INSERT INTO members (server_id, user_id, joined_at) VALUES ($1, $2, $3)', [S1.id, beto.user.id, Date.now()]);
  // Conectada desde já: o tempo de uso dela entra em user_usage no laço de cada minuto.
  sockets.push(await connect(ana.token));

  // --- Só superadmin --------------------------------------------------------------
  const day0 = Math.floor(Date.now() / DAY) * DAY - 10 * DAY; // meia-noite UTC, 10 dias atrás
  const win = { from: day0, to: day0 + 2 * DAY, prevFrom: day0 - 2 * DAY, prevTo: day0 };
  await stats(ana.token, win, 403);
  await pool.query('UPDATE users SET is_superadmin = TRUE WHERE id = $1', [adm.user.id]);
  // A lista de superadmins é relida a cada minuto.
  let allowed = false;
  for (let i = 0; i < 75 && !allowed; i++) {
    const res = await fetch(`${base}/api/admin/stats?from=${win.from}&to=${win.to}&prevFrom=${win.prevFrom}&prevTo=${win.prevTo}`, { headers: { Authorization: `Bearer ${adm.token}` } });
    allowed = res.status === 200;
    if (!allowed) await sleep(1000);
  }
  assert.ok(allowed, 'o superadmin passa a ver o painel');
  checks++;
  await stats(adm.token, { ...win, to: win.from }, 400);
  await stats(adm.token, { ...win, from: win.to - 200 * DAY }, 400);

  // --- Números de um período no passado (amostras gravadas à mão) ------------------
  const t20 = day0 + 20 * HOUR;
  await pool.query('INSERT INTO app_stats (at, online, in_voice) VALUES ($1, 4, 2), ($2, 6, 3), ($3, 2, 0)', [t20, t20 + SAMPLE, day0 + 30 * HOUR]);
  await pool.query(
    'INSERT INTO user_usage (user_id, hour, online_ms, voice_ms) VALUES ($1, $4, $5, $6), ($2, $7, $8, 0), ($3, $4, $9, 0)',
    [ana.user.id, beto.user.id, adm.user.id, t20, HOUR, 30 * MIN, t20 + HOUR, 30 * MIN, 10 * MIN],
  );
  await pool.query(
    'INSERT INTO server_stats (server_id, at, online, in_voice) VALUES ($1, $3, 3, 1), ($1, $4, 5, 2), ($2, $3, 1, 0)',
    [S1.id, S2.id, t20, t20 + SAMPLE],
  );
  const exe = `painel_${suffix}.exe`;
  await pool.query("INSERT INTO games (exe, name, status, first_seen, last_seen) VALUES ($1, 'Jogo do Painel', 'approved', $2, $2)", [exe, day0]);
  await pool.query(
    "INSERT INTO game_sessions (id, user_id, exe, started_at, ended_at) VALUES ($1, $3, $5, $6, $7), ($2, $4, $5, $8, $9)",
    [`gs_${suffix}_1`, `gs_${suffix}_2`, ana.user.id, beto.user.id, exe, day0 + 19 * HOUR, day0 + 21 * HOUR, day0 - HOUR, day0 + HOUR],
  );
  const { rows: chans } = await pool.query("SELECT id FROM channels WHERE server_id = $1 AND type = 'text' ORDER BY position LIMIT 1", [S1.id]);
  for (const at of [t20, t20 + MIN, t20 + 2 * MIN, day0 + 50 * HOUR]) {
    await pool.query('INSERT INTO messages (channel_id, author_id, content, created_at) VALUES ($1, $2, $3, $4)', [chans[0].id, ana.user.id, 'oi', at]);
  }

  const s = await stats(adm.token, win);
  equal(s.bucket, HOUR, 'dois dias: média por hora');
  equal(s.current.usageMs, HOUR + 30 * MIN + 10 * MIN, 'tempo de uso somado do período');
  equal(s.current.voiceMs, 30 * MIN);
  equal(s.current.active, 3, 'quem tem tempo de uso no período');
  equal(s.current.gamesMs, 3 * HOUR, 'jogo cortado no começo do período');
  equal(s.current.games, 1);
  equal(s.current.peak, { online: 6, at: t20 + SAMPLE }, 'pico das amostras do Concord todo');
  equal(s.current.messages, 3, 'só as mensagens dentro do período');
  equal(s.previous.gamesMs, HOUR, 'o período anterior recebe a outra metade da sessão');
  equal(s.previous.messages, 0);
  equal(s.since.usage, t20);
  equal(s.since.online, t20);
  const { rows: acc } = await pool.query('SELECT COUNT(*)::int AS n FROM users WHERE NOT is_bot AND deleted_at IS NULL');
  equal(s.accounts, acc[0].n, 'contas sem bots');
  equal(s.timeline, [
    { at: t20, online: 5, inVoice: 2.5 },
    { at: day0 + 30 * HOUR, online: 2, inVoice: 0 },
  ]);
  equal(s.heatFrom, win.to - 7 * DAY, 'mapa de horários com pelo menos 7 dias');
  const dow = new Date(t20).getUTCDay();
  equal(s.heat[dow][20], 5, 'mapa de horários no fuso pedido (UTC)');
  equal(s.servers.map((v) => v.id), [S1.id, S2.id], 'servidores pelo tempo somado online');
  equal(s.servers[0].personMs, 8 * SAMPLE);
  equal(s.servers[0].peak, 5);
  equal(s.servers[0].voiceMs, 3 * SAMPLE);
  equal(s.servers[0].members, 2, 'membros sem o superadmin e sem o Lorito');
  equal(s.users.map((u) => u.user.id), [ana.user.id, beto.user.id, adm.user.id], 'quem mais usa');
  equal(s.users[0].gamesMs, 2 * HOUR);
  equal(s.users[0].online, true, 'a Ana está conectada');
  equal(s.users[1].online, false);
  equal(typeof s.users[1].platform, 'string');
  equal(s.games, [{ name: 'Jogo do Painel', icon: null, color: null, ms: 3 * HOUR, players: 2 }]);

  // Fuso de Brasília (UTC−3): 20h UTC vira 17h.
  const br = await stats(adm.token, { ...win, tz: -180 });
  equal(br.heat[new Date(t20 - 3 * HOUR).getUTCDay()][17], 5, 'mapa de horários no fuso de quem vê');
  equal(br.timeline[0].at, t20);

  // --- Online por servidor: superadmin e bots não contam ----------------------------
  sockets.push(await connect(adm.token));
  await sleep(500);
  const insights = await request(`/servers/${S1.id}/insights?days=1`, { token: ana.token });
  equal(insights.now.online, 1, 'só a Ana: o superadmin (fora de chamada) e o Lorito não contam');

  // --- Tempo de uso por hora gravado a cada minuto ---------------------------------
  let row = null;
  for (let i = 0; i < 80 && !row; i++) {
    const { rows } = await pool.query('SELECT hour, online_ms FROM user_usage WHERE user_id = $1 AND hour > $2', [ana.user.id, Date.now() - 2 * HOUR]);
    row = rows[0] ?? null;
    if (!row) await sleep(1000);
  }
  assert.ok(row && Number(row.online_ms) > 0, 'o tempo de uso da Ana entrou em user_usage');
  equal(Number(row.hour) % HOUR, 0, 'hora cheia');
  const { rows: bots } = await pool.query('SELECT COUNT(*)::int AS n FROM user_usage x JOIN users u ON u.id = x.user_id WHERE u.is_bot');
  equal(bots[0].n, 0, 'bots não entram em user_usage');

  console.log(`ok: ${checks} conferências`);
} finally {
  for (const s of sockets) s.close();
  await pool.end();
}
