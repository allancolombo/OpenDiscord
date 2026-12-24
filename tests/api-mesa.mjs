// Mesa de RPG com várias pessoas ao mesmo tempo: criação, o que cada uma vê, quem move o quê, dados
// secretos e imagens. Só contra um app e um banco de teste. MESA_ACCOUNTS aponta para um JSON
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
  const p = (people[who] = { socket, state: null, gm: null, log: [], drags: [], pings: [] });
  socket.on('table:state', (e) => Object.assign(p, { state: e.state, gm: e.gm }));
  socket.on('table:log', (e) => p.log.push(e.entry));
  socket.on('table:drag', (e) => p.drags.push(e));
  socket.on('table:ping', (e) => p.pings.push(e));
  await new Promise((res, rej) => (socket.once('connect', res), socket.once('connect_error', rej)));
  return p;
}
const ask = (who, event, payload) => people[who].socket.timeout(8000).emitWithAck(event, payload);
const blank = { name: 'X', info: '', art: 'mago', color: '#ffffff', size: 1, ownerId: null, hp: 10, maxHp: 10, bonus: 0, hidden: false };

let sid;
try {
  eq((await http('ana', 'POST', '/servers', { name: 'Não pode', kind: 'table' })).status, 403, 'só a administração cria');
  const made = await http('mestra', 'POST', '/servers', { name: 'Mesa de teste', kind: 'table', preset: 'ruinas' });
  eq([made.status, made.body.kind], [201, 'table']);
  sid = made.body.id;
  const inviteCode = (await http('mestra', 'GET', `/servers/${sid}/invite`)).body.code;
  for (const who of ['ana', 'beto']) ok((await http(who, 'POST', '/servers/join', { inviteCode })).status < 300, `${who} entrou`);
  for (const who of ['mestra', 'ana', 'beto', 'fora']) await connect(who);
  const op = (who, change) => ask(who, 'table:op', { serverId: sid, change });

  ok((await op('mestra', { op: 'next' })).error, 'sem abrir a mesa nada funciona');
  for (const who of ['mestra', 'ana', 'beto']) {
    const r = await ask(who, 'table:enter', { serverId: sid });
    eq(r.gm, who === 'mestra', `${who} é mestre?`);
    Object.assign(people[who], { state: r.state, gm: r.gm });
  }
  ok((await ask('fora', 'table:enter', { serverId: sid })).error, 'quem não é membro não entra');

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
  eq((await http('ana', 'PUT', `/servers/${sid}/table/map?w=20&h=10`, png(), true)).status, 403);
  eq((await http('fora', 'PUT', `/servers/${sid}/table/map?w=20&h=10`, png(), true)).status, 404);
  eq((await http('mestra', 'PUT', `/servers/${sid}/table/map?w=20&h=10`, Buffer.from('nada'), true)).status, 400);
  eq((await http('mestra', 'PUT', `/servers/${sid}/table/map?w=9999&h=10`, png(), true)).status, 400);
  eq((await http('mestra', 'PUT', `/servers/${sid}/table/map?w=20&h=10`, png(), true)).status, 204);
  eq((await http('mestra', 'PUT', `/servers/${sid}/table/tokens/${hero}/image`, png(), true)).status, 204);
  await wait(200);
  const { map, tokens } = people.ana.state;
  eq([map.w, map.h], [20, 10]);
  eq((await fetch(base + map.imageUrl)).status, 200);
  const old = map.imageUrl;
  ok((await op('mestra', { op: 'preset', preset: 'pergaminho' })).ok);
  eq((await fetch(base + old)).status, 404, 'o mapa trocado sai do banco');
  const face = tokens[0].imageUrl;

  // Expulso no meio da sessão: para de receber
  eq((await http('mestra', 'DELETE', `/servers/${sid}/members/${acc.beto.id}`)).status < 300, true);
  people.beto.state = null;
  await wait(200);
  ok((await op('mestra', { op: 'hide', id: trap, hidden: false })).ok);
  await wait(200);
  eq(people.beto.state, null);
  eq(people.ana.state.tokens.length, 3, 'revelada');
  ok((await op('beto', { op: 'next' })).error);

  eq((await http('mestra', 'DELETE', `/servers/${sid}`)).status, 204);
  sid = null;
  eq((await fetch(base + face)).status, 404, 'as fotos saem com o servidor');
  console.log(`ok: ${checks} conferências`);
} finally {
  if (sid && !process.env.MESA_KEEP) await http('mestra', 'DELETE', `/servers/${sid}`);
  for (const p of Object.values(people)) p.socket.disconnect();
}
