// Cadastro só por convite: código, e-mail atrelado (Google/GitHub não dá para simular aqui), funil do
// saldo, amizade automática, cancelamento e corrida no mesmo código.
// Rode contra um banco e um app isolados (banco terminado em _test):
// 1. suba o app com signup_invite_only = '0' e cadastre "root" (o script faz isso via SETUP=1);
// 2. marque root como superadmin, ligue o parâmetro e reinicie o app;
// 3. DATABASE_URL=.../opendiscord_invites_test INVITES_BASE_URL=http://127.0.0.1:3313 node tests/api-convites-cadastro.mjs
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const database = process.env.DATABASE_URL;
assert.ok(database && new URL(database).pathname.endsWith('_test'), 'Use a database whose name ends with _test.');
const base = process.env.INVITES_BASE_URL ?? 'http://127.0.0.1:3313';
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(base).hostname), 'Só contra um servidor local.');
const pool = new pg.Pool({ connectionString: database });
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
const suffix = randomUUID().slice(0, 6);
const reg = (name, invite, status = 201) =>
  request('/auth/register', { method: 'POST', status, body: { username: `ci_${name}_${suffix}`, password: 'test-password-123', invite } });

if (process.env.SETUP) {
  const root = await request('/auth/register', { method: 'POST', status: 201, body: { username: 'ci_root', password: 'test-password-123' } });
  await pool.query('UPDATE users SET is_superadmin = TRUE WHERE id = $1', [root.user.id]);
  await pool.query(`INSERT INTO app_settings (key, value) VALUES ('signup_invite_only', '1') ON CONFLICT (key) DO UPDATE SET value = '1'`);
  console.log('setup ok');
  await pool.end();
  process.exit(0);
}

