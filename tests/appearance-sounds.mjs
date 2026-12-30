// node --experimental-vm-modules --test tests/appearance-sounds.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { createContext, SourceTextModule, SyntheticModule } from 'node:vm';

async function harness(saved = {}, fetchImpl) {
  const storage = new Map(Object.entries(saved));
  const styles = new Map(), attrs = new Map(), dataset = {};
  let systemChange;
  const media = { matches: false, addEventListener(_type, fn) { systemChange = fn; } };
  const root = { dataset, style: { setProperty: (k, v) => styles.set(k, v), removeProperty: k => styles.delete(k) },
    toggleAttribute: (k, v) => attrs.set(k, v), hasAttribute: k => attrs.get(k) === true };
  const calls = { fetches: [], samples: 0, synths: 0, sends: [] };
  const param = () => ({ value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} });
  const node = () => ({ connect() { return this; }, disconnect() {}, gain: param() });
  const context = createContext({ document: { documentElement: root }, window: { matchMedia: () => media, setTimeout() {} }, performance: { now: () => 100 }, console,
    fetch: async url => { calls.fetches.push(url); return fetchImpl ? fetchImpl(url) : { ok: true, arrayBuffer: async () => new ArrayBuffer(1) }; },
    AudioContext: class {
      state = 'running'; currentTime = 0; destination = {};
      async decodeAudioData() { return {}; }
      createGain() { return node(); }
      createBufferSource() { return { ...node(), start() { calls.samples++; } }; }
      createOscillator() { calls.synths++; return { ...node(), frequency: param(), start() {}, stop() {} }; }
    },
  });
  const mocks = {
    toast() {},
    useVoice: { getState: () => ({ status: 'connected', outputDevice: '' }) },
    getSocket: () => ({ connected: true, timeout() { return this; }, async emitWithAck(_event, body) { calls.sends.push(body); return { ok: true }; } }),
    readLocal: k => storage.get(k) ?? null,
    writeLocal: (k, v) => storage.set(k, v),
    create(init) {
      let state = init(); const listeners = [];
      return { getState: () => state, setState(patch) { state = { ...state, ...patch }; listeners.forEach(fn => fn(state)); }, subscribe(fn) { listeners.push(fn); } };
    },
  };
  const cache = new Map();
  async function load(name) {
    if (cache.has(name)) return cache.get(name);
    const code = stripTypeScriptTypes(await readFile(new URL(`../web/src/${name}.ts`, import.meta.url), 'utf8'));
    const mod = new SourceTextModule(code, { context }); cache.set(name, mod);
    await mod.link(async spec => {
      if (spec === './interfaceColors') return load('interfaceColors');
      if (spec === '../sounds') return load('sounds');
      const names = spec === 'zustand' ? ['create'] : spec === '../socket' ? ['getSocket'] : spec === '../state' ? ['toast'] : spec === './store' ? ['useVoice'] : ['readLocal', 'writeLocal'];
      return new SyntheticModule(names, function () { names.forEach(k => this.setExport(k, mocks[k])); }, { context });
    });
    return mod;
  }
  async function module(name) { const mod = await load(name); await mod.evaluate(); return mod.namespace; }
  return { module, styles, dataset, storage, calls, media, systemChange: () => systemChange() };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test('palette and custom colors keep readable text across all surfaces and white button labels', async () => {
  const h = await harness(); const { interfaceColors, INTERFACE_PALETTES, colorContrast } = await h.module('interfaceColors');
  for (const bg of [...INTERFACE_PALETTES.flatMap(p => [p.dark, p.light]), '#777777', '#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff']) {
    for (const accent of ['#ffffff', '#000000', '#ffff00', '#ff00ff']) {
      const { tokens } = interfaceColors(bg, accent);
      for (const surface of ['--bg-main', '--bg-rail', '--bg-side', '--bg-stage', '--bg-elev', '--bg-input']) {
        for (const text of ['--text', '--text-2', '--text-3', '--accent']) assert.ok(colorContrast(tokens[text], tokens[surface]) >= 4.5, `${bg} ${surface} ${text}`);
      }
      assert.ok(colorContrast(tokens['--accent-fill'], '#ffffff') >= 4.5);
    }
  }
});

test('turbo palette turns the skin on, keeps it after reload and gives way to high contrast', async () => {
  const h = await harness(); const a = await h.module('appearance'); a.installAppearance();
  assert.equal('skin' in h.dataset, false);
  a.updateAppearance({ palette: 'deadlock' });
  assert.equal(h.dataset.skin, 'deadlock');
  a.updateAppearance({ palette: 'cs2' });
  assert.equal(h.dataset.skin, 'cs2');
  a.updateAppearance({ palette: 'valorant' });
  assert.equal(h.dataset.skin, 'valorant');
  a.updateAppearance({ palette: 'lol' });
  assert.equal(h.dataset.skin, 'lol');
  a.updateAppearance({ palette: 'minecraft' });
  assert.equal(h.dataset.skin, 'minecraft');
  a.updateAppearance({ palette: 'deadlock' });
  a.updateAppearance({ highContrast: true });
  assert.equal('skin' in h.dataset, false);
  a.updateAppearance({ highContrast: false, palette: 'natal' });
  assert.equal(h.dataset.skin, 'natal');
  a.updateAppearance({ palette: 'forest' });
  assert.equal('skin' in h.dataset, false);
  const again = await harness({ 'opendiscord.appearance': JSON.stringify({ palette: 'deadlock' }) });
  const b = await again.module('appearance'); b.installAppearance();
  assert.equal(again.dataset.skin, 'deadlock');
});

