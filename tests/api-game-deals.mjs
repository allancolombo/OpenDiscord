// Banco separado obrigatório. Executar: node --import tsx --test tests/api-game-deals.mjs
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { test } from 'node:test';
import express from 'express';

assert.ok(process.env.DATABASE_URL && new URL(process.env.DATABASE_URL).pathname.endsWith('_test'), 'Use DATABASE_URL com um banco terminado em _test.');
process.env.ITAD_API_KEY = 'test-key-never-sent';
const { pool, q, migrate } = await import('../server/src/db.ts');
const { gameDealsRouter } = await import('../server/src/routes/gameDeals.ts');
const { checkGameDeals, DEAL_REPEAT_AFTER } = await import('../server/src/gameDeals.ts');
const { errorHandler } = await import('../server/src/http.ts');
const { getMessage } = await import('../server/src/repo.ts');
const { Perm } = await import('../server/src/permissions.ts');

test('migração, permissões, publicação concorrente, deduplicação persistente, pausa e falhas', async () => {
  await migrate();
  const ids = Array.from({ length: 9 }, () => randomUUID());
  const [owner, member, outsider, serverId, otherServer, channelId, otherChannel, voiceId, roleId] = ids;
  const now = Date.now();
  const nativeFetch = globalThis.fetch;
  let externalCalls = 0;
  let fail = false;
  let price = 10;
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith('https://api.isthereanydeal.com/')) {
      externalCalls++;
      if (fail) return new Response('', { status: 429 });
      assert.equal(options.headers['ITAD-API-Key'], 'test-key-never-sent');
      const shop = JSON.parse(options.body).shops[0];
      return new Response(JSON.stringify({ list: Array.from({ length: 3 }, (_, i) => ({
        id: `018d937e-e9ec-7103-97a0-732d4301eb7${i}`, title: `Oferta ${i}`,
        ...(i === 0 ? { assets: { banner600: `https://assets.isthereanydeal.com/018d937e-e9ec-7103-97a0-732d4301eb7${i}/banner600.jpg` } } : {}),
        deal: { shop: { id: shop }, price: { amount: price, currency: 'BRL' }, regular: { amount: 100, currency: 'BRL' },
          cut: 90, voucher: null, expiry: null, url: 'https://itad.link/test/' },
      })) }));
    }
    return nativeFetch(url, options);
  };
  const app = express();
  app.use(express.json());
  // Só neste servidor de teste: isola as rotas de promoções da autenticação já coberta pelos testes do app.
  app.use((req, _res, next) => { req.userId = req.headers['x-test-user']; next(); });
  app.use(gameDealsRouter, errorHandler);
  const http = createServer(app);
  await new Promise((resolve) => http.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${http.address().port}/servers/${serverId}/game-deals`;
  const request = async (method = 'GET', body, user = owner, status = 200, suffix = '') => {
    const response = await nativeFetch(base + suffix, { method, headers: { 'Content-Type': 'application/json', ...(user ? { 'x-test-user': user } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  };
  const config = (patch = {}) => ({ channelId, enabled: true, minCut: 50, ...patch });
  const resetDue = () => q.run('UPDATE game_deal_feeds SET next_check_at = 0, last_attempt_at = 0 WHERE server_id = $1', serverId);
  const count = async () => (await q.one('SELECT count(*)::int AS n FROM messages WHERE channel_id = $1', channelId)).n;
  try {
    for (const id of [owner, member, outsider]) await q.run(
      'INSERT INTO users (id, username, display_name, password_hash, avatar_color, created_at) VALUES ($1,$1,$1,$2,$3,$4)',
      id, 'not-a-login-hash', '#123456', now,
    );
    for (const id of [serverId, otherServer]) await q.run('INSERT INTO servers (id, name, owner_id, invite_code, created_at) VALUES ($1,$2,$3,$1,$4)', id, 'Teste promoções', owner, now);
    for (const id of [owner, member]) await q.run('INSERT INTO members (server_id, user_id, joined_at) VALUES ($1,$2,$3)', serverId, id, now);
    await q.run('INSERT INTO roles (id, server_id, name, position, permissions, is_default, created_at) VALUES ($1,$2,$3,0,$4,TRUE,$5)', roleId, serverId, '@everyone', Perm.VIEW_CHANNEL, now);
    for (const [id, server, type] of [[channelId, serverId, 'text'], [otherChannel, otherServer, 'text'], [voiceId, serverId, 'voice']]) {
      await q.run('INSERT INTO channels (id, server_id, name, type, created_at) VALUES ($1,$2,$3,$4,$5)', id, server, 'ofertas', type, now);
    }
    await request('GET', undefined, null, 401);
    await request('GET', undefined, member, 403);
    await request('GET', undefined, outsider, 404);
    await request('PUT', config(), member, 403);
    await request('PUT', config({ channelId: otherChannel }), owner, 404);
    await request('PUT', config({ channelId: voiceId }), owner, 404);
    await request('PUT', config({ minCut: 101 }), owner, 400);
    assert.equal((await request()).feed, null);
    const saved = await request('PUT', config());
    assert.equal(saved.feed.enabled, true);
    assert.equal(JSON.stringify(saved).includes('test-key'), false);

    const concurrent = await Promise.all([checkGameDeals(serverId), checkGameDeals(serverId)]);
    assert.equal(concurrent.filter((r) => r.checked).length, 1);
    assert.equal(await count(), 9);
    assert.equal(externalCalls, 3);
    const row = await q.one('SELECT id FROM messages WHERE channel_id = $1 ORDER BY id LIMIT 1', channelId);
    const message = await getMessage(row.id);
    assert.equal(message.author.displayName, 'Promoções de jogos');
    assert.equal(message.webhookId, `game-deals:${serverId}`);
    assert.deepEqual(message.mentions, { users: [], roles: [], everyone: false });
    assert.equal(message.embeds.length, 1);
    assert.equal(message.embeds[0].image, 'https://assets.isthereanydeal.com/018d937e-e9ec-7103-97a0-732d4301eb70/banner600.jpg');
    assert.equal(message.embeds[0].largeImage, true);
    const plain = await q.one('SELECT id FROM messages WHERE channel_id = $1 ORDER BY id OFFSET 1 LIMIT 1', channelId);
    assert.deepEqual((await getMessage(plain.id)).embeds, []);
    await request('POST', undefined, owner, 429, '/check');

    // Um módulo recarregado representa a perda de todo o cache em um reinício.
    await resetDue();
    const restarted = await import(`../server/src/gameDeals.ts?restart=${randomUUID()}`);
    assert.equal((await restarted.checkGameDeals(serverId)).posted, 0);
    assert.equal(await count(), 9);

    await request('PUT', config({ enabled: false }));
    assert.equal((await checkGameDeals(serverId)).checked, false);
    await request('POST', undefined, owner, 400, '/check');
    await request('PUT', config({ minCut: 51 }));
    await resetDue();
    price = 9;
    assert.equal((await request('POST', undefined, owner, 200, '/check')).posted, 9);
    assert.equal(await count(), 18);

    await request('PUT', config({ minCut: 52 }));
    await resetDue();
    fail = true;
    await request('POST', undefined, owner, 502, '/check');
    assert.match((await request()).feed.lastError, /HTTP 429/);
    assert.equal(await count(), 18);
    fail = false;
    await resetDue();
    await q.run('UPDATE game_deal_posts SET posted_at = $2 WHERE server_id = $1', serverId, now - DEAL_REPEAT_AFTER - 1);
    assert.equal((await checkGameDeals(serverId)).posted, 9);
    assert.equal((await request()).feed.lastError, null);

    await q.run('DELETE FROM channels WHERE id = $1', channelId);
    assert.equal((await request()).feed, null);
    assert.equal((await q.one('SELECT count(*)::int AS n FROM game_deal_posts WHERE server_id = $1', serverId)).n, 0);
  } finally {
    globalThis.fetch = nativeFetch;
    await q.run('DELETE FROM servers WHERE id = ANY($1)', [serverId, otherServer]);
    await q.run('DELETE FROM users WHERE id = ANY($1)', [owner, member, outsider]);
    await new Promise((resolve) => http.close(resolve));
    await pool.end();
  }
});
