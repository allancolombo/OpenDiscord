// Banco _test obrigatório; nenhuma chave real nem chamada externa.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { test } from 'node:test';
import express from 'express';

assert.ok(process.env.DATABASE_URL && new URL(process.env.DATABASE_URL).pathname.endsWith('_test'), 'Use um banco _test.');
process.env.INTEGRATION_MASTER_KEY = randomBytes(32).toString('base64');
process.env.INTEGRATION_PREVIOUS_MASTER_KEY = '';
process.env.ITAD_API_KEY = 'legacy-test-secret-1234';
process.env.PUBLIC_URL = 'http://localhost:5173';
const { q, pool, migrate } = await import('../server/src/db.ts');
const { hashPassword } = await import('../server/src/auth.ts');
const { errorHandler } = await import('../server/src/http.ts');
const { integrationSecretsRouter } = await import('../server/src/routes/integrationSecrets.ts');
const vault = await import('../server/src/integrationSecrets.ts');
const { sealSecret, masterKeyId } = await import('../server/src/secretCrypto.ts');

test('cofre real: migração, autorização, reautenticação, sigilo, atualização, revogação e rotação', async () => {
  await migrate();
  const admin = randomUUID();
  const regular = randomUUID();
  const oauth = randomUUID();
  const session = randomUUID();
  const nativeFetch = globalThis.fetch;
  const password = 'test-confirm-password';
  const candidate = 'new-test-api-secret-1234';
  let fail = false;
  let calls = 0;
  globalThis.fetch = async (url, options) => {
    if (!String(url).startsWith('https://api.isthereanydeal.com/')) return nativeFetch(url, options);
    calls++;
    assert.ok([candidate, 'legacy-test-secret-1234'].includes(options.headers['ITAD-API-Key']));
    return fail ? new Response('', { status: 403 }) : new Response(JSON.stringify({ list: [] }));
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.userId = req.headers['x-test-user']; req.sessionId = req.headers['x-test-session']; req.isBot = req.headers['x-test-bot'] === '1'; next(); });
  app.use(integrationSecretsRouter, errorHandler);
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/admin/integrations/itad`;
  const request = async (method = 'GET', body, status = 200, headers = {}, suffix = '') => {
    const res = await nativeFetch(url + suffix, { method, headers: { 'Content-Type': 'application/json', 'x-test-user': admin, 'x-test-session': session, Origin: 'http://localhost:5173', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const raw = await res.text();
    assert.equal(res.status, status, raw);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.ok(!raw.includes(candidate) && !raw.includes(password) && !raw.includes('legacy-test-secret-1234'));
    return JSON.parse(raw);
  };
  const resetLimit = () => q.run('DELETE FROM integration_secret_limits WHERE user_id = ANY($1)', [admin, oauth]);
  try {
    const hash = await hashPassword(password);
    for (const [id, superadmin, stored] of [[admin, true, hash], [regular, false, hash], [oauth, true, '!']]) await q.run(
      'INSERT INTO users (id, username, display_name, password_hash, avatar_color, created_at, is_superadmin) VALUES ($1,$1,$1,$2,$3,$4,$5)', id, stored, '#123456', Date.now(), superadmin,
    );
    await q.run('INSERT INTO sessions (id, user_id, created_at, last_seen_at, kind) VALUES ($1,$2,$3,$3,$4)', session, oauth, Date.now() - 10 * 60_000, 'app');
    await request('GET', undefined, 403, { 'x-test-user': regular });
    await request('GET', undefined, 403, { 'x-test-bot': '1' });
    await request('GET', undefined, 403, { 'x-test-session': '' });
    await vault.initializeIntegrationSecrets();
    const imported = await q.one("SELECT * FROM integration_secrets WHERE provider = 'itad'");
    assert.ok(!JSON.stringify(imported).includes('legacy-test-secret-1234'));
    assert.equal((await vault.integrationKeySnapshot()).key, 'legacy-test-secret-1234');
    assert.equal((await request()).source, 'database');
    await request('PUT', { key: candidate }, 403);
    await request('PUT', { key: candidate, password: 'wrong' }, 403);
    await request('PUT', { key: candidate, password }, 403, { Origin: 'https://evil.example' });
    assert.equal(calls, 0);
    await resetLimit();
    await request('PUT', { key: candidate, password });
    assert.equal((await vault.integrationKeySnapshot()).key, candidate);
    const saved = await q.one("SELECT * FROM integration_secrets WHERE provider = 'itad'");
    assert.notEqual(saved.revision, imported.revision);
    assert.ok(!JSON.stringify(saved).includes(candidate));
    await request('POST', { password }, 200, {}, '/test');
    fail = true;
    await request('PUT', { key: candidate, password }, 502);
    assert.equal((await q.one("SELECT revision FROM integration_secrets WHERE provider = 'itad'")).revision, saved.revision);
    fail = false;
    await resetLimit();
    await request('DELETE', { password });
    assert.equal(await vault.integrationKeySnapshot(), null, 'a variável antiga não pode ressuscitar após remoção');
    await vault.initializeIntegrationSecrets();
    assert.equal(await vault.integrationKeySnapshot(), null);

    await request('PUT', { key: candidate }, 403, { 'x-test-user': oauth });
    await q.run('UPDATE sessions SET created_at = $2 WHERE id = $1', session, Date.now());
    await request('PUT', { key: candidate }, 200, { 'x-test-user': oauth });
    await resetLimit();
    for (let i = 0; i < 5; i++) await request('PUT', { key: candidate, password: 'wrong' }, 403);
    await request('PUT', { key: candidate, password }, 429);

    // Ciphertext adulterado deve falhar sem retornar ao segredo legado do ambiente.
    await q.run("UPDATE integration_secrets SET tag = $1 WHERE provider = 'itad'", randomBytes(16).toString('base64'));
    await assert.rejects(vault.integrationKeySnapshot(), /integridade/);
    const old = randomBytes(32);
    const sealed = sealSecret('itad', candidate, old);
    await q.run("UPDATE integration_secrets SET ciphertext=$1, iv=$2, tag=$3, key_id=$4 WHERE provider='itad'", sealed.ciphertext, sealed.iv, sealed.tag, sealed.keyId);
    process.env.INTEGRATION_PREVIOUS_MASTER_KEY = old.toString('base64');
    const rotation = await import(`../server/src/integrationSecrets.ts?rotation=${randomUUID()}`);
    assert.equal(await rotation.rotateIntegrationEncryption(), true);
    assert.equal((await vault.integrationKeySnapshot()).key, candidate);
    assert.equal((await q.one("SELECT key_id FROM integration_secrets WHERE provider='itad'")).key_id, masterKeyId(Buffer.from(process.env.INTEGRATION_MASTER_KEY, 'base64')));
    const events = await q.all("SELECT * FROM integration_secret_events WHERE provider='itad'");
    assert.ok(events.some((e) => e.actor_id === admin && e.action === 'save'));
    assert.ok(!JSON.stringify(events).includes(candidate));
  } finally {
    globalThis.fetch = nativeFetch;
    await q.run("DELETE FROM integration_secrets WHERE provider = 'itad'");
    await q.run("DELETE FROM integration_secret_events WHERE provider = 'itad'");
    await q.run('DELETE FROM users WHERE id = ANY($1)', [admin, regular, oauth]);
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
  }
});
