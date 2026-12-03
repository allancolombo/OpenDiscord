// node --experimental-vm-modules --test tests/screen-audio.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { createContext, runInContext, SourceTextModule } from 'node:vm';

async function processor() {
  let Processor;
  const context = createContext({
    Float32Array,
    AudioWorkletProcessor: class { port = {}; },
    registerProcessor(_name, implementation) { Processor = implementation; },
  });
  runInContext(await readFile(new URL('../web/src/voice/screenAudio.worklet.js', import.meta.url), 'utf8'), context);
  const instance = new Processor();
  return {
    push(samples) { instance.port.onmessage({ data: samples.buffer }); },
    read(frames) {
      const channels = [new Float32Array(frames), new Float32Array(frames)];
      instance.process([], [channels]);
      return channels;
    },
  };
}

test('PCM stereo survives burst delivery, silence and underrun recovery', async () => {
  const audio = await processor();
  const samples = new Float32Array(3840);
  for (let i = 0; i < samples.length; i += 2) { samples[i] = .25; samples[i + 1] = -.5; }
  audio.push(samples.subarray(0, 1920).slice());
  assert.equal(audio.read(128)[0].every((v) => v === 0), true);
  audio.push(samples.subarray(1920).slice());
  const [left, right] = audio.read(1920);
  assert.equal(left.every((v) => v === .25), true);
  assert.equal(right.every((v) => v === -.5), true);
  assert.equal(audio.read(128)[0].every((v) => v === 0), true);
  audio.push(samples);
  assert.equal(audio.read(128)[1].every((v) => v === -.5), true);
});

test('stalled delivery discards old audio to bound latency', async () => {
  const audio = await processor();
  audio.push(new Float32Array(24000).fill(.25));
  audio.push(new Float32Array(24000).fill(.75));
  assert.equal(audio.read(12000)[0].every((v) => v === .75), true);
  assert.equal(audio.read(128)[0].every((v) => v === 0), true);
  audio.push(new Float32Array(48000).fill(.5));
  assert.equal(audio.read(12000)[1].every((v) => v === .5), true);
});

async function nativeAudioHarness({ moduleFails = false, connectionFails = false } = {}) {
  const sockets = [];
  const nodes = [];
  let closed = 0;
  let stopped = 0;
  let errors = 0;
  const track = { kind: 'audio', stop() { stopped++; } };
  const context = createContext({
    URL, console, window: { setTimeout, clearTimeout },
    AudioContext: class {
      audioWorklet = { async addModule() { if (moduleFails) throw new Error('worklet unavailable'); } };
      async resume() {}
      createMediaStreamDestination() { return { stream: { getTracks: () => [track], getAudioTracks: () => [track] } }; }
      async close() { closed++; }
    },
    AudioWorkletNode: class {
      messages = [];
      port = { postMessage: (data, transfer) => this.messages.push({ data, transfer }), close() {} };
      constructor() { nodes.push(this); }
      connect() {} disconnect() {}
    },
    WebSocket: class {
      constructor(url) {
        this.url = url;
        sockets.push(this);
        queueMicrotask(() => connectionFails ? this.onerror?.() : this.onopen?.());
      }
      close() { this.onclose?.(); }
    },
  });
  const source = stripTypeScriptTypes(await readFile(new URL('../web/src/voice/nativeAudio.ts', import.meta.url), 'utf8'));
  const mod = new SourceTextModule(source, { context, initializeImportMeta(meta) { meta.url = import.meta.url; } });
  await mod.link(() => { throw new Error('unexpected import'); });
  await mod.evaluate();
  return {
    start: () => mod.namespace.startNativeAudio('ws://127.0.0.1/capture-token', () => errors++),
    sockets, nodes, track,
    stats: () => ({ closed, stopped, errors }),
  };
}

test('native PCM reaches outgoing track and stop releases resources once', async () => {
  const harness = await nativeAudioHarness();
  const capture = await harness.start();
  assert.equal(capture.track, harness.track);
  const data = new Float32Array([.25, -.5]).buffer;
  harness.sockets[0].onmessage({ data });
  assert.equal(harness.nodes[0].messages[0].data, data);
  capture.stop(); capture.stop();
  assert.deepEqual(harness.stats(), { closed: 1, stopped: 1, errors: 0 });
});

test('audio socket failure stops the track and reports the failure once', async () => {
  const harness = await nativeAudioHarness();
  await harness.start();
  harness.sockets[0].onerror();
  harness.sockets[0].onclose();
  assert.deepEqual(harness.stats(), { closed: 1, stopped: 1, errors: 1 });
});

test('startup failures release the audio context and destination', async () => {
  for (const options of [{ moduleFails: true }, { connectionFails: true }]) {
    const harness = await nativeAudioHarness(options);
    await assert.rejects(harness.start());
    assert.equal(harness.stats().closed, 1);
    assert.equal(harness.stats().stopped, options.connectionFails ? 1 : 0);
  }
});
