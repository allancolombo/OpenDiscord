/**
 * Economia: sementes 🌻, a moedinha do Lorito. Valem em todos os servidores em que ele está
 * e não têm valor fora dele (é só brincadeira).
 */
import { type Command, duration, findMember, fmt, mention, parseAmount, plain, randomInt, requireMember, UserError, when } from '../framework.js';

const DAY = 24 * 60 * 60 * 1000;
const DAILY_MIN = 700;
const DAILY_MAX = 1300;
/** bônus por dia seguido (até 7 dias) */
const STREAK_BONUS = 100;
const MAX_BET = 100_000;

export const economyCommands: Command[] = [
  {
    name: 'diario',
    aliases: ['daily'],
    category: 'Economia',
    description: 'Pega suas sementes do dia. Dias seguidos dão bônus!',
    async run(ctx) {
      const wallet = ctx.store.wallet(ctx.author.id);
      const now = Date.now();
      const next = wallet.lastDaily + DAY;
      if (now < next) {
        return ctx.reply(`⏳ Você já pegou suas sementes hoje. Volte ${when(next)} (em ${duration(next - now)}).`, {
          anime: 'sono',
          title: 'Você já pegou as de hoje',
          text: `Volte ${when(next)}.`,
          progress: { value: Math.min(1, (now - wallet.lastDaily) / DAY), label: `Faltam ${duration(next - now)}` },
        });
      }
      // Até 48h depois do último ainda conta como "seguido".
      wallet.streak = now - wallet.lastDaily < 2 * DAY ? Math.min(wallet.streak + 1, 7) : 1;
      const amount = randomInt(DAILY_MIN, DAILY_MAX) + (wallet.streak - 1) * STREAK_BONUS;
      wallet.seeds += amount;
      wallet.lastDaily = now;
      ctx.store.save();
      const streak = wallet.streak > 1 ? ` 🔥 ${wallet.streak} dias seguidos (+${fmt((wallet.streak - 1) * STREAK_BONUS)})` : '';
      await ctx.reply(`🌻 Você ganhou **${fmt(amount)} sementes**!${streak}\nAgora você tem **${fmt(wallet.seeds)}**.`, {
        anime: 'feliz',
        title: `+${fmt(amount)} sementes`,
        subtitle: `Agora você tem ${fmt(wallet.seeds)}`,
        progress: {
          value: wallet.streak / 7,
          label: wallet.streak > 1 ? `🔥 ${wallet.streak} dias seguidos: +${fmt((wallet.streak - 1) * STREAK_BONUS)} de bônus` : 'Volte amanhã para ganhar bônus',
        },
        tone: 'party',
      });
    },
  },
  {
    name: 'sementes',
    aliases: ['saldo', 'carteira', 'bal'],
    category: 'Economia',
    usage: '[@pessoa]',
    description: 'Quantas sementes você (ou alguém) tem.',
    async run(ctx) {
      const who = findMember(ctx, ctx.args[0], ctx.author);
      if (!who) throw new UserError('Não achei essa pessoa por aqui.');
      const seeds = ctx.store.wallet(who.id).seeds;
      const me = who.id === ctx.author.id;
      await ctx.reply(`🌻 ${me ? 'Você tem' : `**${plain(who.displayName)}** tem`} **${fmt(seeds)} sementes**.`, {
        anime: 'pisca',
        user: who.id,
        title: `${fmt(seeds)} sementes`,
        subtitle: who.displayName,
      });
    },
  },
  {
    name: 'pagar',
    aliases: ['pay', 'transferir'],
    category: 'Economia',
    usage: '@pessoa <quantia>',
    description: 'Dá sementes para alguém.',
    cooldownMs: 3000,
    async run(ctx) {
      const to = requireMember(ctx, ctx.args[0], 'para quem');
      if (to.id === ctx.author.id) throw new UserError('Pagar para si mesmo não muda nada. 😅');
      if (to.bot) throw new UserError('Bots não guardam sementes.');
      const from = ctx.store.wallet(ctx.author.id);
      const amount = parseAmount(ctx.args[1], from.seeds);
      if (!amount) throw new UserError('Diga quanto: `pagar @pessoa 500` (ou `tudo`).');
      if (amount > from.seeds) throw new UserError(`Você só tem **${fmt(from.seeds)}** sementes.`);
      from.seeds -= amount;
      ctx.store.wallet(to.id).seeds += amount;
      ctx.store.save();
      const text = `${mention(ctx.author.id)} deu **${fmt(amount)} sementes** para ${mention(to.id)}!`;
      await ctx.reply(`💸 ${text}`, { anime: 'feliz', title: `${fmt(amount)} sementes`, text, tone: 'party' });
    },
  },
  {
    name: 'apostar',
    aliases: ['bet', 'aposta'],
    category: 'Economia',
    usage: '<quantia | tudo>',
    description: 'Cara ou coroa valendo sementes: ganhou, dobra; perdeu, perde.',
    cooldownMs: 5000,
    async run(ctx) {
      const wallet = ctx.store.wallet(ctx.author.id);
      const amount = parseAmount(ctx.args[0], Math.min(wallet.seeds, MAX_BET));
      if (!amount) throw new UserError('Diga quanto quer apostar: `apostar 200` (ou `tudo`).');
      if (amount > MAX_BET) throw new UserError(`O máximo por aposta é **${fmt(MAX_BET)}** sementes.`);
      if (amount > wallet.seeds) throw new UserError(`Você só tem **${fmt(wallet.seeds)}** sementes.`);
      const won = Math.random() < 0.5;
      wallet.seeds += won ? amount : -amount;
      ctx.store.save();
      await ctx.reply(
        won
          ? `🪙 Deu bom! Você ganhou **${fmt(amount)}** e agora tem **${fmt(wallet.seeds)}** sementes. 🎉`
          : `🪙 Não foi dessa vez… perdeu **${fmt(amount)}**. Sobraram **${fmt(wallet.seeds)}** sementes.`,
        {
          anime: won ? 'feliz' : 'choro',
          title: won ? `Deu bom! +${fmt(amount)}` : `Não foi dessa vez: −${fmt(amount)}`,
          subtitle: `${won ? 'Agora você tem' : 'Sobraram'} ${fmt(wallet.seeds)} sementes`,
          tone: won ? 'party' : 'bad',
        },
      );
    },
  },
  {
    name: 'ricos',
    aliases: ['ranksementes', 'topsementes'],
    category: 'Economia',
    description: 'Quem tem mais sementes neste servidor.',
    async run(ctx) {
      const here = new Set(ctx.details.members.filter((m) => !m.bot).map((m) => m.id));
      const top = ctx.store
        .wallets()
        .filter(([id, w]) => here.has(id) && w.seeds > 0)
        .sort((a, b) => b[1].seeds - a[1].seeds)
        .slice(0, 10);
      if (!top.length) return ctx.reply(`Ninguém tem sementes ainda. Comece com \`${ctx.prefix}diario\`! 🌱`);
      const medals = ['🥇', '🥈', '🥉'];
      // Nomes em vez de menções: o ranking não notifica ninguém.
      const name = (id: string) => plain(ctx.details.members.find((m) => m.id === id)?.displayName ?? 'alguém');
      const lines = top.map(([id, w], i) => `${medals[i] ?? `**${i + 1}.**`} **${name(id)}** · ${fmt(w.seeds)} 🌻`);
      const best = top[0]![1].seeds;
      await ctx.reply(`## 🌻 Mais ricos de ${plain(ctx.details.server.name)}\n${lines.join('\n')}`, {
        anime: 'campeao',
        title: 'Quem tem mais sementes',
        subtitle: ctx.details.server.name,
        rows: top.map(([id, w]) => ({
          user: id,
          name: ctx.details.members.find((m) => m.id === id)?.displayName ?? 'alguém',
          value: `${fmt(w.seeds)} 🌻`,
          ratio: w.seeds / best,
        })),
      });
    },
  },
];
