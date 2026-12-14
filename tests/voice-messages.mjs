// node --experimental-vm-modules --test tests/voice-messages.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { createContext, SourceTextModule } from 'node:vm';

async function harness({ permission, formats = ['audio/webm;codecs=opus'], empty = false } = {}) {
  let clock = 0;
  const timers = new Map(), recorders = [], events = [], ended = [];
  const track = { stops: 0, stop() { this.stops++; }, addEventListener(_event, fn) { ended.push(fn); } };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  class Recorder {
    static isTypeSupported(type) { return formats.includes(type); }
    constructor(_stream, options) { this.mimeType = options.mimeType ?? 'audio/mp4'; this.state = 'inactive'; recorders.push(this); }
    start() { this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      queueMicrotask(() => { this.ondataavailable?.({ data: new Blob(empty ? [] : ['voice'], { type: this.mimeType }) }); this.onstop?.(); });
    }
  }
  const context = createContext({ Error, Blob, MediaRecorder: Recorder, navigator: { mediaDevices: { getUserMedia: () => permission ? permission(stream) : Promise.resolve(stream) } },
    performance: { now: () => clock }, setInterval: fn => { timers.set(1, fn); return 1; }, clearInterval: id => timers.delete(id),
  });
  const code = stripTypeScriptTypes(await readFile(new URL('../web/src/voiceMessage.ts', import.meta.url), 'utf8'));
  const module = new SourceTextModule(code, { context }); await module.link(() => {}); await module.evaluate();
  const capture = new module.namespace.VoiceMessageCapture({ recording: () => events.push(['recording']), ready: value => events.push(['ready', value]), error: message => events.push(['error', message]), tick: ms => events.push(['tick', ms]) });
  return { capture, events, track, timers, recorders, ended, advance(ms) { clock = ms; for (const timer of [...timers.values()]) timer(); } };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test('stop releases microphone and creates a preview without any upload', async () => {
  const h = await harness(); await h.capture.start(); h.advance(2500); h.capture.stop(); await flush();
  const ready = h.events.find(e => e[0] === 'ready')[1];
  assert.equal(ready.mime, 'audio/webm'); assert.equal(ready.extension, 'webm'); assert.equal(ready.duration, 2500);
  assert.equal(await ready.blob.text(), 'voice'); assert.equal(h.track.stops, 1); assert.equal(h.timers.size, 0);
});

test('cancel while permission prompt is open discards the late stream and never starts recording', async () => {
  let grant;
  let prompts = 0;
  const h = await harness({ permission: stream => new Promise(resolve => { prompts++; grant = () => resolve(stream); }) });
  const starting = h.capture.start(); await h.capture.start(); assert.equal(prompts, 1);
  h.capture.cancel(); grant(); await starting; await flush();
  assert.equal(h.track.stops, 1); assert.equal(h.recorders.length, 0); assert.equal(h.events.length, 0);
});

test('cancel during capture discards even the final data event', async () => {
  const h = await harness(); await h.capture.start(); h.capture.cancel(); await flush();
  assert.equal(h.track.stops, 1); assert.equal(h.timers.size, 0);
  assert.equal(h.events.some(e => e[0] === 'ready'), false);
});

test('automatic duration limit stops the recorder and releases microphone', async () => {
  const h = await harness(); await h.capture.start(); h.advance(180000); await flush();
  assert.equal(h.recorders[0].state, 'inactive'); assert.equal(h.track.stops, 1); assert.equal(h.timers.size, 0);
  assert.equal(h.events.filter(e => e[0] === 'ready').length, 1);
});

test('microphone revocation finalizes the available audio and duplicate stop is harmless', async () => {
  const h = await harness(); await h.capture.start(); h.advance(1000); h.ended[0](); h.capture.stop(); await flush();
  assert.equal(h.events.filter(e => e[0] === 'ready').length, 1); assert.equal(h.track.stops, 1);
});

test('MP4-capable browsers get a playable audio/mp4 file with M4A extension', async () => {
  const h = await harness({ formats: ['audio/mp4'] }); await h.capture.start(); h.advance(1000); h.capture.stop(); await flush();
  const ready = h.events.find(e => e[0] === 'ready')[1]; assert.equal(ready.mime, 'audio/mp4'); assert.equal(ready.extension, 'm4a');
});

test('denied permission gives a useful error without opening recorder or leaving timers', async () => {
  const h = await harness({ permission: async () => { throw Object.assign(new Error('Denied'), { name: 'NotAllowedError' }); } });
  await h.capture.start();
  assert.match(h.events.find(e => e[0] === 'error')[1], /não foi autorizado/); assert.equal(h.recorders.length, 0); assert.equal(h.timers.size, 0);
});

test('empty and oversized recordings are rejected and cannot become attachments', async () => {
  const h = await harness({ empty: true }); await h.capture.start(); h.capture.stop(); await flush();
  assert.match(h.events.find(e => e[0] === 'error')[1], /Nenhum áudio/);
  const big = await harness(); await big.capture.start(); big.recorders[0].ondataavailable({ data: new Blob([new Uint8Array(6 * 1024 * 1024)]) }); await flush();
  assert.match(big.events.find(e => e[0] === 'error')[1], /grande demais/); assert.equal(big.events.some(e => e[0] === 'ready'), false); assert.equal(big.track.stops, 1);
});
