/** Peças comuns aos comandos do Lorito: contexto, erros amigáveis e utilitários de texto. */
import type { Client } from './sdk/client.js';
import type { Card, Member, Message, ServerDetails } from './sdk/types.js';
import type { Store } from './store.js';

export type Category = 'Utilidades' | 'Diversão' | 'Economia' | 'Níveis' | 'Moderação' | 'Configuração';

export const CATEGORIES: { name: Category; emoji: string }[] = [
  { name: 'Utilidades', emoji: '🧰' },
  { name: 'Diversão', emoji: '🎲' },
  { name: 'Economia', emoji: '🌻' },
  { name: 'Níveis', emoji: '⭐' },
  { name: 'Moderação', emoji: '🛡️' },
  { name: 'Configuração', emoji: '⚙️' },
];

export interface Ctx {
  client: Client;
  store: Store;
  message: Message;
  serverId: string;
  details: ServerDetails;
  /** quem mandou o comando (como membro do servidor) */
  author: Member;
  /** palavras depois do nome do comando */
  args: string[];
  /** o texto inteiro depois do nome do comando */
  rest: string;
  prefix: string;
  /** como o comando foi chamado (nome ou apelido) */
  used: string;
  /** `card`: o visual da resposta; `text` vale na notificação e em quem está com o app antigo */
  reply(text: string, card?: Card): Promise<void>;
}

export interface Command {
  name: string;
  aliases?: string[];
  category: Category;
  /** ex.: "<@pessoa> <quantia>" */
  usage?: string;
  description: string;
  /** permissão que quem usa precisa ter no servidor */
  perm?: number;
  /** espera entre usos, por pessoa */
  cooldownMs?: number;
  run(ctx: Ctx): Promise<unknown> | unknown;
}

/** Erro com mensagem para mostrar como está (uso errado, falta de sementes…). */
export class UserError extends Error {}

/** Para comparar nomes: sem acento e em minúsculas. */
export const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

export const mention = (userId: string) => `<@${userId}>`;
export const channelMention = (channelId: string) => `<#${channelId}>`;

/** Data que cada pessoa vê no próprio fuso. R = "há 2 horas", D = "4 de dezembro de 2026". */
export const when = (ms: number, style: 'R' | 'D' | 'f' = 'R') => `<t:${Math.floor(ms / 1000)}:${style}>`;

export const fmt = (n: number) => n.toLocaleString('pt-BR');

export const randomInt = (min: number, max: number) => min + Math.floor(Math.random() * (max - min + 1));

export const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;

/**
 * Acha um membro por menção (<@id>), id, @usuário, apelido ou nome.
 * Sem argumento devolve `fallback` (normalmente quem mandou o comando).
 */
export function findMember(ctx: Ctx, arg: string | undefined, fallback?: Member): Member | undefined {
  if (!arg) return fallback;
  const id = arg.match(/^<@!?([0-9a-zA-Z-]{1,64})>$/)?.[1] ?? arg;
  const members = ctx.details.members;
  const byId = members.find((m) => m.id === id);
  if (byId) return byId;
  const name = norm(arg.replace(/^@/, ''));
  return (
    members.find((m) => norm(m.username) === name) ??
    members.find((m) => norm(m.displayName) === name) ??
    members.find((m) => norm(m.displayName).startsWith(name) || norm(m.username).startsWith(name))
  );
}

export function requireMember(ctx: Ctx, arg: string | undefined, what = 'quem'): Member {
  if (!arg) throw new UserError(`Diga ${what}: mencione a pessoa (@nome).`);
  const m = findMember(ctx, arg);
  if (!m) throw new UserError(`Não achei ninguém chamado **${arg.replace(/[*_~`|]/g, '')}** neste servidor.`);
  return m;
}

/** "10m", "2h", "1d", "30s" ou só número (minutos) → ms. */
export function parseDuration(text: string | undefined): number | null {
  if (!text) return null;
  const m = norm(text).match(/^(\d{1,4})\s*(s|seg|m|min|h|d|dia|dias)?$/);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2] ?? 'm';
  const mult = unit.startsWith('s') ? 1000 : unit.startsWith('h') ? 3_600_000 : unit.startsWith('d') ? 86_400_000 : 60_000;
  return n > 0 ? n * mult : null;
}

/** Duração legível: 1h 30min. */
export function duration(ms: number): string {
  const total = Math.max(1, Math.round(ms / 60_000));
  const d = Math.floor(total / 1440);
  const h = Math.floor((total % 1440) / 60);
  const m = total % 60;
  return [d && `${d}d`, h && `${h}h`, m && `${m}min`].filter(Boolean).join(' ') || '1min';
}

/** Quantia: número, "1k", "2,5k" ou "tudo". */
export function parseAmount(text: string | undefined, all: number): number | null {
  if (!text) return null;
  const t = norm(text).replace(/\./g, '');
  if (t === 'tudo' || t === 'all') return all;
  const m = t.match(/^(\d+(?:,\d+)?)(k|mil)?$/);
  if (!m) return null;
  const n = Number(m[1]!.replace(',', '.')) * (m[2] ? 1000 : 1);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : null;
}

export const progressBar = (value: number, max: number, size = 12) => {
  const filled = Math.round((Math.min(value, max) / Math.max(max, 1)) * size);
  return `${'▰'.repeat(filled)}${'▱'.repeat(size - filled)}`;
};

/** Tira as marcações de formatação de um texto vindo de alguém (para citar sem quebrar a mensagem). */
export const plain = (s: string) => s.replace(/[*_~`|>]/g, '').replace(/@(everyone|here)/g, '@​$1');
