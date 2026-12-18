// Música do perfil (Turbo): links aceitos, leitura da página do Spotify, escolha do vídeo no YouTube e
// início do trecho (server/src/profileMusicLinks.ts). Também: qual jogo com integração é o jogo favorito
// (server/src/favoriteGameKind.ts). Sem rede nem banco.
// node --import tsx --test tests/profile-music.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { favoriteKind } from '../server/src/favoriteGameKind.ts';
import { clampStart, cleanArtist, MUSIC_SNIPPET_S, parseMusicLink, rankCandidates, spotifyMeta } from '../server/src/profileMusicLinks.ts';

test('links do YouTube e do YouTube Music viram o vídeo, com o segundo do t=', () => {
  const yt = (url) => parseMusicLink(url);
  assert.deepEqual(yt('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s'), {
    kind: 'youtube',
    videoId: 'dQw4w9WgXcQ',
    start: 42,
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  });
  assert.equal(yt('https://youtu.be/dQw4w9WgXcQ?t=1m5s').start, 65);
  assert.equal(yt('https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RDAMVM').videoId, 'dQw4w9WgXcQ');
  assert.equal(yt('youtube.com/shorts/dQw4w9WgXcQ').videoId, 'dQw4w9WgXcQ');
  assert.equal(yt('https://m.youtube.com/embed/dQw4w9WgXcQ').kind, 'youtube');
  assert.equal(yt('<https://youtu.be/dQw4w9WgXcQ>').kind, 'youtube');
});

test('músicas do Spotify (link e spotify:track) viram o link limpo da música', () => {
  const sp = parseMusicLink('https://open.spotify.com/intl-pt/track/4uLU6hMCjMI75M1A2tKUQC?si=abc123');
  assert.deepEqual(sp, { kind: 'spotify', trackId: '4uLU6hMCjMI75M1A2tKUQC', url: 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC' });
  assert.equal(parseMusicLink('spotify:track:4uLU6hMCjMI75M1A2tKUQC').kind, 'spotify');
});

test('o resto é recusado com um motivo', () => {
  for (const bad of [
    'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
    'https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy',
    'https://www.youtube.com/playlist?list=PL1234567890',
    'https://www.youtube.com/@canal',
    'https://spotify.link/abcdef',
    'https://soundcloud.com/artista/musica',
    'https://exemplo.com/musica.mp3',
    'javascript:alert(1)',
    'não é link',
  ]) {
    const got = parseMusicLink(bad);
    assert.equal(got.kind, 'invalid', bad);
    assert.ok(got.reason.length > 10, bad);
  }
});

test('página do Spotify: título, artista e duração', () => {
  const html = `<html><head>
    <meta property="og:title" content="Garota de Ipanema"/>
    <meta property="og:description" content="Tom Jobim · Getz/Gilberto · Song · 1964"/>
    <meta name="music:duration" content="323"/>
    <meta name="music:musician_description" content="Stan Getz, João Gilberto"/>
  </head></html>`;
  assert.deepEqual(spotifyMeta(html), { title: 'Garota de Ipanema', artist: 'Stan Getz', duration: 323 });
  // Sem as metas de música: o artista sai do começo da descrição.
  const old = '<meta content="Aquarela &amp; Cia" property="og:title"><meta property="og:description" content="Toquinho, Vinicius · Aquarela · Música · 1983">';
  assert.deepEqual(spotifyMeta(old), { title: 'Aquarela & Cia', artist: 'Toquinho', duration: null });
  assert.equal(spotifyMeta('<html></html>'), null);
});

test('nome do canal como artista', () => {
  assert.equal(cleanArtist('Tom Jobim - Topic'), 'Tom Jobim');
  assert.equal(cleanArtist('RickAstleyVEVO'), 'RickAstley');
  assert.equal(cleanArtist(''), null);
  assert.equal(cleanArtist(undefined), null);
});

test('vídeos com a duração da música do Spotify vêm primeiro; ao vivo sai', () => {
  const c = (videoId, duration, live = false) => ({ videoId, title: videoId, duration, channel: null, live });
  const list = [c('aaaaaaaaaaa', 600), c('bbbbbbbbbbb', 330), c('ccccccccccc', null, true), c('ddddddddddd', 310)];
  assert.deepEqual(rankCandidates(list, 323).map((x) => x.videoId), ['bbbbbbbbbbb', 'ddddddddddd', 'aaaaaaaaaaa']);
  assert.deepEqual(rankCandidates(list, null).map((x) => x.videoId), ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ddddddddddd']);
});

test('início do trecho: inteiro, nunca depois do fim da música menos o trecho', () => {
  assert.equal(MUSIC_SNIPPET_S, 30);
  assert.equal(clampStart(42.7, null), 42);
  assert.equal(clampStart(-5, 200), 0);
  assert.equal(clampStart(190, 200), 170);
  assert.equal(clampStart(10, 20), 0, 'música mais curta que o trecho toca do começo');
  assert.equal(clampStart(Number.NaN, 200), 0);
  assert.equal(clampStart(99_999, null), 4 * 3600);
});

test('jogo favorito com integração do Concord: pelo appid da Steam, pelo exe ou pelo nome', () => {
  assert.equal(favoriteKind('steam', '730', 'Counter-Strike 2'), 'cs2');
  assert.equal(favoriteKind('steam', '1422450', 'Deadlock'), 'deadlock');
  // Na Steam vale só o appid (um jogo qualquer chamado "Deadlock" não conta).
  assert.equal(favoriteKind('steam', '570', 'Deadlock'), null);
  assert.equal(favoriteKind('app', 'VALORANT-Win64-Shipping.exe', 'VALORANT'), 'valorant');
  assert.equal(favoriteKind('app', 'league of legends.exe', 'League of Legends'), 'lol');
  assert.equal(favoriteKind('app', 'cs2.exe', 'cs2'), 'cs2');
  assert.equal(favoriteKind('app', 'project8.exe', 'project8'), 'deadlock');
  // Exe com outro nome de arquivo, aprovado pelo admin com o nome do jogo.
  assert.equal(favoriteKind('app', 'deadlock-beta.exe', 'Deadlock'), 'deadlock');
  assert.equal(favoriteKind('app', 'eldenring.exe', 'ELDEN RING'), null);
  assert.equal(favoriteKind('app', 'leagueclient.exe', 'League of Legends Client'), null);
});
