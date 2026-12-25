// "Chamar pro time" (vagas, entrar, sair, encerrar) e a busca da caixinha de novidades.
// node --import tsx --test tests/team-call.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyTeamAction, isFull, isOver, readTeamCall, TEAM_CALL_MS, teamCallText } from '../server/src/teamCall.ts';
import { searchReleases } from '../web/src/releaseSearch.ts';
import { RELEASES } from '../web/src/changelog.ts';

const NOW = 1_000_000;
const call = (over = {}) => ({
  game: { key: 'exe:cs2.exe', name: 'Counter-Strike 2', icon: null, color: null, appid: null },
  slots: 2,
  voiceChannelId: null,
  called: ['beto', 'caio'],
  joined: [],
  closed: false,
  at: NOW,
  ...over,
});
const act = (c, action, who) => applyTeamAction(c, action, who, 'ana', NOW + 1000);

test('entrar ocupa a vaga, e a última fecha o time', () => {
  const one = act(call(), 'join', 'beto');
  assert.deepEqual(one.joined, ['beto']);
  assert.equal(isFull(one), false);
  // Quem não foi chamado também pode entrar.
  const two = act(one, 'join', 'duda');
  assert.equal(isFull(two), true);
  assert.match(act(two, 'join', 'caio').error, /completo/);
});

test('entrar duas vezes não muda nada, e sair devolve a vaga', () => {
  const full = call({ joined: ['beto', 'caio'] });
  assert.equal(act(full, 'join', 'beto'), null);
  const less = act(full, 'leave', 'beto');
  assert.deepEqual(less.joined, ['caio']);
  assert.equal(act(less, 'leave', 'beto'), null);
  assert.deepEqual(act(less, 'join', 'duda').joined, ['caio', 'duda']);
});

test('quem chamou já está no time', () => assert.match(act(call(), 'join', 'ana').error, /foi você/));

test('sem limite nunca fica completo', () => {
  assert.equal(isFull(call({ slots: null, joined: Array.from({ length: 40 }, (_, i) => `u${i}`) })), false);
});

test('encerrada ou velha: ninguém entra nem sai', () => {
  const closed = act(call({ joined: ['beto'] }), 'close', 'ana');
  assert.equal(closed.closed, true);
  for (const a of ['join', 'leave', 'close']) assert.match(act(closed, a, 'beto').error, /terminou/);
  assert.equal(isOver(call(), NOW + TEAM_CALL_MS), false);
  assert.equal(isOver(call(), NOW + TEAM_CALL_MS + 1), true);
});

test('conteúdo que não é uma chamada não quebra', () => {
  for (const s of ['', 'oi', '{}', 'null', '[]', '{"game":{"name":"x"}}']) assert.equal(readTeamCall(s), null);
  assert.deepEqual(readTeamCall(JSON.stringify(call())), call());
  assert.equal(teamCallText(JSON.stringify(call())), '🎮 Chamou pro time de Counter-Strike 2');
});

test('a busca ignora acento e caixa, e acha palavras separadas', () => {
  const list = [
    { id: 'a', date: '2026-01-02', title: 'Tema de Natal', items: [{ emoji: '🎄', title: 'Neve', text: 'Cai na tela.' }, { emoji: '🎁', title: 'Presente', text: 'Para todos.' }] },
    { id: 'b', date: '2026-01-01', title: 'Correções', items: [{ emoji: '🐛', title: 'Áudio da live', text: 'O som não some mais.' }, { emoji: '🐛', title: 'Menu', text: 'Abre no lugar.' }] },
    { id: 'c', date: '2026-01-01', title: 'CONCORD?', items: [] },
  ];
  assert.equal(searchReleases(list, '  ').length, 3);
  // Nome da versão: vem inteira. Item: só o que bate.
  assert.equal(searchReleases(list, 'natal')[0].items.length, 2);
  assert.deepEqual(searchReleases(list, 'AUDIO some').map((r) => [r.id, r.items.length]), [['b', 1]]);
  assert.deepEqual(searchReleases(list, 'concord').map((r) => r.id), ['c']);
  assert.equal(searchReleases(list, 'xadrez').length, 0);
});

test('as versões têm id único e vêm da mais nova para a mais antiga', () => {
  assert.equal(new Set(RELEASES.map((r) => r.id)).size, RELEASES.length);
  for (let i = 1; i < RELEASES.length; i++) assert.ok(RELEASES[i - 1].date >= RELEASES[i].date, RELEASES[i].id);
  for (const r of RELEASES) assert.equal(new Set(r.items.map((x) => x.title)).size, r.items.length, r.id);
});
