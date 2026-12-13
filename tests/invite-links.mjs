// node --experimental-vm-modules --test tests/invite-links.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { createContext, SourceTextModule } from 'node:vm';

async function browser(href, storage = new Map()) {
  const window = { location: new URL(href) };
  window.history = { replaceState(_state, _title, path) { window.location = new URL(path, window.location); } };
  const cookies = new Map();
  const document = {};
  Object.defineProperty(document, 'cookie', {
    get: () => [...cookies].map(([k, v]) => `${k}=${v}`).join('; '),
    set: value => { const [pair] = value.split(';'); const [key, ...parts] = pair.split('='); if (value.includes('max-age=0')) cookies.delete(key); else cookies.set(key, parts.join('=')); },
  });
  const sessionStorage = { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k) };
  const context = createContext({ window, document, sessionStorage, URL, Date });
  async function load(file) {
    const mod = new SourceTextModule(stripTypeScriptTypes(await readFile(new URL(file, import.meta.url), 'utf8')), { context });
    await mod.link(() => { throw new Error('Unexpected import'); });
    await mod.evaluate();
    return mod.namespace;
  }
  return { window, document, storage, signup: await load('../web/src/signupInvite.ts'), server: await load('../web/src/serverInvite.ts') };
}

test('combined invite preserves both codes, then survives a Google callback and joins only once', async () => {
  const first = await browser('https://concord.test/convite/ABCD-2345?convite=aBcD2345#info');
  assert.equal(first.signup.captureSignupInviteFromUrl(), true);
  assert.equal(first.signup.readSignupInvite(), 'ABCD-2345');
  assert.equal(first.window.location.search, '?convite=aBcD2345');
  assert.equal(first.window.location.hash, '#info');
  assert.equal(first.server.captureServerInvite(), 'aBcD2345');
  const callback = await browser('https://concord.test/?oauth=once', first.storage);
  assert.equal(callback.server.consumeServerInvite(), 'aBcD2345');
  assert.equal(callback.window.location.search, '?oauth=once');
  assert.equal(callback.server.consumeServerInvite(), null);
});

test('paste full signup link, normalized code, invalid server URL and malformed cookie', async () => {
  const h = await browser('https://concord.test/');
  assert.equal(h.signup.signupInviteCode('https://concord.test/convite/abcd-2345?convite=Other123'), 'ABCD-2345');
  assert.equal(h.signup.signupInviteCode('abcd 2345'), 'ABCD-2345');
  assert.equal(h.signup.signupInviteCode('https://concord.test/?convite=abcd2345'), null);
  h.signup.saveSignupInvite('ABCD-2345');
  assert.equal(h.signup.readSignupInvite(), 'ABCD-2345');
  h.document.cookie = 'concord_signup_invite=%broken';
  assert.equal(h.signup.readSignupInvite(), null);
});

test('new server link replaces a pending one; expired or malformed storage never joins', async () => {
  const h = await browser('https://concord.test/?convite=First123');
  h.server.captureServerInvite();
  h.window.location = new URL('https://concord.test/?convite=Second12');
  assert.equal(h.server.captureServerInvite(), 'Second12');
  h.window.location = new URL('https://concord.test/?convite=%3Cinvalid%3E');
  assert.equal(h.server.captureServerInvite(), null);
  h.window.location = new URL('https://concord.test/');
  h.storage.set('concord.server-invite', JSON.stringify({ code: 'Expired1', at: Date.now() - 8 * 86400000 }));
  assert.equal(h.server.readServerInvite(), null);
  h.storage.set('concord.server-invite', JSON.stringify({ code: '<script>', at: Date.now() }));
  assert.equal(h.server.readServerInvite(), null);
});
