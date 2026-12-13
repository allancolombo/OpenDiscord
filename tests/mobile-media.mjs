// node --experimental-vm-modules --test tests/mobile-media.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { createContext, SourceTextModule } from 'node:vm';

async function load(path, globals = {}) {
  const module = new SourceTextModule(stripTypeScriptTypes(await readFile(new URL(path, import.meta.url), 'utf8')), { context: createContext(globals) });
  await module.link(() => { throw new Error('Unexpected import'); });
  await module.evaluate();
  return module.namespace;
}

test('menus stay within the visible keyboard viewport, including pan and oversized panels', async () => {
  const { placeMenu } = await load('../web/src/menuPlacement.ts');
  const full = placeMenu(250, 700, 300, 260, { left: 0, top: 0, width: 390, height: 844 });
  assert.equal(full.left, 82);
  assert.equal(full.top, 576);
  const keyboard = placeMenu(250, 700, 300, 600, { left: 0, top: 90, width: 390, height: 330 }, { top: 700, bottom: 740 });
  assert.equal(keyboard.top, 98);
  assert.equal(keyboard.maxHeight, 314);
  assert.ok(keyboard.top + keyboard.maxHeight <= 420);
});

async function android() {
  const window = new EventTarget();
  const messages = [];
  const timers = new Map();
  let timer = 0;
  window.setTimeout = fn => { timers.set(++timer, fn); return timer; };
  window.clearTimeout = id => timers.delete(id);
  window.ConcordMobile = { onmessage: null, postMessage: raw => messages.push(JSON.parse(raw)) };
  const track = new EventTarget();
  track.stops = 0;
  track.stop = () => track.stops++;
  let draws = 0;
  let closed = 0;
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage() { draws++; } }), captureStream: () => ({ getVideoTracks: () => [track], getTracks: () => [track] }) };
  const module = await load('../web/src/voice/androidMedia.ts', {
    window, navigator: { mediaDevices: {} }, document: { createElement: () => canvas },
    CustomEvent: class extends Event { constructor(type, options) { super(type); this.detail = options.detail; } },
    Date, Uint8Array, atob, Blob, createImageBitmap: async () => ({ close() { closed++; } }),
  });
  const reply = (message, ok = true, payload = {}) => window.ConcordMobile.onmessage({ data: JSON.stringify({ id: message.id, ok, payload, error: 'Permissão negada' }) });
  const event = (name, payload) => window.ConcordMobile.onmessage({ data: JSON.stringify({ event: name, payload }) });
  return { module, window, messages, timers, track, reply, event, canvas, stats: () => ({ draws, closed }) };
}

test('native requests reject denied permission and expire without leaking timers', async () => {
  const h = await android();
  const denied = h.module.androidRequest('audio:select');
  h.reply(h.messages.at(-1), false);
  await assert.rejects(denied, /Permissão negada/);
  assert.equal(h.timers.size, 0);
  const timeout = h.module.androidRequest('audio:routes');
  [...h.timers.values()][0]();
  await assert.rejects(timeout, /não respondeu/);
});

test('capture ignores foreign sessions, stops on Android revocation, releases its track and bitmap', async () => {
  const h = await android();
  let ended = 0;
  const start = h.module.startAndroidScreen(() => ended++);
  const request = h.messages[0];
  h.reply(request);
  await Promise.resolve();
  const frame = { session: request.session, jpeg: 'AA==', width: 720, height: 1280 };
  h.event('screen-frame', { ...frame, session: 'another-call' });
  assert.equal(h.stats().draws, 0);
  h.event('screen-frame', frame);
  const capture = await start;
  assert.equal(capture.track, h.track);
  assert.equal(h.stats().draws, 1);
  assert.equal(h.stats().closed, 1);
  assert.equal(h.canvas.height, 1280);
  h.event('screen-ended', { session: request.session });
  assert.equal(ended, 1);
  assert.equal(h.track.stops, 1);
  h.event('screen-frame', frame);
  assert.equal(h.stats().draws, 1);
  h.reply(h.messages.at(-1));
  assert.equal(h.timers.size, 0);
});

test('leaving during consent cancels capture and never creates a late track', async () => {
  const h = await android();
  const start = h.module.startAndroidScreen(() => {});
  const request = h.messages[0];
  h.module.stopAndroidScreen();
  h.reply(h.messages.at(-1));
  h.reply(request);
  await assert.rejects(start, /cancelada/);
  assert.equal(h.stats().draws, 0);
  assert.equal(h.timers.size, 0);
});
