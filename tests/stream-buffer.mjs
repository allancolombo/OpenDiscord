// Run: node --test tests/stream-buffer.mjs
// V14: folga da live de quem assiste e qualidade de cada cópia de quem transmite
// (web/src/voice/streamBuffer.ts, carregado direto no Node 24, que remove os tipos sozinho).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BUFFER_LIMITS,
  bufferNeed,
  HOLD_AFTER_FREEZE_MS,
  MAX_RESENDS,
  nextBuffer,
  nextSend,
  resendsNeeded,
  SEND_DOWN_AFTER,
  SEND_UP_AFTER,
  sendEncoding,
  sendLevelFor,
} from '../web/src/voice/streamBuffer.ts';

const calm = { rtt: 40, jitter: 3, loss: 0, freezes: 0, fps: 30, packetsPerFrame: 20 };
// A rede do teste de ponta a ponta: 120 ms de ping, 6% de perda, 720p a 20 fps (~32 pacotes por quadro).
const lossy = { rtt: 120, jitter: 10, loss: 6, freezes: 0, fps: 20, packetsPerFrame: 32 };

test('internet boa: folga perto do mínimo, sem contar o ping', () => {
  const s = nextBuffer('auto', calm, null, 0);
  assert.equal(s.target, bufferNeed('auto', calm));
  assert.ok(s.target >= BUFFER_LIMITS.auto.min && s.target <= 60, `folga ${s.target}`);
  assert.equal(s.frozeAt, null);
  assert.equal(s.loss, 0);
  // Rede local: fica no mínimo.
  assert.equal(nextBuffer('auto', { ...calm, rtt: 2, jitter: 0, fps: 60 }, null, 0).target, BUFFER_LIMITS.auto.min);
});

test('reenvios: quanto mais perda e mais pacotes por quadro, mais pings de folga', () => {
  assert.equal(resendsNeeded('auto', 0, 32, 20), 0);
  assert.equal(resendsNeeded('auto', 0.2, 10, 30), 1, 'perda pequena: um reenvio basta');
  assert.equal(resendsNeeded('auto', 1, 32, 20), 2);
  assert.equal(resendsNeeded('auto', 6, 32, 20), 3, '6% de perda: o pacote se perde de novo com frequência');
  assert.equal(resendsNeeded('auto', 30, 32, 20), MAX_RESENDS, 'tem teto');
  assert.ok(resendsNeeded('auto', 6, 2, 20) < resendsNeeded('auto', 6, 32, 20), 'quadro menor precisa de menos');
  assert.ok(resendsNeeded('smooth', 1, 32, 20) >= resendsNeeded('auto', 1, 32, 20), 'Mais estável cobre mais');
});

test('internet com perda: a folga cobre os reenvios (medido: 600 ms quase zerou as travadas)', () => {
  const s = nextBuffer('auto', lossy, null, 1000);
  assert.ok(s.target >= 550 && s.target <= 700, `folga ${s.target}`);
  assert.equal(s.loss, 6);
  // Sem perda, a mesma rede pede só um quadro e a variação.
  assert.ok(bufferNeed('auto', { ...lossy, loss: 0 }) < 100);
});

test('sobe na hora, segura depois de travar e desce devagar', () => {
  let s = nextBuffer('auto', lossy, null, 0);
  const high = s.target;
  // A perda passou: a lembrada cai 10% por leitura e a folga desce aos poucos, nunca mais de 10% por vez.
  s = nextBuffer('auto', { ...lossy, loss: 0 }, s, 2000);
  assert.equal(s.loss, 5.4);
  assert.equal(s.target, high, 'logo depois, a perda lembrada ainda pede a mesma folga');
  let t = 2000;
  for (let i = 0; i < 80; i++) {
    const before = s.target;
    s = nextBuffer('auto', { ...lossy, loss: 0 }, s, (t += 2000));
    assert.ok(s.target <= before && s.target >= before - Math.max(10, before * 0.1) - 1, `desceu de ${before} para ${s.target}`);
  }
  assert.equal(s.loss, 0, 'a perda é esquecida');
  assert.equal(s.target, bufferNeed('auto', { ...lossy, loss: 0 }), 'volta para perto do mínimo');
  // Uma perda nova sobe de uma vez.
  const jump = nextBuffer('auto', { ...lossy, loss: 2 }, s, (t += 2000));
  assert.equal(jump.target, bufferNeed('auto', { ...lossy, loss: 2 }));

  // Travou mesmo com a folga: sobe 25%, até o dobro do que a conta pede.
  let f = nextBuffer('auto', { ...calm, rtt: 100, loss: 1 }, null, 0);
  const need = bufferNeed('auto', { ...calm, rtt: 100, loss: 1 }, true);
  f = nextBuffer('auto', { ...calm, rtt: 100, loss: 1, freezes: 1 }, f, 2000);
  assert.ok(f.target >= need, 'travou: cobre pelo menos um reenvio');
  for (let i = 0; i < 10; i++) f = nextBuffer('auto', { ...calm, rtt: 100, loss: 1, freezes: 1 }, f, 4000 + i * 2000);
  assert.ok(f.target <= need * 2 + 1, `travadas seguidas não passam do dobro (${f.target} > ${need * 2})`);
  // Depois da travada, fica parada; passado o tempo, volta a descer.
  const held = nextBuffer('auto', calm, f, 30000);
  assert.equal(held.target, f.target, 'segura logo depois de travar');
  const later = nextBuffer('auto', calm, held, 24000 + HOLD_AFTER_FREEZE_MS + 2000);
  assert.ok(later.target < held.target, 'passado o tempo, desce');
});