test('appearance persists, follows system, clears custom tokens on reset and lets high contrast take precedence', async () => {
  const h = await harness(); const a = await h.module('appearance'); a.installAppearance();
  a.updateAppearance({ palette: 'forest', theme: 'system' });
  assert.equal(h.styles.get('--bg-main'), '#14251e');
  h.media.matches = true; h.systemChange();
  assert.equal(h.styles.get('--bg-main'), '#edf7ef');
  a.updateAppearance({ palette: 'custom', background: '#ffffff', accent: '#ffff00' });
  assert.equal(h.dataset.theme, 'light');
  assert.equal(JSON.parse(h.storage.get('opendiscord.appearance')).background, '#ffffff');
  a.updateAppearance({ highContrast: true });
  assert.equal(h.styles.has('--text'), false);
  a.updateAppearance(a.DEFAULT_APPEARANCE);
  assert.equal(h.styles.has('--bg-main'), false);
  assert.equal(h.dataset.theme, 'dark');
});

test('invalid saved colors fall back safely and legacy sound preferences keep the app notifications', async () => {
  const h = await harness({ 'opendiscord.appearance': JSON.stringify({ palette: 'custom', background: 'url(evil)', accent: '#bad' }),
    'opendiscord.sounds': JSON.stringify({ enabled: true, volume: 0.37, turboJoin: false, categories: { messages: false } }) });
  const a = await h.module('appearance');
  assert.equal(a.useAppearance.getState().background, '#181c25');
  assert.equal(a.useAppearance.getState().accent, '#10b4af');
  const s = await h.module('sounds');
  assert.equal(s.useSounds.getState().volume, 0.37);
  assert.equal(s.useSounds.getState().turboJoin, false);
  assert.equal(s.useSounds.getState().categories.messages, false);
  s.preloadSounds(); s.playSound('message', { force: true }); await flush();
  assert.deepEqual([...new Set(h.calls.fetches)].sort(), ['/sounds/entrada.mp3', '/sounds/saida.mp3'], 'only entry/exit are preloaded');
  assert.ok(h.calls.synths > 0, 'forced preview plays the message notification');
});

test('app notifications, entry/exit and Turbo entry play with default panel sounds off', async () => {
  const h = await harness(); const s = await h.module('sounds');
  assert.equal(s.useSounds.getState().defaultSounds, false);
  for (const id of ['mute', 'message', 'disconnect', 'ring']) s.playSound(id);
  await flush();
  assert.equal(h.calls.samples, 0);
  const synths = h.calls.synths;
  assert.ok(synths > 0, 'message, mute and other notifications still play');
  for (const id of ['join', 'leave', 'peerJoin', 'peerLeave']) s.playSound(id);
  await flush();
  assert.equal(h.calls.samples, 4);
  s.armTurboJoin(false, null); s.playSound('peerJoin'); s.previewTurboSound(null);
  await flush();
  assert.equal(h.calls.samples, 6);
  assert.ok(h.calls.fetches.includes('/sounds/turbo.mp3'));
  s.armTurboJoin(false, '/uploads/my-entry.mp3'); s.playSound('peerJoin');
  await flush();
  assert.ok(h.calls.fetches.includes('/uploads/my-entry.mp3'));
  assert.equal(h.calls.samples, 7);
  assert.equal(h.calls.synths, synths);
});

test('failed uploaded audio stays silent instead of falling back to default sounds', async () => {
  const h = await harness({}, async () => ({ ok: false, status: 404 })); const s = await h.module('sounds');
  s.armTurboJoin(true, '/uploads/missing.mp3'); s.playSound('join'); await flush();
  assert.equal(h.calls.samples, 0); assert.equal(h.calls.synths, 0);
});

test('the default panel sounds switch does not cut the entry sound while loading', async () => {
  let resolveFetch;
  const h = await harness({}, () => new Promise(resolve => { resolveFetch = resolve; })); const s = await h.module('sounds');
  s.updateSoundSettings({ defaultSounds: true }); s.playSound('peerJoin');
  s.updateSoundSettings({ defaultSounds: false });
  resolveFetch({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }); await flush();
  assert.equal(h.calls.samples, 1);
});

test('soundboard blocks built-in playback and sending while retaining uploaded sound sending', async () => {
  const h = await harness(); const board = await h.module('voice/soundboard');
  board.playBoardSound('buzina');
  assert.equal(h.calls.synths, 0);
  assert.equal(await board.sendBoardSound('buzina'), false);
  assert.equal(h.calls.sends.length, 0);
  const custom = 'a'.repeat(32);
  assert.equal(await board.sendBoardSound(custom), true);
  assert.equal(h.calls.sends[0].soundId, custom);
});
