// Mesa de RPG, etapa 3: kit Sombras do Deserto, voz por distância e overlay da live
// (server/src/sombras.ts, tableRules.ts, tableOverlay.ts). Sem rede nem banco.
// node --import tsx --test tests/table-sombras.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { damageOf, fixHero, hit, recover, setActed, settleSides, startSides, tryRoll } = await import('../server/src/sombras.ts');
const { defaultScene, loadScene, loadSettings, soundWalls, viewFor, voiceGain } = await import('../server/src/tableRules.ts');
const { overlayView } = await import('../server/src/tableOverlay.ts');

const seq = (...n) => () => n.shift();
const hero = (extra = {}) => ({
  kind: 'heroi', armor: 2, maxArmor: 3, breath: 6, maxBreath: 6, burdens: [false, false, false, false],
  dice: { for: 6, agi: 8, car: 4, int: 10 }, shadow: true, level: 1, weapon: 2, hit: 'for', origin: '', group: '', crafts: [], question: '',
  sp: 1, rr: 0, notes: 'segredo da ficha', ...extra,
});
const threat = (extra = {}) => ({
  kind: 'ameaca', armor: 3, maxArmor: 3, breath: 0, maxBreath: 0, burdens: [true, false, false, false],
  die: 8, res: 10, grade: 2, damage: 4, damageEyes: true, limit: 3, notes: 'fraqueza', ...extra,
});
const token = (id, extra = {}) => ({
  id, name: id, info: '', art: 'nomade', color: '#ffffff', size: 1, ownerId: null, hp: 8, maxHp: 8, bonus: 0, hidden: false, x: 0, y: 0, imageId: null, init: null, ...extra,
});
const scene = (...tokens) => ({ ...defaultScene('c1', 'Cena', 'pergaminho'), tokens });
const T = (extra) => ({ kind: 'teste', what: 'for', edge: 0, shadow: false, ...extra });

test('Teste: d20 + dado do atributo, com as três faixas', () => {
  const r = (a, b, extra = {}, sd = hero()) => tryRoll(sd, T(extra), 1, seq(a, b));
  assert.equal(r(4, 5).outcome.text, 'Falha');
  assert.equal(r(4, 6).outcome.text, 'Sucesso Parcial');
  assert.equal(r(13, 6).outcome.text, 'Sucesso Parcial');
  assert.equal(r(14, 6).outcome.text, 'Sucesso Crítico');
  assert.equal(r(10, 6, { edge: 2 }).total, 20);
  assert.equal(r(10, 6, { edge: -1 }).total, 14);
  assert.deepEqual(r(3, 11, { shadow: true }).dice.map((d) => d.f), [20, 12]);
  assert.match(r(2, 3, {}, hero({ burdens: [true, false, false, false] })).outcome.text, /Complicação \(Ferido\)/);
  assert.equal(tryRoll(hero(), T({ what: 'ameaca' }), 1), null);
  assert.equal(tryRoll(threat(), T({ what: 'for' }), 1), null);
  assert.equal(tryRoll(threat(), T({ what: 'ameaca' }), 1, seq(10, 8)).total, 18);
});

test('Aposta: só o dado, contra os Olhos (ou o Grau, nas ameaças)', () => {
  const a = (n, eyes, sd = hero(), extra = {}) => tryRoll(sd, T({ kind: 'aposta', ...extra }), eyes, seq(n)).outcome;
  assert.equal(a(3, 2).good, true);
  assert.equal(a(2, 2).good, false);
  assert.equal(a(6, 0).good, false);
  assert.match(a(6, 0).text, /os Olhos estão em 0/);
  assert.equal(a(3, 5, threat(), { what: 'recursos' }).good, true);
  assert.equal(a(2, 0, threat(), { what: 'ameaca' }).good, false);
});

test('dano fixo, camadas e descanso', () => {
  assert.equal(damageOf(hero(), 5), 1 + 3 + 2);
  assert.equal(damageOf(hero({ hit: 'int', level: 3 }), 5), 3 + 5 + 2);
  assert.equal(damageOf(threat(), 3), 7);
  const t = token('a', { sd: hero() });
  hit(t, 5);
  assert.deepEqual([t.sd.armor, t.sd.breath, t.hp], [0, 3, 8]);
  hit(t, 5);
  assert.deepEqual([t.sd.breath, t.hp], [0, 6]);
  hit(t, 99);
  assert.equal(t.hp, 0);
  recover(t, false);
  assert.deepEqual([t.sd.armor, t.sd.breath, t.hp, t.sd.sp], [3, 6, 0, 1]);
  recover(t, true);
  assert.deepEqual([t.hp, t.sd.sp], [8, 0]);
  t.hp = 2;
  recover(t, true);
  assert.equal(t.hp, 2, 'sem Suprimento não há descanso');
  const plain = token('b');
  hit(plain, 3);
  assert.equal(plain.hp, 5);
  const big = token('c', { hp: 30, maxHp: 30 });
  const sd = hero({ dice: { for: 10, agi: 4, car: 4, int: 4 }, armor: 9 });
  fixHero(big, sd);
  assert.deepEqual([big.hp, big.maxHp, sd.maxBreath, sd.armor], [8, 8, 10, 3]);
});

