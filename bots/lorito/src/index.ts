/**
 * Lorito 🦜: o bot que vem em todo servidor do OpenDiscord (o servidor liga este programa sozinho,
 * ver server/src/lorito.ts) e também um bot de exemplo que dá para rodar à parte, com o seu próprio
 * token (`npm run dev -w bots/lorito`). Comandos com prefixo (padrão "l!") ou mencionando o bot;
 * XP por conversa; sementes; boas-vindas; moderação.
 */
import { resolve } from 'node:path';
import { ApiError, Client } from './sdk/client.js';
import { PERM_NAMES } from './sdk/perms.js';
import type { Card, Message } from './sdk/types.js';
import { fileStorage, serverStorage, Store } from './store.js';
import { CATEGORIES, type Command, type Ctx, norm, plain, randomInt, UserError } from './framework.js';
import { levelOf, XP_COOLDOWN_MS, XP_MAX, XP_MIN } from './levels.js';
import { utilCommands } from './commands/util.js';
import { funCommands } from './commands/fun.js';
import { economyCommands } from './commands/economy.js';
import { levelCommands } from './commands/levels.js';
import { moderationCommands } from './commands/moderation.js';
import { configCommands, DEFAULT_WELCOME, fillWelcome } from './commands/config.js';

/** Ligado pelo servidor do OpenDiscord (o Lorito que vem em todo servidor), e não à mão. */
const EMBEDDED = process.env.LORITO_EMBUTIDO === '1';

if (!EMBEDDED) {
  try {
    process.loadEnvFile(resolve(import.meta.dirname, '../.env'));
  } catch {
    // sem .env: usa só as variáveis do ambiente
  }
}

const TOKEN = process.env.LORITO_TOKEN?.trim();
const BASE_URL = process.env.OPENDISCORD_URL?.trim() || 'http://localhost:3001';
/** Endereço que as pessoas abrem (links do l!avatar); padrão: o mesmo da API. */
const PUBLIC_URL = process.env.OPENDISCORD_PUBLIC_URL?.trim() || BASE_URL;
const DEFAULT_PREFIX = process.env.LORITO_PREFIX?.trim() || 'l!';
const DATA_FILE = resolve(import.meta.dirname, '..', process.env.LORITO_DATA?.trim() || 'data/lorito.json');
/** "servidor": guarda os dados no próprio OpenDiscord (sem disco); senão, no arquivo LORITO_DATA. */
const ON_SERVER = process.env.LORITO_STORAGE?.trim() === 'servidor';

if (!TOKEN) {
  console.error('[lorito] Falta o LORITO_TOKEN. Crie o bot em "Meus bots" e coloque o token no arquivo bots/lorito/.env.');
  process.exit(1);
}

const client = new Client({ baseUrl: BASE_URL, token: TOKEN, publicUrl: PUBLIC_URL });
const store = await Store.open(ON_SERVER ? serverStorage(client) : fileStorage(DATA_FILE)).catch((err: Error) => {
  console.error(`[lorito] não consegui ler os dados guardados: ${err.message}`);
  process.exit(1);
});

// --- Comandos ------------------------------------------------------------------------

/** Moderação e Configuração: o dono do servidor sempre pode; os outros, só com a permissão do comando. */
const LOCK_NOTE = '🔒 Moderação e Configuração: só o dono do servidor e quem tem a permissão de cada comando.';

