// Placar do Deadlock: montagem dos dados da API da comunidade (web/src/deadlock.ts) e a limpeza no
// servidor antes de repassar (server/src/deadlockDetail.ts). Sem rede.
// node --import tsx --test tests/deadlock.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildDeadlockInfo, deadlockDetail, matchWon, modeName, rankOf, shortSouls } from '../web/src/deadlock.ts';
import { cleanDeadlock, deadlockImage } from '../server/src/deadlockDetail.ts';

const ME = 1001;
const heroes = new Map([
  [1, { id: 1, name: 'Infernus', card: 'https://assets-bucket.deadlock-api.com/h/inferno_card.webp', icon: 'https://assets-bucket.deadlock-api.com/h/inferno_sm.webp' }],
  [13, { id: 13, name: 'Haze', card: 'https://assets-bucket.deadlock-api.com/h/haze_card.webp', icon: 'https://assets-bucket.deadlock-api.com/h/haze_sm.webp' }],
]);
const ranks = new Map([
  [10, { tier: 10, name: 'Ascendente', color: '#C39751', images: { small_subrank6_webp: 'https://api.deadlock-api.com/v1/assets/ranks/10/6/image?format=webp' } }],
]);
const DAY = Date.UTC(2026, 11, 16, 3, 0, 0); // meia-noite em Brasília
const h = (hours) => Math.floor((DAY + hours * 3_600_000) / 1000);
const match = (o) => ({
  match_id: 1, hero_id: 13, start_time: h(1), game_mode: 1, match_mode: 4, player_team: 0,
  player_kills: 11, player_deaths: 4, player_assists: 22, net_worth: 50_815, last_hits: 233, match_duration_s: 2256,
  match_result: 0, player_match_outcome: 1, ranked_delta: 120, ...o,
});
const base = { account: ME, dayStart: DAY, heroes, ranks, rank: null, history: [], live: null, names: new Map(), playerRanks: new Map() };

test('hoje conta só as partidas do dia; a última é a mais recente', () => {
  const history = [
    match({ match_id: 1, start_time: h(1), player_match_outcome: 1 }),
    match({ match_id: 3, start_time: h(5), hero_id: 1, player_match_outcome: 2, match_result: 1, ranked_delta: -350 }),
    match({ match_id: 2, start_time: h(3), player_match_outcome: 1 }),
    match({ match_id: 0, start_time: h(-2), player_match_outcome: 1 }), // ontem
  ];
  const d = buildDeadlockInfo({ ...base, history });
  assert.equal(d.wins, 2);
  assert.equal(d.losses, 1);
  assert.equal(d.last.hero, 'Infernus');
  assert.equal(d.last.won, false);
  assert.equal(d.last.rankDelta, -350);
  assert.equal(d.last.endedAt, (h(5) + 2256) * 1000);
  assert.equal(d.last.mode, 'Ranqueada');
  assert.equal(d.hero, 'Infernus');
  assert.equal(d.heroImg, heroes.get(1).card);
  assert.equal(d.live, null);
});

test('resultado: pelo da pessoa ou pelo time vencedor', () => {
  assert.equal(matchWon(match({ player_match_outcome: 1, match_result: 1 })), true);
  assert.equal(matchWon(match({ player_match_outcome: 2, match_result: 0 })), false);
  assert.equal(matchWon(match({ player_match_outcome: 5, match_result: 0, player_team: 0 })), true);
  assert.equal(matchWon(match({ player_match_outcome: 0, match_result: 0, player_team: 1 })), false);
  assert.equal(matchWon(match({ player_match_outcome: null, match_result: null })), null);
});

test('modos e elo', () => {
  assert.equal(modeName(4, 1), 'Ranqueada');
  assert.equal(modeName(1, 1), 'Normal');
  assert.equal(modeName(1, 4), 'Briga de Rua');
  assert.equal(modeName(99, 1), '');
  assert.deepEqual(rankOf({ badge: 106, rank: 10, subrank: 6 }, ranks), { name: 'Ascendente 6', color: '#C39751', img: ranks.get(10).images.small_subrank6_webp });
  assert.equal(rankOf({ badge: 0, rank: 0, subrank: 0 }, ranks), null);
  assert.equal(rankOf(null, ranks), null);
});