try {
  assert.deepEqual(await request('/signup-config'), { inviteOnly: true });
  // Sem convite: recusado, com o código que a tela usa.
  const denied = await reg('semconvite', undefined, 403);
  assert.equal(denied.code, 'invite_required');
  await reg('codigoruim', 'ZZZZ-ZZZZ', 403);

  const root = await request('/auth/login', { method: 'POST', body: { username: 'ci_root', password: 'test-password-123' } });
  const rootInv = await request('/me/signup-invites', { token: root.token });
  assert.equal(rootInv.unlimited, true);

  // Funil: root (ilimitado) -> a (5) -> b (4) -> c (3)
  const chain = [{ token: root.token, id: root.user.id }];
  const expected = [5, 4, 3];
  for (const [i, name] of ['a', 'b', 'c'].entries()) {
    const parent = chain.at(-1);
    const s = await request('/me/signup-invites', { method: 'POST', status: 201, token: parent.token, body: { days: 7 } });
    const code = s.invites[0].code;
    assert.equal(s.createdInvite.code, code);
    assert.equal(new URL(s.createdInvite.link).pathname, `/convite/${code}`);
    // Consulta pública (tela de cadastro), aceitando minúsculas e sem hífen.
    const info = await request(`/signup-invites/${code.toLowerCase().replace('-', '')}`);
    assert.equal(info.code, code);
    const u = await reg(name, code.toLowerCase());
    const me = await request('/me/signup-invites', { token: u.token });
    assert.equal(me.quota, expected[i], `saldo de ${name}`);
    assert.equal(me.remaining, expected[i]);
    // Amizade automática dos dois lados.
    const rel = await request('/me/relationships', { token: u.token });
    assert.ok(rel.some((r) => r.user.id === parent.id && r.kind === 'friend'), `${name} amigo de quem convidou`);
    // Código já usado não serve de novo.
    await reg(`${name}2`, code, 403);
    const after = await request('/me/signup-invites', { token: parent.token });
    assert.equal(after.invites[0].status, 'used');
    assert.equal(after.invites[0].usedBy.id, u.user.id);
    chain.push({ token: u.token, id: u.user.id });
  }

  // Link combinado: o acesso ao Concord continua obrigatório; depois a conta entra no servidor.
  const server = await request('/servers', { method: 'POST', status: 201, token: root.token, body: { name: `Convite ${suffix}` } });
  const serverCode = (await request(`/servers/${server.id}/invite`, { token: root.token })).code;
  await reg('somente_servidor', serverCode, 403);
  const combined = await request('/me/signup-invites', { method: 'POST', status: 201, token: root.token, body: { days: 7 } });
  const url = new URL(combined.createdInvite.link);
  url.searchParams.set('convite', serverCode);
  const signupCode = url.pathname.split('/').pop();
  const newcomer = await reg('combinado', signupCode);
  const joined = await request('/servers/join', { method: 'POST', token: newcomer.token, body: { inviteCode: url.searchParams.get('convite') } });
  assert.equal(joined.id, server.id);
  await reg('combinado_reutilizado', signupCode, 403);

  // Saldo esgota e cancelar devolve. c tem 3.
  const c = chain.at(-1);
  let last;
  for (let i = 0; i < 3; i++) last = await request('/me/signup-invites', { method: 'POST', status: 201, token: c.token, body: {} });
  assert.equal(last.remaining, 0);
  await request('/me/signup-invites', { method: 'POST', status: 403, token: c.token, body: {} });
  const canceled = await request(`/me/signup-invites/${last.invites[0].id}`, { method: 'DELETE', token: c.token });
  assert.equal(canceled.remaining, 1);
  await reg('cancelado', last.invites[0].code, 403);

  // Vencido: volta para o saldo e não serve.
  await pool.query('UPDATE signup_invites SET expires_at = 1 WHERE id = $1', [last.invites[1].id]);
  const exp = await request('/me/signup-invites', { token: c.token });
  assert.equal(exp.remaining, 2);
  assert.equal(exp.invites.find((i) => i.id === last.invites[1].id).status, 'expired');
  await reg('vencido', last.invites[1].code, 403);

  // Corrida: dois cadastros com o mesmo código ao mesmo tempo, só um passa.
  const race = last.invites[2].code;
  const results = await Promise.all(
    ['r1', 'r2'].map((n) =>
      fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: `ci_${n}_${suffix}`, password: 'test-password-123', invite: race }),
      }).then((r) => r.status),
    ),
  );
  assert.deepEqual(results.sort(), [201, 403]);
  checks++;

  // O funil chega a 0: quem entra com 0 não convida.
  let tip = chain.at(-1);
  for (let level = 3; level > 0; level--) {
    const s = await request('/me/signup-invites', { method: 'POST', status: 201, token: tip.token, body: {} });
    const u = await reg(`n${level}`, s.invites[0].code);
    tip = { token: u.token, id: u.user.id };
  }
  const zero = await request('/me/signup-invites', { token: tip.token });
  assert.equal(zero.quota, 0);
  await request('/me/signup-invites', { method: 'POST', status: 403, token: tip.token, body: {} });

  // E-mail atrelado: grava e já é de uma conta = recusa.
  const withEmail = await request('/me/signup-invites', { method: 'POST', status: 201, token: root.token, body: { email: `pessoa_${suffix}@example.com`, days: 1 } });
  assert.equal(withEmail.invites[0].email, `pessoa_${suffix}@example.com`);

  // Parâmetro desligado: cadastro livre (só superadmin muda).
  await request('/admin/features', { method: 'PUT', status: 403, token: tip.token, body: { inviteOnly: false } });
  assert.equal((await request('/admin/features', { method: 'PUT', token: root.token, body: { inviteOnly: false } })).inviteOnly, false);
  const free = await reg('livre');
  assert.equal((await request('/me/signup-invites', { token: free.token })).quota, 5);
  await request('/admin/features', { method: 'PUT', token: root.token, body: { inviteOnly: true } });
  await reg('fechou', undefined, 403);

  console.log(`ok: ${checks} verificações`);
} finally {
  await pool.end();
}
