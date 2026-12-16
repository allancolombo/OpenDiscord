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

/**
 * Um player no modo app, já "na chamada", com o que precisa de mentira. `crossfade`: transição no
 * fim de cada música (os primeiros testes são sem ela, para contar o fim exato de cada música).
 */
function setup({ members = ['u1', 'u2'], blocked = [], mix = [], alternative = null, crossfade = 0 } = {}) {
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
    alternative: async (title, exclude) => {
      calls.alternative++;
      if (typeof alternative === 'function') return alternative(title, exclude);
      return alternative && !exclude.has(alternative.videoId) ? alternative : null;
    },
    mix: async () => mix,
    stream: async () => {
      calls.stream++;
      throw new Error('o modo app não baixa áudio');
    },
  };
  const conf = { autoplay: true, crossfade };
  const settings = { get: () => conf, set: (_s, patch) => Object.assign(conf, patch) };
  let changes = 0;
  const player = new Player(
    { client, sources, settings, ffmpeg: 'ffmpeg', audio: 'app', onDestroy: () => {}, onChange: () => changes++ },
    SERVER,
    'texto',
  );
  // Sem LiveKit: a "chamada" é só o canal e uma fila de áudio que não faz nada.
  player.voice = { channelId: CHANNEL, source: { clearQueue() {} }, close: async () => {} };
  return { player, said, state, calls, conf, changes: () => changes };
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

// --- Transição (crossfade) --------------------------------------------------------------------

test('transição: a próxima começa antes do fim, e o estado diz de qual música ela veio', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 7_000_000 });
  const { player, said } = setup({ crossfade: 6 });
  player.enqueue([track('aaaaaaaaaaa', 100), track('bbbbbbbbbbb', 50)]);
  await flush();
  assert.equal(player.fade, null, 'a primeira música não entra por cima de nada');
  t.mock.timers.tick(93_900);
  await flush();
  assert.equal(player.queue.current.key, 'yt:aaaaaaaaaaa');
  t.mock.timers.tick(100);
  await flush();
  assert.equal(player.queue.current.key, 'yt:bbbbbbbbbbb', 'faltando 6 s, a próxima já começou');
  assert.deepEqual(player.fade, { from: 'yt:aaaaaaaaaaa', seconds: 6 });
  assert.ok(Math.abs(player.position()) < 0.01, 'a nova começa do zero');
  assert.ok(said.some((m) => m.includes('Música bbbbbbbbbbb')), 'anunciou a próxima');
  // A última da fila (sem autoplay achar nada): sem próxima para emendar, ela toca até o fim.
  t.mock.timers.tick(44_000);
  await flush();
  assert.equal(player.queue.current?.key, 'yt:bbbbbbbbbbb', 'sem próxima, não corta o fim');
  t.mock.timers.tick(6_000 + 1_500);
  await flush();
  assert.equal(player.queue.current, null);
  await player.destroy();
});

test('transição: pular, pausar e ir para um ponto cortam na hora, sem transição', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 8_000_000 });
  const { player } = setup({ crossfade: 6 });
  player.enqueue([track('aaaaaaaaaaa', 100), track('bbbbbbbbbbb', 100), track('ccccccccccc', 100), track('ddddddddddd', 100)]);
  t.mock.timers.tick(10_000);
  player.skip();
  await flush();
  assert.equal(player.queue.current.key, 'yt:bbbbbbbbbbb');
  assert.equal(player.fade, null, 'pulou: a anterior para na hora');
  t.mock.timers.tick(94_000);
  await flush();
  assert.equal(player.queue.current.key, 'yt:ccccccccccc');
  assert.equal(player.fade?.from, 'yt:bbbbbbbbbbb', 'no fim, transição');
  t.mock.timers.tick(2_000);
  assert.equal(player.pause(), true);
  assert.equal(player.fade, null, 'pausou no meio da transição: a anterior para de vez');
  player.resume();
  assert.equal(player.fade, null);
  assert.equal(player.seek(50), true);
  assert.equal(player.fade, null);
  // Depois de ir para 0:50, a transição ainda acontece 6 s antes do fim.
  t.mock.timers.tick(44_000);
  await flush();
  assert.equal(player.queue.current.key, 'yt:ddddddddddd');
  assert.equal(player.fade?.from, 'yt:ccccccccccc');
  await player.destroy();
});

