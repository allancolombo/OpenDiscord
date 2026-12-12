// node --import tsx --test tests/game-deals.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchGameDeals, dealFingerprint, formatGameDeal } from '../server/src/dealProvider.ts';

export const fixture = (shop = 61, changes = {}) => ({
  id: '018d937e-e9ec-7103-97a0-732d4301eb72', title: 'Jogo de teste',
  deal: { shop: { id: shop }, price: { amount: 19.9, currency: 'BRL' }, regular: { amount: 99.9, currency: 'BRL' },
    cut: 80, voucher: null, expiry: null, url: 'https://itad.link/oferta/', ...changes },
});
const response = (list) => new Response(JSON.stringify({ list }), { headers: { 'Content-Type': 'application/json' } });

test('consulta somente as três lojas no Brasil com autenticação privada e filtro completo', async () => {
  const calls = [];
  const deals = await fetchGameDeals('chave-teste', 50, async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push(body);
    assert.equal(url, 'https://api.isthereanydeal.com/deals/v2');
    assert.equal(options.headers['ITAD-API-Key'], 'chave-teste');
    assert.equal(body.country, 'BR');
    assert.deepEqual(body.filter.cut, { min: 50, max: null });
    assert.equal(options.redirect, 'error');
    return response([fixture(body.shops[0])]);
  });
  assert.deepEqual(calls.flatMap((c) => c.shops), [61, 50, 16]);
  assert.equal(deals.length, 3);
});

test('descarta loja errada, moeda estrangeira, desconto baixo, preço inválido e oferta expirada', async () => {
  const deals = await fetchGameDeals('teste', 50, async (_url, options) => {
    const shop = JSON.parse(options.body).shops[0];
    return response([
      fixture(shop), fixture(35), fixture(shop, { price: { amount: 1, currency: 'USD' } }),
      fixture(shop, { cut: 20 }), fixture(shop, { price: { amount: 100, currency: 'BRL' } }),
      fixture(shop, { expiry: '2020-01-01T00:00:00Z' }), fixture(shop, { price: { amount: -1, currency: 'BRL' } }),
      fixture(shop, { url: 'javascript:alert(1)' }), fixture(shop, { expiry: 'inválida' }),
    ]);
  });
  assert.equal(deals.length, 3);
});

test('aceita preço zero somente como desconto real', async () => {
  const deals = await fetchGameDeals('teste', 50, async (_url, options) => response([
    fixture(JSON.parse(options.body).shops[0], { price: { amount: 0, currency: 'BRL' }, cut: 100 }),
  ]));
  assert.equal(deals.length, 3);
  assert.match(formatGameDeal(deals[0]), /GRÁTIS/);
});

test('falhas não expõem a chave e não retornam um lote parcial', async () => {
  for (const status of [401, 403, 429, 500]) {
    await assert.rejects(fetchGameDeals('segredo', 50, async () => new Response('', { status })), (err) => !err.message.includes('segredo'));
  }
  await assert.rejects(fetchGameDeals('segredo', 50, async () => { throw new Error('segredo'); }), /Não foi possível consultar/);
  await assert.rejects(fetchGameDeals('teste', 50, async () => new Response('{}')), /Resposta inválida/);
});

test('deduplicação reconhece preço/cupom/loja e ignora mudanças de título/validade', () => {
  const game = fixture();
  assert.equal(dealFingerprint(game), dealFingerprint({ ...game, title: 'Outro nome' }));
  assert.equal(dealFingerprint(game), dealFingerprint(fixture(61, { expiry: '2030-01-01T00:00:00Z' })));
  assert.notEqual(dealFingerprint(game), dealFingerprint(fixture(50)));
  assert.notEqual(dealFingerprint(game), dealFingerprint(fixture(61, { price: { amount: 10, currency: 'BRL' } })));
  assert.notEqual(dealFingerprint(game), dealFingerprint(fixture(61, { voucher: 'PROMO' })));
});

test('formata reais, cupom, validade e atribuição, neutralizando menções externas', () => {
  const game = fixture(50, { voucher: '@everyone **DESCONTO**', expiry: '2030-01-01T00:00:00Z' });
  game.title = '**Jogo** <@123> @everyone\n# título';
  const content = formatGameDeal(game);
  assert.match(content, /Nuuvem/);
  assert.match(content, /19,90/);
  assert.match(content, /Cupom:/);
  assert.match(content, /Até <t:1893456000:f>/);
  assert.match(content, /Fonte: \[IsThereAnyDeal\]/);
  assert.doesNotMatch(content, /@everyone|<@123>/);
});
