// Mesa de RPG: dados, turnos, grade, névoa, fichas, mapas .dd2vtt e o que cada pessoa pode ver
// (server/src/dice.ts e tableRules.ts, web/src/table/mapFile.ts). Sem rede nem banco. node --import tsx --test tests/table.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { rollDice } = await import('../server/src/dice.ts');
const { arrive, defaultScene, explore, fogSize, healthOf, loadScene, nextTurn, paintFog, place, rect, resizeMap, rollField, seenByPlayers, sheetFormula, sight, turnOrder, viewFor: view } = await import(
  '../server/src/tableRules.ts'
);
const { readVttData } = await import('../web/src/table/mapFile.ts');
const { readFog } = await import('../web/src/table/sky.ts');
const viewFor = (scene, gm, userId = 'u9') => view(scene, { gm, userId }, (id) => id && `/m/${id}`);

const seq = (...n) => () => n.shift();

test('fórmulas de dados', () => {
  assert.equal(rollDice('2d6+3', seq(4, 5)).total, 12);
  assert.equal(rollDice(' D20 - 1 ', seq(7)).total, 6);
  assert.equal(rollDice('1d8-1d4', seq(6, 2)).total, 4);
  const best = rollDice('2d20kh1', seq(3, 17));
  assert.equal(best.total, 17);
  assert.deepEqual(best.dice.map((d) => !!d.drop), [true, false]);
  assert.equal(rollDice('2d20kl1', seq(3, 17)).total, 3);
  assert.equal(rollDice('2d20kh1', seq(9, 9)).total, 9);
  for (const bad of ['', 'oi', '2d', 'd1', '0d6', '61d6', '40d6+40d6', '1d1001', '2d6kh3', '2d6kh0', '2d6++1', '3d6;x', '1'.repeat(70)]) {
    assert.equal(rollDice(bad), null, bad);
  }
});

test('o sorteio fica entre 1 e o número de lados, e sai tudo', () => {
  const seen = new Set();
  for (let i = 0; i < 3000; i++) seen.add(rollDice('d20').total);
  assert.deepEqual([...seen].sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i + 1));
});

const token = (id, over = {}) => ({
  id, name: id, info: '', art: 'mago', color: '#ffffff', size: 1, ownerId: null, hp: 10, maxHp: 10, bonus: 2, hidden: false, x: 0, y: 0, imageId: null, init: null, ...over,
});
const table = (...tokens) => ({ ...defaultScene('s1', 'Covil do dragão', 'ruinas'), tokens });
/** Mapa vazio de 20 × 10, sem paredes, com a névoa ligada. */
const dark = (...tokens) => ({ ...defaultScene('s2', 'Escuro', 'pergaminho'), map: { preset: 'pergaminho', imageId: null, w: 20, h: 10 }, fog: { on: true, radius: 3, cells: '' }, tokens });
const seenCells = (scene) => {
  const { cols, rows } = fogSize(scene.map);
  return [...readFog(scene.fog.cells, cols * rows)].flatMap((covered, i) => (covered ? [] : [`${i % cols},${Math.floor(i / cols)}`]));
};

test('turnos: maior iniciativa primeiro, pula quem caiu e conta a rodada', () => {
  const t = table(token('a', { init: 5 }), token('b', { init: 18 }), token('c', { init: 11, hp: 0 }), token('fora'));
  assert.deepEqual(turnOrder(t.tokens).map((x) => x.id), ['b', 'c', 'a']);
  t.turn = { round: 1, tokenId: 'b' };
  t.turn = nextTurn(t);
  assert.deepEqual(t.turn, { round: 1, tokenId: 'a' });
  t.turn = nextTurn(t);
  assert.deepEqual(t.turn, { round: 2, tokenId: 'b' });
  assert.equal(nextTurn(table(token('a'))), null);
});

test('a fichinha fica dentro do mapa e encaixa na grade', () => {
  const t = table();
  assert.deepEqual(place(t, 1, 3.6, 2.2), { x: 4, y: 2 });
  assert.deepEqual(place(t, 2, 99, -4), { x: 24, y: 0 });
  t.grid.snap = false;
  assert.deepEqual(place(t, 1, 3.6, 2.2), { x: 3.6, y: 2.2 });
});

