import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { sealSecret, openSecret, parseMasterKey } from '../server/src/secretCrypto.ts';

test('AES-GCM usa nonce exclusivo e permite recuperar o segredo com a chave correta', () => {
  const key = randomBytes(32);
  const a = sealSecret('itad', 'segredo-test-1234', key);
  const b = sealSecret('itad', 'segredo-test-1234', key);
  assert.notEqual(a.iv, b.iv);
  assert.notEqual(a.ciphertext, b.ciphertext);
  assert.equal(openSecret('itad', a, [key]), 'segredo-test-1234');
  assert.ok(!JSON.stringify(a).includes('segredo-test-1234'));
});
test('recusa adulteração, chave errada e cópia para outra integração', () => {
  const key = randomBytes(32);
  const value = sealSecret('itad', 'segredo-test-1234', key);
  const flip = (s) => { const b = Buffer.from(s, 'base64'); b[0] ^= 1; return b.toString('base64'); };
  for (const field of ['iv', 'tag', 'ciphertext']) {
    assert.throws(() => openSecret('itad', { ...value, [field]: flip(value[field]) }, [key]), /integridade/);
  }
  assert.throws(() => openSecret('outro', value, [key]), /integridade/);
  assert.throws(() => openSecret('itad', value, [randomBytes(32)]), /integridade/);
});
test('rotação aceita a chave anterior e rejeita configuração fraca ou malformada', () => {
  const old = randomBytes(32);
  const next = randomBytes(32);
  assert.equal(openSecret('itad', sealSecret('itad', 'token-1234', old), [next, old]), 'token-1234');
  assert.deepEqual(parseMasterKey(next.toString('base64')), next);
  for (const s of ['', 'senha-fraca', randomBytes(16).toString('base64'), next.toString('base64') + '!']) {
    assert.throws(() => parseMasterKey(s));
  }
});
