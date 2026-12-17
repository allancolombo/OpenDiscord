// Placar do CS2: nomes em português e texto curto (web/src/cs2.ts) e a limpeza no servidor antes de
// repassar (server/src/cs2Detail.ts). Sem rede. A leitura do jogo tem testes em Rust (cs2.rs).
// node --import tsx --test tests/cs2.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cs2Detail, cs2MapName, cs2ModeName, cs2Result, cs2Round, cs2Score, cs2WeaponName } from '../web/src/cs2.ts';
import { cleanCs2 } from '../server/src/cs2Detail.ts';

const live = {
  state: 'LIVE', map: 'de_mirage', mode: 'competitive', team: 'T', ct: 5, t: 8, rounds: 'CTTCTTCTTTCTC', roundPhase: 'live', bomb: 'planted',
  kills: 21, deaths: 14, assists: 6, mvps: 3, score: 52, health: 72, armor: 100, money: 4750, roundKills: 2, weapon: 'ak47', name: 'Moita', last: null,
};

test('nomes de mapa, modo e arma', () => {
  assert.equal(cs2MapName('de_dust2'), 'Dust II');
  assert.equal(cs2MapName('cs_office'), 'Office');
  assert.equal(cs2MapName('de_novo_mapa'), 'Novo Mapa');
  assert.equal(cs2MapName(''), '');
  assert.equal(cs2ModeName('scrimcomp2v2'), 'Dupla');
  assert.equal(cs2ModeName('competitive'), 'Competitivo');
  assert.equal(cs2ModeName('modo_estranho'), 'Modo Estranho');
  assert.equal(cs2WeaponName('m4a1_silencer'), 'M4A1-S');
  assert.equal(cs2WeaponName('knife_karambit'), 'Faca');
  assert.equal(cs2WeaponName('bayonet'), 'Faca');
  assert.equal(cs2WeaponName('nova_arma'), 'NOVA_ARMA');
});

test('placar do lado da pessoa, rodada e resultado', () => {
  assert.deepEqual(cs2Score(live), { ally: 8, enemy: 5 });
  assert.deepEqual(cs2Score({ ...live, team: 'CT' }), { ally: 5, enemy: 8 });
  // Sem lado (espectador): CT primeiro.
  assert.deepEqual(cs2Score({ ...live, team: '' }), { ally: 5, enemy: 8 });
  assert.equal(cs2Round(live), 14);
  assert.equal(cs2Round({ ...live, state: 'GAMEOVER' }), 13);
  assert.deepEqual(cs2Result({ won: true }), { label: 'Vitória', tone: 'win' });
  assert.deepEqual(cs2Result({ won: false }), { label: 'Derrota', tone: 'loss' });
  assert.deepEqual(cs2Result({ won: null }), { label: 'Empate', tone: 'draw' });
});

test('texto curto do placar', () => {
  assert.equal(cs2Detail(live), 'Competitivo · Mirage · 8–5');
  assert.equal(cs2Detail({ ...live, state: 'WARMUP' }), 'Aquecimento · Competitivo · Mirage');
  assert.equal(cs2Detail({ ...live, state: 'GAMEOVER', t: 13 }), 'Fim de partida · Mirage · 13–5');
  assert.equal(cs2Detail({ ...live, state: 'MENU' }), 'No menu');
  assert.equal(cs2Detail(null), '');
});

test('servidor limpa o placar antes de repassar', () => {
  const ok = cleanCs2({ ...live, last: { won: true, ally: 13, enemy: 9, kills: 24, deaths: 15, assists: 5, mvps: 4, map: 'de_inferno', mode: 'competitive', endedAt: 1 } });
  assert.equal(ok.map, 'de_mirage');
  assert.equal(ok.team, 'T');
  assert.equal(ok.rounds, 'CTTCTTCTTTCTC');
  assert.equal(ok.last.won, true);
  assert.equal(cleanCs2({ ...live, state: 'OUTRO' }), null);
  assert.equal(cleanCs2('x'), null);
  const bad = cleanCs2({ ...live, map: '<img src=x>', mode: 'a b', team: 'X', rounds: 'CTX', bomb: 'boom', roundPhase: 'zzz', weapon: 'ak-47!', health: 500, money: -40, name: ' '.repeat(3) + 'n'.repeat(80), last: 'x' });
  assert.equal(bad.map, '');
  assert.equal(bad.mode, '');
  assert.equal(bad.team, '');
  assert.equal(bad.rounds, '');
  assert.equal(bad.bomb, '');
  assert.equal(bad.roundPhase, '');
  assert.equal(bad.weapon, '');
  assert.equal(bad.health, 100);
  assert.equal(bad.money, -1);
  assert.equal(bad.name.length, 40);
  assert.equal(bad.last, null);
});