test('o jogador não recebe o que é do mestre', () => {
  const t = table(token('heroi', { ownerId: 'u1' }), token('inimigo', { hp: 3 }), token('emboscada', { hidden: true, init: 20 }));
  t.turn = { round: 1, tokenId: 'emboscada' };
  const seen = viewFor(t, false);
  assert.deepEqual(seen.tokens.map((x) => x.id), ['heroi', 'inimigo']);
  assert.equal(seen.tokens[0].hp, 10);
  assert.deepEqual([seen.tokens[1].hp, seen.tokens[1].maxHp, seen.tokens[1].health], [null, null, healthOf(3, 10)]);
  assert.equal(seen.turn.tokenId, null);
  assert.ok(!JSON.stringify(seen).includes('emboscada') && !JSON.stringify(seen).includes('bonus'));
  const gm = viewFor(t, true);
  assert.equal(gm.tokens.length, 3);
  assert.equal(gm.tokens[1].hp, 3);
});

test('a névoa esconde os inimigos, nunca os jogadores', () => {
  const t = dark(token('heroi', { ownerId: 'u1', x: 1, y: 1 }), token('orc', { x: 10, y: 5, size: 2, init: 9 }));
  t.turn = { round: 1, tokenId: 'orc' };
  assert.deepEqual(viewFor(t, false).tokens.map((x) => x.id), ['heroi']);
  assert.equal(viewFor(t, false).turn.tokenId, null);
  assert.ok(!JSON.stringify(viewFor(t, false)).includes('orc'));
  assert.equal(viewFor(t, true).tokens.length, 2);
  paintFog(t, [[11, 6]], true);
  assert.deepEqual(seenCells(t), ['11,6'], 'o app lê os mesmos quadrados que o servidor gravou');
  assert.ok(seenByPlayers(t, t.tokens[1]), 'basta um pedaço à vista');
  assert.ok(!seenByPlayers(t, t.tokens[1], 13, 5));
  paintFog(t, [[11, 6]], false);
  assert.equal(t.fog.cells, '');
  paintFog(t, [[-1, 0], [20, 0], [0, 10], [500, 500]], true);
  assert.equal(t.fog.cells, '', 'fora do mapa não conta');
  t.tokens[1].hidden = true;
  paintFog(t, rect(0, 0, 200, 200), true);
  assert.equal(seenCells(t).length, 200);
  assert.ok(!seenByPlayers(t, t.tokens[1]), 'escondida continua escondida no claro');
});

test('quem anda revela em volta, mas não através de parede ou porta fechada', () => {
  const t = dark(token('heroi', { ownerId: 'u1', x: 5, y: 5 }), token('orc', { x: 15, y: 5 }));
  explore(t);
  assert.ok(seenCells(t).includes('8,5') && !seenCells(t).includes('9,5'));
  assert.ok(!seenCells(t).includes('15,5'), 'inimigo não revela');
  t.fog.cells = '';
  t.walls = [7, 0, 7, 4.5, 7, 6.5, 7, 10];
  t.doors = [{ x1: 7, y1: 4.5, x2: 7, y2: 6.5, open: false }];
  explore(t);
  assert.ok(seenCells(t).includes('6,5') && !seenCells(t).some((c) => Number(c.split(',')[0]) >= 7));
  t.doors[0].open = true;
  explore(t);
  assert.ok(seenCells(t).includes('8,5') && !seenCells(t).includes('7,2'));
  t.fog.radius = 0;
  t.fog.cells = '';
  explore(t);
  assert.equal(t.fog.cells, '');
  const ruins = table(token('h', { x: 9, y: 5 }));
  assert.ok(!sight(ruins, ruins.tokens[0], 4).some(([, y]) => y < 3), 'as ruínas prontas têm paredes');
});

test('mudar o tamanho do mapa leva junto a névoa, as paredes e as luzes', () => {
  const t = dark(token('longe', { x: 19, y: 9 }));
  t.walls = [10, 0, 10, 10];
  t.doors = [{ x1: 10, y1: 4, x2: 10, y2: 6, open: false }];
  t.lamps = [[5, 5, 4, '255,0,0']];
  paintFog(t, rect(0, 0, 10, 10), true);
  resizeMap(t, 10, 5);
  assert.deepEqual([t.walls, t.doors[0].x1, t.doors[0].y2, t.lamps[0]], [[5, 0, 5, 5], 5, 3, [2.5, 2.5, 2, '255,0,0']]);
  assert.equal(seenCells(t).length, 25);
  assert.ok(seenCells(t).every((c) => Number(c.split(',')[0]) < 5));
  assert.deepEqual([t.tokens[0].x, t.tokens[0].y], [9, 4]);
});

