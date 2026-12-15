// Run: node --test tests/groove.mjs
// B3: Groove, o bot de música. Fila, links aceitos, tempos digitados e escolha do autoplay
// (bots/groove/src/*.ts, carregados direto no Node 24, que remove os tipos sozinho).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickAutoplay, songKey } from '../bots/groove/src/autoplay.ts';
import { bold, code, formatDuration, parseTime, progressBar, votesNeeded } from '../bots/groove/src/format.ts';
import { classify, spotifyQuery } from '../bots/groove/src/links.ts';
import { Queue } from '../bots/groove/src/queue.ts';

const t = (key) => ({ key });
const keys = (list) => list.map((x) => x.key);

test('fila: tocar, pular, repetir a música e repetir a fila', () => {
  const q = new Queue();
  q.add([t('a'), t('b'), t('c')]);
  assert.equal(q.advance().key, 'a');
  q.loop = 'track';
  assert.equal(q.advance().key, 'a', 'acabou sozinha: repete');
  assert.equal(q.advance(true).key, 'b', 'quem pula, pula mesmo com a repetição ligada');
  q.loop = 'queue';
  assert.equal(q.advance().key, 'c');
  assert.deepEqual(keys(q.upcoming), ['b']);
  assert.equal(q.advance().key, 'b');
  assert.equal(q.advance().key, 'c');
  q.loop = 'off';
  q.upcoming = [];
  assert.equal(q.advance(), null, 'acabou a fila');
});

test('fila: voltar, pular para, mover, remover, embaralhar e tirar repetidas', () => {
  const q = new Queue();
  q.add([t('a'), t('b'), t('c'), t('d'), t('e')]);
  q.advance();
  q.advance();
  assert.equal(q.back().key, 'a');
  assert.deepEqual(keys(q.upcoming), ['b', 'c', 'd', 'e']);
  assert.equal(q.back(), null, 'não há anterior');
  assert.equal(q.skipTo(3).key, 'd');
  assert.deepEqual(keys(q.upcoming), ['e']);
  q.add([t('x'), t('y')]);
  assert.equal(q.move(3, 1).key, 'y');
  assert.deepEqual(keys(q.upcoming), ['y', 'e', 'x']);
  assert.equal(q.move(0, 1), null);
  assert.equal(q.remove(2).key, 'e');
  assert.equal(q.remove(9), null);
  q.add([t('d'), t('y'), t('z')]);
  assert.equal(q.removeDupes(), 2, 'a "d" (igual à atual) e a "y" repetida');
  assert.deepEqual(keys(q.upcoming), ['y', 'x', 'z']);
  const seq = [0.1, 0.9, 0.5];
  q.shuffle(() => seq.shift() ?? 0);
  assert.deepEqual(keys(q.upcoming).sort(), ['x', 'y', 'z']);
  assert.equal(q.clear(), 3);
});

test('fila: "tocar no topo", limite de tamanho e voltar com a fila repetindo', () => {
  const q = new Queue(3);
  assert.equal(q.add([t('a'), t('b'), t('c'), t('d')]), 3, 'só cabem 3');
  q.advance();
  q.add([t('top')], true);
  assert.deepEqual(keys(q.upcoming), ['top', 'b', 'c']);
  q.loop = 'queue';
  q.advance(true); // a -> fim da fila
  assert.equal(q.back().key, 'a');
  assert.deepEqual(keys(q.upcoming), ['top', 'b', 'c'], 'a "a" não fica duas vezes');
});

test('links: YouTube, playlists, SoundCloud, Spotify e o resto recusado', () => {
  assert.deepEqual(classify('daft punk get lucky'), { kind: 'search', query: 'daft punk get lucky' });
  assert.equal(classify('https://youtu.be/5NV6Rdv1a3I?t=10').videoId, '5NV6Rdv1a3I');
  assert.equal(classify('https://www.youtube.com/watch?v=5NV6Rdv1a3I&list=PLx').kind, 'video');
  assert.equal(classify('https://music.youtube.com/watch?v=5NV6Rdv1a3I').url, 'https://www.youtube.com/watch?v=5NV6Rdv1a3I');
  assert.equal(classify('https://youtube.com/shorts/5NV6Rdv1a3I').videoId, '5NV6Rdv1a3I');
  assert.deepEqual(classify('<https://www.youtube.com/playlist?list=PLabc123>'), {
    kind: 'playlist',
    url: 'https://www.youtube.com/playlist?list=PLabc123',
  });
  assert.equal(classify('https://soundcloud.com/artista/musica?si=123').url, 'https://soundcloud.com/artista/musica');
  assert.deepEqual(classify('https://open.spotify.com/intl-pt/track/69kOkLUCkxIZYexIgSG8rq?si=x'), {
    kind: 'spotify',
    url: 'https://open.spotify.com/track/69kOkLUCkxIZYexIgSG8rq',
  });
  assert.equal(classify('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M').kind, 'unsupported');
  assert.equal(classify('https://www.youtube.com/channel/UC123').kind, 'unsupported');
  assert.equal(classify('http://192.168.0.1/admin').kind, 'unsupported', 'endereço qualquer não é aberto');
  assert.equal(classify('https://evil.example/youtube.com/watch?v=5NV6Rdv1a3I').kind, 'unsupported');
});

