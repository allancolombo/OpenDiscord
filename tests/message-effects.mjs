// Que mensagem solta confete, neve, fogos ou balões. node --import tsx --test tests/message-effects.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectOf } from '../web/src/messageEffects.ts';

const same = (a, b) => assert.equal(effectOf(a), effectOf(b), `${a} / ${b}`);

test('com e sem acento, em qualquer caixa', () => {
  assert.ok(effectOf('PARABÉNS, Lia! 🎉'));
  same('Parabéns!', 'parabens');
  same('Feliz aniversário', 'feliz niver');
  same('FELIZ NATAL', 'gente, feliz natal pra todos');
  same('feliz ano novo', 'Feliz 2027!');
});

test('cada festa é uma', () => {
  assert.equal(new Set(['parabens', 'feliz aniversario', 'feliz natal', 'feliz ano novo'].map(effectOf)).size, 4);
});

test('o resto fica quieto', () => {
  for (const text of ['', 'oi', 'o natal foi feliz', 'parabenizo a equipe', '`parabens`', 'feliz', `parabéns ${'a'.repeat(300)}`]) {
    assert.equal(effectOf(text), undefined, text);
  }
});
