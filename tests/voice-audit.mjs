// node --experimental-vm-modules --test tests/voice-audit.mjs
// Fila de erros da chamada no app (web/src/voice/audit.ts), com relógio, rede e armazenamento simulados.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { createContext, SourceTextModule, SyntheticModule } from 'node:vm';

class ApiError extends Error {
  constructor(status) {
    super(`Erro ${status}`);
    this.status = status;
  }
}

async function harness({ storage = new Map(), me = 'ana', now = 1_000_000 } = {}) {
  const h = { storage, me, now, posts: [], answer: async () => {}, timer: null };
  const voice = { channelId: 'canal', transport: 'livekit', status: 'connected' };
  const context = createContext({
    console,
    navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/143.0 Safari/537.36' },
    Date: class extends Date { static now() { return h.now; } },
    window: { setTimeout: (fn, ms) => { h.timer = { fn, at: h.now + ms }; return 1; }, clearTimeout: () => { h.timer = null; } },
  });
  const mocks = {
    '../api': { api: (path, o) => { h.posts.push({ path, ...JSON.parse(JSON.stringify(o.body)) }); return h.answer(); }, ApiError, getToken: () => 'token' },
    '../components/DesktopApp': { isAndroidApp: () => false, isDesktopApp: () => false },
    '../state': { useApp: { getState: () => ({ me: h.me ? { id: h.me } : null }) } },
    '../util': { readLocal: (k) => storage.get(k) ?? null, writeLocal: (k, v) => storage.set(k, v) },
    '../version': { APP_VERSION: { version: '0.1.400' } },
    './store': { useVoice: { getState: () => voice } },
  };
  const mod = new SourceTextModule(stripTypeScriptTypes(await readFile(new URL('../web/src/voice/audit.ts', import.meta.url), 'utf8')), { context });
  await mod.link((name) => new SyntheticModule(Object.keys(mocks[name]), function () {
    for (const [k, v] of Object.entries(mocks[name])) this.setExport(k, v);
  }, { context }));
  await mod.evaluate();
  h.report = mod.namespace.reportVoice;
  h.voice = voice;
  /** Anda o relógio, disparando os temporizadores no caminho. */
  h.advance = async (ms) => {
    const end = h.now + ms;
    while (h.timer && h.timer.at <= end) {
      const t = h.timer;
      h.timer = null;
      h.now = t.at;
      t.fn();
      for (let i = 0; i < 10; i++) await Promise.resolve();
    }
    h.now = end;
  };
  return h;
}

test('o mesmo erro em rajada vira um aviso com a contagem, e vai no máximo uma vez por minuto', async () => {
  const h = await harness();
  for (let i = 0; i < 5; i++) h.report('publish', new Error('falhou'));
  h.report('camera', { name: 'NotReadableError', message: 'em uso' });
  await h.advance(4000);
  assert.equal(h.posts.length, 1);
  const [a, b] = h.posts[0].errors;
  assert.deepEqual([a.kind, a.count, a.channelId, a.transport, a.message], ['publish', 5, 'canal', 'livekit', 'falhou']);
  assert.equal(a.platform, 'Chrome 143 · Windows');
  assert.equal(a.version, '0.1.400');
  assert.equal(b.message, 'NotReadableError: em uso');
  h.report('publish', new Error('falhou'));
  h.report('publish', new Error('falhou'));
  await h.advance(30_000);
  assert.equal(h.posts.length, 1);
  await h.advance(35_000);
  assert.equal(h.posts.length, 2);
  assert.equal(h.posts[1].errors[0].count, 2);
});

test('sem internet o aviso fica guardado, sobrevive a recarregar e vai com o mesmo id', async () => {
  const h = await harness();
  h.answer = async () => { throw new ApiError(0); };
  h.report('socket_lost', 'transport close');
  await h.advance(4000);
  assert.equal(h.posts.length, 1);
  const again = await harness({ storage: h.storage, now: h.now + 60_000 });
  await again.advance(5000);
  assert.equal(again.posts.length, 1);
  assert.equal(again.posts[0].errors[0].id, h.posts[0].errors[0].id);
  assert.ok(again.posts[0].errors[0].ago >= 60_000);
  assert.equal(h.storage.get('opendiscord.voiceErrors'), '[]');
});

test('aviso recusado é descartado; aviso com mais de um dia também', async () => {
  const h = await harness();
  h.answer = async () => { throw new ApiError(400); };
  h.report('mic', 'x');
  await h.advance(200_000);
  assert.equal(h.posts.length, 1);
  h.answer = async () => { throw new ApiError(503); };
  h.report('mic', 'y');
  await h.advance(4000);
  assert.equal(h.posts.length, 2);
  const late = await harness({ storage: h.storage, now: h.now + 25 * 60 * 60_000 });
  await late.advance(120_000);
  assert.equal(late.posts.length, 0);
});

test('erro que chega durante o envio não se perde', async () => {
  const h = await harness();
  let finish;
  h.answer = () => new Promise((r) => (finish = r));
  h.report('mic', 'x');
  await h.advance(4000);
  h.report('mic', 'x');
  finish();
  for (let i = 0; i < 10; i++) await Promise.resolve();
  h.answer = async () => {};
  await h.advance(70_000);
  assert.equal(h.posts.length, 2);
});

test('outra conta no mesmo aparelho não manda os erros da primeira', async () => {
  const h = await harness();
  h.report('mic', 'x');
  h.me = 'beto';
  await h.advance(120_000);
  assert.equal(h.posts.length, 0);
  h.me = 'ana';
  await h.advance(120_000);
  assert.equal(h.posts.length, 1);
});
