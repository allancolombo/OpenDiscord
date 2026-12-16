// Run against an isolated database and app, never a production database.
// DATABASE_URL=postgres://.../opendiscord_b2_test B2_BASE_URL=http://127.0.0.1:3310 node tests/api-b2.mjs
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';
import { io } from 'socket.io-client';

const database = process.env.DATABASE_URL;
assert.ok(database && new URL(database).pathname.endsWith('_test'), 'Use a database whose name ends with _test.');
const base = process.env.B2_BASE_URL ?? 'http://127.0.0.1:3310';
const pool = new pg.Pool({ connectionString: database });
let checks = 0;
async function request(path, { token, bot, body, method = 'GET', status = 200 } = {}) {
  const auth = bot ? `Bot ${bot}` : token ? `Bearer ${token}` : null;
  const res = await fetch(`${base}/api${path}`, {
    method, headers: { ...(auth ? { Authorization: auth } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json().catch(() => null);
  assert.equal(res.status, status, `${method} ${path}: ${JSON.stringify(data)}`);
  checks++;
  return data;
}
const equal = (a, b) => { assert.deepEqual(a, b); checks++; };
const ok = (v, msg) => { assert.ok(v, msg); checks++; };
function connect(token) {
  const socket = io(base, { auth: { token }, transports: ['websocket'], reconnection: false });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Socket connection timeout')), 5000);
    socket.once('connect', () => { clearTimeout(timer); resolve(socket); });
    socket.once('connect_error', (err) => { clearTimeout(timer); reject(err); });
  });
}
function once(socket, event, ms = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Missing ${event}`)), ms);
    socket.once(event, (data) => { clearTimeout(timer); resolve(data); });
  });
}

const P = { MANAGE_SERVER: 1 << 1, KICK: 1 << 4, BAN: 1 << 5, SEND: 1 << 7, MANAGE_MESSAGES: 1 << 8, VIEW: 1 << 19 };
let serverId;
let owner;
let botSocket;
try {
  const suffix = randomUUID().slice(0, 8);
  owner = await request('/auth/register', { method: 'POST', status: 201, body: { username: `b2_owner_${suffix}`, password: 'test-password-123' } });
  const member = await request('/auth/register', { method: 'POST', status: 201, body: { username: `b2_member_${suffix}`, password: 'test-password-123' } });
  const server = await request('/servers', { method: 'POST', token: owner.token, status: 201, body: { name: `B2 test ${suffix}` } });
  serverId = server.id;
  const details = await request(`/servers/${serverId}`, { token: owner.token });
  const channel = details.channels.find((c) => c.type === 'text');

  // Criar bots depende de autorização: sem ela, 403. A pessoa pede e a administração aprova
  // (aqui, direto no banco: o teste não tem superadmin).
  await request('/applications', { method: 'POST', token: owner.token, status: 403, body: { name: 'Sem autorização' } });
  equal((await request('/bots/access', { token: owner.token })).status, 'none');
  await request('/bots/access', { method: 'POST', token: owner.token, status: 400, body: { reason: 'curto' } });
  equal((await request('/bots/access', { method: 'POST', token: owner.token, status: 201, body: { reason: 'Bot do teste automático da B2.' } })).status, 'pending');
  await request('/bots/access', { method: 'POST', token: owner.token, status: 409, body: { reason: 'Pedindo de novo sem esperar.' } });
  await request('/applications', { method: 'POST', token: owner.token, status: 403, body: { name: 'Ainda esperando' } });
  await request('/admin/bot-requests', { token: owner.token, status: 403 });
  await pool.query("UPDATE bot_access SET status = 'approved', decided_at = $2 WHERE user_id = $1", [owner.user.id, Date.now()]);
  equal((await request('/bots/access', { token: owner.token })).status, 'approved');

  // Criar a aplicação: só com sessão de pessoa, nome válido, token mostrado uma vez e guardado como hash.
  await request('/applications', { method: 'POST', status: 401, body: { name: 'Sem login' } });
  await request('/applications', { method: 'POST', token: owner.token, status: 400, body: { name: 'X' } });
  const app = await request('/applications', { method: 'POST', token: owner.token, status: 201, body: { name: 'Robô de Teste', description: 'B2' } });
  const botId = app.id;
  let token = app.token;
  equal(Buffer.from(token.split('.')[0], 'base64url').toString(), botId);
  equal(app.bot.bot, true);
  ok(/^[a-z0-9_.]{3,32}$/.test(app.bot.username), `username ${app.bot.username}`);
  const row = (await pool.query('SELECT a.token_hash, u.is_bot, u.email FROM applications a JOIN users u ON u.id = a.id WHERE a.id = $1', [botId])).rows[0];
  equal(row.token_hash, createHash('sha256').update(token).digest('hex'));
  equal(row.is_bot, true);
  equal(row.email, null);
  const list = await request('/applications', { token: owner.token });
  equal(list.length, 1);
  equal('token' in list[0], false);
  await request('/auth/login', { method: 'POST', status: 401, body: { username: app.bot.username, password: '!' } });

  // Privada: só o dono vê a tela de autorização.
  await request(`/applications/${botId}`, { method: 'PATCH', token: owner.token, body: { public: false } });
  await request(`/applications/${botId}/authorize`, { token: member.token, status: 404 });
  await request(`/applications/${botId}`, { method: 'PATCH', token: member.token, status: 404, body: { public: true } });
  await request(`/applications/${botId}`, { method: 'PATCH', token: owner.token, body: { public: true } });

  // Quem tem Gerenciar servidor autoriza, mas só concede o que tem.
  await pool.query('INSERT INTO members (server_id, user_id, joined_at) VALUES ($1, $2, $3)', [serverId, member.user.id, Date.now()]);
  const managerRole = randomUUID();
  await pool.query('INSERT INTO roles (id, server_id, name, position, permissions, created_at) VALUES ($1, $2, $3, $4, $5, $6)', [managerRole, serverId, 'Gestão', 5, P.MANAGE_SERVER | P.VIEW | P.SEND, Date.now()]);
  await pool.query('INSERT INTO member_roles (server_id, user_id, role_id) VALUES ($1, $2, $3)', [serverId, member.user.id, managerRole]);
  const info = await request(`/applications/${botId}/authorize`, { token: member.token });
  equal(info.servers.map((s) => [s.id, s.botIsMember]), [[serverId, false]]);
  await request(`/applications/${botId}/authorize`, { method: 'POST', token: member.token, status: 403, body: { serverId, permissions: P.VIEW | P.BAN } });
  await request(`/applications/${botId}/authorize`, { method: 'POST', status: 401, body: { serverId, permissions: P.VIEW } });

  const ownerSocket = await connect(owner.token);
  const joined = once(ownerSocket, 'member:join');
  await request(`/applications/${botId}/authorize`, { method: 'POST', token: member.token, status: 201, body: { serverId, permissions: P.VIEW | P.SEND } });
  equal((await joined).member.id, botId);
  ownerSocket.disconnect();
  await request(`/applications/${botId}/authorize`, { method: 'POST', token: owner.token, status: 409, body: { serverId, permissions: P.VIEW } });
  const withBot = await request(`/servers/${serverId}`, { token: owner.token });
  equal(withBot.members.find((m) => m.id === botId)?.bot, true);
  const botRoles = (await pool.query('SELECT name, permissions FROM roles WHERE server_id = $1 AND bot_id = $2', [serverId, botId])).rows;
  equal(botRoles, [{ name: 'Robô de Teste', permissions: P.VIEW | P.SEND }]);
  const audit = await request(`/servers/${serverId}/audit-log?action=bot.`, { token: owner.token });
  equal(audit.entries.map((e) => e.action), ['bot.add']);

  // O token de bot só alcança as rotas liberadas.
  const me = await request('/auth/me', { bot: token });
  equal([me.id, me.bot], [botId, true]);
  await request('/auth/me', { bot: `${token.split('.')[0]}.errado`, status: 401 });
  await request('/auth/me', { bot: 'lixo', status: 401 });
  equal((await request('/servers', { bot: token })).some((s) => s.id === serverId), true);
  await request('/servers', { method: 'POST', bot: token, status: 403, body: { name: 'Não pode' } });
  await request('/servers/join', { method: 'POST', bot: token, status: 403, body: { inviteCode: 'x' } });
  await request('/applications', { bot: token, status: 403 });
  await request('/me/relationships', { method: 'POST', bot: token, status: 403, body: { username: owner.user.username } });
  await request('/me/dms', { method: 'POST', bot: token, status: 403, body: { userId: owner.user.id } });
  await request('/me/status', { method: 'PATCH', bot: token, body: { status: 'online' } });

  // Pessoas não mandam amizade nem DM para bots.
  await request('/me/relationships', { method: 'POST', token: owner.token, status: 400, body: { username: app.bot.username } });
  await request('/me/dms', { method: 'POST', token: owner.token, status: 403, body: { userId: botId } });

  // O bot conversa pelo socket e pela API como um membro.
  botSocket = await connect(`Bot ${token}`);
  const heard = once(botSocket, 'message:new');
  const said = await request(`/channels/${channel.id}/messages`, { method: 'POST', token: owner.token, status: 201, body: { content: 'oi bot' } });
  equal((await heard).id, said.id);
  const answer = await request(`/channels/${channel.id}/messages`, { method: 'POST', bot: token, status: 201, body: { content: 'oi!', replyTo: said.id } });
  equal([answer.author.id, answer.author.bot], [botId, true]);
  const history = await request(`/channels/${channel.id}/messages`, { bot: token });
  ok(history.messages.some((m) => m.id === answer.id), 'resposta no histórico');

  // B3: o bot entra em canal de voz de servidor (só com o LiveKit ligado), uma chamada por servidor.
  const voiceChannels = withBot.channels.filter((c) => c.type === 'voice');
  const joinVoice = (socket, channelId) => socket.timeout(5000).emitWithAck('voice:join', { channelId, muted: false, deafened: true });
  const firstJoin = await joinVoice(botSocket, voiceChannels[0].id);
  if (firstJoin.ok) {
    ok(typeof firstJoin.livekit?.token === 'string', 'o bot recebe o token do LiveKit');
    const inCall = (await request(`/servers/${serverId}`, { token: owner.token })).voice[voiceChannels[0].id] ?? [];
    equal(inCall.map((p) => [p.userId, p.deafened]), [[botId, true]]);
    // Outra conexão do bot no mesmo servidor: a primeira sai da chamada, com aviso.
    const second = await connect(`Bot ${token}`);
    const kicked = once(botSocket, 'voice:kicked');
    ok((await joinVoice(second, (voiceChannels[1] ?? voiceChannels[0]).id)).ok, 'segunda conexão entra');
    ok(/outro canal de voz deste servidor/.test((await kicked).reason), 'aviso de quem saiu');
    second.emit('voice:leave');
    second.disconnect();
  } else {
    ok(/LiveKit/.test(firstJoin.error), `sem LiveKit o bot não entra: ${firstJoin.error}`);
  }

  // Renovar o token derruba a conexão e invalida o antigo.
  const revoked = once(botSocket, 'session:revoked');
  const rotated = await request(`/applications/${botId}/token`, { method: 'POST', token: owner.token });
  await revoked;
  await request('/auth/me', { bot: token, status: 401 });
  token = rotated.token;
  await request('/auth/me', { bot: token });
  botSocket.disconnect();

  // Tirar o bot do servidor apaga o cargo dele; voltar sem permissões não cria cargo.
  await request(`/servers/${serverId}/members/${botId}`, { method: 'DELETE', token: owner.token, status: 204 });
  equal((await pool.query('SELECT count(*)::int AS n FROM roles WHERE bot_id = $1', [botId])).rows[0].n, 0);
  await request(`/applications/${botId}/authorize`, { method: 'POST', token: owner.token, status: 201, body: { serverId, permissions: 0 } });
  equal((await pool.query('SELECT count(*)::int AS n FROM roles WHERE bot_id = $1', [botId])).rows[0].n, 0);

  // Apagar a aplicação tira o bot de tudo e invalida o token.
  await request(`/applications/${botId}`, { method: 'DELETE', token: member.token, status: 404 });
  await request(`/applications/${botId}`, { method: 'DELETE', token: owner.token, status: 204 });
  equal((await request(`/servers/${serverId}`, { token: owner.token })).members.some((m) => m.id === botId), false);
  await request('/auth/me', { bot: token, status: 401 });
  equal(await request('/applications', { token: owner.token }), []);
  equal((await pool.query('SELECT deleted_at IS NOT NULL AS gone FROM users WHERE id = $1', [botId])).rows[0].gone, true);

  // Limite de 10 por conta.
  const made = [];
  for (let i = 0; i < 10; i++) made.push(await request('/applications', { method: 'POST', token: owner.token, status: 201, body: { name: `Bot ${i}` } }));
  await request('/applications', { method: 'POST', token: owner.token, status: 400, body: { name: 'Bot 11' } });
  for (const a of made) await request(`/applications/${a.id}`, { method: 'DELETE', token: owner.token, status: 204 });
  console.log(`B2: ${checks} HTTP/contract checks passed against ${base}.`);
} finally {
  botSocket?.disconnect();
  if (serverId && owner) await request(`/servers/${serverId}`, { method: 'DELETE', token: owner.token, status: 204 }).catch(() => {});
  await pool.end();
}
