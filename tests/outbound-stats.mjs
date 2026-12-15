// Run: node --test tests/outbound-stats.mjs
// Diagnóstico de quem transmite (web/src/voice/outboundStats.ts, carregado direto no Node 24).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatBitrate, isSoftwareEncoder, readOutboundVideo } from '../web/src/voice/outboundStats.ts';

/** Relatório no formato do getStats(): um Map com forEach e get. */
const report = (stats) => new Map(stats.map((s) => [s.id, s]));

const layer = (rid, extra) => ({
  id: `out-${rid}`,
  type: 'outbound-rtp',
  kind: 'video',
  rid,
  codecId: 'c1',
  timestamp: 1000,
  bytesSent: 0,
  active: true,
  ...extra,
});

test('a live que caiu para 240p por CPU aparece como limitada pela CPU, com o codificador por software', () => {
  const r = report([
    { id: 'c1', type: 'codec', mimeType: 'video/H264' },
    layer('f', {
      frameWidth: 426,
      frameHeight: 240,
      framesPerSecond: 15,
      targetBitrate: 2_200_000,
      qualityLimitationReason: 'cpu',
      qualityLimitationDurations: { none: 2, cpu: 6, bandwidth: 0, other: 0 },
      encoderImplementation: 'SimulcastEncoderAdapter (OpenH264, OpenH264)',
      powerEfficientEncoder: false,
    }),
    layer('q', { frameWidth: 320, frameHeight: 180, framesPerSecond: 15, qualityLimitationReason: 'none' }),
    { id: 'in', type: 'inbound-rtp', kind: 'video', frameHeight: 1080 },
    { id: 'aud', type: 'outbound-rtp', kind: 'audio' },
  ]);
  const s = readOutboundVideo(r);
  assert.equal(s.reason, 'cpu');
  assert.equal(s.layers.length, 2, 'só as camadas de vídeo enviadas');
  assert.equal(s.layers[0].rid, 'f', 'a maior camada vem primeiro');
  assert.equal(s.layers[0].codec, 'H264');
  assert.equal(s.layers[0].cpuShare, 0.75);
  assert.equal(s.layers[0].powerEfficient, false);
  assert.equal(isSoftwareEncoder(s.encoder), true);
});

test('bitrate enviado sai da diferença entre duas leituras', () => {
  const first = readOutboundVideo(report([layer('f', { frameHeight: 1080, bytesSent: 0, timestamp: 1000 })]));
  assert.equal(first.layers[0].sentBitrate, null);
  const second = readOutboundVideo(report([layer('f', { frameHeight: 1080, bytesSent: 750_000, timestamp: 2000 })]), first.layers);
  assert.equal(second.layers[0].sentBitrate, 6_000_000);
  assert.equal(formatBitrate(second.layers[0].sentBitrate), '6,0 Mbps');
  assert.equal(formatBitrate(600_000), '600 kbps');
});

test('camada desligada não conta no motivo; banda aparece quando é o caso', () => {
  const s = readOutboundVideo(
    report([
      layer('f', { frameHeight: 1080, qualityLimitationReason: 'bandwidth' }),
      layer('h', { frameHeight: 720, qualityLimitationReason: 'cpu', active: false }),
    ]),
  );
  assert.equal(s.reason, 'bandwidth');
  assert.equal(readOutboundVideo(report([])).reason, 'none');
});

test('codificador por hardware é reconhecido', () => {
  assert.equal(isSoftwareEncoder('MediaFoundationVideoEncodeAccelerator'), false);
  assert.equal(isSoftwareEncoder('libvpx'), true);
  assert.equal(isSoftwareEncoder(''), null);
});