test('limites e modos', () => {
  const awful = { rtt: 900, jitter: 200, loss: 20, freezes: 3, fps: 10, packetsPerFrame: 40 };
  assert.equal(nextBuffer('auto', awful, null, 0).target, BUFFER_LIMITS.auto.max);
  assert.equal(nextBuffer('smooth', awful, null, 0).target, BUFFER_LIMITS.smooth.max);
  assert.ok(nextBuffer('smooth', calm, null, 0).target >= BUFFER_LIMITS.smooth.min);
  assert.ok(nextBuffer('smooth', calm, null, 0).target > nextBuffer('auto', calm, null, 0).target, 'Mais estável segura mais');
  assert.ok(nextBuffer('smooth', lossy, null, 0).target > nextBuffer('auto', lossy, null, 0).target);
  assert.equal(nextBuffer('low', awful, { target: 300, loss: 5, frozeAt: 0 }, 0), null, 'Menor atraso devolve ao navegador');
  // Sem ping nem pacotes medidos ainda: não quebra.
  assert.ok(Number.isFinite(nextBuffer('auto', { ...calm, rtt: null, loss: 4, fps: 0, packetsPerFrame: 0 }, null, 0).target));
});

test('quem transmite: baixa a cópia de quem está com perda, depois de 2 leituras', () => {
  assert.equal(sendLevelFor({ rtt: 50, loss: 0 }), 0);
  assert.equal(sendLevelFor({ rtt: 50, loss: 4 }), 1);
  assert.equal(sendLevelFor({ rtt: 450, loss: 0 }), 1);
  assert.equal(sendLevelFor({ rtt: 50, loss: 10 }), 2);
  let s = null;
  for (let i = 1; i < SEND_DOWN_AFTER; i++) {
    s = nextSend({ rtt: 80, loss: 10 }, s);
    assert.equal(s.level, 0, 'uma leitura ruim sozinha não muda nada');
  }
  s = nextSend({ rtt: 80, loss: 10 }, s);
  assert.equal(s.level, 2, 'perda grande vai direto ao nível 2');
  // Melhorou: sobe um nível por vez, a cada 5 leituras boas.
  for (let i = 1; i < SEND_UP_AFTER; i++) s = nextSend({ rtt: 80, loss: 0 }, s);
  assert.equal(s.level, 2);
  s = nextSend({ rtt: 80, loss: 0 }, s);
  assert.equal(s.level, 1);
  for (let i = 0; i < SEND_UP_AFTER; i++) s = nextSend({ rtt: 80, loss: 0 }, s);
  assert.equal(s.level, 0);
  // Perto do limite (2% de perda) não sobe: a régua para subir é mais exigente.
  s = { level: 1, worse: 0, better: 0 };
  for (let i = 0; i < 20; i++) s = nextSend({ rtt: 80, loss: 2 }, s);
  assert.equal(s.level, 1);
  // Uma leitura boa no meio zera a contagem para baixar.
  s = nextSend({ rtt: 80, loss: 10 }, { level: 0, worse: 0, better: 0 });
  s = nextSend({ rtt: 80, loss: 0 }, s);
  s = nextSend({ rtt: 80, loss: 10 }, s);
  assert.equal(s.level, 0);
});

test('envio: resolução e bitrate menores no mesmo FPS; texto nítido segura a resolução', () => {
  const motion = { maxBitrate: 8_000_000, fps: 60, hint: 'motion' };
  assert.deepEqual(sendEncoding(motion, 0), { maxBitrate: 8_000_000, maxFramerate: 60, scaleResolutionDownBy: 1 });
  assert.deepEqual(sendEncoding(motion, 1), { maxBitrate: 4_800_000, maxFramerate: 60, scaleResolutionDownBy: 1.5 });
  assert.deepEqual(sendEncoding(motion, 2), { maxBitrate: 2_800_000, maxFramerate: 60, scaleResolutionDownBy: 2 });
  const sharp = { maxBitrate: 5_000_000, fps: 15, hint: 'detail' };
  assert.deepEqual(sendEncoding(sharp, 2), { maxBitrate: 1_750_000, maxFramerate: 15, scaleResolutionDownBy: 1 });
});