test('ao vivo: almas do meu time e do outro, aliados primeiro, eu no topo', () => {
  const live = {
    match_id: 77, start_time: h(6), match_mode_parsed: 'Ranked', game_mode_parsed: 'KECitadelGameModeNormal',
    net_worth_team_0: 22_400, net_worth_team_1: 21_900,
    players: [
      { account_id: 5, team: 0, hero_id: 1 },
      { account_id: 6, team: 1, hero_id: 1 },
      { account_id: ME, team: 1, hero_id: 13 },
      { account_id: 7, team: 2, hero_id: 1 }, // espectador
    ],
  };
  const d = buildDeadlockInfo({
    ...base,
    history: [match({ hero_id: 1 })],
    live,
    names: new Map([[ME, 'eu'], [5, 'Bia'], [6, 'Caio']]),
    playerRanks: new Map([[6, { badge: 106, rank: 10, subrank: 6 }]]),
  });
  assert.equal(d.live.allySouls, 21_900);
  assert.equal(d.live.enemySouls, 22_400);
  assert.equal(d.live.mode, 'Ranqueada');
  assert.equal(d.live.startedAt, h(6) * 1000);
  assert.deepEqual(
    d.live.players.map((p) => [p.name, p.hero, p.ally, p.me, p.rank]),
    [['eu', 'Haze', true, true, ''], ['Caio', 'Infernus', true, false, 'Ascendente 6'], ['Bia', 'Infernus', false, false, '']],
  );
  // O retrato é o do herói ao vivo, não o da última partida.
  assert.equal(d.hero, 'Haze');
  assert.equal(deadlockDetail(d), 'Ranqueada · 21,9k–22,4k almas');
});

test('partida ao vivo de outra pessoa não conta', () => {
  const live = { match_id: 9, start_time: h(6), players: [{ account_id: 5, team: 0, hero_id: 1 }] };
  assert.equal(buildDeadlockInfo({ ...base, live }).live, null);
});

test('texto curto e almas', () => {
  const d = buildDeadlockInfo({ ...base, rank: { badge: 106, rank: 10, subrank: 6 }, history: [match({})] });
  assert.equal(deadlockDetail(d), 'Ascendente 6 · Hoje 1V–0D');
  assert.equal(deadlockDetail(buildDeadlockInfo(base)), '');
  assert.equal(shortSouls(950), '950');
  assert.equal(shortSouls(22_400), '22,4k');
  assert.equal(shortSouls(150_400), '150k');
});

test('servidor: imagens só do deadlock-api.com', () => {
  assert.equal(deadlockImage('https://assets-bucket.deadlock-api.com/a/b.webp'), 'https://assets-bucket.deadlock-api.com/a/b.webp');
  assert.equal(deadlockImage('https://api.deadlock-api.com/v1/assets/ranks/6/3/image?format=webp'), 'https://api.deadlock-api.com/v1/assets/ranks/6/3/image?format=webp');
  assert.equal(deadlockImage('http://assets-bucket.deadlock-api.com/a.webp'), '');
  assert.equal(deadlockImage('https://deadlock-api.com.evil.example/a.webp'), '');
  assert.equal(deadlockImage('https://evildeadlock-api.com/a.webp'), '');
  assert.equal(deadlockImage('https://user:pw@assets-bucket.deadlock-api.com/a.webp'), '');
  assert.equal(deadlockImage('javascript:alert(1)'), '');
  assert.equal(deadlockImage(42), '');
});

test('servidor: limpa textos, números e a lista de jogadores', () => {
  const d = buildDeadlockInfo({ ...base, rank: { badge: 106, rank: 10, subrank: 6 }, history: [match({})] });
  // O que o app manda de verdade passa igual.
  assert.deepEqual(cleanDeadlock(JSON.parse(JSON.stringify(d))), d);
  const dirty = cleanDeadlock({
    rank: { name: 'x'.repeat(99), color: 'red;background:url(x)', img: 'https://evil.example/a.png' },
    wins: -5, losses: 1e9, hero: 42, heroImg: 'https://evil.example/h.png',
    last: { won: 'sim', kills: 1.6, souls: Infinity },
    live: { players: Array.from({ length: 20 }, () => ({ name: 'n', heroIcon: 'https://evil.example/i.png', ally: 'true' })) },
  });
  assert.equal(dirty.rank.name.length, 30);
  assert.equal(dirty.rank.color, '#7c7c7c');
  assert.equal(dirty.rank.img, '');
  assert.equal(dirty.wins, 0);
  assert.equal(dirty.losses, 999);
  assert.equal(dirty.hero, '');
  assert.equal(dirty.heroImg, '');
  assert.equal(dirty.last.won, null);
  assert.equal(dirty.last.kills, 2);
  assert.equal(dirty.last.souls, 0);
  assert.equal(dirty.live.players.length, 12);
  assert.equal(dirty.live.players[0].heroIcon, '');
  assert.equal(dirty.live.players[0].ally, false);
  assert.equal(cleanDeadlock(null), null);
  assert.equal(cleanDeadlock('x'), null);
});