const helpCommand: Command = {
  name: 'ajuda',
  aliases: ['help', 'comandos'],
  category: 'Utilidades',
  usage: '[comando | categoria]',
  description: 'Lista os comandos (ou explica um deles).',
  async run(ctx) {
    const query = ctx.args[0] ? norm(ctx.args[0]) : '';
    const cmd = query ? byName.get(query) : undefined;
    if (cmd) {
      const lines = [
        `## ${ctx.prefix}${cmd.name}`,
        cmd.description,
        `**Uso:** \`${ctx.prefix}${cmd.name}${cmd.usage ? ` ${cmd.usage}` : ''}\``,
        cmd.aliases?.length ? `**Também:** ${cmd.aliases.map((a) => `\`${a}\``).join(' ')}` : '',
        cmd.perm ? `**Precisa de:** ${PERM_NAMES[cmd.perm] ?? 'permissão especial'}` : '',
      ];
      return ctx.reply(lines.filter(Boolean).join('\n'), {
        anime: 'pisca',
        title: `${ctx.prefix}${cmd.name}`,
        subtitle: cmd.description,
        fields: [
          { name: 'Como usar', value: `\`${ctx.prefix}${cmd.name}${cmd.usage ? ` ${cmd.usage}` : ''}\``, wide: true },
          ...(cmd.aliases?.length ? [{ name: 'Também funciona', value: cmd.aliases.map((a) => `\`${a}\``).join(' ') }] : []),
          ...(cmd.perm ? [{ name: 'Precisa de', value: `🔒 ${PERM_NAMES[cmd.perm] ?? 'permissão especial'}` }] : []),
        ],
      });
    }
    const category = CATEGORIES.find((c) => norm(c.name) === query);
    if (category) {
      const inside = commands.filter((c) => c.category === category.name);
      const lines = inside.map((c) => `${c.perm ? '🔒 ' : ''}\`${ctx.prefix}${c.name}${c.usage ? ` ${c.usage}` : ''}\` · ${c.description}`);
      const locked = inside.some((c) => c.perm);
      return ctx.reply(`## ${category.emoji} ${category.name}\n${lines.join('\n')}${locked ? `\n${LOCK_NOTE}` : ''}`, {
        anime: 'pisca',
        title: category.name,
        subtitle: `${inside.length} comandos`,
        fields: inside.map((c) => ({ name: `${c.perm ? '🔒 ' : ''}${ctx.prefix}${c.name}${c.usage ? ` ${c.usage}` : ''}`, value: c.description, wide: true })),
        ...(locked ? { footer: LOCK_NOTE } : {}),
      });
    }
    const lines = CATEGORIES.map((c) => {
      const names = commands.filter((x) => x.category === c.name).map((x) => `\`${x.name}\``);
      return `${c.emoji} **${c.name}:** ${names.join(' ')}`;
    });
    await ctx.reply(
      [
        '## 🦜 Comandos do Lorito',
        `Prefixo aqui: \`${ctx.prefix}\` (ou me mencione). Detalhes: \`${ctx.prefix}ajuda <comando>\` ou \`${ctx.prefix}ajuda <categoria>\`.`,
        ...lines,
        LOCK_NOTE,
      ].join('\n'),
      {
        anime: 'brilho',
        title: 'Comandos do Lorito',
        subtitle: `Escreva ${ctx.prefix} antes do comando, ou me mencione`,
        fields: CATEGORIES.map((c) => ({
          name: `${c.emoji} ${c.name}`,
          value: commands
            .filter((x) => x.category === c.name)
            .map((x) => `\`${x.name}\``)
            .join(' '),
        })),
        text: `Quer saber mais de um? \`${ctx.prefix}ajuda nivel\``,
        footer: LOCK_NOTE,
      },
    );
  },
};

const commands: Command[] = [
  helpCommand,
  ...utilCommands,
  ...funCommands,
  ...economyCommands,
  ...levelCommands,
  ...moderationCommands,
  ...configCommands,
];

const byName = new Map<string, Command>();
for (const c of commands) for (const n of [c.name, ...(c.aliases ?? [])]) byName.set(norm(n), c);

/** "comando:usuário" → quando pode usar de novo */
const cooldowns = new Map<string, number>();

const prefixOf = (serverId: string) => store.config(serverId).prefix ?? DEFAULT_PREFIX;

