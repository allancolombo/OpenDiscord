// Run: node --experimental-vm-modules --test tests/voice-recovery.mjs
// Execute the real engine/store, isolating browser media, socket and time APIs.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { createContext, SourceTextModule, SyntheticModule } from 'node:vm';

// Resposta do voice:join com a sala do LiveKit (a mídia é simulada abaixo).
const LK = { url: 'ws://lk.test', token: 't' };

async function harness(storage = new Map(), navigation = { type: 'reload', at: Date.now() }) {
  const timers = new Map();
  const listeners = new Map();
  const handlers = new Map();
  const joins = [];
  let timerId = 0;
  let reply = async () => ({ ok: true, livekit: LK });
  const socket = {
    connected: true, id: 'socket-1',
    on(name, fn) { handlers.set(name, fn); },
    emit() {}, timeout() { return this; },
    emitWithAck(name, payload) { joins.push(payload); return reply(); },
  };
  function create(init) {
    let value = init();
    return {
      getState: () => value,
      setState(patch) { value = { ...value, ...(typeof patch === 'function' ? patch(value) : patch) }; },
      subscribe() {},
    };
  }
  const app = create(() => ({ servers: [], details: {} }));
  const context = createContext({
    console, Date, navigator: { mediaDevices: {} },
    performance: { getEntriesByType: () => [{ type: navigation.type }], timeOrigin: navigation.at },
    sessionStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value), removeItem: (key) => storage.delete(key),
    },
    window: {
      addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener() {},
      setTimeout(fn) { const id = ++timerId; timers.set(id, fn); return id; },
      clearTimeout: (id) => timers.delete(id), setInterval: () => ++timerId, clearInterval() {},
    },
    AudioContext: class {
      state = 'running';
      async resume() {} async close() { this.state = 'closed'; }
    },
    MediaStream: class { id = 'stream'; },
  });
  const mocks = {
    create, useApp: app, getSocket: () => socket,
    can: () => true, myAccess: () => 0, Perm: {},
    // No physical microphone is required; the engine can join as a listener.
    createMic: async () => { throw new Error('no test microphone'); },
    VoiceGate: class {}, fromServer: () => null,
    useTurbo: create(() => ({ status: null })),
    canUseVoiceFx: () => false, effectiveFx: (fx) => fx, ensureFxAccessLoaded: async () => {},
  };
  // Transporte do LiveKit (lk.ts): conecta na hora, sem mídia.
  const lkApi = {
    connect: async () => {}, disconnect: async () => {}, setTrack: async () => {}, republish: async () => {},
    setMicBitrate: async () => {}, isPublished: () => false, setWatched() {}, remoteTracks: () => [],
    remoteIds: () => [], findRemoteTrack: () => undefined, Track: { Source: {} },
  };
  // Malha P2P (p2p.ts): só entra quando o voice:join vem sem LiveKit.
  const p2pApi = {
    active: () => false, start() {}, stop() {}, addPeer() {}, removePeer() {}, handleSignal() {}, setTrack() {},
    syncAll() {}, refreshEncodings() {}, renegotiateScreen() {}, remoteIds: () => [], pcOf: () => undefined,
    watchedScreenReceivers: () => [],
  };
  async function load(relative, overrides = {}) {
    const source = stripTypeScriptTypes(await readFile(new URL(relative, import.meta.url), 'utf8'));
    const mod = new SourceTextModule(source, {
      context, initializeImportMeta(meta) { meta.env = { DEV: false }; },
    });
    await mod.link((specifier) => {
      if (overrides[specifier]) return overrides[specifier];
      for (const [name, api] of [['./lk', lkApi], ['./p2p', p2pApi]]) {
        if (specifier !== name) continue;
        return new SyntheticModule(Object.keys(api), function () {
          for (const [k, v] of Object.entries(api)) this.setExport(k, v);
        }, { context });
      }
      const pattern = /import\s+(?:\{([^}]+)\}|(\w+))\s+from\s+['"]([^'"]+)['"]/g;
      const names = [...source.matchAll(pattern)]
        .filter((m) => m[3] === specifier)
        .flatMap((m) => m[2] ? ['default'] : m[1].split(',').map((s) => s.trim()).filter(Boolean));
      return new SyntheticModule(names, function () {
        for (const name of names) this.setExport(name, mocks[name] ?? (() => {}));
      }, { context });
    });
    await mod.evaluate();
    return mod;
  }
  const store = await load('../web/src/voice/store.ts');
  const engine = (await load('../web/src/voice/engine.ts', { './store': store })).namespace;
  const state = store.namespace.useVoice;
  engine.attachVoiceSocket(socket);
  return {
    engine, state, joins, storage, timers,
    reply(fn) { reply = fn; },
    async flush() { for (let i = 0; i < 20; i++) await Promise.resolve(); },
    async tick() {
      const next = timers.entries().next().value;
      assert.ok(next, 'expected a pending recovery attempt');
      timers.delete(next[0]); next[1]();
      await this.flush();
    },
    drop(reason = 'transport close') { socket.connected = false; handlers.get('disconnect')(reason); },
    connect() { socket.connected = true; socket.id = 'socket-2'; handlers.get('connect')(); },
    kick() { handlers.get('voice:kicked')({ reason: 'removed by moderator' }); },
    pagehide() { listeners.get('pagehide')(); },
  };
}

