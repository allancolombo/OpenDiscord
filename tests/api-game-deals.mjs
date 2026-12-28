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
const { refreshGameDeals, DEAL_REPEAT_AFTER, DEAL_KEEP } = await import('../server/src/gameDeals.ts');
const { errorHandler } = await import('../server/src/http.ts');
const { messagesRouter } = await import('../server/src/routes/messages.ts');
const { readsRouter } = await import('../server/src/routes/reads.ts');
const { webhookPublicRouter } = await import('../server/src/routes/webhooks.ts');
const { listChannels } = await import('../server/src/repo.ts');
const { createHash } = await import('node:crypto');
const { Perm } = await import('../server/src/permissions.ts');

test('tabela central, permissões, consulta única para vários servidores, canal sem mensagens, pausa e falhas', async () => {
  await migrate();
  const ids = Array.from({ length: 9 }, () => randomUUID());
  const [owner, member, outsider, serverId, otherServer, channelId, otherChannel, voiceId, roleId] = ids;
  const now = Date.now();
  const nativeFetch = globalThis.fetch;
  let externalCalls = 0;
  let fail = false;
  let price = 10;
  const cuts = [];
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith('https://api.isthereanydeal.com/')) {
      externalCalls++;
      if (fail) return new Response('', { status: 429 });
      assert.equal(options.headers['ITAD-API-Key'], 'test-key-never-sent');
      const body = JSON.parse(options.body);
      const shop = body.shops[0];
      cuts.push(body.filter.cut.min);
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
  app.use(gameDealsRouter, webhookPublicRouter, messagesRouter, readsRouter, errorHandler);
  const http = createServer(app);
  await new Promise((resolve) => http.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${http.address().port}`;
  const request = (method, body, user, status, suffix = '', server = serverId) => call(`/servers/${server}/game-deals${suffix}`, method, body, user, status);
  const call = async (path, method = 'GET', body, user = owner, status = 200) => {
    const response = await nativeFetch(origin + path, { method, headers: { 'Content-Type': 'application/json', ...(user ? { 'x-test-user': user } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  };
  const config = (patch = {}) => ({ channelId, enabled: true, minCut: 50, ...patch });
  const resetDue = () => q.run('UPDATE game_deal_sources SET next_check_at = 0, last_attempt_at = 0');
  const deals = async (id = channelId, user = owner) => (await call(`/channels/${id}/game-deals`, 'GET', undefined, user)).deals;
  const messages = async () => (await q.one('SELECT count(*)::int AS n FROM messages WHERE channel_id = ANY($1)', [channelId, otherChannel])).n;
  try {
    for (const id of [owner, member, outsider]) await q.run(
      'INSERT INTO users (id, username, display_name, password_hash, avatar_color, created_at) VALUES ($1,$1,$1,$2,$3,$4)',
      id, 'not-a-login-hash', '#123456', now,
    );
    for (const id of [serverId, otherServer]) await q.run('INSERT INTO servers (id, name, owner_id, invite_code, created_at) VALUES ($1,$2,$3,$1,$4)', id, 'Teste promoções', owner, now);
    for (const id of [owner, member]) await q.run('INSERT INTO members (server_id, user_id, joined_at) VALUES ($1,$2,$3)', serverId, id, now);
    await q.run('INSERT INTO members (server_id, user_id, joined_at) VALUES ($1,$2,$3)', otherServer, owner, now);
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

    // Uma mensagem antiga no canal não conta como não lida enquanto ele mostra promoções.
    await q.run('INSERT INTO messages (channel_id, author_id, content, created_at) VALUES ($1,$2,$3,$4)', channelId, member, 'antiga', now);
    const readState = async () => (await call('/me/read-states')).find((r) => r.channelId === channelId);
    assert.equal(await readState(), undefined);
    assert.equal((await listChannels(serverId)).find((c) => c.id === channelId).gameDeals, true);

    // Duas instâncias ao mesmo tempo: só uma consulta as lojas.
    const concurrent = await Promise.all([refreshGameDeals(), refreshGameDeals()]);
    assert.deepEqual(concurrent.map((r) => r.checked).sort(), [false, true]);
    assert.equal(externalCalls, 3);
    assert.equal(await messages(), 1);
    const first = await deals();
    assert.equal(first.length, 9);
    assert.deepEqual([...new Set(first.map((d) => d.shop))].sort(), ['Epic Games', 'Nuuvem', 'Steam']);
    assert.deepEqual([first[0].source, first[0].priceCents, first[0].regularCents, first[0].cut], ['itad', 1000, 10000, 90]);
    assert.equal(first.filter((d) => d.image).length, 3);

    // O segundo servidor lê a mesma tabela na hora: nenhuma consulta nova, nenhuma linha duplicada.
    await request('PUT', config({ channelId: otherChannel, minCut: 60 }), owner, 200, '', otherServer);
    assert.deepEqual((await deals(otherChannel)).map((d) => d.id), first.map((d) => d.id));
    assert.equal((await refreshGameDeals()).checked, false);
    assert.equal(externalCalls, 3);
    assert.equal((await q.one('SELECT count(*)::int AS n FROM game_deals')).n, 9);
    await request('PUT', config({ channelId: otherChannel, minCut: 95 }), owner, 200, '', otherServer);
    assert.equal((await deals(otherChannel)).length, 0);

    // Quem não vê o canal não vê as ofertas; quem vê não precisa gerenciar o servidor.
    assert.equal((await deals(channelId, member)).length, 9);
    await call(`/channels/${channelId}/game-deals`, 'GET', undefined, outsider, 404);
    // O canal não recebe mensagem de pessoa nem de webhook.
    await call(`/channels/${channelId}/messages`, 'POST', { content: 'oi' }, owner, 403);
    const token = 'a'.repeat(64);
    await q.run('INSERT INTO webhooks (id, channel_id, name, token_hash, created_at) VALUES ($1,$2,$3,$4,$5)', roleId, channelId, 'gancho', createHash('sha256').update(token).digest('hex'), now);
    await call(`/webhooks/${roleId}/${token}`, 'POST', { content: 'oi' }, null, 403);
    assert.equal(await messages(), 1);
    await request('POST', undefined, owner, 429, '/check');

    // Pedir desconto menor que o já consultado adianta a próxima consulta, com o limite de cinco minutos.
    await request('PUT', config({ minCut: 30 }));
    const source = await q.one('SELECT * FROM game_deal_sources');
    assert.equal(source.next_check_at, source.last_attempt_at + 5 * 60_000);
    await resetDue();
    assert.deepEqual(await refreshGameDeals(), { added: 0, checked: true });
    assert.equal(cuts.at(-1), 30);
    assert.equal((await q.one('SELECT count(*)::int AS n FROM game_deals')).n, 9);

    // Preço novo substitui a oferta anterior na lista.
    price = 9;
    await resetDue();
    assert.equal((await request('POST', undefined, owner, 200, '/check')).added, 9);
    const changed = await deals();
    assert.equal(changed.length, 9);
    assert.ok(changed.every((d) => d.priceCents === 900));

    // Falha nas lojas: mostra o erro na configuração e mantém a última lista.
    fail = true;
    await resetDue();
    await request('POST', undefined, owner, 502, '/check');
    assert.match((await request()).feed.lastError, /HTTP 429/);
    assert.equal((await deals()).length, 9);
    fail = false;

    // Vencida some; ausente há mais de sete dias volta como nova; muito antiga sai da tabela.
    await q.run('UPDATE game_deals SET expires_at = $2 WHERE id = $1', changed[0].id, now - 1);
    assert.equal((await deals()).length, 8);
    await q.run('UPDATE game_deals SET last_seen_at = $1 WHERE price_cents = 900', now - DEAL_REPEAT_AFTER - 1);
    await q.run('UPDATE game_deals SET last_seen_at = $1 WHERE price_cents = 1000', now - DEAL_KEEP - 1);
    await resetDue();
    assert.equal((await refreshGameDeals()).added, 9);
    assert.equal((await request()).feed.lastError, null);
    assert.equal((await q.one('SELECT count(*)::int AS n FROM game_deals')).n, 9);

    // Pausar devolve a conversa; sem nenhum servidor ligado não há consulta.
    await request('PUT', config({ enabled: false }));
    await call(`/channels/${channelId}/game-deals`, 'GET', undefined, owner, 404);
    assert.ok((await readState()).lastMessageId > 0);
    await call(`/channels/${channelId}/messages`, 'POST', { content: 'oi' }, owner, 201);
    await request('POST', undefined, owner, 400, '/check');
    await request('PUT', config({ channelId: otherChannel, enabled: false }), owner, 200, '', otherServer);
    await resetDue();
    const before = externalCalls;
    assert.equal((await refreshGameDeals()).checked, false);
    assert.equal(externalCalls, before);

    await q.run('DELETE FROM channels WHERE id = $1', channelId);
    assert.equal((await request()).feed, null);
  } finally {
    await q.run('DELETE FROM game_deals');
    await q.run('UPDATE game_deal_sources SET next_check_at = 0, last_attempt_at = NULL, last_check_at = NULL, last_min_cut = NULL, last_error = NULL');
    globalThis.fetch = nativeFetch;
    await q.run('DELETE FROM servers WHERE id = ANY($1)', [serverId, otherServer]);
    await q.run('DELETE FROM users WHERE id = ANY($1)', [owner, member, outsider]);
    await new Promise((resolve) => http.close(resolve));
    await pool.end();
  }
});
