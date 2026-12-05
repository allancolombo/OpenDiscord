import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { botTokenOf, verifyBotToken } from './bots.js';
import { JWT_SECRET_ENV } from './config.js';
import { getOrCreateSetting, q } from './db.js';
import { HttpError } from './http.js';
import { getUser } from './repo.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      userId?: string;
      /** sessão do token (A2); null em tokens antigos, de antes das sessões */
      sessionId?: string | null;
      /** B2: autenticado com `Authorization: Bot <token>` */
      isBot?: boolean;
    }
  }
}

const scrypt = promisify(scryptCallback) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;

let jwtSecret: string | null = null;

/** Usa JWT_SECRET do ambiente ou um segredo gerado uma vez e guardado no banco. */
export async function initJwtSecret() {
  jwtSecret = JWT_SECRET_ENV ?? (await getOrCreateSetting('jwt_secret', () => randomBytes(48).toString('hex')));
}

function secret(): string {
  if (!jwtSecret) throw new Error('initJwtSecret() não foi chamado');
  return jwtSecret;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [saltHex, hashHex] = stored.split(':');
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Marca de "sem senha" (A6): conta criada pelo Google/GitHub, que nunca definiu uma. */
export const NO_PASSWORD = '!';

/** A conta tem senha? Contas criadas pelo Google/GitHub não têm até a pessoa definir uma (A6). */
export const hasPassword = (user: { password_hash: string }) => user.password_hash.includes(':');

/**
 * Confirmação de senha antes de ações sensíveis. Conta sem senha (A6) não tem o que confirmar:
 * a sessão aberta já é a prova (a pessoa pode definir uma senha em Conta e segurança).
 */
export async function confirmUserPassword(user: { password_hash: string }, password: string | undefined): Promise<boolean> {
  if (!hasPassword(user)) return true;
  return !!password && (await verifyPassword(password, user.password_hash));
}

// --- Sessões (A2) -------------------------------------------------------------

const SESSION_DAYS = 30;

/** Sessão de TV (modo TV): dura mais, já que ninguém digita senha na TV para entrar de novo. */
const TV_SESSION_DAYS = 180;

/**
 * Cria a sessão (um aparelho/navegador) e devolve o token dela. `tv`: a sessão é de uma TV
 * conectada pelo código (o aparelho é a TV, não quem confirmou pelo celular).
 */
export async function createSession(
  userId: string,
  req: Request,
  tv?: { userAgent: string | null; ip: string | null },
): Promise<string> {
  const id = randomBytes(16).toString('hex');
  const now = Date.now();
  await q.run(
    'INSERT INTO sessions (id, user_id, created_at, last_seen_at, user_agent, ip, kind) VALUES ($1, $2, $3, $3, $4, $5, $6)',
    id,
    userId,
    now,
    tv ? tv.userAgent : (req.headers['user-agent'] ?? '').slice(0, 300) || null,
    tv ? tv.ip : clientIp(req),
    tv ? 'tv' : 'app',
  );
  return jwt.sign({ sub: userId, sid: id }, secret(), { expiresIn: `${tv ? TV_SESSION_DAYS : SESSION_DAYS}d` });
}

export function clientIp(req: Request): string | null {
  return (req.ip ?? req.socket.remoteAddress ?? '').replace(/^::ffff:/, '') || null;
}

interface TokenInfo {
  userId: string;
  sessionId: string | null;
  /** emitido em (ms) */
  issuedAt: number;
  /** sessão de TV (modo TV): só assiste às transmissões */
  tv: boolean;
}

function decode(token: string): TokenInfo | null {
  try {
    const payload = jwt.verify(token, secret());
    if (typeof payload !== 'object' || typeof payload.sub !== 'string') return null;
    return {
      userId: payload.sub,
      sessionId: typeof payload.sid === 'string' ? payload.sid : null,
      issuedAt: (payload.iat ?? 0) * 1000,
      tv: false,
    };
  } catch {
    return null;
  }
}

/** Sessões válidas, lembradas por alguns segundos para não ir ao banco em toda requisição. */
const sessionCache = new Map<string, { userId: string; tv: boolean; until: number }>();
const lastSeenWrite = new Map<string, number>();

export function forgetSession(sessionId: string) {
  sessionCache.delete(sessionId);
}

/** Confere o token: assinatura, sessão ainda aberta (ou token antigo ainda aceito). */
export async function verifyToken(token: string): Promise<TokenInfo | null> {
  const info = decode(token);
  if (!info) return null;
  if (info.sessionId) {
    let cached = sessionCache.get(info.sessionId);
    if (!cached || cached.until < Date.now()) {
      const row = await q.one<{ user_id: string; kind: string }>('SELECT user_id, kind FROM sessions WHERE id = $1', info.sessionId);
      if (!row || row.user_id !== info.userId) {
        sessionCache.delete(info.sessionId);
        return null;
      }
      cached = { userId: row.user_id, tv: row.kind === 'tv', until: Date.now() + 30_000 };
      sessionCache.set(info.sessionId, cached);
    }
    info.tv = cached.tv;
    // "Visto por último": no máximo uma escrita a cada 5 minutos por sessão.
    const last = lastSeenWrite.get(info.sessionId) ?? 0;
    if (Date.now() - last > 5 * 60_000) {
      lastSeenWrite.set(info.sessionId, Date.now());
      void q.run('UPDATE sessions SET last_seen_at = $2 WHERE id = $1', info.sessionId, Date.now()).catch(() => {});
    }
    return info;
  }
  // Token antigo, sem sessão: vale até a pessoa trocar a senha ou encerrar as outras sessões.
  const user = await getUser(info.userId);
  if (!user || info.issuedAt < Number(user.sessions_reset_at)) return null;
  return info;
}

/** Quem está logado nesta requisição, sem exigir login (null se ninguém ou token inválido). */
export async function optionalUserId(req: Request): Promise<string | null> {
  const header = req.headers.authorization ?? '';
  const botToken = botTokenOf(header);
  if (botToken) return verifyBotToken(botToken);
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const info = token ? await verifyToken(token) : null;
  // Sessão de TV não age como a pessoa fora do modo TV.
  return info && !info.tv && (await getUser(info.userId)) ? info.userId : null;
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization ?? '';
  // B2: bot autenticado pelo token da aplicação (as rotas liberadas são filtradas em botGate).
  const botToken = botTokenOf(header);
  if (botToken) {
    const botId = await verifyBotToken(botToken);
    if (!botId) {
      next(new HttpError(401, 'Token de bot inválido'));
      return;
    }
    req.userId = botId;
    req.sessionId = null;
    req.isBot = true;
    next();
    return;
  }
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const info = token ? await verifyToken(token) : null;
  if (!info || !(await getUser(info.userId))) {
    next(new HttpError(401, 'Sessão inválida ou expirada'));
    return;
  }
  // Modo TV: o token da TV só serve para as rotas da TV (requireTvAuth).
  if (info.tv) {
    next(new HttpError(403, 'Esta sessão é de uma TV: ela só assiste às transmissões.'));
    return;
  }
  req.userId = info.userId;
  req.sessionId = info.sessionId;
  next();
}

/** Rotas do modo TV: só aceitam o token de uma TV conectada. */
export async function requireTvAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const info = token ? await verifyToken(token) : null;
  if (!info?.tv || !info.sessionId || !(await getUser(info.userId))) {
    next(new HttpError(401, 'Esta TV foi desconectada.'));
    return;
  }
  req.userId = info.userId;
  req.sessionId = info.sessionId;
  next();
}