/** Texto do comando sem o prefixo (ou sem a menção ao Lorito); null se não for comando. */
function stripPrefix(content: string, prefix: string): string | null {
  const text = content.trim();
  const mention = text.match(/^<@!?([0-9a-zA-Z-]{1,64})>\s*/);
  if (mention && mention[1] === client.me.id) return text.slice(mention[0].length);
  if (text.toLowerCase().startsWith(prefix.toLowerCase())) return text.slice(prefix.length).trimStart();
  return null;
}

async function runCommand(message: Message, serverId: string, body: string, prefix: string) {
  const details = client.servers.get(serverId);
  const author = client.member(serverId, message.author.id);
  if (!details || !author) return;
  const reply = async (text: string, card?: Card) => {
    // "✅ Feito" sem visual próprio também ganha um.
    const done = text.startsWith('✅ ') ? ({ anime: 'pisca', title: 'Prontinho!', text: text.slice(2).trim() } satisfies Card) : undefined;
    await client.reply(message, text, card ?? done);
  };

  // Só a menção, sem comando: apresenta-se.
  if (!body) {
    await reply(`🦜 Oi, ${plain(author.displayName)}! Meu prefixo aqui é \`${prefix}\`. Veja tudo com \`${prefix}ajuda\`.`, {
      anime: 'feliz',
      title: `Oi, ${author.displayName}!`,
      text: `Meu prefixo aqui é \`${prefix}\`. Veja tudo com \`${prefix}ajuda\`.`,
    });
    return;
  }
  const [rawName = '', ...args] = body.split(/\s+/);
  const command = byName.get(norm(rawName));
  if (!command) return;

  if (command.perm && !client.can(serverId, author.id, command.perm)) {
    await reply(
      `🚫 \`${prefix}${command.name}\` é só para o dono do servidor e para quem tem a permissão **${PERM_NAMES[command.perm] ?? 'especial'}**.`,
    );
    return;
  }
  if (command.cooldownMs) {
    const key = `${command.name}:${author.id}`;
    const until = cooldowns.get(key) ?? 0;
    if (until > Date.now()) {
      await reply(`⏳ Calma! Espere ${Math.ceil((until - Date.now()) / 1000)}s para usar de novo.`);
      return;
    }
    cooldowns.set(key, Date.now() + command.cooldownMs);
  }

  const ctx: Ctx = {
    client,
    store,
    message,
    serverId,
    details,
    author,
    args,
    rest: body.slice(rawName.length).trim(),
    prefix,
    used: rawName,
    reply,
  };
  try {
    await command.run(ctx);
  } catch (err) {
    if (err instanceof UserError) {
      await reply(`⚠️ ${err.message}`, { anime: 'susto', title: 'Opa!', text: err.message }).catch(() => {});
    } else if (err instanceof ApiError) {
      console.warn(`[lorito] ${command.name}: API ${err.status} ${err.message}`);
      await reply(`⚠️ ${err.message}`, { anime: 'susto', title: 'Opa!', text: err.message }).catch(() => {});
    } else {
      console.error(`[lorito] erro em ${command.name}`, err);
      await reply('🪶 Ops, algo deu errado aqui. Tente de novo daqui a pouco.', { anime: 'choro', title: 'Deu ruim...', text: 'Algo deu errado aqui. Tente de novo daqui a pouco.' }).catch(() => {});
    }
  }
}

/** XP por conversa (no máximo uma vez por minuto) e aviso de nível novo. */
async function giveXp(message: Message, serverId: string) {
  const entry = store.xp(serverId, message.author.id);
  const now = Date.now();
  if (now - entry.last < XP_COOLDOWN_MS) return;
  const before = levelOf(entry.xp).level;
  entry.xp += randomInt(XP_MIN, XP_MAX);
  entry.last = now;
  store.save();
  const after = levelOf(entry.xp).level;
  if (after > before && store.config(serverId).levelUps !== false) {
    await client
      .send(message.channelId, `🎉 <@${message.author.id}> subiu para o **nível ${after}**! 🦜`, {
        card: { anime: 'poder', user: message.author.id, title: `Nível ${after}!`, text: `<@${message.author.id}> subiu de nível 🦜`, badge: '⭐ Subiu', tone: 'party' },
      })
      .catch((err: Error) => console.warn('[lorito] aviso de nível', err.message));
  }
}

