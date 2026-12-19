/**
 * Insígnias: o que dá para conferir sem banco. Toda insígnia fixa precisa poder ser escondida do
 * perfil, e os nomes de quem faz o Concord ficam reservados (o nome dá a insígnia Desenvolvedor).
 * Rode com: node --import tsx --test tests/badge-catalog.mjs
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

// Só importa os módulos: o pool do banco só conecta na primeira consulta.
process.env.DATABASE_URL ??= 'postgres://ninguem@127.0.0.1:1/nao_existe_test';
process.env.DEVELOPER_USERNAMES = 'foxobr, Allan,GatoMaconha';
const { BADGES, badgeDef, tierFor } = await import('../server/src/badges.ts');
const { profileStyleSchema } = await import('../server/src/profileStyle.ts');
const { isDeveloperUsername, isReservedUsername } = await import('../server/src/superadmin.ts');

test('toda insígnia fixa pode ser escondida do perfil', () => {
  const all = BADGES.map((b) => b.id);
  assert.deepEqual(profileStyleSchema.parse({ hiddenBadges: all }).hiddenBadges, all);
  assert.throws(() => profileStyleSchema.parse({ hiddenBadges: ['nao-existe'] }));
});

test('Mente Brilhante sobe com as ideias aprovadas', () => {
  const def = badgeDef('ideas');
  assert.deepEqual([0, 1, 2, 3, 5, 9, 10, 60, 500].map((n) => tierFor(def, n)), [0, 1, 1, 2, 3, 3, 4, 8, 8]);
});

test('Desenvolvedor do Concord: nomes reservados, sem ligar para maiúsculas', () => {
  for (const name of ['foxobr', 'Foxobr', 'ALLAN', 'gatomaconha', ' GatoMaconha ']) {
    assert.ok(isDeveloperUsername(name), name);
    assert.ok(isReservedUsername(name), name);
  }
  for (const name of ['foxobr1', 'gato', 'alan', '']) assert.ok(!isDeveloperUsername(name), name);
  // O dono continua reservado mesmo fora da lista de quem faz o Concord.
  assert.ok(isReservedUsername('admin') && !isDeveloperUsername('admin'));
  assert.equal(badgeDef('creator').grantable, true);
});
