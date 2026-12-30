// Cápsula do tempo e cobranças do perfil oficial (server/src/concordCapsule.ts e concordNag.ts). Sem rede nem banco.
// node --import tsx --test tests/concord-capsule.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CAPSULE_CLOSES_AT, capsuleView, drawOpening, saveCapsule } from '../server/src/concordCapsule.ts';
import { NAG_STEPS, nagSleeping, nagStepAt } from '../server/src/concordNag.ts';

const HOUR = 3_600_000;
const row = { answer: 'dormir mais', updated_at: '1', opens_at: String(CAPSULE_CLOSES_AT + 90 * 24 * HOUR) };

test('fecha na virada, em Brasília', () => assert.equal(new Date(CAPSULE_CLOSES_AT).toISOString(), '2027-01-01T03:00:00.000Z'));

test('até 31/12 dá para ver e mudar; depois a resposta some até abrir', () => {
  const before = capsuleView(2026, row, CAPSULE_CLOSES_AT - 1);
  assert.deepEqual([before.editable, before.sealed, before.answer], [true, true, 'dormir mais']);
  const locked = capsuleView(2026, row, CAPSULE_CLOSES_AT);
  assert.deepEqual([locked.editable, locked.opened, locked.answer], [false, false, null]);
  const open = capsuleView(2026, row, Number(row.opens_at));
  assert.deepEqual([open.opened, open.answer], [true, 'dormir mais']);
});

test('o app nunca recebe o dia da abertura', () => {
  for (const now of [0, CAPSULE_CLOSES_AT, Number(row.opens_at)]) assert.ok(!JSON.stringify(capsuleView(2026, row, now)).includes(row.opens_at));
});

test('o dia sorteado cai sempre dentro do ano seguinte', () => {
  assert.equal(new Date(drawOpening(2026, () => 0)).toISOString(), '2027-02-01T15:00:00.000Z');
  assert.ok(new Date(drawOpening(2026, (max) => max - 1)).toISOString().startsWith('2027-12-20T22:59'));
});

test('depois do prazo não salva', () => assert.rejects(saveCapsule('x', 2026, 'oi', CAPSULE_CLOSES_AT), /não muda mais/));

test('as cobranças seguem a hora, e só ameaçam depois de 5 horas', () => {
  assert.deepEqual([0, 0.9, 1, 3, 4.9, 5, 30].map((h) => nagStepAt(0, h * HOUR)), [0, 0, 1, 2, 2, 3, NAG_STEPS.length - 1]);
  assert.ok(NAG_STEPS.every((s) => !s.joke || s.after >= 5 * HOUR));
});

test('dorme das 23h às 9h, em Brasília', () => {
  const at = (iso) => nagSleeping(Date.parse(iso));
  assert.deepEqual([at('2026-12-31T01:59:00Z'), at('2026-12-31T02:00:00Z'), at('2026-12-31T11:59:00Z'), at('2026-12-31T12:00:00Z')], [false, true, true, false]);
});