test('links: página do Spotify vira "Artista - Música"', () => {
  const html =
    '<meta property="og:title" content="Get Lucky (feat. Pharrell Williams and Nile Rodgers)"/>' +
    '<meta property="og:description" content="Daft Punk, Pharrell Williams · Random Access Memories · Song · 2013"/>';
  assert.equal(spotifyQuery(html), 'Daft Punk - Get Lucky (feat. Pharrell Williams and Nile Rodgers)');
  assert.equal(spotifyQuery('<html></html>'), null);
  assert.equal(spotifyQuery('<meta property="og:title" content="Rock &amp; Roll"/>'), 'Rock & Roll');
});

test('tempos: formatar, ler o que a pessoa digita e barra de progresso', () => {
  assert.equal(formatDuration(225), '3:45');
  assert.equal(formatDuration(3725), '1:02:05');
  assert.equal(formatDuration(null), 'AO VIVO');
  assert.equal(parseTime('90'), 90);
  assert.equal(parseTime('1:30'), 90);
  assert.equal(parseTime('1:02:03'), 3723);
  assert.equal(parseTime('1m30s'), 90);
  assert.equal(parseTime('2m'), 120);
  assert.equal(parseTime('1h2m'), 3720);
  assert.equal(parseTime('1:75'), null);
  assert.equal(parseTime('abc'), null);
  assert.equal(parseTime(''), null);
  assert.equal(progressBar(0, 100, 5), '🔘▬▬▬▬');
  assert.equal(progressBar(50, 100, 5), '▬▬🔘▬▬');
  assert.equal(progressBar(100, 100, 5), '▬▬▬▬🔘');
  assert.equal(progressBar(10, null, 5), '▬▬▬▬🔴');
});

test('textos: crases e negrito não quebram a mensagem; votação pela maioria', () => {
  assert.equal(code('a `b`\nc'), '`a b c`');
  assert.equal(code('x'.repeat(100), 10), '`xxxxxxxxx…`');
  assert.equal(bold('**oi** _x_'), '**oi x**');
  assert.deepEqual([1, 2, 3, 4, 5].map(votesNeeded), [1, 1, 2, 2, 3]);
});

test('autoplay: mesma música em outro vídeo conta como repetida', () => {
  assert.equal(songKey('Daft Punk - Get Lucky (Official Video) feat. Pharrell'), 'get lucky');
  assert.equal(songKey('Get Lucky [Official Audio]'), 'get lucky');
  assert.equal(songKey('Coldplay - Paradise (Lyrics)'), 'paradise');
});

test('autoplay: pula o que já tocou, ao vivo, compilações e o que é curto ou longo demais', () => {
  const candidates = [
    { videoId: 'aaaaaaaaaaa', title: 'Já tocou', duration: 200 },
    { videoId: 'bbbbbbbbbbb', title: 'Daft Punk - Get Lucky (Live)', duration: 300 },
    { videoId: 'ccccccccccc', title: 'Rádio ao vivo', duration: null },
    { videoId: 'ddddddddddd', title: 'Vinheta', duration: 20 },
    { videoId: 'eeeeeeeeeee', title: 'Best of 2013 Mix', duration: 300 },
    { videoId: 'fffffffffff', title: 'Show inteiro', duration: 3600 },
    { videoId: 'ggggggggggg', title: 'Coldplay - Paradise', duration: 261 },
    { videoId: 'hhhhhhhhhhh', title: 'Coldplay - Paradise (Official Video)', duration: 270 },
    { videoId: 'iiiiiiiiiii', title: 'OneRepublic - Counting Stars', duration: 284 },
  ];
  const played = new Set(['aaaaaaaaaaa']);
  const songs = new Set(['get lucky']);
  assert.equal(pickAutoplay(candidates, played, songs, () => 0).videoId, 'ggggggggggg');
  // Sorteio entre as boas: a "Paradise" repetida não entra no sorteio.
  assert.equal(pickAutoplay(candidates, played, songs, () => 0.99).videoId, 'iiiiiiiiiii');
  assert.equal(pickAutoplay(candidates.slice(0, 6), played, songs), null);
});
