import { type Command, fmt, findMember, plain, when } from '../framework.js';

const started = Date.now();

export const utilCommands: Command[] = [
  {
    name: 'ping',
    category: 'Utilidades',
    description: 'Mostra se o Lorito está acordado e quanto a API demora para responder.',
    async run(ctx) {
      const t0 = performance.now();
      await ctx.client.api('GET', '/limits');
      const api = Math.round(performance.now() - t0);
      const gateway = Math.max(0, Date.now() - Number(ctx.message.createdAt));
      await ctx.reply(`🏓 Pong! API: **${api} ms** · mensagem chegou em **${gateway} ms**`, {
        anime: 'poder',
        title: 'Pong!',
        fields: [
          { name: 'Resposta do servidor', value: `**${api} ms**` },
          { name: 'Sua mensagem chegou em', value: `**${gateway} ms**` },
        ],
      });
    },
  },
  {
    name: 'avatar',
    aliases: ['foto'],
    category: 'Utilidades',
    usage: '[@pessoa]',
    description: 'Mostra a foto de perfil de alguém (ou a sua).',
    async run(ctx) {
      const who = findMember(ctx, ctx.args[0], ctx.author);
      if (!who) return ctx.reply('Não achei essa pessoa por aqui. 🦜');
      const url = ctx.client.url(who.avatarUrl);
      await ctx.reply(url ? `🖼️ Foto de **${plain(who.displayName)}**: ${url}` : `**${plain(who.displayName)}** ainda não tem foto de perfil.`, {
        anime: 'brilho',
        user: who.id,
        big: true,
        title: who.displayName,
        subtitle: `@${who.username}`,
        ...(url ? { text: `[Abrir a foto](${url})` } : { footer: 'Ainda sem foto de perfil' }),
      });
    },
  },
  {
    name: 'usuario',
    aliases: ['userinfo', 'quem'],
    category: 'Utilidades',
    usage: '[@pessoa]',
    description: 'Informações de alguém no servidor: conta, cargos e quando entrou.',
    async run(ctx) {
      const who = findMember(ctx, ctx.args[0], ctx.author);
      if (!who) return ctx.reply('Não achei essa pessoa por aqui. 🦜');
      const roles = ctx.details.roles
        .filter((r) => !r.isDefault && who.roleIds.includes(r.id))
        .sort((a, b) => b.position - a.position)
        .map((r) => `\`${plain(r.name)}\``);
      const owner = ctx.details.server.ownerId === who.id;
      const lines = [
        `## ${who.bot ? '🤖' : '👤'} ${plain(who.displayName)}`,
        `**Usuário:** @${who.username}${who.bot ? ' (bot)' : ''}${owner ? ' · 👑 dono do servidor' : ''}`,
        `**Entrou no servidor:** ${when(Number(who.joinedAt), 'D')} (${when(Number(who.joinedAt))})`,
        `**Cargos:** ${roles.length ? roles.join(' ') : 'nenhum'}`,
        `**Id:** \`${who.id}\``,
      ];
      await ctx.reply(lines.join('\n'), {
        anime: 'pisca',
        user: who.id,
        title: who.displayName,
        subtitle: `@${who.username}`,
        ...(owner ? { badge: '👑 Dono' } : who.bot ? { badge: '🤖 Bot' } : {}),
        fields: [
          { name: 'Entrou no servidor', value: `${when(Number(who.joinedAt), 'D')} (${when(Number(who.joinedAt))})`, wide: true },
          { name: 'Cargos', value: roles.length ? roles.slice(0, 15).join(' ') : 'nenhum', wide: true },
        ],
        footer: `Id: ${who.id}`,
      });
    },
  },
  {
    name: 'servidor',
    aliases: ['serverinfo'],
    category: 'Utilidades',
    description: 'Informações deste servidor.',
    async run(ctx) {
      const d = ctx.details;
      const owner = d.members.find((m) => m.id === d.server.ownerId);
      const bots = d.members.filter((m) => m.bot).length;
      const text = d.channels.filter((c) => c.type === 'text').length;
      const voice = d.channels.filter((c) => c.type === 'voice').length;
      const lines = [
        `## 🏠 ${plain(d.server.name)}`,
        `**Dono:** ${owner ? plain(owner.displayName) : 'desconhecido'}`,
        `**Criado:** ${when(Number(d.server.createdAt), 'D')}`,
        `**Membros:** ${fmt(d.members.length - bots)} pessoas e ${fmt(bots)} ${bots === 1 ? 'bot' : 'bots'}`,
        `**Canais:** ${text} de texto · ${voice} de voz`,
        `**Cargos:** ${d.roles.filter((r) => !r.isDefault).length}`,
      ];
      await ctx.reply(lines.join('\n'), {
        anime: 'brilho',
        title: d.server.name,
        subtitle: `Dono: ${owner ? owner.displayName : 'desconhecido'}`,
        fields: [
          { name: 'Pessoas', value: `**${fmt(d.members.length - bots)}**` },
          { name: 'Bots', value: `**${fmt(bots)}**` },
          { name: 'Canais de texto', value: `**${text}**` },
          { name: 'Canais de voz', value: `**${voice}**` },
          { name: 'Cargos', value: `**${d.roles.filter((r) => !r.isDefault).length}**` },
          { name: 'Criado', value: when(Number(d.server.createdAt), 'D') },
        ],
      });
    },
  },
  {
    name: 'sobre',
    aliases: ['lorito', 'info'],
    category: 'Utilidades',
    description: 'Sobre o Lorito.',
    async run(ctx) {
      const lines = [
        '## 🦜 Oi, eu sou o Lorito!',
        'Um papagaio falante que ajuda a animar e cuidar do seu servidor: brincadeiras, sementes 🌻, níveis ⭐, boas-vindas e moderação.',
        `Estou em **${ctx.client.servers.size}** ${ctx.client.servers.size === 1 ? 'servidor' : 'servidores'} · acordado ${when(started)}.`,
        `Comece com \`${ctx.prefix}ajuda\`.`,
      ];
      await ctx.reply(lines.join('\n'), {
        anime: 'brilho',
        title: 'Oi, eu sou o Lorito!',
        text: `Um papagaio falante que ajuda a animar e cuidar do seu servidor.\nComece com \`${ctx.prefix}ajuda\`.`,
        fields: [
          { name: 'Servidores', value: `**${fmt(ctx.client.servers.size)}**` },
          { name: 'Acordado', value: when(started) },
        ],
      });
    },
  },
];
