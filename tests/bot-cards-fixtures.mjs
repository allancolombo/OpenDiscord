// Roda de verdade os comandos do Lorito e do Groove, com servidor, dados e YouTube de mentira, e
// devolve o que eles mandariam no chat: { bot, command, content, card }. Usado por bot-cards.mjs.
import { utilCommands } from '../bots/lorito/src/commands/util.ts';
import { funCommands } from '../bots/lorito/src/commands/fun.ts';
import { economyCommands } from '../bots/lorito/src/commands/economy.ts';
import { levelCommands } from '../bots/lorito/src/commands/levels.ts';
import { Commands } from '../bots/groove/src/commands.ts';

export const PEOPLE = [
  { id: 'u1', username: 'ana', displayName: 'Ana' },
  { id: 'u2', username: 'beto', displayName: 'Beto' },
  { id: 'u3', username: 'caio', displayName: 'Caio' },
];
export const TRACKS = [
  ['dQw4w9WgXcQ', 'Never Gonna Give You Up', 'Rick Astley', 213],
  ['fJ9rUzIMcZQ', 'Bohemian Rhapsody', 'Queen Official', 367],
  ['hTWKbfoikeg', 'Smells Like Teen Spirit', 'Nirvana', 279],
  ['9bZkp7q19f0', 'Gangnam Style', 'officialpsy', 252],
];

/** `people`: três pessoas ({ id, username, displayName }) no lugar das de mentira. */
export async function loritoReplies({ people = PEOPLE, botId = 'bot', serverName = 'Taverna da Raposa' } = {}) {
  const members = [...people, { id: botId, username: 'lorito', displayName: 'Lorito', bot: true }].map((m, i) => ({
    avatarColor: '#5b8cff',
    avatarUrl: null,
    nickname: null,
    joinedAt: Date.UTC(2026, 8, 3 + i),
    roleIds: i === 0 ? ['r1'] : [],
    ...m,
  }));
  const details = {
    server: { id: 's1', name: serverName, ownerId: people[0].id, createdAt: Date.UTC(2026, 8, 1) },
    members,
    channels: [{ type: 'text' }, { type: 'text' }, { type: 'voice' }],
    roles: [{ id: 'r1', name: 'Aventureiro', position: 1 }],
  };
  const xp = new Map(people.map((p, i) => [p.id, { xp: [4210, 2875, 940][i], last: 0 }]));
  const wallets = new Map(people.map((p, i) => [p.id, { seeds: [12840, 6300, 1575][i], lastDaily: Date.now() - 25 * 3_600_000, streak: 3 }]));
  const out = [];
  const run = async (name, ...args) => {
    const command = [...utilCommands, ...funCommands, ...economyCommands, ...levelCommands].find((c) => c.name === name);
    await command.run({
      client: { me: members.at(-1), servers: new Map([['s1', details]]), url: (u) => u, api: async () => ({}) },
      store: { xp: (_s, id) => xp.get(id), xpOf: () => [...xp], wallet: (id) => wallets.get(id), wallets: () => [...wallets], config: () => ({}), save() {} },
      message: { id: 1, createdAt: Date.now() - 40 },
      serverId: 's1',
      details,
      author: members[0],
      args,
      rest: args.join(' '),
      prefix: 'l!',
      used: name,
      reply: async (content, card) => void out.push({ bot: 'lorito', command: name, content, card }),
    });
  };
  const other = `<@${people[1].id}>`;
  await run('nivel');
  await run('rank');
  await run('diario');
  await run('diario');
  await run('ricos');
  await run('sementes');
  await run('pagar', other, '250');
  await run('apostar', '200');
  await run('ship', other);
  await run('abracar', other);
  await run('dado', '2d6');
  await run('moeda');
  await run('escolher', 'pizza,', 'lasanha');
  await run('pergunta', 'vai', 'chover?');
  await run('usuario');
  await run('servidor');
  await run('avatar');
  await run('ping');
  await run('sobre');
  return out;
}

export async function grooveReplies({ people = PEOPLE } = {}) {
  const out = [];
  let command = '';
  const info = ([videoId, title, uploader, duration]) => ({ key: `yt:${videoId}`, videoId, url: `https://www.youtube.com/watch?v=${videoId}`, title, uploader, duration, live: false });
  const member = (_s, id) => ({ ...people.find((p) => p.id === id), roleIds: [] });
  const client = {
    me: { id: 'groove' },
    servers: new Map([['s1', { server: { name: 'Taverna da Raposa' }, roles: [], members: people }]]),
    member,
    can: () => true,
    channel: () => ({ name: 'Música' }),
    voiceChannelOf: () => 'voz',
    voiceMembers: () => people.map((p) => ({ userId: p.id, deafened: false })),
    publishPanel() {},
    send: async (_c, content, opts) => void out.push({ bot: 'groove', command, content, card: opts?.card }),
  };
  const conf = { autoplay: false, crossfade: 6 };
  const commands = new Commands({
    client,
    sources: {
      embeddable: async () => true,
      alternative: async () => null,
      mix: async () => [],
      search: async (query, n) => (n === 1 ? [info(TRACKS.find((t) => t[1].includes(query)) ?? TRACKS[0])] : TRACKS.map(info)),
      playlist: async () => ({ title: 'Clássicos', tracks: TRACKS.map(info) }),
    },
    settings: { get: () => conf, set: (_s, patch) => Object.assign(conf, patch) },
    ffmpeg: 'ffmpeg',
    audio: 'app',
  });
  commands.panel.notify = () => {};
  const { Player } = await import('../bots/groove/src/player.ts');
  const player = new Player({ ...commands.playerDeps() }, 's1', 'chat');
  player.voice = { channelId: 'voz', source: { clearQueue() {} }, close: async () => {} };
  commands.players.set('s1', player);
  const say = async (text) => {
    command = text;
    await commands.handle({ id: 1, channelId: 'chat', serverId: 's1', content: text, author: people[0], mentions: { users: [], roles: [], everyone: false } });
    await new Promise((r) => setImmediate(r));
  };
  await say('!play Never');
  await say('!play Bohemian');
  await say('!play Teen Spirit');
  await say('!play Gangnam');
  player.seek(83);
  await say('!np');
  await say('!fila');
  await say('!search clássicos');
  await say('!play https://www.youtube.com/playlist?list=PL1234567890abcdef');
  await say('!ajuda');
  await say('!pause');
  await say('!seek nada');
  await player.destroy();
  return out;
}
