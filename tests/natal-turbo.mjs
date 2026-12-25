// Presente de Turbo do dia 25: qual é o dia (server/src/natalTurbo.ts). Sem rede nem banco.
// node --import tsx --test tests/natal-turbo.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claimTurboGift, GIFT_DAYS, GIFT_ENDS_AT, GIFT_STARTS_AT, giftOpen } from '../server/src/natalTurbo.ts';

test('vale o dia 25 inteiro, no horário de Brasília', () => {
  assert.equal(new Date(GIFT_STARTS_AT).toISOString(), '2026-12-25T03:00:00.000Z');
  assert.equal(new Date(GIFT_ENDS_AT).toISOString(), '2026-12-26T03:00:00.000Z');
  assert.deepEqual([GIFT_STARTS_AT - 1, GIFT_STARTS_AT, GIFT_ENDS_AT - 1, GIFT_ENDS_AT].map(giftOpen), [false, true, true, false]);
});

test('6+7 são 13 dias', () => assert.equal(GIFT_DAYS, 13));

test('fora do dia não dá nada, e diz quanto falta', async () => {
  const before = await claimTurboGift('x', GIFT_STARTS_AT - 5000);
  assert.deepEqual([before.granted, before.startsIn], [false, 5000]);
  const after = await claimTurboGift('x', GIFT_ENDS_AT);
  assert.deepEqual([after.granted, after.startsIn], [false, 0]);
});