test('transição: repetindo a música, com música curta ou desligada, troca direto', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 9_000_000 });
  const { player, conf } = setup({ crossfade: 6 });
  player.queue.loop = 'track';
  player.enqueue([track('aaaaaaaaaaa', 100), track('bbbbbbbbbbb', 20), track('ccccccccccc', 100), track('ddddddddddd', 100)]);
  t.mock.timers.tick(95_000);
  await flush();
  assert.equal(player.queue.current.key, 'yt:aaaaaaaaaaa', 'repetindo: a mesma só recomeça no fim');
  t.mock.timers.tick(6_500);
  await flush();
  assert.equal(player.queue.current.key, 'yt:aaaaaaaaaaa');
  assert.ok(player.position() < 1, 'recomeçou');
  assert.equal(player.fade, null);
  player.queue.loop = 'off';
  player.skip();
  // A de 20 s é curta demais para perder 6 s: acaba inteira.
  t.mock.timers.tick(15_000);
  await flush();
  assert.equal(player.queue.current.key, 'yt:bbbbbbbbbbb');
  t.mock.timers.tick(6_500);
  await flush();
  assert.equal(player.queue.current.key, 'yt:ccccccccccc');
  assert.equal(player.fade, null, 'veio da curta sem transição');
  // Mudou a transição no meio da música: já vale para o fim desta.
  conf.crossfade = 0;
  player.crossfadeChanged();
  t.mock.timers.tick(97_000);
  await flush();
  assert.equal(player.queue.current.key, 'yt:ccccccccccc', 'desligada: toca até o fim');
  t.mock.timers.tick(4_500);
  await flush();
  assert.equal(player.queue.current.key, 'yt:ddddddddddd');
  assert.equal(player.fade, null);
  conf.crossfade = 10;
  player.crossfadeChanged();
  assert.equal(player.crossfade, 10);
  await player.destroy();
});

test('transição: a próxima do autoplay também entra por cima', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 10_000_000 });
  const mix = [{ ...track('fffffffffff', 210), title: 'Banda Y - Outra' }];
  const { player } = setup({ crossfade: 8, mix });
  mock.method(Math, 'random', () => 0);
  player.enqueue([track('aaaaaaaaaaa', 120)]);
  await flush();
  assert.equal(player.autoNext?.key, 'yt:fffffffffff', 'o autoplay já escolheu a próxima');
  t.mock.timers.tick(112_000);
  await flush();
  assert.equal(player.queue.current?.key, 'yt:fffffffffff');
  assert.equal(player.queue.current.auto, true);
  assert.deepEqual(player.fade, { from: 'yt:aaaaaaaaaaa', seconds: 8 });
  mock.restoreAll();
  await player.destroy();
});

test('transição: a próxima não toca fora do YouTube, e a outra versão entra sem cortar a anterior', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 11_000_000 });
  const alternative = { ...track('ddddddddddd', 200), requester: undefined };
  const { player, said } = setup({ crossfade: 6, blocked: ['bbbbbbbbbbb'], alternative });
  player.enqueue([track('aaaaaaaaaaa', 100), track('bbbbbbbbbbb', 180)]);
  t.mock.timers.tick(94_000);
  await flush();
  assert.equal(player.queue.current.key, 'yt:ddddddddddd', 'trocou pela outra versão');
  assert.ok(said.some((m) => m.includes('outra versão')));
  assert.deepEqual(player.fade, { from: 'yt:aaaaaaaaaaa', seconds: 6 }, 'a anterior continua saindo');
  await player.destroy();
});

test('modo app: o player de uma pessoa que não toca nada não troca a música de quem já está ouvindo', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 12_000_000 });
  const alternative = { ...track('ddddddddddd', 200), requester: undefined };
  const { player, calls } = setup({ alternative });
  player.enqueue([track('aaaaaaaaaaa', 180)]);
  await flush();
  player.learnDuration('yt:aaaaaaaaaaa', 180);
  player.trackBroken('yt:aaaaaaaaaaa');
  await flush();
  assert.equal(player.queue.current.key, 'yt:aaaaaaaaaaa', 'outro player já tocou: continua a mesma');
  assert.equal(calls.alternative, 0);
  await player.destroy();
});

test('modo app: trocas seguidas sem nenhum player tocar param a fila, em vez de trocar para sempre', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 13_000_000 });
  let n = 0;
  const alternative = () => ({ ...track(`alt${String(++n).padStart(8, '0')}`, 200), requester: undefined });
  const { player, said, calls } = setup({ alternative });
  player.enqueue([track('aaaaaaaaaaa', 180), track('bbbbbbbbbbb', 180)]);
  await flush();
  for (let i = 0; i < 5; i++) {
    const cur = player.queue.current;
    if (!cur) break;
    player.trackBroken(cur.key);
    await flush();
  }
  assert.equal(calls.alternative, 3, 'tentou 3 vezes');
  assert.equal(player.queue.current, null, 'parou a fila');
  assert.equal(player.queue.length, 0);
  assert.ok(said.some((m) => m.includes('Nenhum player tocou')));
  assert.equal(said.filter((m) => m.startsWith('⚠️')).length, 2, 'avisou as 2 trocas antes de parar');
  await player.destroy();
});
