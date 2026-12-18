// Triunfo e Resiliência: quais partidas que o app manda contam (server/src/gameResults.ts). Sem rede
// nem banco; a gravação (uma por partida, com folga de 5 minutos) é conferida no api-u8.mjs.
// node --import tsx --test tests/game-results.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickResults, RESULT_GAP, RESULT_MAX_AGE } from '../server/src/gameResults.ts';

const now = Date.UTC(2026, 11, 18, 22, 0, 0);
const MIN = 60_000;

test('vitória e derrota de cada jogo, na ordem Valorant, LoL, CS2, Deadlock', () => {
  const got = pickResults(
    {
      deadlock: { last: { won: false, endedAt: now - 40 * MIN } },
      cs2: { last: { won: true, endedAt: now - 2 * MIN } },
      valorant: { last: { won: true, endedAt: now - 10 * MIN, custom: false } },
      lol: { last: { won: false, endedAt: now - 1 * MIN } },
    },
    now,
  );
  assert.deepEqual(got, [
    { game: 'valorant', endedAt: now - 10 * MIN, won: true },
    { game: 'lol', endedAt: now - 1 * MIN, won: false },
    { game: 'cs2', endedAt: now - 2 * MIN, won: true },
    { game: 'deadlock', endedAt: now - 40 * MIN, won: false },
  ]);
});

test('empate, sem partida, personalizada e jogo sem placar não contam', () => {
  assert.deepEqual(pickResults({}, now), []);
  assert.deepEqual(pickResults({ cs2: null, lol: { last: null }, deadlock: {} }, now), []);
  assert.deepEqual(pickResults({ cs2: { last: { won: null, endedAt: now - MIN } } }, now), []);
  assert.deepEqual(pickResults({ valorant: { last: { won: true, endedAt: now - MIN, custom: true } } }, now), []);
});

test('fim fora da janela: antigo demais, no futuro ou inválido', () => {
  const at = (endedAt) => pickResults({ cs2: { last: { won: true, endedAt } } }, now);
  assert.equal(at(now - RESULT_MAX_AGE).length, 1, 'exatamente 12 h ainda vale');
  assert.equal(at(now - RESULT_MAX_AGE - 1).length, 0);
  assert.equal(at(now + 2 * MIN).length, 1, 'relógio do PC um pouco adiantado');
  assert.equal(at(now + 3 * MIN).length, 0);
  assert.equal(at(0).length, 0);
  assert.equal(at(Number.NaN).length, 0);
  assert.equal(RESULT_GAP, 5 * MIN);
});
