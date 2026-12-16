// Run: npm run build -w bots/groove && node --test tests/groove-app.mjs
// B3: o Groove no modo "app" (cada pessoa toca no próprio player do YouTube). O player do bot não
// baixa nada: segue um relógio, e a música acaba por ele. Aqui ele roda de verdade (o código
// compilado em bots/groove/dist), com relógio falso e chamada, chat e YouTube de mentira.
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { Player } from '../bots/groove/dist/player.js';

const SERVER = 's1';
const CHANNEL = 'c1';

/** Uma música da fila. */
const track = (id, duration, extra = {}) => ({
  key: `yt:${id}`,
  videoId: id,
  url: `https://www.youtube.com/watch?v=${id}`,
  title: `Música ${id}`,
  duration,
  uploader: 'Artista',
  live: false,
  requester: { id: 'u1', name: 'Ana' },
  ...extra,
});

/** Um player no modo app, já "na chamada", com o que precisa de mentira. */
function setup({ members = ['u1', 'u2'], blocked = [], mix = [], alternative = null } = {}) {
  const said = [];
  const state = { members: [...members] };
  const calls = { stream: 0, alternative: 0 };
  const client = {
    me: { id: 'bot' },
    voiceMembers: () => [{ userId: 'bot', deafened: false }, ...state.members.map((userId) => ({ userId, deafened: false }))],
    member: (_s, id) => ({ bot: id === 'bot' }),
    channel: () => ({ name: 'Geral' }),
    send: async (_c, content) => {
      said.push(content);
      return null;
    },
  };
  const sources = {
    embeddable: async (id) => !blocked.includes(id),
    alternative: async (_title, exclude) => {
      calls.alternative++;
      return alternative && !exclude.has(alternative.videoId) ? alternative : null;
    },
    mix: async () => mix,
    stream: async () => {
      calls.stream++;
      throw new Error('o modo app não baixa áudio');
    },
  };
  const settings = { get: () => ({ autoplay: true }), set: () => {} };
  let changes = 0;
  const player = new Player(
    { client, sources, settings, ffmpeg: 'ffmpeg', audio: 'app', onDestroy: () => {}, onChange: () => changes++ },
    SERVER,
    'texto',
  );
  // Sem LiveKit: a "chamada" é só o canal e uma fila de áudio que não faz nada.
  player.voice = { channelId: CHANNEL, source: { clearQueue() {} }, close: async () => {} };
  return { player, said, state, calls, changes: () => changes };
}

/** Deixa as promessas pendentes andarem (oEmbed, autoplay...). */
const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
};

test('modo app: a música anda pelo relógio e acaba sozinha, sem baixar nada', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const { player, said, calls } = setup();
  player.enqueue([track('aaaaaaaaaaa', 100), track('bbbbbbbbbbb', 50)]);
  await flush();
  assert.equal(player.queue.current.key, 'yt:aaaaaaaaaaa');
  assert.equal(player.flowing, true, 'no modo app toca na hora (não espera áudio)');
  t.mock.timers.tick(30_000);
  assert.equal(Math.round(player.position()), 30);
  t.mock.timers.tick(70_000 + 1_500);
  await flush();
  assert.equal(player.queue.current.key, 'yt:bbbbbbbbbbb', 'acabou pelo relógio: foi para a próxima');
  assert.ok(Math.abs(player.position()) < 0.01);
  assert.ok(said.some((m) => m.includes('Música bbbbbbbbbbb')), 'anunciou a próxima');
  assert.equal(calls.stream, 0, 'nunca pediu o áudio ao YouTube');
  await player.destroy();
});

test('modo app: pausar segura o relógio e o fim; continuar segue de onde parou', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 2_000_000 });
  const { player } = setup();
  player.enqueue([track('aaaaaaaaaaa', 60), track('bbbbbbbbbbb', 60)]);
  t.mock.timers.tick(20_000);
  assert.equal(player.pause(), true);
  t.mock.timers.tick(120_000);
  await flush();
  assert.equal(player.queue.current.key, 'yt:aaaaaaaaaaa', 'pausado não acaba');
  assert.equal(Math.round(player.position()), 20);
  assert.equal(player.flowing, false);
  player.resume();
  t.mock.timers.tick(10_000);
  assert.equal(Math.round(player.position()), 30);
  assert.equal(player.seek(55), true);
  t.mock.timers.tick(5_000 + 1_500);
  await flush();
  assert.equal(player.queue.current.key, 'yt:bbbbbbbbbbb', 'depois de ir para 0:55, acaba 5 s depois');
  await player.destroy();
});

