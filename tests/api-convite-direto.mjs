// Convite direto para um servidor (routes/serverInvites.ts): amigo, @usuário, aceitar, recusar, cancelar,
// privacidade, limites e quem pode responder.
// Rode contra um banco e um app isolados (banco terminado em _test), nunca um banco de produção, com o
// cadastro aberto (app_settings.signup_invite_only = '0' e o app reiniciado):
// DATABASE_URL=postgres://.../opendiscord_convite_test DIRECT_INVITE_BASE_URL=http://127.0.0.1:3316 node tests/api-convite-direto.mjs
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { io } from 'socket.io-client';

const database = process.env.DATABASE_URL;
assert.ok(database && new URL(database).pathname.endsWith('_test'), 'Use a database whose name ends with _test.');
const base = process.env.DIRECT_INVITE_BASE_URL ?? 'http://127.0.0.1:3316';
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(base).hostname), 'Só contra um servidor local.');
const pool = new pg.Pool({ connectionString: database });
let checks = 0;

async function call(path, { token, body, method = 'GET' } = {}) {
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}
async function request(path, { status = 200, ...opts } = {}) {
  const r = await call(path, opts);
  assert.equal(r.status, status, `${opts.method ?? 'GET'} ${path}: ${JSON.stringify(r.data)}`);
  checks++;
  return r.data;
}
const equal = (a, b, msg) => {
  assert.deepEqual(a, b, msg);
  checks++;
};

