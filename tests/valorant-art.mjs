import test from 'node:test';
import assert from 'node:assert/strict';
import { agentArt, agentIcon, agentPortrait, agentTheme, artKey, buildValIndex, mapBanner, mapId, valRank } from '../web/src/valorantArt.ts';

const index = buildValIndex(
  {
    data: [
      { uuid: 'jett-id', displayName: 'Jett', backgroundGradientColors: ['25607aff', '0f1923ff', '0f1923ff', '25607aff'] },
      { uuid: 'kayo-id', displayName: 'KAY/O', backgroundGradientColors: null },
      { uuid: 'novo-id', displayName: 'Agente Novo', backgroundGradientColors: ['0f1923ff', '2a1a0aff', 'ffb347ff', '0f1923ff'] },
    ],
  },
  {
    data: [
      { uuid: 'ascent-id', displayName: 'Ascent' },
      { uuid: 'range-1', displayName: 'The Range' },
      { uuid: 'range-2', displayName: 'The Range' },
    ],
  },
);

test('artKey ignora acento, maiúsculas e pontuação', () => {
  assert.equal(artKey('KAY/O'), 'kayo');
  assert.equal(artKey('Campo de treino'), 'campodetreino');
  assert.equal(artKey('Ascensão'), 'ascensao');
});

test('agente pelo nome que o jogo mostra, com as cores do fundo', () => {
  assert.deepEqual(agentArt(index, 'Jett'), { id: 'jett-id', colors: ['#25607a', '#0f1923', '#0f1923', '#25607a'] });
  assert.deepEqual(agentArt(index, 'kay/o'), { id: 'kayo-id', colors: [] });
  assert.equal(agentArt(index, ''), null);
  assert.equal(agentArt(index, 'Agente Inventado'), null);
  assert.equal(agentArt(null, 'Jett'), null);
});

test('mapa pelo nome, com o campo de treino em português', () => {
  assert.equal(mapId(index, 'Ascent'), 'ascent-id');
  assert.equal(mapId(index, 'Campo de treino'), 'range-1');
  assert.equal(mapId(index, 'Mapa Novo'), null);
  assert.equal(mapId(null, 'Ascent'), null);
});

test('endereços das imagens', () => {
  assert.equal(agentIcon('x'), 'https://media.valorant-api.com/agents/x/killfeedportrait.png');
  assert.equal(agentPortrait('x'), 'https://media.valorant-api.com/agents/x/fullportrait.png');
  assert.equal(mapBanner('m'), 'https://media.valorant-api.com/maps/m/listviewicon.png');
});

test('valRank: nome do app desktop vira o número do elo do jogo', () => {
  assert.deepEqual(
    [valRank('Ferro 1')?.tier, valRank('Ouro 2')?.tier, valRank('Ascendente 3')?.tier, valRank('Imortal 1')?.tier, valRank('Radiante')?.tier],
    [3, 13, 23, 24, 27],
  );
  const gold = valRank('Ouro 2');
  assert.equal(gold?.name, 'Ouro');
  assert.equal(gold?.division, 2);
  assert.match(gold?.icon ?? '', /\/competitivetiers\/[0-9a-f-]+\/13\/smallicon\.png$/);
  assert.equal(valRank('Radiante')?.division, null);
  assert.equal(valRank('')?.tier, undefined);
  assert.equal(valRank('Sem ranque'), null);
});

test('cores do cartão: as da ultimate do agente, a do fundo para agente novo e o vermelho sem agente', () => {
  assert.deepEqual(agentTheme(index, 'Phoenix'), { accent: '#ff8a2a', glow: '#ffcf4a', ink: '#0f1923' });
  assert.equal(agentTheme(null, 'KAY/O').accent, '#39c6ff');
  // Cor clara: texto escuro em cima; cor escura: texto branco.
  assert.equal(agentTheme(index, 'Killjoy').ink, '#0f1923');
  assert.equal(agentTheme(index, 'Omen').ink, '#ffffff');
  // Agente que a tabela não conhece: a cor mais viva do fundo dele no jogo.
  assert.equal(agentTheme(index, 'Agente Novo').accent, '#ffb347');
  assert.deepEqual(agentTheme(index, ''), { accent: '#ff4655', glow: '#ff8a7a', ink: '#ffffff' });
  assert.equal(agentTheme(null, 'Agente Inventado').accent, '#ff4655');
});
