import { Perm } from '../sdk/perms.js';
import { channelMention, type Command, norm, plain, UserError } from '../framework.js';

export const DEFAULT_WELCOME = '🦜 Bem-vindo(a), {usuario}! Agora o **{servidor}** tem {membros} membros.';

/** Troca as variáveis da mensagem de boas-vindas. */
export function fillWelcome(template: string, vars: { userId: string; name: string; server: string; members: number }) {
  return template
    .replaceAll('{usuario}', `<@${vars.userId}>`)
    .replaceAll('{nome}', vars.name)
    .replaceAll('{servidor}', vars.server)
    .replaceAll('{membros}', String(vars.members));
}

export const configCommands: Command[] = [
  {
    name: 'prefixo',
    aliases: ['prefix'],
    category: 'Configuração',
    usage: '<novo prefixo>',
    description: 'Troca o prefixo dos comandos neste servidor.',
    perm: Perm.MANAGE_SERVER,
    async run(ctx) {
      const next = ctx.args[0];
      if (!next || next.length > 5) throw new UserError('Diga o novo prefixo (até 5 caracteres). Ex.: `!`');
      ctx.store.config(ctx.serverId).prefix = next;
      ctx.store.save();
      await ctx.reply(`✅ Prefixo trocado. Agora é \`${next}ajuda\`. (Me mencionar também funciona.)`);
    },
  },
  {
    name: 'boasvindas',
    aliases: ['welcome', 'bemvindo'],
    category: 'Configuração',
    usage: '#canal [mensagem]  |  desligar',
    description: 'Manda uma mensagem quando alguém entra. Use {usuario}, {nome}, {servidor} e {membros}.',
    perm: Perm.MANAGE_SERVER,
    async run(ctx) {
      const config = ctx.store.config(ctx.serverId);
      const first = ctx.args[0];
      if (!first) {
        const status = config.welcomeChannelId
          ? `ligadas em ${channelMention(config.welcomeChannelId)}:\n> ${plain(config.welcomeMessage ?? DEFAULT_WELCOME)}`
          : 'desligadas.';
        return ctx.reply(`👋 Boas-vindas ${status}\nPara mudar: \`${ctx.prefix}boasvindas #canal mensagem\` ou \`${ctx.prefix}boasvindas desligar\`.`);
      }
      if (['desligar', 'off', 'nao'].includes(norm(first))) {
        config.welcomeChannelId = null;
        ctx.store.save();
        return ctx.reply('👋 Boas-vindas desligadas.');
      }
      const channelId = first.match(/^<#([0-9a-zA-Z-]{1,64})>$/)?.[1] ?? first;
      const channel = ctx.details.channels.find((c) => c.id === channelId && c.type === 'text');
      if (!channel) throw new UserError('Mencione um canal de texto deste servidor. Ex.: `boasvindas #geral`');
      config.welcomeChannelId = channel.id;
      const message = ctx.rest.slice(ctx.rest.indexOf(first) + first.length).trim();
      if (message) config.welcomeMessage = message.slice(0, 1000);
      ctx.store.save();
      const preview = fillWelcome(config.welcomeMessage ?? DEFAULT_WELCOME, {
        userId: ctx.author.id,
        name: ctx.author.displayName,
        server: ctx.details.server.name,
        members: ctx.details.members.length,
      });
      await ctx.reply(`✅ Boas-vindas em ${channelMention(channel.id)}. Vai ficar assim:\n> ${preview}`);
    },
  },
  {
    name: 'avisosnivel',
    aliases: ['levelup'],
    category: 'Configuração',
    usage: 'ligar | desligar',
    description: 'Liga ou desliga o aviso de quando alguém sobe de nível.',
    perm: Perm.MANAGE_SERVER,
    async run(ctx) {
      const v = norm(ctx.args[0] ?? '');
      if (!['ligar', 'desligar', 'on', 'off'].includes(v)) throw new UserError('Use `avisosnivel ligar` ou `avisosnivel desligar`.');
      ctx.store.config(ctx.serverId).levelUps = v === 'ligar' || v === 'on';
      ctx.store.save();
      await ctx.reply(v === 'ligar' || v === 'on' ? '⭐ Avisos de nível ligados.' : '⭐ Avisos de nível desligados.');
    },
  },
];
