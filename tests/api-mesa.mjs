// Mesa de RPG com várias pessoas ao mesmo tempo: criação, o que cada uma vê, quem move o quê, dados
// secretos, imagens, cenas, névoa, fichas, notas do mestre, voz por distância, overlay da live e o kit Sombras do Deserto. Só contra um app e um banco de teste. MESA_ACCOUNTS aponta para um JSON
// { mestra, ana, beto, fora: { id, token } }; a mestra é superadmin (só ela pode criar mesas).
//   MESA_BASE_URL=http://127.0.0.1:3330 MESA_ACCOUNTS=contas.json node tests/api-mesa.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { io } from 'socket.io-client';

const base = process.env.MESA_BASE_URL ?? 'http://127.0.0.1:3330';
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(base).hostname), 'Rode só contra um app local de teste.');
const acc = JSON.parse(readFileSync(process.env.MESA_ACCOUNTS, 'utf8'));
let checks = 0;
const eq = (a, b, m) => (assert.deepEqual(a, b, m), checks++);
const ok = (v, m) => (assert.ok(v, m), checks++);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function http(who, method, path, body, raw) {
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: { Authorization: `Bearer ${acc[who].token}`, ...(body ? { 'Content-Type': raw ? 'image/png' : 'application/json' } : {}) },
    body: raw ? body : body && JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : null };
}
/** PNG 1 × 1 de verdade. */
function png() {
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0); } return ~c >>> 0; };
  const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]); const l = Buffer.alloc(4), c = Buffer.alloc(4); l.writeUInt32BE(d.length); c.writeUInt32BE(crc(b)); return Buffer.concat([l, b, c]); };
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0])), chunk('IDAT', deflateSync(Buffer.from([0, 200, 30, 30]))), chunk('IEND', Buffer.alloc(0))]);
}

const people = {};
async function connect(who) {
  const socket = io(base, { auth: { token: acc[who].token }, transports: ['websocket'], forceNew: true });
  const p = (people[who] = { socket, state: null, gm: null, log: [], drags: [], pings: [], notes: [], gone: [], hear: [] });
  socket.on('table:state', (e) => Object.assign(p, { state: e.state, gm: e.gm, active: e.active, scenes: e.scenes, settings: e.settings, masks: e.masks }));
  socket.on('table:hear', (e) => p.hear.push(e));
  socket.on('table:note', (e) => p.notes.push(e));
  socket.on('table:note-gone', (e) => p.gone.push(e.id));
  socket.on('table:log', (e) => p.log.push(e.entry));
  socket.on('table:drag', (e) => p.drags.push(e));
  socket.on('table:ping', (e) => p.pings.push(e));
  await new Promise((res, rej) => (socket.once('connect', res), socket.once('connect_error', rej)));
  return p;
}
const ask = (who, event, payload) => people[who].socket.timeout(8000).emitWithAck(event, payload);
const blank = { name: 'X', info: '', art: 'mago', color: '#ffffff', size: 1, ownerId: null, hp: 10, maxHp: 10, bonus: 0, hidden: false };

/** Página da live: lê os eventos (SSE) sem login. */
async function openOverlay(path) {
  const stop = new AbortController();
  const res = await fetch(`${base}/api/table-overlay/${path}`, { signal: stop.signal });
  const got = { status: res.status, events: [], ended: false, close: () => stop.abort() };
  if (res.status !== 200) return got;
  void (async () => {
    let text = '';
    for await (const part of res.body.pipeThrough(new TextDecoderStream())) {
      text += part;
      for (let cut; (cut = text.indexOf('\n\n')) >= 0; text = text.slice(cut + 2)) {
        const [, event, data] = /^event: (.+)\ndata: (.+)$/.exec(text.slice(0, cut)) ?? [];
        if (event) got.events.push([event, JSON.parse(data)]);
      }
    }
    got.ended = true;
  })().catch(() => {});
  return got;
}