test('lados alternam e a rodada nova começa com o lado oposto ao último', () => {
  const [a, b, x] = [token('a', { ownerId: 'u1' }), token('b', { ownerId: 'u2' }), token('x')];
  const s = scene(a, b, x);
  startSides(s, 'jogadores');
  setActed(s, a, true);
  assert.equal(s.sides.side, 'mestre');
  setActed(s, x, true);
  assert.equal(s.sides.side, 'jogadores');
  setActed(s, b, true);
  assert.deepEqual([s.sides.round, s.sides.side, s.sides.acted], [2, 'mestre', []]);
  setActed(s, x, true);
  setActed(s, x, false);
  assert.deepEqual([s.sides.side, s.sides.acted], ['mestre', []]);
  // A última ameaça cai: a vez não fica presa no lado dela.
  x.hp = 0;
  settleSides(s);
  assert.equal(s.sides.side, 'jogadores');
  // Personagem com 0 de Saúde ainda tem turno (Achar Esperança).
  a.hp = 0;
  settleSides(s);
  assert.equal(s.sides.side, 'jogadores');
  s.tokens = [x];
  settleSides(s);
  assert.equal(s.sides, null);
});

test('voz por distância', () => {
  const rule = { on: true, reach: 10, walls: true };
  const g = (d, extra = {}, walls = []) => voiceGain({ ...rule, ...extra }, walls, [token('a')], [token('b', { x: d })]);
  assert.equal(g(1), 1);
  assert.equal(g(3), 1);
  assert.equal(g(10), 0.2);
  assert.equal(g(11), 0);
  assert.ok(g(5) > g(7) && g(7) > g(9));
  assert.equal(g(30, { on: false }), 1);
  assert.equal(voiceGain(rule, [], [], [token('b')]), 1, 'quem não está no mapa fala com todos');
  // Parede no meio: soma metade do alcance.
  const wall = [2.5, -5, 2.5, 5];
  assert.ok(g(4, {}, wall) < g(4));
  assert.equal(g(7, {}, wall), 0);
  // Vale a fichinha mais perto de cada um.
  assert.equal(voiceGain(rule, [], [token('a', { x: 40 }), token('c', { x: 1 })], [token('b')]), 1);
  // Porta: fechada segura a voz, aberta não. Com "paredes" desligado, nada segura.
  const s = scene();
  s.doors = [{ x1: 2, y1: 0, x2: 2, y2: 1, open: false }];
  assert.equal(soundWalls(s, rule).length, 4);
  s.doors[0].open = true;
  assert.equal(soundWalls(s, rule).length, 0);
  s.map.preset = 'dunas';
  assert.ok(soundWalls(s, rule).length > 40);
  assert.equal(soundWalls(s, { ...rule, walls: false }).length, 0);
});

test('mesa antiga ganha as configurações padrão', () => {
  assert.deepEqual(loadSettings({ active: 'c1' }), {
    system: 'livre', eyes: 1, voice: { on: false, reach: 8, walls: true }, overlay: { key: null, party: true, dice: true, turns: true },
  });
  assert.equal(loadScene('c1', { name: 'X' }).sides, null);
});

test('a ficha e a voz de monstro só vão para quem pode', () => {
  const s = scene(token('a', { ownerId: 'u1', sd: hero() }), token('x', { sd: threat(), voice: 'demonio' }), token('z', { hidden: true }));
  startSides(s, 'mestre');
  s.sides.acted = ['z', 'a'];
  const see = (gm, userId) => viewFor(s, { gm, userId }, () => null);
  const [mine, foe] = see(false, 'u1').tokens;
  assert.equal(mine.sd.notes, 'segredo da ficha');
  assert.equal('sd' in foe, false);
  assert.equal('voice' in foe, false);
  assert.equal(foe.layers, null);
  assert.deepEqual(foe.burdens, [true, false, false, false]);
  assert.deepEqual(see(false, 'u1').sides.acted, ['a']);
  const other = see(false, 'u2').tokens[0];
  assert.equal('sd' in other, false);
  assert.deepEqual(other.layers, { armor: 2, maxArmor: 3, breath: 6, maxBreath: 6 });
  assert.equal(see(true, 'm').tokens[1].voice, 'demonio');
  assert.equal(see(true, 'm').tokens[1].sd.notes, 'fraqueza');
});

test('overlay: só o que os jogadores veem', () => {
  const s = scene(token('a', { ownerId: 'u1', sd: hero() }), token('b', { ownerId: 'u2', hidden: true }), token('x', { sd: threat() }), token('z', { hidden: true }));
  const room = { active: 'c1', scenes: [s], settings: loadSettings({ system: 'sombras', eyes: 3, overlay: { key: 'segredo' } }) };
  const see = () => overlayView(room, () => null);
  assert.deepEqual(see().party.map((t) => t.id), ['a']);
  assert.equal(see().eyes, 3);
  assert.doesNotMatch(JSON.stringify(see()), /segredo|fraqueza|"z"/);
  s.turn = { round: 2, tokenId: 'z' };
  assert.deepEqual(see().turn, { round: 2, token: null });
  s.turn.tokenId = 'x';
  assert.equal(see().turn.token.hp, null, 'a vida do inimigo não aparece');
  Object.assign(room.settings, { system: 'livre' });
  Object.assign(room.settings.overlay, { party: false, turns: false });
  assert.deepEqual([see().eyes, see().party, see().turn], [null, [], null]);
});
