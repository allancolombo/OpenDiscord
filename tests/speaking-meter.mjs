// Run: node --test tests/speaking-meter.mjs
// Indicador de quem fala (web/src/voice/speaking.ts) com fala sintética, lida como o motor lê
// o AnalyserNode: as últimas SPEAK_WINDOW amostras a cada 50 ms.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  levelDb,
  newSpeakingState,
  SPEAK_HOLD_MS,
  SPEAK_OFF_DB,
  SPEAK_ON_DB,
  SPEAK_WINDOW,
  updateSpeaking,
} from '../web/src/voice/speaking.ts';

const SR = 48_000;
const TICK_MS = 50;

function rng(seed) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}

/** Uma sílaba vozeada (harmônicos de f0) com envelope suave. */
function addSyllable(out, startMs, lenMs, f0, gain) {
  const start = Math.round((startMs * SR) / 1000);
  const len = Math.round((lenMs * SR) / 1000);
  let phase = 0;
  for (let i = 0; i < len && start + i < out.length; i++) {
    phase += (2 * Math.PI * f0) / SR;
    let v = 0;
    for (let h = 1; h <= 12; h++) v += Math.sin(h * phase) / h ** 1.2;
    out[start + i] += v * Math.sin((Math.PI * i) / len) ** 1.5 * gain;
  }
}

/** Ajusta o volume para o RMS do trecho com som (fala ativa) ficar em `db`. */
function normalize(out, db) {
  let sum = 0;
  let n = 0;
  for (const v of out) if (v !== 0) (sum += v * v), n++;
  const k = 10 ** (db / 20) / Math.sqrt(sum / n);
  for (let i = 0; i < out.length; i++) out[i] *= k;
  return out;
}

/** Frase de ~3 s: sílabas de 90-250 ms, intervalos curtos e uma pausa entre palavras. */
function phrase(db, seed = 7) {
  const r = rng(seed);
  const out = new Float32Array(SR * 5);
  const syllables = [];
  let t = 500;
  while (t < 3500) {
    const len = 90 + r() * 160;
    addSyllable(out, t, len, 110 + r() * 90, 10 ** ((-r() * 12) / 20));
    syllables.push([t, t + len]);
    t += len + (r() < 0.25 ? 180 + r() * 220 : 20 + r() * 60);
  }
  return { samples: normalize(out, db), syllables, endMs: t };
}

/** Lê o sinal como o motor: a cada 50 ms, as últimas SPEAK_WINDOW amostras. */
function run(samples, { offsetMs = 0, live = () => true } = {}) {
  const s = newSpeakingState();
  const out = [];
  const window = new Float32Array(SPEAK_WINDOW);
  for (let t = TICK_MS + offsetMs; (t * SR) / 1000 <= samples.length; t += TICK_MS) {
    const end = Math.floor((t * SR) / 1000);
    for (let i = 0; i < SPEAK_WINDOW; i++) window[i] = samples[end - SPEAK_WINDOW + i] ?? 0;
    out.push({ t, on: updateSpeaking(s, levelDb(window), t, live(t)) });
  }
  return out;
}

const turnOns = (ticks) => ticks.filter((x, i) => x.on && !ticks[i - 1]?.on).length;

test('levelDb mede o RMS em dB', () => {
  const sine = new Float32Array(SPEAK_WINDOW).map((_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / SR));
  assert.ok(Math.abs(levelDb(sine) - 20 * Math.log10(0.5 / Math.SQRT2)) < 0.1);
  assert.equal(levelDb(new Float32Array(SPEAK_WINDOW)), -120);
});

test('fala baixa (-42 dB, sem ganho automático) acende logo e não pisca entre as sílabas', () => {
  // Com o medidor antigo (10 ms em 8 bits, limite de -35 dB) esta frase não acendia nenhuma vez.
  const { samples, syllables, endMs } = phrase(-42);
  const ticks = run(samples);
  const [firstStart] = syllables[0];
  const lit = ticks.find((x) => x.on);
  assert.ok(lit && lit.t - firstStart <= 150, `acendeu em ${lit?.t} (fala começou em ${firstStart})`);
  for (const [a, b] of syllables) {
    assert.ok(ticks.some((x) => x.on && x.t >= a && x.t <= b + TICK_MS), `sílaba ${a}-${b} sem verde`);
  }
  assert.equal(turnOns(ticks), 1, 'o verde apagou e acendeu de novo no meio da frase');
  const lastOn = ticks.filter((x) => x.on).at(-1);
  assert.ok(lastOn.t <= endMs + SPEAK_HOLD_MS + 2 * TICK_MS, 'o verde demorou a apagar depois da fala');
});

test('palavra curta isolada acende em qualquer fase do timer', () => {
  for (const db of [-34, -40, -44]) {
    const samples = new Float32Array(SR);
    addSyllable(samples, 200, 180, 150, 1);
    normalize(samples, db);
    for (let offset = 0; offset < TICK_MS; offset += 5) {
      assert.ok(run(samples, { offsetMs: offset }).some((x) => x.on), `${db} dB, fase ${offset} ms`);
    }
  }
});

test('silêncio e ruído residual não acendem', () => {
  assert.ok(!run(new Float32Array(SR * 2)).some((x) => x.on), 'silêncio digital');
  const r = rng(3);
  for (const db of [-80, -66, SPEAK_OFF_DB - 2]) {
    const a = 10 ** (db / 20) * Math.sqrt(3); // ruído branco uniforme com RMS = db
    const noise = new Float32Array(SR * 3).map(() => (r() * 2 - 1) * a);
    assert.ok(!run(noise).some((x) => x.on), `ruído a ${db} dB`);
  }
});

test('histerese: acende acima de SPEAK_ON_DB, segura acima de SPEAK_OFF_DB e apaga depois da espera', () => {
  const s = newSpeakingState();
  const mid = (SPEAK_ON_DB + SPEAK_OFF_DB) / 2;
  assert.equal(updateSpeaking(s, mid, 0), false, 'entre os limites não acende');
  assert.equal(updateSpeaking(s, SPEAK_ON_DB, 50), true);
  // Voz mais baixa no fim da frase: fica aceso enquanto não cai abaixo de SPEAK_OFF_DB.
  for (let t = 100; t <= 2000; t += 50) assert.equal(updateSpeaking(s, mid, t), true);
  // Silêncio: segura SPEAK_HOLD_MS e apaga.
  assert.equal(updateSpeaking(s, -90, 2000 + SPEAK_HOLD_MS), true);
  assert.equal(updateSpeaking(s, -90, 2000 + SPEAK_HOLD_MS + 50), false);
});

test('faixa desligada (mutar, soltar a tecla, portão fechado) apaga na hora', () => {
  const { samples } = phrase(-30);
  const ticks = run(samples, { live: (t) => t < 1500 || t > 2500 });
  assert.ok(ticks.some((x) => x.on && x.t < 1500));
  assert.ok(ticks.filter((x) => x.t >= 1500 && x.t <= 2500).every((x) => !x.on));
  assert.ok(ticks.some((x) => x.on && x.t > 2500), 'voltou a acender ao religar');
});
