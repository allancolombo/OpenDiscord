// Run: node --import tsx --test --test-force-exit tests/bot-cards.mjs
// Os cartões que o Lorito e o Groove mandam: o servidor recusa (400) um cartão fora das regras, então
// cada comando roda aqui e o resultado passa pela mesma regra do servidor (server/src/messageCard.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moodCard } from '../bots/groove/src/moods.ts';
import { GROOVE_LOOKS, grooveAnime } from '../server/src/botArt/grooveAnime.ts';
import { LOOKS, loritoAnime } from '../server/src/botArt/loritoAnime.ts';
import { cardSchema, cardText } from '../server/src/messageCard.ts';
import { grooveReplies, loritoReplies } from './bot-cards-fixtures.mjs';

const check = (replies) => {
  for (const r of replies) {
    assert.ok(r.content.trim(), `${r.command}: o texto continua obrigatório`);
    if (!r.card) continue;
    const parsed = cardSchema.safeParse(r.card);
    assert.ok(parsed.success, `${r.command}: ${parsed.error?.message}`);
    // Nada pode sumir: o que o bot mandou é exatamente o que o app recebe.
    assert.deepEqual(parsed.data, JSON.parse(JSON.stringify(r.card)), r.command);
  }
};

test('Lorito: todos os comandos com visual mandam cartões válidos', async () => {
  const replies = await loritoReplies();
  check(replies);
  assert.deepEqual(replies.filter((r) => !(r.card?.anime in LOOKS)).map((r) => r.command), [], 'todo cartão dele é anime');
  const rank = replies.find((r) => r.command === 'rank').card;
  assert.equal(rank.rows[0].ratio, 1, 'o primeiro enche a barra');
  assert.ok(rank.rows.every((r, i) => i === 0 || r.ratio <= rank.rows[i - 1].ratio));
});

test('Groove: música, fila, busca e ajuda mandam cartões válidos', async () => {
  const replies = await grooveReplies();
  check(replies);
  const np = replies.find((r) => r.command === '!np').card;
  assert.equal(np.video, 'dQw4w9WgXcQ');
  assert.ok(Math.abs(np.progress.value - 83 / 213) < 0.02);
  assert.equal(replies.find((r) => r.command === '!fila').card.rows.length, 3);
assert.equal(replies.find((r) => r.command === '!pause').card.anime, 'groove-dorme');
  assert.deepEqual([...new Set(replies.filter((r) => !(r.card?.anime in GROOVE_LOOKS)).map((r) => r.content.slice(0, 2)))], ['🔎'], 'só o "Procurando" fica em texto');
});

test('Groove: resposta curta vira cartão com a expressão certa', () => {
  assert.deepEqual(moodCard('⏩ **Pulada** 👍'), { anime: 'groove-dj', title: 'Pulada' });
  assert.deepEqual(moodCard('🔊 **Volume:** `80%`'), { anime: 'groove-dj', title: 'Volume', text: '`80%`' });
  assert.deepEqual(moodCard('🔊 **Volume em** `80%`'), { anime: 'groove-dj', title: 'Volume', text: '**Volume em** `80%`' });
  assert.deepEqual(moodCard('❌ **Use:** `!play <música>`'), { anime: 'groove-erro', title: 'Assim, ó!', text: '`!play <música>`' });
  assert.deepEqual(moodCard('❌ **Você precisa estar num canal de voz para usar este comando.**'), {
    anime: 'groove-erro',
    title: 'Não rolou!',
    text: '**Você precisa estar num canal de voz para usar este comando.**',
  });
  assert.deepEqual(moodCard('⚠️ `Música` não toca fora do YouTube.'), { anime: 'groove-erro', title: 'Quase!', text: '`Música` não toca fora do YouTube.' });
  assert.equal(moodCard('🔎 **Procurando** `x`'), undefined);
  assert.equal(moodCard('Meu prefixo aqui é `!`.'), undefined);
});

test('o servidor aceita exatamente as expressões que o app sabe desenhar', () => {
  const drawn = [...Object.keys(LOOKS), ...Object.keys(GROOVE_LOOKS)].sort();
  assert.deepEqual([...cardSchema.shape.anime.unwrap().options].sort(), drawn);
  for (const [name, look] of Object.entries(LOOKS)) assert.doesNotMatch(loritoAnime('t', look), /undefined|NaN/, name);
  for (const [name, look] of Object.entries(GROOVE_LOOKS)) assert.doesNotMatch(grooveAnime('t', look), /undefined|NaN/, name);
});

test('as regras do cartão', () => {
  const ok = (card) => cardSchema.safeParse(card).success;
  assert.ok(ok({ title: 'Oi' }));
  assert.ok(!ok({}), 'título é obrigatório');
  assert.ok(!ok({ title: 'x', video: 'https://exemplo.com/a.png' }), 'a capa é só o id de um vídeo');
  assert.ok(!ok({ title: 'x', progress: { value: 2 } }));
  assert.ok(!('image' in cardSchema.parse({ title: 'x', image: 'https://exemplo.com/a.png' })), 'endereço de fora não passa');
  assert.match(cardText({ title: 'a', fields: [{ name: 'b', value: 'c' }], rows: [{ name: 'd' }], footer: 'e' }), /a\nb\nc\nd\ne/);
});