test('modo app: sem duração (link colado), o player de quem ouve conta e avisa o fim', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 3_000_000 });
  const { player } = setup();
  player.enqueue([track('aaaaaaaaaaa', null), track('bbbbbbbbbbb', 40), track('ccccccccccc', null)]);
  t.mock.timers.tick(600_000);
  await flush();
  assert.equal(player.queue.current.key, 'yt:aaaaaaaaaaa', 'sem duração, o relógio não acaba a música');
  player.learnDuration('yt:outra', 30);
  assert.equal(player.queue.current.duration, null, 'aviso de outra música não vale');
  player.learnDuration('yt:aaaaaaaaaaa', 612.4);
  assert.equal(player.queue.current.duration, 612);
  t.mock.timers.tick(12_000 + 1_500);
  await flush();
  assert.equal(player.queue.current.key, 'yt:bbbbbbbbbbb', 'com a duração contada, acaba pelo relógio');
  player.trackEnded('yt:bbbbbbbbbbb');
  await flush();
  assert.equal(player.queue.current.key, 'yt:bbbbbbbbbbb', 'um player que acabou cedo demais não pula a música');
  t.mock.timers.tick(40_000 + 1_500);
  await flush();
  assert.equal(player.queue.current.key, 'yt:ccccccccccc');
  player.trackEnded('yt:ccccccccccc');
  await flush();
  assert.equal(player.queue.current, null, 'sem duração, o aviso de fim do player vale');
  await player.destroy();
});

test('modo app: música que não toca fora do YouTube vira outra versão, de quem pediu', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 4_000_000 });
  const alternative = { ...track('ddddddddddd', 200), requester: undefined };
  const { player, said } = setup({ blocked: ['aaaaaaaaaaa'], alternative });
  player.enqueue([track('aaaaaaaaaaa', 180, { requester: { id: 'u2', name: 'Bia' } })]);
  await flush();
  assert.equal(player.queue.current.key, 'yt:ddddddddddd', 'o oEmbed disse que não toca: trocou antes de alguém tentar');
  assert.equal(player.queue.current.requester.name, 'Bia', 'continua sendo a música de quem pediu');
  assert.ok(said.some((m) => m.includes('outra versão')));
  // Um player também pode avisar (vídeo removido depois): sem outra versão, pula.
  player.trackBroken('yt:ddddddddddd');
  await flush();
  assert.equal(player.queue.current, null);
  assert.ok(said.some((m) => m.startsWith('❌ Pulei')));
  await player.destroy();
});

test('modo app: só quem aceitou ouvir conta (votação e fone), e sai quem saiu da chamada', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 5_000_000 });
  const { player, state, changes } = setup({ members: ['u1', 'u2', 'u3'] });
  assert.deepEqual(player.listeners(), [], 'ninguém aceitou ainda');
  const before = changes();
  assert.equal(player.listen('u1', true), true);
  player.listen('u3', true);
  assert.ok(changes() > before, 'o painel fica sabendo');
  assert.deepEqual(player.listeners().sort(), ['u1', 'u3']);
  assert.deepEqual(player.audienceHere().sort(), ['u1', 'u3']);
  player.listen('u3', false);
  assert.deepEqual(player.listeners(), ['u1']);
  player.listen('u2', true);
  state.members = ['u1', 'u3'];
  player.checkAlone();
  assert.deepEqual(player.listeners(), ['u1'], 'quem saiu da chamada para de ouvir');
  assert.equal(player.audience.has('u2'), false);
  await player.destroy();
});

test('modo app: o autoplay continua no mesmo estilo, pulando o que não toca fora do YouTube', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 6_000_000 });
  const mix = [
    { ...track('eeeeeeeeeee', 200), title: 'Banda X - Bloqueada' },
    { ...track('fffffffffff', 210), title: 'Banda Y - Liberada' },
  ];
  const { player, calls } = setup({ blocked: ['eeeeeeeeeee'], mix });
  // Sorteio do autoplay sempre no primeiro da lista.
  mock.method(Math, 'random', () => 0);
  player.enqueue([track('aaaaaaaaaaa', 60)]);
  await flush();
  assert.equal(player.autoNext?.key, 'yt:fffffffffff', 'a bloqueada não foi escolhida');
  t.mock.timers.tick(60_000 + 1_500);
  await flush();
  assert.equal(player.queue.current?.key, 'yt:fffffffffff');
  assert.equal(player.queue.current.auto, true);
  assert.equal(calls.stream, 0);
  mock.restoreAll();
  await player.destroy();
});