test('server restart rejoins automatically with mute/deafen and new socket identity', async () => {
  const h = await harness();
  h.state.setState({ muted: true, deafened: true });
  await h.engine.joinVoice('server', 'channel');
  h.drop();
  assert.equal(h.state.getState().reconnecting, true);
  assert.equal(h.state.getState().channelId, 'channel');
  h.connect(); await h.tick();
  assert.equal(h.state.getState().status, 'connected');
  assert.equal(h.state.getState().selfId, 'socket-2');
  assert.equal(h.state.getState().muted, true);
  assert.equal(h.joins[1].deafened, true);
  assert.equal(h.joins[1].channelId, 'channel');
  assert.equal(h.timers.size, 0);
});

test('join timeout retries; explicit permission denial stops recovery', async () => {
  const h = await harness();
  await h.engine.joinVoice('server', 'channel'); h.drop();
  h.reply(async () => { throw new Error('ack timeout'); });
  h.connect(); await h.tick();
  assert.equal(h.state.getState().reconnecting, true);
  h.reply(async () => ({ error: 'permission denied' }));
  await h.tick();
  assert.equal(h.state.getState().status, 'idle');
  assert.equal(h.timers.size, 0);
});

test('leave, kick, and explicit disconnect prevent automatic reentry', async () => {
  for (const action of ['leave', 'kick', 'io server disconnect', 'io client disconnect']) {
    const h = await harness();
    await h.engine.joinVoice('server', 'channel');
    if (action === 'leave' || action === 'kick') {
      h.drop(); h.connect();
      if (action === 'leave') h.engine.leaveVoice(); else h.kick();
    } else h.drop(action);
    h.connect();
    assert.equal(h.state.getState().status, 'idle', action);
    assert.equal(h.timers.size, 0, action);
    assert.equal(h.joins.length, 1, action);
  }
});

test('reload during outage restores the intended channel', async () => {
  const h = await harness();
  await h.engine.joinVoice('server', 'channel'); h.drop(); h.pagehide();
  const reloaded = await harness(h.storage);
  assert.equal(await reloaded.engine.resumeVoiceAfterReload(), true);
  await reloaded.tick();
  assert.equal(reloaded.state.getState().status, 'connected');
  assert.equal(reloaded.joins[0].channelId, 'channel');
  assert.equal(h.storage.size, 0);
});

test('late join response cannot reopen a call after leaving or switching channel', async () => {
  for (const changeChannel of [false, true]) {
    const h = await harness();
    await h.engine.joinVoice('server', 'channel'); h.drop();
    let resolve;
    h.reply(() => new Promise((r) => { resolve = r; }));
    h.connect(); await h.tick();
    h.engine.leaveVoice();
    if (changeChannel) {
      h.reply(async () => ({ ok: true, livekit: LK }));
      await h.engine.joinVoice('server', 'other');
    }
    resolve({ ok: true, livekit: LK }); await h.flush();
    assert.equal(h.state.getState().status, changeChannel ? 'connected' : 'idle');
    assert.equal(h.state.getState().channelId, changeChannel ? 'other' : null);
    assert.equal(h.timers.size, 0);
  }
});

test('another outage during recovery discards the older pending join', async () => {
  const h = await harness();
  await h.engine.joinVoice('server', 'channel'); h.drop();
  let resolve;
  h.reply(() => new Promise((r) => { resolve = r; }));
  h.connect(); await h.tick(); h.drop();
  h.reply(async () => ({ ok: true, livekit: LK }));
  h.connect(); await h.tick();
  resolve({ error: 'late denial from previous attempt' }); await h.flush();
  assert.equal(h.state.getState().status, 'connected');
  assert.equal(h.timers.size, 0);
});

test('reload validity uses navigation time even if server bootstrap took minutes', async () => {
  const at = Date.now() - 10 * 60_000;
  const storage = new Map([['opendiscord.resumeVoice', JSON.stringify({
    serverId: 'server', channelId: 'channel', muted: true, deafened: false, at,
  })]]);
  const h = await harness(storage, { type: 'reload', at: at + 100 });
  assert.equal(await h.engine.resumeVoiceAfterReload(), true);
  await h.tick();
  assert.equal(h.state.getState().status, 'connected');
  assert.equal(h.state.getState().muted, true);
});

test('expired reload and duplicated tab do not rejoin', async () => {
  for (const type of ['reload', 'navigate']) {
    const storage = new Map([['opendiscord.resumeVoice', JSON.stringify({
      serverId: 'server', channelId: 'channel', muted: false, deafened: false,
      at: type === 'reload' ? Date.now() - 5 * 60_000 : Date.now(),
    })]]);
    const h = await harness(storage, { type, at: Date.now() });
    assert.equal(await h.engine.resumeVoiceAfterReload(), false);
    assert.equal(h.timers.size, 0);
    assert.equal(h.storage.size, 0);
  }
});
