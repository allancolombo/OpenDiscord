// Run against an isolated database and app, never a production database.
// DATABASE_URL=postgres://.../opendiscord_b1_test B1_BASE_URL=http://127.0.0.1:3309 node tests/api-b1.mjs
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import pg from 'pg';
import { io } from 'socket.io-client';

const database = process.env.DATABASE_URL;
assert.ok(database && new URL(database).pathname.endsWith('_test'), 'Use a database whose name ends with _test.');
const base = process.env.B1_BASE_URL ?? 'http://127.0.0.1:3309';
const pool = new pg.Pool({ connectionString: database });
let checks = 0;
async function request(path, { token, body, method = 'GET', status = 200 } = {}) {
  const res = await fetch(`${base}/api${path}`, {
    method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json().catch(() => null);
  assert.equal(res.status, status, `${method} ${path.replace(/\/[a-f0-9]{64}/g, '/[secret]')}: ${JSON.stringify(data)}`);
  checks++;
  return { data, headers: res.headers };
}
const equal = (a, b) => { assert.deepEqual(a, b); checks++; };
let serverId;
let owner;
let socket;
try {
  const suffix = randomUUID().slice(0, 8);
  owner = (await request('/auth/register', { method: 'POST', status: 201, body: { username: `b1_owner_${suffix}`, password: 'test-password-123' } })).data;
  const member = (await request('/auth/register', { method: 'POST', status: 201, body: { username: `b1_member_${suffix}`, password: 'test-password-123' } })).data;
  const server = (await request('/servers', { method: 'POST', token: owner.token, status: 201, body: { name: `B1 test ${suffix}` } })).data;
  serverId = server.id;
  const details = (await request(`/servers/${serverId}`, { token: owner.token })).data;
  const channel = details.channels.find((c) => c.type === 'text');
  const voice = details.channels.find((c) => c.type === 'voice');
  await pool.query('INSERT INTO members (server_id,user_id,joined_at) VALUES ($1,$2,$3)', [serverId, member.user.id, Date.now()]);
  await request(`/channels/${channel.id}/webhooks`, { method: 'POST', status: 401, body: { name: 'No auth' } });
  await request(`/channels/${channel.id}/webhooks`, { method: 'POST', token: member.token, status: 403, body: { name: 'Not allowed' } });
  await request(`/servers/${serverId}/webhooks`, { token: member.token, status: 403 });
  await request(`/channels/${voice.id}/webhooks`, { method: 'POST', token: owner.token, status: 404, body: { name: 'Voice' } });
  await request(`/channels/${channel.id}/webhooks`, { method: 'POST', token: owner.token, status: 400, body: { name: 'Bad avatar', avatarUrl: 'javascript:alert(1)' } });
  await request(`/channels/${channel.id}/webhooks`, { method: 'POST', token: owner.token, status: 400, body: { name: 'Bad avatar', avatarUrl: 'not-a-url' } });

  const hook = (await request(`/channels/${channel.id}/webhooks`, { method: 'POST', token: owner.token, status: 201, body: { name: 'Build system', avatarUrl: 'https://example.com/default.png' } })).data;
  const url = `/webhooks/${hook.id}/${hook.token}`;
  const list = (await request(`/servers/${serverId}/webhooks`, { token: owner.token })).data;
  equal(list.length, 1);
  equal('token' in list[0] || 'token_hash' in list[0], false);
  const stored = (await pool.query('SELECT token_hash FROM webhooks WHERE id=$1', [hook.id])).rows[0];
  equal(stored.token_hash, createHash('sha256').update(hook.token).digest('hex'));
  await request(`/webhooks/${hook.id}/${'0'.repeat(64)}`, { method: 'POST', status: 404, body: { content: 'bad token' } });
  await request(url, { method: 'POST', status: 400, body: { content: '' } });
  await request(url, { method: 'POST', status: 400, body: { content: 'x'.repeat(2001) } });
  await request(url, { method: 'POST', status: 400, body: { content: 'bad avatar', avatar_url: 'http://example.com/image.png' } });

  socket = io(base, { auth: { token: owner.token }, transports: ['websocket'], reconnection: false });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Socket connection timeout')), 5000);
    socket.once('connect', () => { clearTimeout(timer); resolve(); });
    socket.once('connect_error', (err) => { clearTimeout(timer); reject(err); });
  });
  const event = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Missing message:new event')), 5000);
    socket.once('message:new', (message) => { clearTimeout(timer); resolve(message); });
  });
  const message = (await request(url, { method: 'POST', status: 201, body: { content: 'Webhook buildmarker @everyone', username: 'CI release', avatar_url: 'https://example.com/ci.png' } })).data;
  equal((await event).id, message.id);
  equal(message.author.displayName, 'CI release');
  equal(message.author.avatarUrl, 'https://example.com/ci.png');
  equal(message.author.id, `webhook:${hook.id}`);
  equal(message.webhookId, hook.id);
  equal(message.mentions, { users: [], roles: [], everyone: false });
  const history = (await request(`/channels/${channel.id}/messages`, { token: owner.token })).data;
  equal(history.messages.find((m) => m.id === message.id).author.displayName, 'CI release');
  const reply = (await request(`/channels/${channel.id}/messages`, { method: 'POST', status: 201, token: owner.token, body: { content: 'Reply from a person', replyTo: message.id } })).data;
  equal(reply.author.id, owner.user.id);
  equal(reply.replyTo.deleted, false);
  equal(reply.replyTo.author.displayName, 'CI release');
  equal(reply.replyTo.author.avatarUrl, 'https://example.com/ci.png');
  const search = (await request(`/servers/${serverId}/search?q=buildmarker`, { token: owner.token })).data;
  equal(search.total, 1);
  await request(`/messages/${message.id}`, { method: 'PATCH', token: owner.token, status: 403, body: { content: 'Cannot impersonate a webhook' } });
  await request(`/channels/${channel.id}/pins/${message.id}`, { method: 'PUT', token: owner.token, status: 204 });
  const pins = (await request(`/channels/${channel.id}/pins`, { token: owner.token })).data;
  equal(pins.find((m) => m.id === message.id).author.displayName, 'CI release');

  // Grants manage-server without granting access to a private channel.
  const roleId = randomUUID();
  await pool.query(`INSERT INTO roles (id,server_id,name,position,permissions,created_at) VALUES ($1,$2,'Manager',1,2,$3)`, [roleId, serverId, Date.now()]);
  await pool.query('INSERT INTO member_roles (server_id,user_id,role_id) VALUES ($1,$2,$3)', [serverId, member.user.id, roleId]);
  await pool.query(`INSERT INTO channel_overwrites (channel_id,target_type,target_id,deny) VALUES ($1,'member',$2,524288)`, [channel.id, member.user.id]);
  equal((await request(`/servers/${serverId}/webhooks`, { token: member.token })).data, []);
  await request(`/channels/${channel.id}/webhooks`, { method: 'POST', token: member.token, status: 404, body: { name: 'Private' } });
  await request(`/webhooks/${hook.id}`, { method: 'DELETE', token: member.token, status: 404 });

  await pool.query('UPDATE webhooks SET window_at=0,window_count=0 WHERE id=$1', [hook.id]);
  const bursts = await Promise.all(Array.from({ length: 10 }, () => fetch(`${base}/api${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'Burst' }) })));
  equal(bursts.filter((r) => r.status === 201).length, 8);
  equal(bursts.filter((r) => r.status === 429).length, 2);
  equal(Number(bursts.find((r) => r.status === 429).headers.get('Retry-After')) > 0, true);
  const rotated = (await request(`/webhooks/${hook.id}`, { method: 'PATCH', token: owner.token })).data;
  equal(rotated.token !== hook.token, true);
  await request(url, { method: 'POST', status: 404, body: { content: 'Old address' } });
  await pool.query('UPDATE webhooks SET window_at=0,window_count=0 WHERE id=$1', [hook.id]);
  await request(`/webhooks/${hook.id}/${rotated.token}`, { method: 'POST', status: 201, body: { content: 'New address' } });
  await request(`/webhooks/${hook.id}`, { method: 'DELETE', token: owner.token, status: 204 });
  await request(`/webhooks/${hook.id}/${rotated.token}`, { method: 'POST', status: 404, body: { content: 'Revoked' } });
  const kept = (await request(`/channels/${channel.id}/messages`, { token: owner.token })).data;
  equal(kept.messages.find((m) => m.id === message.id).author.displayName, 'CI release');
  equal(kept.messages.find((m) => m.id === reply.id).replyTo.author.displayName, 'CI release');
  const audit = (await request(`/servers/${serverId}/audit-log?action=webhook.`, { token: owner.token })).data;
  equal(audit.entries.map((e) => e.action).sort(), ['webhook.create', 'webhook.delete', 'webhook.rotate']);
  equal(JSON.stringify(audit).includes(hook.token), false);
  await request(`/messages/${message.id}`, { method: 'DELETE', token: owner.token, status: 204 });
  const afterDelete = (await request(`/channels/${channel.id}/messages`, { token: owner.token })).data;
  equal(afterDelete.messages.find((m) => m.id === reply.id).replyTo.deleted, true);
  const capacity = await Promise.all(Array.from({ length: 12 }, () => fetch(`${base}/api/channels/${channel.id}/webhooks`, {
    method: 'POST', headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Capacity' }),
  })));
  equal(capacity.filter((r) => r.status === 201).length, 10);
  equal(capacity.filter((r) => r.status === 400).length, 2);
  const remaining = (await request(`/servers/${serverId}/webhooks`, { token: owner.token })).data;
  const goneHook = (await request(`/webhooks/${remaining[0].id}`, { method: 'PATCH', token: owner.token })).data;
  await request(`/channels/${channel.id}`, { method: 'DELETE', token: owner.token, status: 204 });
  await request(`/webhooks/${goneHook.id}/${goneHook.token}`, { method: 'POST', status: 404, body: { content: 'Deleted channel' } });
  console.log(`B1: ${checks} HTTP/contract checks passed against ${base}.`);
} finally {
  socket?.disconnect();
  if (serverId && owner) await request(`/servers/${serverId}`, { method: 'DELETE', token: owner.token, status: 204 });
  await pool.end();
}
