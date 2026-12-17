import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadConfig } from '../src/config.js';
import { MuseHandler, type BotClient } from '../src/handler.js';
import { askModel, ModelError } from '../src/model.js';
import { buildPrompt, Cooldown, shouldRespond, splitReply, stripBotMention } from '../src/prompt.js';
import type { Message } from '../src/sdk/types.js';

const BOT_ID = 'bot-1';

function message(overrides: Partial<Message> = {}): Message {
  return {
    id: 1,
    channelId: 'canal-1',
    serverId: 'servidor-1',
    content: `<@${BOT_ID}> qual é a boa?`,
    createdAt: 1000,
    editedAt: null,
    webhookId: null,
    author: { id: 'user-1', username: 'allan', displayName: 'Allan', avatarColor: '#000', avatarUrl: null },
    mentions: { users: [BOT_ID], roles: [], everyone: false },
    type: 'default',
    ...overrides,
  };
}

test('shouldRespond: só menção direta, em canal de servidor, de pessoa', () => {
  assert.equal(shouldRespond(message(), BOT_ID, null), true);
  assert.equal(shouldRespond(message({ mentions: { users: [], roles: [], everyone: true } }), BOT_ID, null), false);
  assert.equal(shouldRespond(message({ mentions: { users: [], roles: ['cargo-1'], everyone: false } }), BOT_ID, null), false);
  assert.equal(shouldRespond(message({ mentions: { users: ['outra-pessoa'], roles: [], everyone: false } }), BOT_ID, null), false);
  assert.equal(
    shouldRespond(message({ author: { ...message().author, id: 'bot-2', bot: true } }), BOT_ID, null),
    false,
  );
  assert.equal(shouldRespond(message({ serverId: null }), BOT_ID, null), false);
  assert.equal(shouldRespond(message({ type: 'join' }), BOT_ID, null), false);
  assert.equal(shouldRespond(message(), BOT_ID, new Set(['outro-canal'])), false);
  assert.equal(shouldRespond(message(), BOT_ID, new Set(['canal-1'])), true);
});

test('stripBotMention: tira a marcação do bot e sobra a pergunta', () => {
  assert.equal(stripBotMention(`<@${BOT_ID}> qual é a boa?`, BOT_ID), 'qual é a boa?');
  assert.equal(stripBotMention(`oi <@!${BOT_ID}>  tudo bem?`, BOT_ID), 'oi tudo bem?');
  assert.equal(stripBotMention(`<@${BOT_ID}>`, BOT_ID), '');
  assert.equal(stripBotMention('<@outra-pessoa> oi', BOT_ID), '<@outra-pessoa> oi');
});

test('buildPrompt: contexto cronológico, sem duplicar o gatilho, pedido por último', () => {
  const trigger = message({ id: 3, createdAt: 3000 });
  const context = [
    trigger,
    message({ id: 2, createdAt: 2000, content: 'segunda', mentions: { users: [], roles: [], everyone: false } }),
    message({ id: 1, createdAt: 1000, content: 'primeira', mentions: { users: [], roles: [], everyone: false } }),
    message({ id: 4, createdAt: 4000, content: '', type: 'join' }),
    message({ id: 6, createdAt: 5000, content: 'depois do chamado', mentions: { users: [], roles: [], everyone: false } }),
    message({
      id: 5,
      createdAt: 2500,
      content: 'resposta antiga do muse',
      author: { id: BOT_ID, username: 'muse', displayName: 'Muse', avatarColor: '#000', avatarUrl: null, bot: true },
      mentions: { users: [], roles: [], everyone: false },
    }),
  ];
  const prompt = buildPrompt({
    trigger,
    question: 'qual é a boa?',
    context,
    botId: BOT_ID,
    nameOf: () => undefined,
  });
  assert.equal(prompt[0].role, 'system');
  assert.deepEqual(
    prompt.slice(1).map((m) => `${m.role}:${m.content}`),
    ['user:Allan: primeira', 'user:Allan: segunda', 'assistant:resposta antiga do muse', 'user:Allan: qual é a boa?'],
  );
});

test('Cooldown: bloqueia repetição da mesma pessoa no mesmo canal', () => {
  const cooldown = new Cooldown(10_000);
  assert.equal(cooldown.tryAcquire('canal:allan', 0), true);
  assert.equal(cooldown.tryAcquire('canal:allan', 5_000), false);
  assert.equal(cooldown.tryAcquire('canal:outra', 5_000), true);
  assert.equal(cooldown.tryAcquire('canal:allan', 10_000), true);
  assert.equal(new Cooldown(0).tryAcquire('canal:allan', 0), true);
});

test('splitReply: parte em mensagens dentro do limite e corta o excesso', () => {
  assert.deepEqual(splitReply('curta', 1800), ['curta']);
  assert.deepEqual(splitReply('   ', 1800), []);
  const longa = Array.from({ length: 30 }, (_, i) => `frase numero ${i} com algum texto.`).join(' ');
  const parts = splitReply(longa, 200);
  assert.ok(parts.length > 1 && parts.length <= 4);
  assert.ok(parts.every((p) => p.length <= 200));
  const gigante = 'x'.repeat(9000);
  const cortada = splitReply(gigante, 2000);
  assert.ok(cortada.length <= 4);
  assert.ok(cortada.every((p) => p.length <= 2000));
  assert.ok(cortada.at(-1)?.endsWith('…'));
});

