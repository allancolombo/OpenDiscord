/**
 * B2: bots. Cada aplicação tem um usuário-bot (linha em `users` com `is_bot`), que entra nos
 * servidores como membro e usa a mesma API e o mesmo tempo real que as pessoas, autenticado
 * por `Authorization: Bot <token>`. O token só é mostrado ao criar ou renovar; o banco guarda o hash.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { q } from './db.js';
import { HttpError } from './http.js';

/** Ids dos usuários-bot ativos (poucos; ficam em memória para marcar `bot: true` sem mudar as consultas). */
const botIds = new Set<string>();

export const isBot = (userId: string | null | undefined) => !!userId && botIds.has(userId);

/** A conta do próprio Concord (concordAccount.ts): o app mostra o selo OFICIAL no lugar de BOT. */
let officialId: string | null = null;
export const isOfficial = (userId: string | null | undefined) => !!userId && userId === officialId;
export function rememberOfficial(id: string) {
  officialId = id;
}

export async function loadBots() {
  const rows = await q.all<{ id: string }>('SELECT id FROM users WHERE is_bot AND deleted_at IS NULL');
  botIds.clear();
  for (const r of rows) botIds.add(r.id);
}

export function rememberBot(id: string) {
  botIds.add(id);
}

/** Bot apagado: deixa de ser bot e o token para de valer na hora. */
export function forgetBot(id: string) {
  botIds.delete(id);
  forgetBotTokens(id);
}

/** Token renovado: o antigo para de valer na hora (sem esperar o cache). */
export function forgetBotTokens(id: string) {
  for (const [key, entry] of tokenCache) if (entry.botId === id) tokenCache.delete(key);
}

// --- Token --------------------------------------------------------------------

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** `<id do bot em base64url>.<segredo>`: o começo diz de quem é o token sem ir ao banco. */
export function makeBotToken(botId: string): string {
  return `${Buffer.from(botId).toString('base64url')}.${randomBytes(32).toString('base64url')}`;
}

/** Tokens válidos, lembrados por alguns segundos para não ir ao banco em toda requisição. */
const tokenCache = new Map<string, { botId: string; until: number }>();

/** Confere um token de bot; devolve o id do usuário-bot ou null. */
export async function verifyBotToken(token: string): Promise<string | null> {
  const dot = token.indexOf('.');
  if (dot <= 0 || token.length > 200) return null;
  let botId: string;
  try {
    botId = Buffer.from(token.slice(0, dot), 'base64url').toString('utf8');
  } catch {
    return null;
  }
  if (!/^[A-Za-z0-9-]{1,64}$/.test(botId)) return null;
  const hashed = hashToken(token);
  const cached = tokenCache.get(hashed);
  if (cached && cached.until > Date.now()) return cached.botId;
  const row = await q.one<{ token_hash: string }>(
    `SELECT a.token_hash FROM applications a JOIN users u ON u.id = a.id
      WHERE a.id = $1 AND u.is_bot AND u.deleted_at IS NULL`,
    botId,
  );
  if (!row || !timingSafeEqual(Buffer.from(row.token_hash, 'hex'), Buffer.from(hashed, 'hex'))) {
    tokenCache.delete(hashed);
    return null;
  }
  tokenCache.set(hashed, { botId, until: Date.now() + 30_000 });
  return botId;
}

/** O cabeçalho Authorization é de bot? */
export const botTokenOf = (header: string | undefined) => (header?.startsWith('Bot ') ? header.slice(4).trim() : null);

// --- O que um bot pode chamar ---------------------------------------------------

/**
 * Rotas liberadas para bots (caminho relativo a /api). Tudo o mais é só para pessoas:
 * conta, senha, sessões, amigos, conversas privadas, preferências, administração e as próprias aplicações.
 * Cada rota continua conferindo as permissões do bot no servidor, como faria com uma pessoa.
 */
const ID = '[^/]+';
const BOT_ROUTES: [method: string, path: RegExp][] = [
  ['GET', /^\/auth\/me$/],
  ['GET', /^\/(media|attachments)\/.+$/],
  ['GET', /^\/limits$/],
  ['PATCH', /^\/me\/status$/],
  ['GET', new RegExp(`^/users/${ID}/profile$`)],
  // Armazenamento do bot (routes/botStorage.ts)
  ['GET', /^\/bots\/@me\/storage$/],
  ['PUT', /^\/bots\/@me\/storage$/],
  // Servidores
  ['GET', /^\/servers$/],
  ['GET', new RegExp(`^/servers/${ID}$`)],
  ['PATCH', new RegExp(`^/servers/${ID}$`)],
  ['POST', new RegExp(`^/servers/${ID}/leave$`)],
  ['GET', new RegExp(`^/servers/${ID}/(emojis|audit-log|search|invites|webhooks|bans)$`)],
  ['POST', new RegExp(`^/servers/${ID}/(roles|bans|invites|channels)$`)],
  // Canais
  ['PATCH', new RegExp(`^/channels/${ID}$`)],
  ['DELETE', new RegExp(`^/channels/${ID}$`)],
  ['GET', new RegExp(`^/channels/${ID}/(messages|pins)$`)],
  ['POST', new RegExp(`^/channels/${ID}/(messages|messages/bulk-delete|attachments|webhooks)$`)],
  ['PUT', new RegExp(`^/channels/${ID}/pins/\\d+$`)],
  ['DELETE', new RegExp(`^/channels/${ID}/pins/\\d+$`)],
  // Mensagens, reações e anexos
  ['PATCH', /^\/messages\/\d+$/],
  ['DELETE', new RegExp(`^/messages/\\d+(/embeds|/attachments/${ID}|/reactions(/${ID})?)?$`)],
  ['PUT', new RegExp(`^/messages/\\d+/reactions/${ID}$`)],
  ['DELETE', new RegExp(`^/attachments/${ID}$`)],
  // Cargos e moderação
  ['PATCH', new RegExp(`^/roles/${ID}$`)],
  ['DELETE', new RegExp(`^/roles/${ID}$`)],
  ['POST', new RegExp(`^/roles/${ID}/move$`)],
  ['PUT', new RegExp(`^/servers/${ID}/members/${ID}/roles$`)],
  ['PATCH', new RegExp(`^/servers/${ID}/members/${ID}/(nickname|voice|timeout)$`)],
  ['POST', new RegExp(`^/servers/${ID}/members/${ID}/disconnect$`)],
  ['DELETE', new RegExp(`^/servers/${ID}/members/${ID}$`)],
  ['DELETE', new RegExp(`^/servers/${ID}/bans/${ID}$`)],
];

/** Fica antes de todas as rotas de /api: um token de bot só passa nas rotas da lista acima. */
export function botGate(req: Request, _res: Response, next: NextFunction) {
  if (!botTokenOf(req.headers.authorization)) {
    next();
    return;
  }
  const allowed = BOT_ROUTES.some(([method, path]) => method === req.method && path.test(req.path));
  next(allowed ? undefined : new HttpError(403, 'Bots não podem usar esta rota.'));
}
