// U8/U9/D7 + Início: insígnias, personalização do perfil e "jogando agora" por servidor.
// Rode contra um banco e um app isolados, nunca um banco de produção. O app precisa de
// BADGE_STAR_ONE_IN=1 (a Estrela Cadente sai no primeiro minuto) para este teste:
// DATABASE_URL=postgres://.../opendiscord_u8_test U8_BASE_URL=http://127.0.0.1:3311 node tests/api-u8.mjs
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { io } from 'socket.io-client';

const database = process.env.DATABASE_URL;
assert.ok(database && new URL(database).pathname.endsWith('_test'), 'Use a database whose name ends with _test.');
const base = process.env.U8_BASE_URL ?? 'http://127.0.0.1:3311';
const pool = new pg.Pool({ connectionString: database });
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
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
const ok = (v, msg) => {
  assert.ok(v, msg);
  checks++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const badge = (profile, id) => profile.badges.find((b) => b.id === id);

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

const sockets = [];
try {
  const suffix = randomUUID().slice(0, 8);
  const reg = (name) => request('/auth/register', { method: 'POST', status: 201, body: { username: `u8_${name}_${suffix}`, password: 'test-password-123' } });
  const ana = await reg('ana');
  const bia = await reg('bia');
  const adm = await reg('adm');
  const S1 = await request('/servers', { method: 'POST', token: ana.token, status: 201, body: { name: `U8 um ${suffix}` } });
  const S2 = await request('/servers', { method: 'POST', token: ana.token, status: 201, body: { name: `U8 dois ${suffix}` } });
  for (const s of [S1, S2]) await pool.query('INSERT INTO members (server_id, user_id, joined_at) VALUES ($1, $2, $3)', [s.id, bia.user.id, Date.now()]);

  // --- Catálogo ---------------------------------------------------------------
  const catalog = await request('/badges', { token: ana.token });
  equal(catalog.tiers.length, 8);
  equal(catalog.tiers[0], 'Novato');
  // U10: depois das fixas vêm as datas comemorativas (natal-2026…), que dependem do dia.
  const fixed = catalog.badges.filter((b) => b.kind !== 'event');
  equal(fixed.map((b) => b.id), ['games', 'wins', 'losses', 'online', 'voice', 'age', 'ideas', 'collector', 'beta', 'honor', 'star', 'creator', 'turbo', 'dev']);
  equal(catalog.badges.find((b) => b.id === 'games').thresholds[0], 10 * HOUR);
  equal(catalog.badges.find((b) => b.id === 'wins').noun, ['vitória', 'vitórias']);
  equal(catalog.badges.find((b) => b.id === 'losses').thresholds[0], 10);
  equal(fixed.filter((b) => b.grantable).map((b) => b.id), ['beta', 'honor', 'creator']);

  // --- Beta automática e progresso só no próprio perfil ------------------------
  let mine = await request(`/users/${ana.user.id}/profile`, { token: ana.token });
  ok(badge(mine, 'beta'), 'beta aberto: conta nova ganha a insígnia do beta');
  ok(mine.progress && typeof mine.progress.games === 'number', 'próprio perfil traz o progresso');
  equal(mine.style, { theme: null, decoration: null, effect: null, nameFont: null, nameColor: null, hiddenBadges: [] });
  let seen = await request(`/users/${ana.user.id}/profile`, { token: bia.token });
  equal(seen.progress, undefined);
  ok(badge(seen, 'beta'));

  // --- Insígnias de nível --------------------------------------------------------
  const exe = `u8game-${suffix}.exe`;
  const now = Date.now();
  await pool.query("INSERT INTO games (exe, name, status, first_seen, last_seen, seen_count) VALUES ($1, 'U8 Game', 'approved', $2, $2, 1)", [exe, now]);
  // 12 h jogadas num jogo aprovado → Novato (10 h). Jogo pendente não conta.
  await pool.query('INSERT INTO game_sessions (id, user_id, exe, started_at, ended_at) VALUES ($1, $2, $3, $4, $5)', [randomUUID(), ana.user.id, exe, now - 20 * HOUR, now - 8 * HOUR]);
  await pool.query("INSERT INTO games (exe, name, status, first_seen, last_seen, seen_count) VALUES ($1, 'Pendente', 'pending', $2, $2, 1)", [`pend-${exe}`, now]);
  await pool.query('INSERT INTO game_sessions (id, user_id, exe, started_at, ended_at) VALUES ($1, $2, $3, $4, $5)', [randomUUID(), ana.user.id, `pend-${exe}`, now - 900 * HOUR, now]);
  await pool.query('INSERT INTO user_stats (user_id, online_ms, voice_ms) VALUES ($1, $2, $3)', [ana.user.id, 160 * HOUR, 4 * HOUR]);
  await pool.query('UPDATE users SET created_at = $2 WHERE id = $1', [ana.user.id, now - 40 * DAY]);
  mine = await request(`/users/${ana.user.id}/profile`, { token: ana.token });
  equal(badge(mine, 'games').tier, 1, 'Jogatina: 12 h = Novato');
  ok(Math.abs(badge(mine, 'games').value - 12 * HOUR) < 60_000, 'valor de jogo = 12 h (sem o jogo pendente)');
  equal(badge(mine, 'online').tier, 3, 'Presença: 160 h = Veterano');
  equal(badge(mine, 'voice'), undefined, 'Resenha: 4 h ainda não chega em 5 h');
  ok(mine.progress.voice >= 4 * HOUR, 'progresso da Resenha aparece mesmo sem a insígnia');
  equal(badge(mine, 'age').tier, 2, 'Raízes: 40 dias = Aprendiz');
  // Subir de nível troca o nível e a data.
  await pool.query('INSERT INTO game_sessions (id, user_id, exe, started_at, ended_at) VALUES ($1, $2, $3, $4, $5)', [randomUUID(), ana.user.id, exe, now - 100 * HOUR, now - 50 * HOUR]);
  mine = await request(`/users/${ana.user.id}/profile`, { token: ana.token });
  equal(badge(mine, 'games').tier, 2, 'Jogatina: 62 h = Aprendiz');

  // --- Personalização (U9) e insígnias ocultas -----------------------------------
  await request('/me/profile-style', { method: 'PUT', token: ana.token, status: 400, body: { theme: { primary: 'red', accent: '#000000' } } });
  await request('/me/profile-style', { method: 'PUT', token: ana.token, status: 400, body: { decoration: 'nao-existe' } });
  await request('/me/profile-style', { method: 'PUT', token: ana.token, status: 400, body: { hiddenBadges: ['xyz'] } });
  const style = await request('/me/profile-style', {
    method: 'PUT',
    token: ana.token,
    body: { theme: { primary: '#1D6F6C', accent: '#0f2a33' }, decoration: 'aurora', effect: 'neve', nameFont: 'serifa', nameColor: { from: '#ffffff', to: '#10b4af' }, hiddenBadges: ['games'] },
  });
  equal(style.theme, { primary: '#1d6f6c', accent: '#0f2a33' }, 'cores em minúsculas');
  seen = await request(`/users/${ana.user.id}/profile`, { token: bia.token });
  equal(seen.style.decoration, 'aurora');
  equal(badge(seen, 'games'), undefined, 'oculta não vai para os outros');
  mine = await request(`/users/${ana.user.id}/profile`, { token: ana.token });
  equal(badge(mine, 'games').hidden, true, 'a dona vê a oculta marcada');

  // --- Honraria: só superadmin dá -------------------------------------------------
  await request(`/admin/users/${ana.user.id}/badges/honor`, { method: 'PUT', token: bia.token, status: 403, body: { note: 'x' } });
  await pool.query('UPDATE users SET is_superadmin = TRUE WHERE id = $1', [adm.user.id]);
  const anaSocket = await connect(ana.token);
  sockets.push(anaSocket);
  const star = nextEvent(anaSocket, 'badge:unlocked', (p) => p.badge === 'star', 75_000);
  // A lista de superadmins é relida a cada minuto.
  let granted = false;
  for (let i = 0; i < 75 && !granted; i++) {
    const res = await fetch(`${base}/api/admin/users/${ana.user.id}/badges/honor`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adm.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: 'Ajudou a testar as insígnias' }),
    });
    granted = res.status === 200;
    if (!granted) await sleep(1000);
  }
  ok(granted, 'superadmin consegue dar a Honraria');
  await request(`/admin/users/${ana.user.id}/badges/star`, { method: 'PUT', token: adm.token, status: 400, body: {} });
  await request(`/admin/users/${ana.user.id}/badges/nada`, { method: 'PUT', token: adm.token, status: 404, body: {} });
  seen = await request(`/users/${ana.user.id}/profile`, { token: bia.token });
  equal(badge(seen, 'honor').note, 'Ajudou a testar as insígnias');
  equal(badge(seen, 'honor').grantedBy, adm.user.displayName);
  // Tirar o beta: ele não volta sozinho.
  await request(`/admin/users/${ana.user.id}/badges/beta`, { method: 'DELETE', token: adm.token, status: 204 });
  await request(`/admin/users/${ana.user.id}/badges/beta`, { method: 'DELETE', token: adm.token, status: 404 });
  mine = await request(`/users/${ana.user.id}/profile`, { token: ana.token });
  equal(badge(mine, 'beta'), undefined, 'beta tirado não volta na reavaliação');
  // --- Mente Brilhante: ideias marcadas como feitas, sem as anônimas ----------------
  await request('/ideas', { method: 'POST', token: bia.token, status: 201, body: { text: `Ideia com nome ${suffix}` } });
  const ideas = await request('/ideas', { method: 'POST', token: bia.token, status: 201, body: { text: `Ideia anônima ${suffix}`, anonymous: true } });
  const idea = (text) => ideas.find((i) => i.text === `${text} ${suffix}`).id;
  seen = await request(`/users/${bia.user.id}/profile`, { token: ana.token });
  equal(badge(seen, 'ideas'), undefined, 'mandar ideia ainda não dá a insígnia');
  await request(`/admin/ideas/${idea('Ideia anônima')}`, { method: 'PATCH', token: adm.token, body: { done: true } });
  seen = await request(`/users/${bia.user.id}/profile`, { token: ana.token });
  equal(badge(seen, 'ideas'), undefined, 'ideia anônima aprovada não conta');
  await request(`/admin/ideas/${idea('Ideia com nome')}`, { method: 'PATCH', token: adm.token, body: { done: true } });
  seen = await request(`/users/${bia.user.id}/profile`, { token: ana.token });
  equal([badge(seen, 'ideas').tier, badge(seen, 'ideas').value], [1, 1], 'uma ideia aprovada = Novato');

  // --- Desenvolvedor do Concord: automática pelo nome, que ninguém mais pode pegar ---
  await request('/auth/register', { method: 'POST', status: 409, body: { username: 'GatoMaconha', password: 'test-password-123' } });
  equal(badge(seen, 'creator'), undefined);
  await pool.query("DELETE FROM user_badges WHERE badge = 'creator'");
  await pool.query("UPDATE users SET username = 'x_' || substr(id, 1, 12) WHERE lower(username) = 'gatomaconha'");
  await pool.query("UPDATE users SET username = 'GatoMaconha' WHERE id = $1", [bia.user.id]);
  seen = await request(`/users/${bia.user.id}/profile`, { token: ana.token });
  equal(seen.badges[0].id, 'creator', 'chega sozinha e vem primeiro');
  await request(`/admin/users/${bia.user.id}/badges/creator`, { method: 'DELETE', token: adm.token, status: 204 });
  seen = await request(`/users/${bia.user.id}/profile`, { token: ana.token });
  equal(badge(seen, 'creator'), undefined, 'tirada pela administração, não volta sozinha');

  // Dar de novo avisa a pessoa.
  const back = nextEvent(anaSocket, 'badge:unlocked', (p) => p.badge === 'beta');
  await request(`/admin/users/${ana.user.id}/badges/beta`, { method: 'PUT', token: adm.token, body: {} });
  equal((await back).tier, 1);
  const holders = (await request('/badges', { token: ana.token })).holders;
  ok(holders.honor >= 1 && holders.beta >= 1);

  // --- Início: jogando agora só no servidor da chamada ------------------------------
  const biaSocket = await connect(bia.token);
  sockets.push(biaSocket);
  const playExe = `u8play-${suffix}.exe`;
  biaSocket.emit('activity:set', { exe: playExe, title: 'U8 Play' });
  for (let i = 0; i < 50; i++) {
    if ((await pool.query('SELECT 1 FROM games WHERE exe = $1', [playExe])).rowCount) break;
    await sleep(100);
  }
  await request(`/admin/games/${encodeURIComponent(playExe)}`, { method: 'PATCH', token: adm.token, body: { status: 'approved', name: 'U8 Play' } });
  const games = (o, s) => o.servers.find((x) => x.id === s.id).games;
  let overview = await request('/me/overview', { token: ana.token });
  equal(games(overview, S1), [], 'jogando fora de chamada não aparece no servidor');
  equal(games(overview, S2), []);
  const s1 = await request(`/servers/${S1.id}`, { token: bia.token });
  const voice = s1.channels.find((c) => c.type === 'voice');
  const joined = await new Promise((resolve) => biaSocket.emit('voice:join', { channelId: voice.id }, resolve));
  ok(joined.ok, `entrou na chamada: ${JSON.stringify(joined)}`);
  overview = await request('/me/overview', { token: ana.token });
  equal(games(overview, S1).map((g) => [g.name, g.players]), [['U8 Play', 1]], 'na chamada do servidor 1: aparece lá');
  equal(games(overview, S2), [], 'e só lá (antes aparecia em todos os servidores em comum)');

  // --- Triunfo e Resiliência: resultado das partidas que o app manda ------------------
  // 9 vitórias antigas no Valorant; a 10ª chega pelo placar do CS2 e dá o Triunfo na hora.
  const t0 = Date.now();
  for (let i = 0; i < 9; i++) {
    const at = t0 - (30 - i) * DAY;
    await pool.query('INSERT INTO game_results (user_id, game, ended_at, won, recorded_at) VALUES ($1, $2, $3, TRUE, $3)', [bia.user.id, 'valorant', at]);
  }
  const rows = async () => Number((await pool.query('SELECT COUNT(*) AS n FROM game_results WHERE user_id = $1', [bia.user.id])).rows[0].n);
  const waitRows = async (n) => {
    for (let i = 0; i < 50 && (await rows()) !== n; i++) await sleep(100);
    return rows();
  };
  const triunfo = nextEvent(biaSocket, 'badge:unlocked', (p) => p.badge === 'wins');
  const cs2Last = (won, endedAt) => ({ state: 'MENU', last: { won, ally: 13, enemy: 8, kills: 20, deaths: 10, assists: 3, mvps: 2, map: 'de_mirage', mode: 'competitive', endedAt } });
  biaSocket.emit('activity:detail', { detail: 'partida 1', cs2: cs2Last(true, t0 - 60_000) });
  equal((await triunfo).tier, 1, 'Triunfo: 10 vitórias = Novato, avisado na hora');
  equal(await rows(), 10);
  // Repetida, colada na anterior (menos de 5 min), personalizada ou antiga demais: não contam.
  const valLast = (won, endedAt, custom) => ({ state: 'MENU', last: { won, ally: 13, enemy: 5, kills: 1, deaths: 1, assists: 1, map: 'Ascent', queue: 'Competitivo', endedAt, custom } });
  biaSocket.emit('activity:detail', {
    detail: 'partida 2',
    cs2: cs2Last(false, t0),
    valorant: valLast(false, t0 - 30_000, true),
    deadlock: { wins: 0, losses: 0, last: { won: true, endedAt: t0 - 13 * HOUR } },
  });
  await sleep(800);
  equal(await rows(), 10, 'colada, personalizada e antiga ficam de fora');
  biaSocket.emit('activity:detail', { detail: 'partida 3', valorant: valLast(false, t0 - 30_000, false) });
  equal(await waitRows(11), 11, 'derrota nova no Valorant entra');
  seen = await request(`/users/${bia.user.id}/profile`, { token: ana.token });
  equal(badge(seen, 'wins').value, 10);
  equal(badge(seen, 'wins').byGame, { valorant: 9, cs2: 1 });
  equal(badge(seen, 'losses'), undefined, 'Resiliência: 1 derrota ainda não chega em 10');
  const biaMine = await request(`/users/${bia.user.id}/profile`, { token: bia.token });
  equal(biaMine.progress.losses, 1);
  equal(biaMine.progressByGame, { wins: { valorant: 9, cs2: 1 }, losses: { valorant: 1 } });

  // --- Estrela Cadente e tempo online (laço de 1 minuto) -----------------------------
  equal((await star).tier, 1, 'Estrela Cadente sorteada (BADGE_STAR_ONE_IN=1)');
  // O tempo da Bia entra no próximo minuto depois que ela conectou e entrou na chamada.
  let stats;
  for (let i = 0; i < 75; i++) {
    stats = (await pool.query('SELECT online_ms, voice_ms FROM user_stats WHERE user_id = $1', [bia.user.id])).rows[0];
    if (stats && Number(stats.voice_ms) > 0) break;
    await sleep(1000);
  }
  ok(stats && Number(stats.online_ms) > 0, `tempo online gravado: ${JSON.stringify(stats)}`);
  ok(Number(stats.voice_ms) > 0, 'tempo em chamada gravado');

  console.log(`U8 ok: ${checks} verificações.`);
} finally {
  for (const s of sockets) s.disconnect();
  await pool.end();
}
