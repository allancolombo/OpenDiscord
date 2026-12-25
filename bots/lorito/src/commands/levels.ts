import { type Command, findMember, fmt, plain, progressBar, UserError } from '../framework.js';
import { levelOf } from '../levels.js';

export const levelCommands: Command[] = [
  {
    name: 'nivel',
    aliases: ['perfil', 'level', 'xp'],
    category: 'Níveis',
    usage: '[@pessoa]',
    description: 'Nível, XP e sementes de alguém neste servidor.',
    async run(ctx) {
      const who = findMember(ctx, ctx.args[0], ctx.author);
      if (!who) throw new UserError('Não achei essa pessoa por aqui.');
      if (who.bot) throw new UserError('Bots não ganham XP. 🤖');
      const entry = ctx.store.xp(ctx.serverId, who.id);
      const { level, into, need } = levelOf(entry.xp);
      const ranking = ctx.store
        .xpOf(ctx.serverId)
        .filter(([, e]) => e.xp > 0)
        .sort((a, b) => b[1].xp - a[1].xp);
      const pos = ranking.findIndex(([id]) => id === who.id);
      const lines = [
        `## ⭐ ${plain(who.displayName)}`,
        `**Nível ${level}** · ${pos >= 0 ? `#${pos + 1} no servidor` : 'sem posição ainda'}`,
        `${progressBar(into, need)} ${fmt(into)}/${fmt(need)} XP`,
        `🌻 ${fmt(ctx.store.wallet(who.id).seeds)} sementes`,
      ];
      await ctx.reply(lines.join('\n'), {
        anime: pos === 0 ? 'campeao' : 'pisca',
        user: who.id,
        title: who.displayName,
        subtitle: pos >= 0 ? `${pos + 1}º lugar em ${ctx.details.server.name}` : 'Ainda sem posição no ranking',
        badge: `Nível ${level}`,
        progress: { value: into / need, label: `${fmt(into)} de ${fmt(need)} XP para o nível ${level + 1}` },
        fields: [
          { name: 'XP total', value: `⭐ **${fmt(entry.xp)}**` },
          { name: 'Sementes', value: `🌻 **${fmt(ctx.store.wallet(who.id).seeds)}**` },
        ],
      });
    },
  },
  {
    name: 'rank',
    aliases: ['top', 'ranking'],
    category: 'Níveis',
    description: 'Quem mais conversa neste servidor (XP).',
    async run(ctx) {
      const here = new Map(ctx.details.members.map((m) => [m.id, m]));
      const top = ctx.store
        .xpOf(ctx.serverId)
        .filter(([id, e]) => here.has(id) && e.xp > 0)
        .sort((a, b) => b[1].xp - a[1].xp)
        .slice(0, 10);
      if (!top.length) return ctx.reply('Ninguém ganhou XP ainda. É só conversar! 💬');
      const medals = ['🥇', '🥈', '🥉'];
      const lines = top.map(([id, e], i) => {
        const { level } = levelOf(e.xp);
        return `${medals[i] ?? `**${i + 1}.**`} **${plain(here.get(id)!.displayName)}** · nível ${level} (${fmt(e.xp)} XP)`;
      });
      const best = top[0]![1].xp;
      await ctx.reply(`## ⭐ Ranking de ${plain(ctx.details.server.name)}\n${lines.join('\n')}`, {
        anime: 'campeao',
        title: 'Quem mais conversa',
        subtitle: ctx.details.server.name,
        rows: top.map(([id, e]) => ({ user: id, name: here.get(id)!.displayName, value: `Nível ${levelOf(e.xp).level} · ${fmt(e.xp)} XP`, ratio: e.xp / best })),
      });
    },
  },
];
