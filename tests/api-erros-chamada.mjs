// Auditoria de erros das chamadas: POST /api/voice-errors e GET /api/admin/voice-errors.
// Rode contra um banco e um app isolados (banco terminado em _test), nunca um banco de produção, com o
// cadastro aberto (app_settings signup_invite_only = '0' antes de subir o app):
// DATABASE_URL=postgres://.../opendiscord_erros_test VOICE_ERRORS_BASE_URL=http://127.0.0.1:3313 node tests/api-erros-chamada.mjs
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const database = process.env.DATABASE_URL;
assert.ok(database && new URL(database).pathname.endsWith('_test'), 'Use a database whose name ends with _test.');
const base = process.env.VOICE_ERRORS_BASE_URL ?? 'http://127.0.0.1:3313';
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(base).hostname), 'Só contra um servidor local.');
const pool = new pg.Pool({ connectionString: database, max: 1 });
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

try {
  const suffix = randomUUID().slice(0, 8);
  const reg = (name) => request('/auth/register', { method: 'POST', status: 201, body: { username: `ve_${name}_${suffix}`, password: 'test-password-123' } });
  const ana = await reg('ana');
  const beto = await reg('beto');
  const adm = await reg('adm');
  const server = await request('/servers', { method: 'POST', token: ana.token, status: 201, body: { name: `Erros ${suffix}` } });
  const { rows: [channel] } = await pool.query("SELECT id, name FROM channels WHERE server_id = $1 AND type = 'voice' LIMIT 1", [server.id]);
  const from = Date.now() - 2 * 3_600_000;
  const make = (over = {}) => ({ id: randomUUID(), kind: 'media_connect', ago: 0, count: 1, channelId: channel.id, message: 'falhou', transport: 'livekit', platform: 'App do Windows', version: '0.1.400', ...over });
  const send = (who, errors, status = 204) => request('/voice-errors', { method: 'POST', token: who.token, status, body: { errors } });

  await request('/voice-errors', { method: 'POST', status: 401, body: { errors: [make()] } });
  await send(ana, [make({ kind: 'inventado' })], 400);
  await send(ana, [], 400);

  const secret = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.abc-DEF';
  const repeated = make({ ago: 60_000, count: 3, message: `erro em wss://rtc.exemplo.com/rtc?access_token=${secret}&x=1 token=${secret}` });
  await send(ana, [repeated]);
  await send(ana, [repeated]);
  await send(beto, [make({ ago: 1000, message: 'outro' }), make({ kind: 'bad_network', ago: 500, message: 'ping 400 ms' })]);
  const dm = `dm_${suffix}`;
  await pool.query("INSERT INTO channels (id, server_id, name, type, position, created_at) VALUES ($1, NULL, 'segredo', 'dm', 0, $2)", [dm, Date.now()]);
  await send(beto, [make({ kind: 'mic', channelId: dm, message: 'mic em conversa' })]);

  await request(`/admin/voice-errors?from=${from}`, { token: ana.token, status: 403 });
  await pool.query('UPDATE users SET is_superadmin = TRUE WHERE id = $1', [adm.user.id]);
  // A lista de superadmins é relida a cada minuto.
  let allowed = false;
  for (let i = 0; i < 75 && !allowed; i++) {
    allowed = (await fetch(`${base}/api/admin/voice-errors?from=${from}`, { headers: { Authorization: `Bearer ${adm.token}` } })).status === 200;
    if (!allowed) await new Promise((r) => setTimeout(r, 1000));
  }
  assert.ok(allowed, 'o superadmin passa a ver os erros');
  const list = (extra = '') => request(`/admin/voice-errors?from=${from}${extra}`, { token: adm.token });

  const all = await list(`&q=${suffix}`);
  equal(all.people, 2);
  equal(all.items.map((e) => e.kind), ['mic', 'bad_network', 'media_connect', 'media_connect'], 'mais novo primeiro, sem repetir o reenviado');
  equal(all.kinds.find((k) => k.kind === 'media_connect').n, 4, 'soma as repetições');
  equal(all.kinds.find((k) => k.kind === 'media_connect').people, 2);
  equal(all.items[0].place, { private: true, server: null, channel: null }, 'chamada privada não diz qual');
  equal(all.items[3].place, { private: false, server: server.name, channel: channel.name });
  equal(all.items[3].user.id, ana.user.id);
  assert.ok(!JSON.stringify(all).includes('eyJ') && !('password_hash' in all.items[0].user), 'sem token nem senha');
  assert.ok(Math.abs(Date.now() - 60_000 - all.items[3].at) < 90_000);
  const warns = await list(`&q=${suffix}&level=warn`);
  equal(warns.items.map((e) => e.kind), ['bad_network']);
  const mics = await list(`&q=${suffix}&kind=mic`);
  equal([mics.items.length, mics.kinds.length], [1, 3], 'o tipo filtra a lista, não o resumo');
  equal((await list('&q=%25%25%25')).items.length, 0, 'curinga da busca é texto');

  // Limite por pessoa (100 em 10 min; a Ana já usou 2) e as páginas.
  for (let i = 0; i < 3; i++) await send(ana, Array.from({ length: 50 }, () => make({ kind: 'tv', ago: 5000 })));
  const seen = new Set();
  let next = '';
  do {
    const page = await list(`&q=${suffix}&kind=tv${next ? `&before=${encodeURIComponent(next)}` : ''}`);
    for (const e of page.items) seen.add(e.id);
    next = page.next;
  } while (next);
  equal(seen.size, 98, 'todas as páginas, sem repetir, até o limite');

  await request('/auth/account/delete', { method: 'POST', token: beto.token, status: 204, body: { password: 'test-password-123' } });
  equal((await pool.query('SELECT COUNT(*)::int AS n FROM voice_errors WHERE user_id = $1', [beto.user.id])).rows[0].n, 0, 'conta excluída leva os erros junto');
  console.log(`ok: ${checks} conferências`);
} finally {
  await pool.end();
}