const sockets = [];
/** Conecta e guarda tudo o que chega; `wait` espera um evento (que pode já ter chegado). */
async function connect(token) {
  const socket = io(base, { auth: { token }, transports: ['websocket'], reconnection: false });
  sockets.push(socket);
  const seen = [];
  socket.onAny((event, data) => seen.push({ event, data }));
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  return {
    async wait(event, match = () => true) {
      for (let i = 0; i < 100; i++) {
        const hit = seen.find((e) => e.event === event && match(e.data));
        if (hit) {
          checks++;
          return hit.data;
        }
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.fail(`Evento ${event} não chegou. Vieram: ${seen.map((e) => e.event).join(', ')}`);
    },
  };
}

try {
  const suffix = randomUUID().slice(0, 6);
  const reg = (name) => request('/auth/register', { method: 'POST', status: 201, body: { username: `di_${name}_${suffix}`, password: 'test-password-123' } });
  const [dono, ana, bia, caio, duda, eva, fechado] = await Promise.all(['dono', 'ana', 'bia', 'caio', 'duda', 'eva', 'fechado'].map(reg));
  const server = await request('/servers', { method: 'POST', token: dono.token, status: 201, body: { name: `Turma ${suffix}` } });
  const befriend = async (a, b) => {
    await request('/me/relationships', { method: 'POST', token: a.token, status: 201, body: { username: b.user.username } });
    await request(`/me/relationships/${a.user.id}`, { method: 'PUT', token: b.token });
  };
  await befriend(dono, ana);
  await befriend(dono, duda);

  const invite = (who, body, status = 201) => request(`/servers/${server.id}/direct-invites`, { method: 'POST', token: who.token, status, body });
  const reply = (who, messageId, answer, status = 200) =>
    request(`/messages/${messageId}/server-invite`, { method: 'POST', token: who.token, status, body: { answer } });
  const pendingOf = async (who) => (await request('/me/server-invites', { token: who.token })).map((m) => m.id);
  const isMember = async (who) => (await call(`/servers/${server.id}`, { token: who.token })).status === 200;
  const statusOf = (message) => JSON.parse(message.content).status;

  const sDono = await connect(dono.token);
  const sAna = await connect(ana.token);

  // Amigo: chega na hora na conversa, fica pendente e a pessoa ainda não entrou.
  const first = await invite(dono, { userId: ana.user.id });
  const arrived = await sAna.wait('message:new', (m) => m.id === first.messageId);
  equal([arrived.type, arrived.serverId, statusOf(arrived)], ['server_invite', null, 'pending']);
  equal(JSON.parse(arrived.content).server.name, server.name);
  equal(await pendingOf(ana), [first.messageId]);
  equal(await isMember(ana), false);
  equal(await request(`/servers/${server.id}/direct-invites`, { token: dono.token }), [ana.user.id]);
  await invite(dono, { userId: ana.user.id }, 409);

  // Só quem recebeu responde; quem é de fora nem vê.
  await reply(dono, first.messageId, 'accepted', 403);
  await reply(ana, first.messageId, 'canceled', 403);
  await reply(bia, first.messageId, 'accepted', 404);

  // Dois cliques ao mesmo tempo: um entra, o outro é recusado.
  const both = await Promise.all([1, 2].map(() => call(`/messages/${first.messageId}/server-invite`, { method: 'POST', token: ana.token, body: { answer: 'accepted' } })));
  equal(both.map((r) => r.status).sort(), [200, 409]);
  equal(both.find((r) => r.status === 200).data.server.id, server.id);
  equal(await isMember(ana), true);
  await sAna.wait('server:added', (s) => s.id === server.id);
  await sDono.wait('member:join', (e) => e.member.id === ana.user.id);
  equal((await sDono.wait('server-invite:answer', (e) => e.user.id === ana.user.id)).status, 'accepted');
  equal(statusOf(await sDono.wait('message:update', (m) => m.id === first.messageId)), 'accepted');
  equal(await pendingOf(ana), []);
  await invite(dono, { userId: ana.user.id }, 409);

  // @usuário desconhecido (com @ e maiúsculas). Quem filtra desconhecidos recebe em Solicitações; aceitar libera a conversa.
  await request('/me/privacy', { method: 'PATCH', token: bia.token, body: { dmRequests: true } });
  const second = await invite(dono, { username: `@${bia.user.username.toUpperCase()}` });
  equal(second.user.id, bia.user.id);
  equal((await request('/me/dms', { token: bia.token })).find((d) => d.id === second.channelId)?.request, true);
  await reply(bia, second.messageId, 'accepted');
  equal(await isMember(bia), true);
  equal((await request('/me/dms', { token: bia.token })).find((d) => d.id === second.channelId)?.request, false);

  // Recusar: não entra, quem convidou fica sabendo e não insiste no mesmo dia.
  const third = await invite(dono, { userId: duda.user.id });
  await reply(duda, third.messageId, 'declined');
  equal(await isMember(duda), false);
  equal((await sDono.wait('server-invite:answer', (e) => e.user.id === duda.user.id)).status, 'declined');
  await reply(duda, third.messageId, 'accepted', 409);
  await invite(dono, { userId: duda.user.id }, 403);

  // Cancelar e apagar o cartão tiram o convite; o limite por pessoa conta os dois.
  const canceled = await invite(dono, { username: caio.user.username });
  await reply(dono, canceled.messageId, 'canceled');
  await reply(caio, canceled.messageId, 'accepted', 409);
  const deleted = await invite(dono, { userId: caio.user.id });
  await request(`/messages/${deleted.messageId}`, { method: 'DELETE', token: dono.token, status: 204 });
  equal(await pendingOf(caio), []);
  await reply(caio, deleted.messageId, 'accepted', 404);
  const last = await invite(dono, { userId: caio.user.id });
  await reply(dono, last.messageId, 'canceled');
  await invite(dono, { userId: caio.user.id }, 429);

  // Quem convidou saiu do servidor: o convite perde a validade.
  const fromBia = await invite(bia, { username: eva.user.username });
  await request(`/servers/${server.id}/leave`, { method: 'POST', token: bia.token, status: 204 });
  await reply(eva, fromBia.messageId, 'accepted', 410);
  equal(await isMember(eva), false);
  equal(await pendingOf(eva), []);

  // Banido depois do convite não entra.
  const toBan = await invite(dono, { userId: eva.user.id });
  await pool.query('INSERT INTO bans (server_id, user_id, created_at) VALUES ($1, $2, $3)', [server.id, eva.user.id, Date.now()]);
  await reply(eva, toBan.messageId, 'accepted', 403);
  equal(await isMember(eva), false);
  await reply(dono, toBan.messageId, 'canceled');
  await invite(dono, { userId: eva.user.id }, 403);

  // Privacidade, bloqueio e entradas inválidas.
  await request('/me/privacy', { method: 'PATCH', token: fechado.token, body: { friendRequests: { everyone: false } } });
  await invite(dono, { username: fechado.user.username }, 403);
  await request('/me/privacy', { method: 'PATCH', token: fechado.token, body: { friendRequests: { everyone: true } } });
  await request(`/me/relationships/${dono.user.id}/block`, { method: 'POST', token: fechado.token });
  await invite(dono, { username: fechado.user.username }, 403);
  await invite(dono, { username: `nao_existe_${suffix}` }, 404);
  await invite(dono, { userId: dono.user.id }, 400);
  await invite(dono, {}, 400);
  // Quem não é do servidor não convida; membro sem a permissão também não.
  await invite(duda, { userId: caio.user.id }, 404);
  await pool.query('UPDATE roles SET permissions = permissions & ~64 WHERE server_id = $1 AND is_default', [server.id]);
  await invite(ana, { username: duda.user.username }, 403);

  // O link continua funcionando como antes.
  const { code } = await request(`/servers/${server.id}/invite`, { token: dono.token });
  await request('/servers/join', { method: 'POST', token: caio.token, body: { inviteCode: code } });
  equal(await isMember(caio), true);

  console.log(`ok: ${checks} verificações`);
} finally {
  for (const s of sockets) s.close();
  await pool.end();
}