test('o grupo chega junto, sem ficar um em cima do outro', () => {
  const t = dark(token('pedra', { x: 3, y: 3 }));
  arrive(t, [token('a', { init: 12 }), token('b'), token('grande', { size: 2 })], 3, 3);
  const cells = t.tokens.flatMap((x) => [...rect(x.x, x.y, x.size, x.size)].map(String));
  assert.equal(new Set(cells).size, cells.length);
  assert.equal(t.tokens[1].init, null);
  assert.ok(t.tokens.every((x) => Math.hypot(x.x - 3, x.y - 3) < 4));
  const room = dark();
  room.walls = [5, 0, 5, 10, 0, 5, 20, 5];
  arrive(room, [token('a'), token('b'), token('c'), token('d', { size: 2 })], 4.5, 4.9);
  assert.ok(room.tokens.every((x) => x.x + x.size <= 5 && x.y + x.size <= 5), 'ninguém nasce do outro lado da parede');
});

test('ficha: modificador, valor e quem recebe', () => {
  assert.equal(sheetFormula({ value: 16, roll: '1d20 + MOD' }), '1d20+3');
  assert.equal(sheetFormula({ value: 7, roll: '1d20+mod' }), '1d20-2');
  assert.equal(sheetFormula({ value: -2, roll: '1d20-valor' }), '1d20+2');
  assert.equal(rollField({ name: 'x', value: 16, roll: '1d20+mod' }, seq(10)).total, 13);
  assert.equal(rollField({ name: 'x', value: 10, roll: '1d20+mod' }, seq(10)).total, 10);
  assert.equal(rollField({ name: 'x', value: 2, roll: 'força' }), null);
  const sheet = { fields: [{ name: 'Força', value: 16, roll: '1d20+mod' }], text: 'segredo do Zé' };
  const t = table(token('ze', { ownerId: 'u1', sheet }), token('bia', { ownerId: 'u2' }));
  assert.deepEqual(viewFor(t, false, 'u1').tokens[0].sheet, sheet);
  assert.equal(viewFor(t, false, 'u1').tokens[1].sheet, undefined);
  assert.equal(viewFor(t, false, 'u2').tokens[1].sheet, null, 'a própria, ainda vazia');
  assert.ok(!JSON.stringify(viewFor(t, false, 'u2')).includes('segredo'));
  assert.deepEqual(viewFor(t, true).tokens[0].sheet, sheet);
});

test('nome da cena, portas e paredes ficam com o mestre; cena antiga ganha os valores novos', () => {
  const t = table();
  t.doors = [{ x1: 1, y1: 1, x2: 2, y2: 1, open: false }];
  const seen = viewFor(t, false);
  assert.equal(seen.name, null);
  assert.ok(!('doors' in seen) && !('hasWalls' in seen) && !('walls' in seen));
  assert.deepEqual([viewFor(t, true).name, viewFor(t, true).doors.length, viewFor(t, true).hasWalls], ['Covil do dragão', 1, true]);
  const old = loadScene('velha', { map: { preset: 'pergaminho', imageId: 'img', w: 30, h: 20 }, grid: t.grid, tokens: [token('a')], turn: null });
  assert.deepEqual([old.id, old.name, old.map.w, old.tokens.length, old.fog.on, old.weather, old.music], ['velha', 'Cena 1', 30, 1, false, 'limpo', null]);
});

test('mapa .dd2vtt: paredes, portas e luzes a partir do canto do mapa', () => {
  const data = {
    resolution: { map_origin: { x: 10, y: 5 }, map_size: { x: 20, y: 12 }, pixels_per_grid: 70 },
    line_of_sight: [[{ x: 10, y: 5 }, { x: 15, y: 5 }, { x: 15.02, y: 5.01 }, { x: 15, y: 9 }], [{ x: 'a', y: 1 }], 'lixo'],
    portals: [{ position: { x: 1, y: 1 }, bounds: [{ x: 15, y: 9 }, { x: 15, y: 10 }], closed: true }, { bounds: [] }, null],
    lights: [{ position: { x: 12, y: 7 }, range: 6, intensity: 1, color: 'ffeccd8b' }, { position: { x: 900, y: 0 }, range: 2 }],
  };
  const { w, h, extra, note } = readVttData(data);
  assert.deepEqual([w, h, note], [20, 12, null]);
  assert.deepEqual(extra.walls, [0, 0, 5, 0, 5, 0, 5, 4]);
  assert.deepEqual(extra.doors, [{ x1: 5, y1: 4, x2: 5, y2: 5, open: false }]);
  assert.deepEqual(extra.lamps, [[2, 2, 6, '236,205,139']]);
  assert.throws(() => readVttData({}), /tamanho/);
  assert.throws(() => readVttData({ resolution: { map_size: { x: 900, y: 9 } } }), /quadrados/);
});
