// Tema de Natal: até quando dá para resgatar e o que cada resposta vale (server/src/natalTheme.ts).
// Sem rede nem banco. node --import tsx --test tests/natal-theme.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NATAL_ENDS_AT, natalStatusOf } from '../server/src/natalTheme.ts';

test('o dia 31 inteiro (Brasília) ainda vale; a virada fecha', () => {
  assert.equal(new Date(NATAL_ENDS_AT).toISOString(), '2027-01-01T03:00:00.000Z');
  assert.equal(natalStatusOf(null, NATAL_ENDS_AT - 1).open, true);
  assert.equal(natalStatusOf(null, NATAL_ENDS_AT).open, false);
});

test('sem resposta, ficou e não ficou', () => {
  const now = NATAL_ENDS_AT - 1000;
  const pick = ({ owned, decided }) => ({ owned, decided });
  assert.deepEqual(pick(natalStatusOf(null, now)), { owned: false, decided: false });
  assert.deepEqual(pick(natalStatusOf(false, now)), { owned: false, decided: true });
  assert.deepEqual(pick(natalStatusOf(true, now)), { owned: true, decided: true });
  assert.equal(natalStatusOf(true, NATAL_ENDS_AT + 1).owned, true, 'quem resgatou não perde');
});
