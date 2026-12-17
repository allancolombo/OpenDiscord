// Visual Hextech do LoL: nome do campeão → id do Data Dragon (retratos e splash) e cores do elo
// (web/src/lolArt.ts). Sem rede.
// node --import tsx --test tests/lol-hextech.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildChampIndex, champIcon, champId, champKey, champSplash, rankTier, shortMode } from '../web/src/lolArt.ts';

// Trechos das listas champion.json do Data Dragon (pt_BR e en_US).
const ptBR = { data: { Bard: { id: 'Bard', name: 'Bardo' }, Nunu: { id: 'Nunu', name: 'Nunu e Willump' }, MonkeyKing: { id: 'MonkeyKing', name: 'Wukong' }, Kaisa: { id: 'Kaisa', name: "Kai'Sa" }, LeeSin: { id: 'LeeSin', name: 'Lee Sin' } } };
const enUS = { data: { Bard: { id: 'Bard', name: 'Bard' }, Nunu: { id: 'Nunu', name: 'Nunu & Willump' }, Renata: { id: 'Renata', name: 'Renata Glasc' } } };
const index = buildChampIndex('16.24.1', [ptBR, enUS]);

test('chave do nome ignora acento, espaço e apóstrofo', () => {
  assert.equal(champKey("Kai'Sa"), 'kaisa');
  assert.equal(champKey('Nunu e Willump'), 'nunuewillump');
  assert.equal(champKey('Grão-Mestre'), 'graomestre');
});

test('nome do campeão em português ou inglês vira o id do Data Dragon', () => {
  assert.equal(champId(index, 'Bardo'), 'Bard');
  assert.equal(champId(index, 'Bard'), 'Bard');
  assert.equal(champId(index, 'Nunu e Willump'), 'Nunu');
  assert.equal(champId(index, 'Nunu & Willump'), 'Nunu');
  assert.equal(champId(index, 'Wukong'), 'MonkeyKing');
  assert.equal(champId(index, "Kai'Sa"), 'Kaisa');
  assert.equal(champId(index, 'Lee Sin'), 'LeeSin');
  assert.equal(champId(index, 'Renata Glasc'), 'Renata');
});

test('sem índice, sem nome ou campeão desconhecido: sem imagem', () => {
  assert.equal(champId(null, 'Jinx'), null);
  assert.equal(champId(index, ''), null);
  assert.equal(champId(index, 'Campeão Novo'), null);
});

test('endereços das imagens', () => {
  assert.equal(champIcon(index, 'LeeSin'), 'https://ddragon.leagueoflegends.com/cdn/16.24.1/img/champion/LeeSin.png');
  assert.equal(champSplash('LeeSin'), 'https://ddragon.leagueoflegends.com/cdn/img/champion/centered/LeeSin_0.jpg');
});

test('elo: tier, divisão, PdL e cor', () => {
  assert.deepEqual(rankTier('Ouro II · 47 PdL'), { key: 'gold', color: '#e0b45a', name: 'Ouro', division: 'II', lp: '47 PdL' });
  assert.deepEqual(rankTier('Platina IV'), { key: 'platinum', color: '#4cc3b0', name: 'Platina', division: 'IV', lp: '' });
  assert.equal(rankTier('Grão-Mestre · 120 PdL')?.key, 'grandmaster');
  assert.equal(rankTier('Grão-Mestre · 120 PdL')?.division, '');
  assert.equal(rankTier('Desafiante · 900 PdL')?.key, 'challenger');
  assert.equal(rankTier('Ferro I')?.key, 'iron');
  assert.equal(rankTier(''), null);
  assert.equal(rankTier('Sem classificação'), null);
});

test('modo curto no medalhão do relógio', () => {
  assert.equal(shortMode('Ranqueada Solo/Duo'), 'Solo/Duo');
  assert.equal(shortMode('Ranqueada Flex'), 'Flex');
  assert.equal(shortMode('ARAM'), 'ARAM');
});