let sid;
try {
  eq((await http('ana', 'POST', '/servers', { name: 'Não pode', kind: 'table' })).status, 403, 'só a administração cria');
  const made = await http('mestra', 'POST', '/servers', { name: 'Mesa de teste', kind: 'table', preset: 'ruinas' });
  eq([made.status, made.body.kind], [201, 'table']);
  sid = made.body.id;
  const inviteCode = (await http('mestra', 'GET', `/servers/${sid}/invite`)).body.code;
  for (const who of ['ana', 'beto']) ok((await http(who, 'POST', '/servers/join', { inviteCode })).status < 300, `${who} entrou`);
  for (const who of ['mestra', 'ana', 'beto', 'fora']) await connect(who);
  const op = (who, change, scene) => ask(who, 'table:op', { serverId: sid, scene, change });
  const go = async (...args) => {
    const r = await op(...args);
    ok(r.ok, r.error);
    await wait(120);
    return r;
  };

  ok((await op('mestra', { op: 'next' })).error, 'sem abrir a mesa nada funciona');
  for (const who of ['mestra', 'ana', 'beto']) {
    const r = await ask(who, 'table:enter', { serverId: sid });
    eq(r.gm, who === 'mestra', `${who} é mestre?`);
    Object.assign(people[who], { state: r.state, gm: r.gm, active: r.active });
  }
  ok((await ask('fora', 'table:enter', { serverId: sid })).error, 'quem não é membro não entra');

  const one = people.mestra.active;
  const make = async (over, x, y) => (await op('mestra', { op: 'create', token: { ...blank, ...over }, x, y })).id;
  const hero = await make({ name: 'Lira', ownerId: acc.ana.id }, 5, 5);
  const foe = await make({ name: 'Vigia', size: 2, hp: 40, maxHp: 40 }, 12, 6);
  const trap = await make({ name: 'Emboscada', hidden: true }, 8, 8);
  ok(hero && foe && trap);
  await wait(150);
  eq(people.mestra.state.tokens.length, 3);
  eq(people.ana.state.tokens.map((t) => t.name), ['Lira', 'Vigia'], 'escondida não chega ao jogador');
  eq(people.beto.state.tokens[1].hp, null, 'vida do inimigo não chega ao jogador');
  ok((await op('mestra', { op: 'create', token: { ...blank, ownerId: acc.fora.id }, x: 1, y: 1 })).error, 'dono precisa ser membro');

  // Quem move o quê
  ok((await op('ana', { op: 'move', id: hero, x: 6.4, y: 5.2 })).ok);
  await wait(150);
  eq([people.beto.state.tokens[0].x, people.beto.state.tokens[0].y], [6, 5], 'os outros veem na hora');
  for (const [who, change] of [
    ['beto', { op: 'move', id: hero, x: 0, y: 0 }],
    ['ana', { op: 'move', id: foe, x: 0, y: 0 }],
    ['ana', { op: 'move', id: trap, x: 0, y: 0 }],
    ['ana', { op: 'hp', id: foe, delta: -5 }],
    ['ana', { op: 'remove', id: foe }],
    ['ana', { op: 'create', token: blank, x: 0, y: 0 }],
    ['ana', { op: 'initiative' }],
    ['ana', { op: 'hide', id: trap, hidden: false }],
    ['ana', { op: 'grid', opacity: 0, snap: false, meters: 1 }],
  ]) ok((await op(who, change)).error, `${who} não pode ${change.op}`);
  ok(!(await op('ana', { op: 'move', id: trap, x: 0, y: 0 })).error.includes('sua'), 'nem descobre que ela existe');
  ok((await op('ana', { op: 'move', id: hero, x: 'a', y: 0 })).error, 'pedido malformado');

  // Arrastar: os outros veem, menos quando é escondida
  people.mestra.socket.emit('table:drag', { serverId: sid, id: trap, x: 1, y: 1 });
  await wait(80);
  people.mestra.socket.emit('table:drag', { serverId: sid, id: foe, x: 2, y: 2 });
  people.beto.socket.emit('table:drag', { serverId: sid, id: hero, x: 3, y: 3 });
  await wait(200);
  eq(people.ana.drags.map((d) => d.id), [foe]);
  eq(people.mestra.drags, []);

  // Várias mudanças juntas: nenhuma se perde
  await Promise.all([...Array(8)].flatMap(() => [op('mestra', { op: 'hp', id: foe, delta: -1 }), op('ana', { op: 'hp', id: hero, delta: -1 })]));
  await wait(150);
  eq(people.mestra.state.tokens.slice(0, 2).map((t) => t.hp), [2, 32]);

  // Dados: iguais para todos, segredo só para o mestre
  ok((await ask('ana', 'table:roll', { serverId: sid, formula: '2d6+3', secret: true })).ok);
  ok((await ask('mestra', 'table:roll', { serverId: sid, formula: 'd20', secret: true })).ok);
  ok((await ask('beto', 'table:roll', { serverId: sid, formula: 'banana' })).error);
  ok((await ask('beto', 'table:say', { serverId: sid, text: 'oi <b>mesa</b>' })).ok);
  await wait(200);
  const [r1, r2, r3] = people.beto.log;
  ok(r1.roll.total >= 5 && r1.roll.total <= 15 && !r1.secret, 'jogador não rola escondido');
  eq(r1, people.mestra.log[0], 'mesmo resultado para todos');
  eq([r2.secret, r2.roll, r2.text], [true, null, null]);
  ok(people.mestra.log[1].roll.total >= 1);
  eq(r3.text, 'oi <b>mesa</b>');
  const again = await ask('beto', 'table:enter', { serverId: sid });
  eq([again.log.length, again.log[1].roll], [3, null], 'o histórico também esconde');

  // Turnos
  ok((await op('mestra', { op: 'initiative' })).ok);
  await wait(150);
  const now = people.mestra.state.turn.tokenId;
  for (let i = 0; i < 3 && people.mestra.state.turn.tokenId !== hero; i++) (await op('mestra', { op: 'next' }), await wait(100));
  eq(people.mestra.state.turn.tokenId, hero);
  ok((await op('beto', { op: 'next' })).error, 'não é a vez do beto');
  ok((await op('ana', { op: 'next' })).ok, 'a dona da vez encerra o turno');
  ok(now);

  // Apontar chega a todos
  ok((await ask('beto', 'table:ping', { serverId: sid, x: 3, y: 4 })).ok);
  await wait(100);
  eq(people.ana.pings.length, 1);

  // Imagens
  eq((await http('ana', 'PUT', `/servers/${sid}/table/scenes/${one}/map?w=20&h=10`, png(), true)).status, 403);
  eq((await http('fora', 'PUT', `/servers/${sid}/table/scenes/${one}/map?w=20&h=10`, png(), true)).status, 404);
  eq((await http('mestra', 'PUT', `/servers/${sid}/table/scenes/${one}/map?w=20&h=10`, Buffer.from('nada'), true)).status, 400);
  eq((await http('mestra', 'PUT', `/servers/${sid}/table/scenes/${one}/map?w=9999&h=10`, png(), true)).status, 400);
  eq((await http('mestra', 'PUT', `/servers/${sid}/table/scenes/${one}/map?w=20&h=10`, png(), true)).status, 204);
  eq((await http('mestra', 'PUT', `/servers/${sid}/table/tokens/${hero}/image`, png(), true)).status, 204);
  await wait(200);
  const { map, tokens } = people.ana.state;
  eq([map.w, map.h], [20, 10]);
  eq((await fetch(base + map.imageUrl)).status, 200);
  const old = map.imageUrl;
  ok((await op('mestra', { op: 'preset', preset: 'pergaminho' })).ok);
  eq((await fetch(base + old)).status, 404, 'o mapa trocado sai do banco');
  const face = tokens[0].imageUrl;

  // Fichas: o dono e o mestre recebem; clicar rola no servidor com o nome da linha
  await wait(5000);
  const sheet = { fields: [{ name: 'Força', value: 16, roll: '1d20+mod' }, { name: 'Defesa', value: 14, roll: '' }], text: 'tem medo de cobra' };
  await go('ana', { op: 'sheet', id: hero, sheet });
  eq(people.ana.state.tokens[0].sheet, sheet);
  eq(people.mestra.state.tokens[0].sheet, sheet);
  ok(!JSON.stringify(people.beto.state).includes('cobra'), 'ficha dos outros não chega');
  ok((await op('beto', { op: 'sheet', id: hero, sheet })).error);
  ok((await op('ana', { op: 'sheet', id: hero, sheet: { fields: [{ name: 'X', value: 1, roll: 'um monte' }], text: '' } })).error.includes('"X"'));
  const check = (who, id, index, name, secret = false) => ask(who, 'table:check', { serverId: sid, scene: one, id, index, name, secret });
  ok((await check('ana', hero, 0, 'Força', true)).ok);
  await wait(120);
  const tested = people.beto.log.at(-1);
  eq([tested.roll.label, tested.roll.formula, tested.secret], ['Força · Lira', '1d20+3', false], 'jogador não testa escondido');
  ok((await check('ana', hero, 1, 'Defesa')).error, 'linha sem dados');
  ok((await check('ana', hero, 0, 'Outra')).error, 'a ficha mudou');
  ok((await check('beto', hero, 0, 'Força')).error);
  await go('mestra', { op: 'sheet', id: trap, sheet });
  ok((await check('mestra', trap, 0, 'Força')).ok);
  await wait(120);
  eq([people.beto.log.at(-1).secret, people.beto.log.at(-1).roll], [true, null], 'teste de quem está escondido não entrega o nome');

  // Névoa
  await go('mestra', { op: 'move', id: hero, x: 1, y: 1 });
  await go('mestra', { op: 'move', id: foe, x: 20, y: 12 });
  await go('mestra', { op: 'fog', on: true, radius: 2 });
  eq(people.ana.state.tokens.map((t) => t.name), ['Lira'], 'inimigo no escuro some');
  eq(people.mestra.state.tokens.length, 3);
  const before = people.ana.drags.length;
  people.mestra.socket.emit('table:drag', { serverId: sid, id: foe, x: 21, y: 12 });
  await wait(120);
  eq(people.ana.drags.length, before, 'nem o arrasto dele chega');
  for (const change of [{ op: 'paint', show: true, cells: [20, 12] }, { op: 'area', show: true, x: 0, y: 0, w: 20, h: 20 }, { op: 'fogAll', show: true }, { op: 'fog', on: false, radius: 0 }]) {
    ok((await op('ana', change)).error, `jogador não pode ${change.op}`);
  }
  await go('mestra', { op: 'paint', show: true, cells: [20, 12] });
  eq(people.ana.state.tokens.length, 2);
  await go('mestra', { op: 'fogAll', show: false });
  eq(people.ana.state.tokens.length, 1);
  await go('mestra', { op: 'walls', walls: [4, 0, 4, 17], doors: [{ x1: 4, y1: 0, x2: 4, y2: 3, open: false }], lamps: [[3, 3, 4, '255,200,120']] });
  ok(!people.ana.state.doors && people.mestra.state.doors.length === 1 && people.ana.state.lamps.length === 1, 'só o mestre vê as portas');
  const dark = people.ana.state.fog.cells;
  await go('mestra', { op: 'door', index: 0, open: true });
  ok((await op('mestra', { op: 'door', index: 7, open: true })).error);
  await go('ana', { op: 'move', id: hero, x: 3, y: 1 });
  ok(people.ana.state.fog.cells !== dark, 'andar revela');
  ok((await op('mestra', { op: 'walls', walls: [1, 2, 3], doors: [], lamps: [] })).error);

  // Cenas: o mestre prepara outra sem ninguém ver, depois leva todos
  await wait(5000);
  const { id: two } = await go('mestra', { op: 'sceneNew', name: 'Covil secreto', preset: 'pergaminho' });
  ok((await ask('ana', 'table:look', { serverId: sid, scene: two })).error);
  ok((await ask('mestra', 'table:look', { serverId: sid, scene: two })).ok);
  await wait(100);
  eq([people.mestra.state.id, people.mestra.state.name, people.mestra.active], [two, 'Covil secreto', one]);
  await go('mestra', { op: 'create', token: { ...blank, name: 'Dragão', size: 3 }, x: 10, y: 5 }, two);
  await go('mestra', { op: 'sceneSet', light: 'noite', weather: 'areia', music: 'https://youtu.be/dQw4w9WgXcQ?t=43' }, two);
  eq(people.mestra.state.music, { videoId: 'dQw4w9WgXcQ', start: 43 });
  ok((await op('mestra', { op: 'sceneSet', music: 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC' }, two)).error.includes('YouTube'));
  ok((await op('mestra', { op: 'sceneSet', music: 'nada' }, two)).error);
  eq([people.ana.state.id, people.ana.state.weather, people.ana.scenes], [one, 'limpo', []]);
  ok(!JSON.stringify(people.ana.state).includes('Covil'), 'jogador não sabe da outra cena');
  ok((await ask('mestra', 'table:ping', { serverId: sid, x: 1, y: 1 })).ok);
  await wait(100);
  eq(people.ana.pings.length, 1, 'apontar na cena em preparo não aparece para os jogadores');
  ok((await op('mestra', { op: 'sceneDel', id: one })).error, 'a cena aberta não pode ser excluída');
  eq((await http('mestra', 'PUT', `/servers/${sid}/table/scenes/${two}/map?w=30&h=30`, png(), true)).status, 204);
  eq((await http('mestra', 'PUT', `/servers/${sid}/table/scenes/nao-existe/map?w=30&h=30`, png(), true)).status, 404);
  await go('mestra', { op: 'go', id: two, x: 15, y: 15 });
  eq([people.ana.state.id, people.ana.state.name, people.ana.state.weather, people.ana.state.light], [two, null, 'areia', 'noite']);
  eq(people.ana.state.tokens.map((t) => t.name).sort(), ['Dragão', 'Lira'], 'a fichinha do jogador vai junto');
  eq(people.ana.state.tokens.find((t) => t.name === 'Lira').sheet, sheet, 'com a ficha');
  ok((await op('ana', { op: 'move', id: hero, x: 1, y: 1 }, one)).error.includes('mudou de cena'));
  await go('ana', { op: 'move', id: hero, x: 14, y: 15 }, two);
  ok((await ask('mestra', 'table:look', { serverId: sid, scene: one })).ok);
  await wait(100);
  eq(people.mestra.state.tokens.map((t) => t.name).sort(), ['Emboscada', 'Vigia'], 'os inimigos ficaram');
  await go('mestra', { op: 'go', id: one, x: 6, y: 6 });
  eq(people.ana.state.id, one);
  await wait(3000);
  await go('mestra', { op: 'sceneDel', id: two });
  eq(people.mestra.scenes.length, 1);
  await go('mestra', { op: 'fog', on: false, radius: 5 });

  // Notas: só o mestre, até entregar
  const note = (who, event, payload) => ask(who, `table:note-${event}`, { serverId: sid, ...payload });
  ok((await note('ana', 'save', { title: 'X', body: '' })).error);
  const { id: clue } = await note('mestra', 'save', { title: 'Carta', body: 'O rei mente.' });
  ok(clue);
  eq((await http('mestra', 'PUT', `/servers/${sid}/table/notes/${clue}/image`, png(), true)).status, 204);
  eq((await http('ana', 'PUT', `/servers/${sid}/table/notes/${clue}/image`, png(), true)).status, 403);
  await wait(120);
  eq([people.ana.notes.length, people.beto.notes.length], [0, 0], 'nota não entregue não sai do mestre');
  ok((await note('ana', 'share', { id: clue, to: 'all' })).error);
  ok((await note('mestra', 'share', { id: clue, to: [acc.ana.id] })).ok);
  await wait(120);
  eq([people.ana.notes.length, people.ana.notes[0].fresh, people.ana.notes[0].note.body, people.ana.notes[0].note.shared], [1, true, 'O rei mente.', undefined]);
  eq(people.beto.notes.length, 0, 'só quem recebeu');
  eq((await ask('beto', 'table:enter', { serverId: sid })).notes, []);
  eq((await ask('ana', 'table:enter', { serverId: sid })).notes.length, 1);
  ok((await note('mestra', 'save', { id: clue, title: 'Carta', body: 'O rei mente muito.' })).ok);
  await wait(120);
  eq([people.ana.notes[1].fresh, people.ana.notes[1].note.body], [false, 'O rei mente muito.'], 'corrigir não avisa de novo');
  ok((await note('mestra', 'share', { id: clue, to: [] })).ok);
  await wait(120);
  eq(people.ana.gone, [clue], 'recolhida some da tela');
  ok((await note('mestra', 'share', { id: clue, to: 'all' })).ok);
  await wait(120);
  eq([people.ana.notes.length, people.beto.notes.length], [3, 1]);
  const paper = people.beto.notes[0].note.imageUrl;
  eq((await fetch(base + paper)).status, 200);

  // --- Etapa 3: numa cena limpa, com uma fichinha para cada um
  let worm, relive;
  {
    await wait(5200);
    const { id: camp } = await op('mestra', { op: 'sceneNew', name: 'Acampamento', preset: 'pergaminho' });
    await go('mestra', { op: 'go', id: camp, x: 2, y: 2 });
    ok((await ask('mestra', 'table:look', { serverId: sid, scene: null })).ok);
    await wait(120);
    for (const t of people.mestra.state.tokens) await op('mestra', { op: 'remove', id: t.id });
    const nova = async (over, x, y, sd) => {
      const r = await op('mestra', { op: 'create', token: { ...blank, ...over }, x, y, sd });
      ok(r.id, r.error);
      return r.id;
    };
    const body = { armor: 1, maxArmor: 1, breath: 9, maxBreath: 9, burdens: [false, false, false, false] };
    const sheet = { kind: 'heroi', ...body, dice: { for: 8, agi: 6, car: 4, int: 10 }, shadow: true, level: 1, weapon: 1, hit: 'for', origin: 'Sucateiro', group: '', crafts: ['Tecnologia'], question: '', sp: 2, rr: 1, notes: '' };
    const lira = await nova({ name: 'Lira', ownerId: acc.ana.id }, 2, 2, sheet);
    const caio = await nova({ name: 'Caio', ownerId: acc.beto.id }, 3, 2);
    worm = await nova({ name: 'Verme', hp: 14, maxHp: 14 }, 20, 12, { kind: 'ameaca', ...body, breath: 0, maxBreath: 0, die: 6, res: 6, grade: 1, damage: 7, damageEyes: false, limit: 3, notes: 'segredo' });
    await wait(150);
    const at = (who, id) => people[who].state.tokens.find((x) => x.id === id);

    // Voz por distância: só o mestre liga, e vale para quem está na chamada
    const { body: server } = await http('mestra', 'GET', `/servers/${sid}`);
    const voice = server.channels.find((c) => c.type === 'voice').id;
    for (const who of ['mestra', 'ana', 'beto']) ok((await ask(who, 'voice:join', { channelId: voice })).ok, `${who} entrou na voz`);
    await wait(200);
    eq(people.ana.hear, [], 'desligada, ninguém recebe nada');
    ok((await op('ana', { op: 'hearing', on: true, reach: 6, walls: true })).error);
    await go('mestra', { op: 'hearing', on: true, reach: 6, walls: true });
    const last = (who) => people[who].hear.at(-1);
    eq(last('ana'), { serverId: sid, channelId: voice, gains: { [acc.mestra.id]: 1, [acc.beto.id]: 1 }, audience: [acc.mestra.id, acc.beto.id] });
    await go('beto', { op: 'move', id: caio, x: 15, y: 2 });
    eq([last('ana').gains[acc.beto.id], last('ana').audience], [0, [acc.mestra.id]], 'longe, não ouve nem é ouvido');
    eq([last('mestra').gains[acc.beto.id], last('mestra').audience.length], [1, 2], 'o mestre ouve todos');
    const n = people.ana.hear.length;
    await go('mestra', { op: 'eyes', value: 1 });
    eq(people.ana.hear.length, n, 'sem mudança, não manda de novo');

    // O mestre fala pelo verme, que está longe da Ana e do Beto
    await go('mestra', { op: 'voice', id: worm, voice: 'monstro' });
    eq([at('mestra', worm).voice, at('ana', worm).voice], ['monstro', undefined]);
    ok((await ask('ana', 'table:mask', { serverId: sid, id: worm })).error);
    ok((await ask('mestra', 'table:mask', { serverId: sid, id: worm })).ok);
    await wait(120);
    eq(people.ana.masks, { [acc.mestra.id]: { id: worm, name: 'Verme' } });
    eq(last('ana').gains[acc.mestra.id], 0, 'a voz sai de onde a fichinha está');
    await go('mestra', { op: 'move', id: worm, x: 4, y: 2 });
    eq(last('ana').gains[acc.mestra.id], 1);
    await go('mestra', { op: 'hide', id: worm, hidden: true });
    eq([people.ana.masks, people.mestra.masks], [{}, { [acc.mestra.id]: { id: worm, name: 'Verme', voice: 'monstro' } }], 'escondida, ninguém sabe por quem ele fala');
    await go('mestra', { op: 'hide', id: worm, hidden: false });
    ok((await ask('mestra', 'table:mask', { serverId: sid, id: null })).ok);
    await go('mestra', { op: 'hearing', on: false, reach: 6, walls: true });
    eq([last('ana').gains, last('ana').audience], [null, null], 'desligou: volta ao normal');
    for (const who of ['mestra', 'ana', 'beto']) people[who].socket.emit('voice:leave');

    // Overlay da live
    await wait(4000);
    eq((await openOverlay(`${sid}/xxxxxxxxxxxxxxxxxxxxxxxx`)).status, 404, 'desligado');
    ok((await op('ana', { op: 'overlayKey', on: true })).error);
    await go('mestra', { op: 'overlayKey', on: true });
    const key = people.mestra.settings.overlay.key;
    ok(key.length >= 20);
    eq(people.ana.settings.overlay, undefined, 'o link não chega aos jogadores');
    eq((await openOverlay(`${sid}/${'x'.repeat(key.length)}`)).status, 404);
    const live = await openOverlay(`${sid}/${key}`);
    await wait(150);
    eq([live.status, live.events[0][0], live.events[0][1].party.map((t) => t.name)], [200, 'state', ['Lira', 'Caio']]);
    ok((await ask('ana', 'table:roll', { serverId: sid, formula: '1d6' })).ok);
    ok((await ask('mestra', 'table:roll', { serverId: sid, formula: '1d6', secret: true })).ok);
    await go('ana', { op: 'hit', id: lira, amount: 3 });
    const rolls = live.events.filter(([e]) => e === 'roll');
    eq([rolls.length, rolls[0][1].roll.formula], [1, '1d6'], 'o dado secreto não vai para a live');
    eq(live.events.at(-1)[1].party[0].layers, { armor: 0, maxArmor: 1, breath: 6, maxBreath: 8 });
    ok(!JSON.stringify(live.events).includes('segredo'));
    await go('mestra', { op: 'overlayKey', on: true });
    eq([live.events.at(-1)[0], live.ended], ['gone', true], 'link novo derruba o antigo');
    eq((await openOverlay(`${sid}/${key}`)).status, 404);
    relive = await openOverlay(`${sid}/${people.mestra.settings.overlay.key}`);
    eq(relive.status, 200);

    // Kit Sombras do Deserto
    await go('mestra', { op: 'system', system: 'sombras' });
    eq([people.ana.settings.system, people.ana.settings.eyes], ['sombras', 1]);
    eq([at('ana', lira).sd.maxBreath, at('ana', lira).maxHp, at('ana', worm).sd, at('beto', lira).sd], [8, 8, undefined, undefined]);
    const roll = (who, over) => ask(who, 'table:try', { serverId: sid, scene: camp, id: lira, kind: 'teste', what: 'agi', edge: 0, shadow: false, secret: false, ...over });
    ok((await roll('beto')).error, 'a ficha é da Ana');
    ok((await roll('ana', { edge: 1 })).ok);
    await wait(120);
    const said = people.beto.log.at(-1).roll;
    ok(/^Agilidade · Lira$/.test(said.label) && said.formula === '1d20+1d6+2' && said.outcome.text, JSON.stringify(said));
    ok((await roll('ana', { kind: 'aposta', what: 'int', shadow: true })).ok);
    await wait(120);
    eq([people.beto.log.at(-1).roll.dice[0].f, at('ana', lira).sd.shadow], [12, false], 'o Dado das Sombras foi gasto');
    ok((await roll('ana', { shadow: true })).error);
    await go('ana', { op: 'desafio', id: lira, eyes: 1, echo: true });
    eq([at('ana', lira).sd.shadow, people.beto.settings.eyes], [true, 2]);
    ok(/Olhos de Teracek: 1 → 2/.test(people.beto.log.at(-1).text));
    ok((await roll('mestra', { id: worm, kind: 'dano', what: 'ameaca', secret: true })).ok);
    await wait(120);
    eq([people.mestra.log.at(-1).roll.total, people.ana.log.at(-1).roll], [7, null]);
    ok((await op('ana', { op: 'eyes', value: 0 })).error);
    ok((await op('ana', { op: 'hit', id: worm, amount: 1 })).error);
    ok((await op('ana', { op: 'sd', id: lira, sd: { ...sheet, dice: { ...sheet.dice, for: 7 } } })).error, 'd7 não existe');
    await go('ana', { op: 'sd', id: lira, sd: { ...sheet, dice: { ...sheet.dice, for: 10 }, breath: 99 } });
    eq([at('ana', lira).sd.maxBreath, at('ana', lira).sd.breath], [10, 10]);
    await go('mestra', { op: 'sides', side: 'jogadores' });
    ok((await op('ana', { op: 'acted', id: caio, done: true })).error);
    await go('ana', { op: 'acted', id: lira, done: true });
    eq([people.beto.state.sides.side, people.beto.state.sides.acted], ['mestre', [lira]]);
    ok((await op('beto', { op: 'acted', id: caio, done: true })).error, 'não é a vez dos jogadores');
    await go('mestra', { op: 'hit', id: worm, amount: 99 });
    eq(people.beto.state.sides.side, 'jogadores', 'a ameaça caiu e a vez passou');
    await go('mestra', { op: 'recover', rest: true });
    eq(at('ana', lira).sd.sp, 1);
    await go('mestra', { op: 'end' });
    eq(people.ana.state.sides, null);
    await wait(4000);
  }

  // Expulso no meio da sessão: para de receber
  eq((await http('mestra', 'DELETE', `/servers/${sid}/members/${acc.beto.id}`)).status < 300, true);
  people.beto.state = null;
  await wait(200);
  ok((await op('mestra', { op: 'hide', id: worm, hidden: false })).ok);
  await wait(200);
  eq(people.beto.state, null);
  ok(people.ana.state.tokens.some((x) => x.id === worm && !x.hidden), 'revelada');
  ok((await op('beto', { op: 'next' })).error);

  eq((await http('mestra', 'DELETE', `/servers/${sid}`)).status, 204);
  sid = null;
  await wait(100);
  eq(relive.ended, true, 'o overlay fecha com a mesa');
  eq((await fetch(base + face)).status, 404, 'as fotos saem com o servidor');
  eq((await fetch(base + paper)).status, 404, 'e as imagens das notas também');
  console.log(`ok: ${checks} conferências`);
} finally {
  if (sid && !process.env.MESA_KEEP) await http('mestra', 'DELETE', `/servers/${sid}`);
  for (const p of Object.values(people)) p.socket.disconnect();
}