test('loadConfig: exige as variáveis obrigatórias e aplica padrões com clamp', () => {
  assert.throws(() => loadConfig({}), /MUSE_TOKEN/);
  const config = loadConfig({
    MUSE_TOKEN: 'token-de-teste',
    MUSE_MODEL_API_URL: 'https://provedor.exemplo/v1/chat/completions',
    MUSE_MODEL_API_KEY: 'chave-de-teste',
    MUSE_MODEL: 'modelo-x',
    MUSE_CONTEXT_MESSAGES: '999',
    MUSE_MAX_REPLY_CHARS: '99999',
    MUSE_ALLOWED_CHANNELS: ' canal-1 , canal-2 ',
  });
  assert.equal(config.baseUrl, 'http://localhost:3001');
  assert.equal(config.contextMessages, 50);
  assert.equal(config.maxReplyChars, 2000);
  assert.equal(config.cooldownMs, 10_000);
  assert.deepEqual([...(config.allowedChannels ?? [])], ['canal-1', 'canal-2']);
});

test('askModel: manda chat completions e lê a resposta; erro não vaza a chave', async () => {
  let sentBody: unknown;
  let sentAuth: string | undefined;
  const ok = await askModel([{ role: 'user', content: 'oi' }], {
    apiUrl: 'https://provedor.exemplo/v1/chat/completions',
    apiKey: 'chave-secreta-de-teste',
    model: 'modelo-x',
    timeoutMs: 1000,
    fetchFn: async (_url, init) => {
      sentBody = JSON.parse(String(init?.body));
      sentAuth = (init?.headers as Record<string, string>).Authorization;
      return new Response(JSON.stringify({ choices: [{ message: { content: ' olá! ' } }] }), { status: 200 });
    },
  });
  assert.equal(ok, 'olá!');
  assert.equal(sentAuth, 'Bearer chave-secreta-de-teste');
  assert.deepEqual(sentBody, { model: 'modelo-x', messages: [{ role: 'user', content: 'oi' }] });

  await assert.rejects(
    askModel([{ role: 'user', content: 'oi' }], {
      apiUrl: 'https://provedor.exemplo/v1/chat/completions',
      apiKey: 'chave-secreta-de-teste',
      model: 'modelo-x',
      timeoutMs: 1000,
      fetchFn: async () => new Response('detalhe interno do provedor', { status: 500 }),
    }),
    (err: Error) => err instanceof ModelError && !err.message.includes('chave-secreta') && !err.message.includes('detalhe'),
  );
});

function fakeClient(sent: string[]): BotClient {
  return {
    me: { id: BOT_ID, username: 'muse', displayName: 'Muse', avatarColor: '#000', avatarUrl: null, bot: true },
    fetchMessages: async () => [],
    reply: async (_message, content) => {
      sent.push(content);
      return message({ id: 99, content });
    },
    send: async (_channelId, content) => {
      sent.push(content);
      return message({ id: 100, content });
    },
    typing: () => {},
    member: () => undefined,
  };
}

const testConfig = () =>
  loadConfig({
    MUSE_TOKEN: 'token-de-teste',
    MUSE_MODEL_API_URL: 'https://provedor.exemplo/v1/chat/completions',
    MUSE_MODEL_API_KEY: 'chave-de-teste',
    MUSE_MODEL: 'modelo-x',
    MUSE_COOLDOWN_SECONDS: '0',
  });

const flush = () => new Promise((resolve) => setTimeout(resolve, 20));

test('handler: responde citando quem chamou e ignora quem não mencionou', async () => {
  const sent: string[] = [];
  const handler = new MuseHandler(fakeClient(sent), testConfig(), async () => 'a boa é testar o bot', {
    log: () => {},
    error: () => {},
  });
  handler.handle(message({ id: 10, mentions: { users: [], roles: [], everyone: false } }));
  handler.handle(message({ id: 11 }));
  handler.handle(message({ id: 11 })); // reentrega: não responde duas vezes
  await flush();
  assert.deepEqual(sent, ['a boa é testar o bot']);
});

test('handler: menção sem pergunta ganha saudação; erro do modelo ganha desculpa curta', async () => {
  const sent: string[] = [];
  const handler = new MuseHandler(
    fakeClient(sent),
    testConfig(),
    async () => {
      throw new ModelError('o provedor do modelo respondeu HTTP 500');
    },
    { log: () => {}, error: () => {} },
  );
  handler.handle(message({ id: 20, content: `<@${BOT_ID}>` }));
  handler.handle(message({ id: 21 }));
  await flush();
  assert.equal(sent.length, 2);
  assert.match(sent[0], /Me chamou\?/);
  assert.match(sent[1], /não consegui pensar/);
});
