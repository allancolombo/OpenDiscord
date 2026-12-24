// Mesa de RPG: dados, ordem dos turnos, encaixe na grade e o que cada pessoa pode ver
// (server/src/dice.ts e table.ts). Sem rede nem banco. node --import tsx --test tests/table.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

process.env.DATABASE_URL ??= 'postgres://ninguem@127.0.0.1:1/nada';
const { rollDice } = await import('../server/src/dice.ts');
const { defaultTable, healthOf, nextTurn, place, turnOrder, viewFor } = await import('../server/src/table.ts');

const seq = (...n) => () => n.shift();

test('fórmulas de dados', () => {
  assert.equal(rollDice('2d6+3', seq(4, 5)).total, 12);
  assert.equal(rollDice(' D20 - 1 ', seq(7)).total, 6);
  assert.equal(rollDice('1d8-1d4', seq(6, 2)).total, 4);
  const best = rollDice('2d20kh1', seq(3, 17));
  assert.equal(best.total, 17);
  assert.deepEqual(best.dice.map((d) => !!d.drop), [true, false]);
  assert.equal(rollDice('2d20kl1', seq(3, 17)).total, 3);
  assert.equal(rollDice('2d20kh1', seq(9, 9)).total, 9);
  for (const bad of ['', 'oi', '2d', 'd1', '0d6', '61d6', '40d6+40d6', '1d1001', '2d6kh3', '2d6kh0', '2d6++1', '3d6;x', '1'.repeat(70)]) {
    assert.equal(rollDice(bad), null, bad);
  }
});

test('o sorteio fica entre 1 e o número de lados, e sai tudo', () => {
  const seen = new Set();
  for (let i = 0; i < 3000; i++) seen.add(rollDice('d20').total);
  assert.deepEqual([...seen].sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i + 1));
});

const token = (id, over = {}) => ({
  id, name: id, info: '', art: 'mago', color: '#ffffff', size: 1, ownerId: null, hp: 10, maxHp: 10, bonus: 2, hidden: false, x: 0, y: 0, imageId: null, init: null, ...over,
});
const table = (...tokens) => ({ ...defaultTable('ruinas'), tokens });

test('turnos: maior iniciativa primeiro, pula quem caiu e conta a rodada', () => {
  const t = table(token('a', { init: 5 }), token('b', { init: 18 }), token('c', { init: 11, hp: 0 }), token('fora'));
  assert.deepEqual(turnOrder(t.tokens).map((x) => x.id), ['b', 'c', 'a']);
  t.turn = { round: 1, tokenId: 'b' };
  t.turn = nextTurn(t);
  assert.deepEqual(t.turn, { round: 1, tokenId: 'a' });
  t.turn = nextTurn(t);
  assert.deepEqual(t.turn, { round: 2, tokenId: 'b' });
  assert.equal(nextTurn(table(token('a'))), null);
});

test('a fichinha fica dentro do mapa e encaixa na grade', () => {
  const t = table();
  assert.deepEqual(place(t, 1, 3.6, 2.2), { x: 4, y: 2 });
  assert.deepEqual(place(t, 2, 99, -4), { x: 24, y: 0 });
  t.grid.snap = false;
  assert.deepEqual(place(t, 1, 3.6, 2.2), { x: 3.6, y: 2.2 });
});

test('o jogador não recebe o que é do mestre', () => {
  const t = table(token('heroi', { ownerId: 'u1' }), token('inimigo', { hp: 3 }), token('emboscada', { hidden: true, init: 20 }));
  t.turn = { round: 1, tokenId: 'emboscada' };
  const seen = viewFor(t, false);
  assert.deepEqual(seen.tokens.map((x) => x.id), ['heroi', 'inimigo']);
  assert.equal(seen.tokens[0].hp, 10);
  assert.deepEqual([seen.tokens[1].hp, seen.tokens[1].maxHp, seen.tokens[1].health], [null, null, healthOf(3, 10)]);
  assert.equal(seen.turn.tokenId, null);
  assert.ok(!JSON.stringify(seen).includes('emboscada') && !JSON.stringify(seen).includes('bonus'));
  const gm = viewFor(t, true);
  assert.equal(gm.tokens.length, 3);
  assert.equal(gm.tokens[1].hp, 3);
});
