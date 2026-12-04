/**
 * Moderação. O Lorito confere duas coisas: quem pediu tem a permissão e está acima do alvo
 * na hierarquia; e o próprio servidor confere se o Lorito (pelo cargo dele) pode fazer aquilo.
 */
import { ApiError } from '../sdk/client.js';
import { Perm } from '../sdk/perms.js';
import { type Command, type Ctx, duration, parseDuration, plain, requireMember, UserError } from '../framework.js';

const MAX_TIMEOUT_MS = 28 * 24 * 60 * 60 * 1000;

/** Confere hierarquia de quem pediu e explica erros de permissão do próprio Lorito. */
function checkTarget(ctx: Ctx, targetId: string, verb: string) {
  if (targetId === ctx.author.id) throw new UserError(`Você não pode ${verb} a si mesmo.`);
  if (targetId === ctx.client.me.id) throw new UserError(`Eu não vou ${verb} a mim mesmo! 🦜`);
  if (!ctx.client.outranks(ctx.serverId, ctx.author.id, targetId)) {
    throw new UserError(`Você só pode ${verb} quem está abaixo de você na hierarquia de cargos.`);
  }
}

/** Erro 403 do servidor = falta permissão ao Lorito (ou o cargo dele está abaixo do alvo). */
async function asLorito<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ApiError && err.status === 403) {
      throw new UserError(`Não consegui: ${err.message}\nConfira se o meu cargo tem a permissão e está acima do cargo da pessoa.`);
    }
    throw err;
  }
}

const reasonFrom = (ctx: Ctx, from: number) => ctx.args.slice(from).join(' ').trim();

export const moderationCommands: Command[] = [
  {
    name: 'limpar',
    aliases: ['clear', 'purge'],
    category: 'Moderação',
    usage: '<2 a 99>',
    description: 'Apaga as últimas mensagens deste canal.',
    perm: Perm.MANAGE_MESSAGES,
    cooldownMs: 5000,
    async run(ctx) {
      const n = Number(ctx.args[0]);
      if (!Number.isInteger(n) || n < 2 || n > 99) throw new UserError('Diga quantas mensagens apagar: de 2 a 99.');
      // +1: o próprio comando também sai.
      const messages = await asLorito(() => ctx.client.fetchMessages(ctx.message.channelId, n + 1));
      const ids = messages.filter((m) => m.type === 'default').map((m) => m.id);
      if (!ids.length) throw new UserError('Não achei mensagens para apagar.');
      await asLorito(() => ctx.client.bulkDelete(ctx.message.channelId, ids));
      const done = await ctx.client.send(ctx.message.channelId, `🧹 Apaguei **${ids.length - 1}** mensagens.`);
      setTimeout(() => void ctx.client.deleteMessage(done.id).catch(() => {}), 5000);
    },
  },
  {
    name: 'expulsar',
    aliases: ['kick'],
    category: 'Moderação',
    usage: '@pessoa [motivo]',
    description: 'Tira alguém do servidor (pode voltar com um convite).',
    perm: Perm.KICK_MEMBERS,
    async run(ctx) {
      const target = requireMember(ctx, ctx.args[0], 'quem expulsar');
      checkTarget(ctx, target.id, 'expulsar');
      await asLorito(() => ctx.client.kick(ctx.serverId, target.id));
      const reason = reasonFrom(ctx, 1);
      await ctx.reply(`👢 **${plain(target.displayName)}** foi expulso(a).${reason ? ` Motivo: ${plain(reason)}` : ''}`);
    },
  },
  {
    name: 'banir',
    aliases: ['ban'],
    category: 'Moderação',
    usage: '@pessoa [motivo]',
    description: 'Bane alguém do servidor (não volta nem com convite).',
    perm: Perm.BAN_MEMBERS,
    async run(ctx) {
      const target = requireMember(ctx, ctx.args[0], 'quem banir');
      checkTarget(ctx, target.id, 'banir');
      const reason = reasonFrom(ctx, 1);
      // O registro de auditoria mostra o Lorito como autor: o motivo diz quem pediu.
      await asLorito(() => ctx.client.ban(ctx.serverId, target.id, `${reason || 'Sem motivo'} (pedido por @${ctx.author.username})`));
      await ctx.reply(`🔨 **${plain(target.displayName)}** foi banido(a).${reason ? ` Motivo: ${plain(reason)}` : ''}`);
    },
  },
  {
    name: 'desbanir',
    aliases: ['unban'],
    category: 'Moderação',
    usage: '<id da pessoa>',
    description: 'Tira o banimento de alguém (use o id que aparece no registro de banidos).',
    perm: Perm.BAN_MEMBERS,
    async run(ctx) {
      const id = ctx.args[0]?.match(/^<@!?([0-9a-zA-Z-]{1,64})>$/)?.[1] ?? ctx.args[0];
      if (!id) throw new UserError('Diga o id da pessoa banida.');
      await asLorito(() => ctx.client.unban(ctx.serverId, id));
      await ctx.reply('✅ Banimento removido.');
    },
  },
  {
    name: 'castigo',
    aliases: ['timeout', 'mutar'],
    category: 'Moderação',
    usage: '@pessoa <tempo: 10m, 2h, 1d> [motivo]',
    description: 'Deixa alguém sem falar nem escrever por um tempo.',
    perm: Perm.MODERATE_MEMBERS,
    async run(ctx) {
      const target = requireMember(ctx, ctx.args[0], 'quem pôr de castigo');
      checkTarget(ctx, target.id, 'pôr de castigo');
      const ms = parseDuration(ctx.args[1]);
      if (!ms) throw new UserError('Diga por quanto tempo: `10m`, `2h` ou `1d`.');
      if (ms > MAX_TIMEOUT_MS) throw new UserError('O castigo pode durar no máximo 28 dias.');
      await asLorito(() => ctx.client.timeout(ctx.serverId, target.id, Date.now() + ms));
      const reason = reasonFrom(ctx, 2);
      await ctx.reply(`🔇 **${plain(target.displayName)}** ficou de castigo por **${duration(ms)}**.${reason ? ` Motivo: ${plain(reason)}` : ''}`);
    },
  },
  {
    name: 'tirarcastigo',
    aliases: ['untimeout', 'desmutar'],
    category: 'Moderação',
    usage: '@pessoa',
    description: 'Tira alguém do castigo antes da hora.',
    perm: Perm.MODERATE_MEMBERS,
    async run(ctx) {
      const target = requireMember(ctx, ctx.args[0], 'quem tirar do castigo');
      checkTarget(ctx, target.id, 'tirar do castigo');
      await asLorito(() => ctx.client.timeout(ctx.serverId, target.id, null));
      await ctx.reply(`🔊 **${plain(target.displayName)}** saiu do castigo.`);
    },
  },
];
