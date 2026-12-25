import { createHash } from 'node:crypto';
import { type Command, findMember, pick, plain, progressBar, randomInt, requireMember, UserError } from '../framework.js';

const ANSWERS = [
  'Com certeza! 🦜',
  'Pode apostar nisso.',
  'Meu bico diz que sim.',
  'Tudo indica que sim.',
  'Hmm… pergunta de novo depois do lanche.',
  'Ainda não sei, as penas estão confusas.',
  'Melhor não contar agora. 🤐',
  'Nem pensar!',
  'Acho que não.',
  'As nuvens dizem que não.',
  'Sim, mas com emoção.',
  'Talvez, se você pedir com jeitinho.',
];

/** Mesmo par, mesma porcentagem (não muda a cada vez). */
function shipScore(a: string, b: string): number {
  const key = [a, b].sort().join(':');
  return createHash('sha256').update(key).digest()[0]! % 101;
}

function shipName(a: string, b: string): string {
  const half = (s: string, first: boolean) => (first ? s.slice(0, Math.ceil(s.length / 2)) : s.slice(Math.floor(s.length / 2)));
  return `${half(a, true)}${half(b, false)}`;
}

export const funCommands: Command[] = [
  {
    name: 'moeda',
    aliases: ['caraoucoroa', 'coinflip'],
    category: 'Diversão',
    description: 'Joga uma moeda: cara ou coroa.',
    run: (ctx) => {
      const side = Math.random() < 0.5 ? 'cara' : 'coroa';
      return ctx.reply(`🪙 Deu **${side}**!`, { anime: 'brilho', title: `Deu ${side}!`, subtitle: 'A moeda girou, girou e caiu' });
    },
  },
  {
    name: 'dado',
    aliases: ['rolar', 'roll'],
    category: 'Diversão',
    usage: '[quantidade]d[lados]  (ex.: 2d6)',
    description: 'Rola dados. Sem nada, rola um dado de 6 lados.',
    async run(ctx) {
      const m = (ctx.args[0] ?? '1d6').toLowerCase().match(/^(\d{0,2})d(\d{1,4})$|^(\d{1,4})$/);
      if (!m) throw new UserError('Use assim: `2d6` (dois dados de 6 lados) ou só `20` (um dado de 20 lados).');
      const count = m[3] ? 1 : Number(m[1] || 1);
      const sides = Number(m[3] ?? m[2]);
      if (count < 1 || count > 20 || sides < 2 || sides > 1000) throw new UserError('Até 20 dados, de 2 a 1000 lados.');
      const rolls = Array.from({ length: count }, () => randomInt(1, sides));
      const total = rolls.reduce((a, b) => a + b, 0);
      await ctx.reply(count === 1 ? `🎲 Caiu **${total}** (d${sides})` : `🎲 ${rolls.join(' + ')} = **${total}** (${count}d${sides})`, {
        anime: rolls.every((r) => r === sides) ? 'poder' : rolls.every((r) => r === 1) ? 'choro' : 'brilho',
        title: String(total),
        subtitle: count === 1 ? `Um dado de ${sides} lados` : rolls.join(' + '),
        badge: `${count}d${sides}`,
        ...(count === 1 && rolls[0] === sides ? { tone: 'party' as const } : {}),
      });
    },
  },
  {
    name: 'escolher',
    aliases: ['escolha', 'choose'],
    category: 'Diversão',
    usage: 'opção 1, opção 2, opção 3',
    description: 'Não sabe o que escolher? O Lorito escolhe por você.',
    async run(ctx) {
      const options = ctx.rest
        .split(/\s*(?:,|\||\bou\b)\s*/i)
        .map((s) => s.trim())
        .filter(Boolean);
      if (options.length < 2) throw new UserError('Me dê pelo menos duas opções separadas por vírgula. Ex.: `pizza, lasanha, sushi`');
      const choice = pick(options);
      await ctx.reply(`🦜 Eu escolho… **${plain(choice)}**!`, { anime: 'pisca', title: choice, subtitle: `Escolhi entre ${options.length} opções` });
    },
  },
  {
    name: 'pergunta',
    aliases: ['8ball', 'bola'],
    category: 'Diversão',
    usage: '<pergunta de sim ou não>',
    description: 'Faça uma pergunta de sim ou não para o papagaio vidente.',
    async run(ctx) {
      if (!ctx.rest.trim()) throw new UserError('Faça uma pergunta! Ex.: `vai chover amanhã?`');
      const answer = pick(ANSWERS);
      await ctx.reply(`🔮 ${answer}`, { anime: 'mistico', title: answer, subtitle: ctx.rest.trim().slice(0, 200) });
    },
  },
  {
    name: 'ship',
    aliases: ['casal'],
    category: 'Diversão',
    usage: '@pessoa [@outra]',
    description: 'Quanto dois membros combinam? (sempre o mesmo resultado para o mesmo par)',
    async run(ctx) {
      const a = requireMember(ctx, ctx.args[0], 'com quem');
      const b = findMember(ctx, ctx.args[1], ctx.author)!;
      if (a.id === b.id) throw new UserError('Amor-próprio é 100%, sempre. 💖');
      const score = shipScore(a.id, b.id);
      const verdict =
        score >= 90 ? 'Casal perfeito! 💞' : score >= 70 ? 'Tem futuro! 💘' : score >= 45 ? 'Pode dar liga… 🤔' : score >= 20 ? 'Melhor como amigos. 🤝' : 'Água e óleo. 🫠';
      const lines = [
        `💗 **${plain(a.displayName)}** + **${plain(b.displayName)}** = **${plain(shipName(a.displayName, b.displayName))}**`,
        `${progressBar(score, 100)} **${score}%**`,
        verdict,
      ];
      await ctx.reply(lines.join('\n'), {
        anime: score >= 45 ? 'amor' : 'pisca',
        title: shipName(a.displayName, b.displayName),
        subtitle: verdict,
        badge: `${score}%`,
        progress: { value: score / 100 },
        rows: [a, b].map((m) => ({ user: m.id, name: m.displayName })),
        ...(score >= 90 ? { tone: 'party' as const } : {}),
      });
    },
  },
  {
    name: 'inverter',
    aliases: ['reverse'],
    category: 'Diversão',
    usage: '<texto>',
    description: 'Escreve o texto de trás para frente.',
    async run(ctx) {
      if (!ctx.rest.trim()) throw new UserError('Escreva um texto para inverter.');
      await ctx.reply(`🔁 ${plain([...ctx.rest].reverse().join(''))}`);
    },
  },
  {
    name: 'palmas',
    aliases: ['clap'],
    category: 'Diversão',
    usage: '<texto>',
    description: 'Coloca 👏 entre 👏 as 👏 palavras.',
    async run(ctx) {
      if (!ctx.args.length) throw new UserError('Escreva um texto.');
      await ctx.reply(plain(ctx.args.join(' 👏 ')));
    },
  },
  {
    name: 'abracar',
    aliases: ['abraco', 'hug'],
    category: 'Diversão',
    usage: '@pessoa',
    description: 'Dá um abraço em alguém.',
    async run(ctx) {
      const who = requireMember(ctx, ctx.args[0], 'quem você quer abraçar');
      if (who.id === ctx.author.id) return ctx.reply('🫂 O Lorito te dá um abraço de asas abertas!');
      await ctx.reply(`🫂 **${plain(ctx.author.displayName)}** deu um abraço apertado em **${plain(who.displayName)}**!`, {
        anime: 'amor',
        title: 'Abraço apertado!',
        rows: [ctx.author, who].map((m) => ({ user: m.id, name: m.displayName })),
        tone: 'party',
      });
    },
  },
];