client.on('message', (message) => {
  // Só mensagens de pessoas em canais de servidor (sem DMs, avisos do sistema, webhooks ou outros bots).
  const serverId = message.serverId;
  if (!serverId || message.type !== 'default' || message.webhookId || message.author.bot) return;
  const prefix = prefixOf(serverId);
  const body = stripPrefix(message.content, prefix);
  if (body !== null) {
    void runCommand(message, serverId, body, prefix);
    return;
  }
  void giveXp(message, serverId);
});

client.on('memberJoin', (serverId, member) => {
  const config = store.config(serverId);
  const details = client.servers.get(serverId);
  if (!config.welcomeChannelId || !details || member.bot) return;
  const text = fillWelcome(config.welcomeMessage ?? DEFAULT_WELCOME, {
    userId: member.id,
    name: member.displayName,
    server: details.server.name,
    members: details.members.length,
  });
  const card: Card = {
    anime: 'feliz',
    user: member.id,
    big: true,
    badge: 'Novo personagem!',
    title: member.displayName,
    subtitle: `Chegou em ${details.server.name}`,
    text,
    tone: 'party',
  };
  void client.send(config.welcomeChannelId, text, { card }).catch((err: Error) => console.warn('[lorito] boas-vindas', err.message));
});

client.on('serverJoin', (details) => {
  console.log(`[lorito] entrei em ${details.server.name}`);
  // Se o servidor tem canal de avisos, apresenta-se lá.
  const channelId = details.server.systemChannelId ?? details.channels.find((c) => c.type === 'text')?.id;
  if (channelId) {
    void client
      .send(channelId, `🦜 Oi, pessoal! Eu sou o **Lorito**. Digite \`${DEFAULT_PREFIX}ajuda\` para ver o que eu sei fazer.`, {
        card: {
          anime: 'feliz',
          title: 'Oi, pessoal! Eu sou o Lorito',
          text: `Brincadeiras, sementes, níveis, boas-vindas e moderação. Digite \`${DEFAULT_PREFIX}ajuda\` para ver o que eu sei fazer.`,
          tone: 'party',
        },
      })
      .catch(() => {});
  }
});

client.on('serverLeave', (serverId) => console.log(`[lorito] saí do servidor ${serverId}`));
client.on('error', (err) => console.error('[lorito]', err.message));
client.on('revoked', () => {
  console.error(
    EMBEDDED
      ? '[lorito] O token mudou (o servidor ligou outro Lorito); saindo.'
      : '[lorito] O token foi renovado ou o bot foi apagado. Coloque o token novo em bots/lorito/.env e rode de novo.',
  );
  void shutdown(1);
});

client.on('ready', () => {
  console.log(`[lorito] conectado como @${client.me.username} em ${client.servers.size} servidor(es) · prefixo ${DEFAULT_PREFIX}`);
});

let closing = false;
/** Grava os dados e sai. */
async function shutdown(code: number) {
  if (closing) return;
  closing = true;
  await store.flush();
  client.close();
  process.exit(code);
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void shutdown(0));
// Ligado pelo servidor: ele fecha o stdin ao parar (e o sistema fecha se o servidor cair).
if (EMBEDDED) {
  process.stdin.on('end', () => void shutdown(0));
  process.stdin.on('error', () => void shutdown(0));
  process.stdin.resume();
}

client.login().catch((err: Error) => {
  console.error(`[lorito] não consegui conectar em ${BASE_URL}: ${err.message}`);
  process.exit(1);
});
