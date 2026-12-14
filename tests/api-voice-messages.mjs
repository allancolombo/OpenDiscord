// Backend isolado na porta 3313 e banco terminado em _test; conta ci_root preparada pelo teste de convites.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
const database = process.env.DATABASE_URL;
assert.ok(database && new URL(database).pathname.endsWith('_test'), 'Use somente um banco isolado terminado em _test.');
const base = process.env.VOICE_MESSAGES_BASE_URL ?? 'http://127.0.0.1:3313';
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(base).hostname), 'Somente servidor local.');
let checks = 0;
async function request(path, { token, method = 'GET', body, status = 200 } = {}) {
  const response = await fetch(`${base}/api${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const data = await response.json().catch(() => null);
  assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(data)}`); checks++; return data;
}
const suffix = randomUUID().slice(0, 6);
const root = await request('/auth/login', { method: 'POST', body: { username: 'ci_root', password: 'test-password-123' } });
async function user(name) {
  const invite = await request('/me/signup-invites', { method: 'POST', token: root.token, body: { days: 1 }, status: 201 });
  return request('/auth/register', { method: 'POST', status: 201, body: { username: `vm_${name}_${suffix}`, password: 'test-password-123', invite: invite.createdInvite.code } });
}
const owner = await user('owner'), member = await user('member'), outsider = await user('outside');
const server = await request('/servers', { method: 'POST', token: owner.token, status: 201, body: { name: `Áudios ${suffix}` } });
const details = await request(`/servers/${server.id}`, { token: owner.token });
const channel = details.channels.find(c => c.type === 'text'); assert.ok(channel);
const invitation = await request(`/servers/${server.id}/invite`, { token: owner.token });
await request('/servers/join', { method: 'POST', token: member.token, body: { inviteCode: invitation.code } });
await request(`/channels/${channel.id}`, { method: 'PATCH', token: owner.token, body: { slowmode: 30 } });

async function upload(token, mime, status = 201) {
  const bytes = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]);
  const response = await fetch(`${base}/api/channels/${channel.id}/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream', 'X-File-Type': mime, 'X-Filename': `mensagem-de-voz-teste.${mime === 'audio/mp4' ? 'm4a' : 'webm'}` }, body: bytes });
  const data = await response.json(); assert.equal(response.status, status, JSON.stringify(data)); checks++; return data;
}
await upload(outsider.token, 'audio/webm', 404);
const attachment = await upload(member.token, 'audio/webm');
const message = await request(`/channels/${channel.id}/messages`, { method: 'POST', token: member.token, status: 201, body: { content: '', attachments: [attachment.id] } });
assert.equal(message.attachments[0].mime, 'audio/webm'); assert.equal(message.content, '');
await request(`/channels/${channel.id}/messages`, { method: 'POST', token: member.token, status: 429, body: { content: 'Segunda mensagem' } });
const mp4 = await upload(owner.token, 'audio/mp4');
await request(`/channels/${channel.id}/messages`, { method: 'POST', token: owner.token, status: 201, body: { content: '', attachments: [mp4.id] } });
const playback = await fetch(new URL(mp4.url, base));
assert.equal(playback.status, 200); assert.match(playback.headers.get('content-type'), /^audio\/mp4/); assert.match(playback.headers.get('content-disposition'), /^inline/); checks++;
const range = await fetch(new URL(attachment.url, base), { headers: { Range: 'bytes=0-3' } });
assert.equal(range.status, 206); assert.equal((await range.arrayBuffer()).byteLength, 4); checks++;
const history = await request(`/channels/${channel.id}/messages`, { token: member.token });
const messages = Array.isArray(history) ? history : history.items ?? history.messages;
assert.ok(messages.some(m => m.id === message.id && m.attachments.some(a => a.id === attachment.id)));
console.log(`ok: ${checks} verificações de envio, histórico, reprodução, permissões e modo lento`);
