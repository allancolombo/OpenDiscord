/**
 * Modo TV: a TV abre o Concord sem login e mostra um código (e um QR com ele). A pessoa
 * confirma o código no app (celular ou computador) e a TV fica conectada à conta dela,
 * numa sessão do tipo 'tv', que só assiste às transmissões dos amigos (ver realtime.ts).
 *
 * O pareamento fica só em memória: dura PAIR_TTL e some se o servidor reiniciar (a TV
 * pede outro código sozinha).
 */
import { randomBytes, randomInt } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { clientIp, createSession, forgetSession, requireTvAuth } from '../auth.js';
import { q } from '../db.js';
import { currentUserId, HttpError, parse } from '../http.js';
import { getUser, toPublicUser } from '../repo.js';
import * as rt from '../realtime.js';

/** Sem 0/O e 1/I: dá para ler de longe e digitar sem confundir. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
const PAIR_TTL = 10 * 60_000;
/** Teto de pareamentos abertos ao mesmo tempo (no servidor todo). */
const MAX_PENDING = 5000;
/** TVs conectadas por conta: a mais antiga sai quando passa disso. */
const MAX_TVS_PER_USER = 10;

interface Pairing {
  code: string;
  /** só a TV conhece: é com ele que ela busca o token depois da confirmação */
  secret: string;
  expiresAt: number;
  userAgent: string | null;
  ip: string | null;
  /** token da sessão criada na confirmação (entregue uma vez só) */
  token: string | null;
  /** alguém está confirmando agora (a sessão está sendo criada) */
  linking: boolean;
}

const bySecret = new Map<string, Pairing>();
const byCode = new Map<string, Pairing>();

function sweep() {
  const now = Date.now();
  for (const p of bySecret.values()) {
    if (p.expiresAt > now) continue;
    bySecret.delete(p.secret);
    byCode.delete(p.code);
  }
}
setInterval(sweep, 60_000).unref();

/** No máximo `max` pedidos por chave a cada `windowMs` (em memória). */
function limiter(max: number, windowMs: number, message: string) {
  const hits = new Map<string, number[]>();
  return (key: string) => {
    const now = Date.now();
    const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= max) throw new HttpError(429, message);
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 10_000) hits.clear();
  };
}
/** Uma TV pede um código novo a cada 10 min; a folga cobre recarregar a página e várias TVs na mesma casa. */
const pairLimit = limiter(30, 10 * 60_000, 'Muitos códigos pedidos daqui. Espere alguns minutos.');
/** Conferir/confirmar códigos: poucas tentativas por pessoa (o código não dá para adivinhar no chute). */
const linkLimit = limiter(15, 10 * 60_000, 'Muitas tentativas. Espere alguns minutos e confira o código na TV.');

const newCode = () => Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');

/** "abcd-efgh", "ABCD EFGH" → "ABCDEFGH" */
const normalizeCode = (raw: string) => raw.toUpperCase().replace(/[^A-Z0-9]/g, '');

function pendingByCode(raw: string): Pairing {
  const p = byCode.get(normalizeCode(raw));
  if (!p || p.expiresAt <= Date.now()) throw new HttpError(404, 'Código não encontrado ou expirado. Confira o código que aparece na TV.');
  return p;
}

/** "Samsung (Tizen)", "LG (webOS)"…, a partir do User-Agent da TV. */
export function describeTv(ua: string | null): string {
  if (!ua) return 'TV';
  if (/Tizen/i.test(ua)) return 'Samsung (Tizen)';
  if (/Web0S|webOS|NetCast/i.test(ua)) return 'LG (webOS)';
  if (/AFT[A-Z]/.test(ua)) return 'Fire TV';
  if (/CrKey/.test(ua)) return 'Chromecast';
  if (/BRAVIA/i.test(ua)) return 'Sony Bravia';
  if (/VIDAA|Hisense/i.test(ua)) return 'Hisense';
  if (/Roku/i.test(ua)) return 'Roku';
  if (/PhilipsTV/i.test(ua)) return 'Philips';
  if (/Android TV|GoogleTV|BRAVIA|SmartTV|SMART-TV/i.test(ua)) return /Android/i.test(ua) ? 'Android TV' : 'Smart TV';
  if (/Android/i.test(ua)) return 'Android';
  if (/Windows/.test(ua)) return 'Navegador no Windows';
  if (/Mac OS X|Macintosh/.test(ua)) return 'Navegador no macOS';
  if (/Linux/.test(ua)) return 'Navegador no Linux';
  return 'TV';
}

// --- Rotas da TV (sem login) ------------------------------------------------------------

export const tvPublicRouter = Router();

/** A TV pede um código para mostrar na tela. */
tvPublicRouter.post('/tv/pair', (req, res) => {
  pairLimit(clientIp(req) ?? '?');
  sweep();
  if (bySecret.size >= MAX_PENDING) throw new HttpError(503, 'Muitas TVs conectando agora. Tente de novo em instantes.');
  let code = newCode();
  while (byCode.has(code)) code = newCode();
  const pairing: Pairing = {
    code,
    secret: randomBytes(24).toString('hex'),
    expiresAt: Date.now() + PAIR_TTL,
    userAgent: (req.headers['user-agent'] ?? '').slice(0, 300) || null,
    ip: clientIp(req),
    token: null,
    linking: false,
  };
  bySecret.set(pairing.secret, pairing);
  byCode.set(code, pairing);
  res.status(201).json({ code, secret: pairing.secret, expiresAt: pairing.expiresAt });
});

const pollSchema = z.object({ secret: z.string().min(1).max(100) });

/** A TV pergunta se alguém já confirmou o código (a cada poucos segundos). */
tvPublicRouter.post('/tv/pair/poll', (req, res) => {
  const { secret } = parse(pollSchema, req.body);
  const p = bySecret.get(secret);
  if (!p || (p.expiresAt <= Date.now() && !p.token)) {
    res.json({ status: 'expired' });
    return;
  }
  if (!p.token) {
    res.json({ status: 'pending' });
    return;
  }
  // Entregue: o pareamento acaba aqui (o token não sai de novo).
  bySecret.delete(p.secret);
  byCode.delete(p.code);
  res.json({ status: 'approved', token: p.token });
});

/** Quem está conectado nesta TV. */
tvPublicRouter.get('/tv/me', requireTvAuth, async (req, res) => {
  const user = await getUser(currentUserId(req));
  if (!user) throw new HttpError(401, 'Esta TV foi desconectada.');
  res.json({ user: toPublicUser(user) });
});

/** Desconectar a TV (pelo controle remoto). */
tvPublicRouter.post('/tv/logout', requireTvAuth, async (req, res) => {
  const userId = currentUserId(req);
  const sessionId = req.sessionId!;
  await q.run(`DELETE FROM sessions WHERE id = $1 AND user_id = $2 AND kind = 'tv'`, sessionId, userId);
  forgetSession(sessionId);
  rt.disconnectSessions(userId, { only: sessionId });
  res.status(204).end();
});

// --- Rotas do app (com login): conectar uma TV ------------------------------------------

export const tvLinkRouter = Router();

/** Confere o código antes de confirmar (o app mostra que aparelho é). */
tvLinkRouter.get('/tv/link/:code', (req, res) => {
  linkLimit(currentUserId(req));
  const p = pendingByCode(String(req.params.code));
  if (p.token || p.linking) throw new HttpError(409, 'Esta TV já foi conectada.');
  res.json({ code: p.code, device: describeTv(p.userAgent), expiresAt: p.expiresAt });
});

const linkSchema = z.object({ code: z.string('Informe o código da TV').min(1, 'Informe o código da TV').max(32) });

/** Confirma: cria a sessão de TV e a entrega para a TV na próxima pergunta dela. */
tvLinkRouter.post('/tv/link', async (req, res) => {
  const userId = currentUserId(req);
  if (req.isBot) throw new HttpError(403, 'Bots não conectam TVs.');
  linkLimit(userId);
  const p = pendingByCode(parse(linkSchema, req.body).code);
  if (p.token || p.linking) throw new HttpError(409, 'Esta TV já foi conectada.');
  // Marca antes do await: duas confirmações seguidas não criam duas sessões.
  p.linking = true;
  try {
    p.token = await createSession(userId, req, { userAgent: p.userAgent, ip: p.ip });
  } finally {
    p.linking = false;
  }
  // A TV tem alguns minutos para buscar o token, mesmo se o código estava quase vencendo.
  p.expiresAt = Math.max(p.expiresAt, Date.now() + 2 * 60_000);
  // Muitas TVs na conta: encerra as mais antigas.
  const old = await q.all<{ id: string }>(
    `SELECT id FROM sessions WHERE user_id = $1 AND kind = 'tv' ORDER BY last_seen_at DESC OFFSET $2`,
    userId,
    MAX_TVS_PER_USER,
  );
  for (const o of old) {
    await q.run('DELETE FROM sessions WHERE id = $1', o.id);
    forgetSession(o.id);
    rt.disconnectSessions(userId, { only: o.id });
  }
  res.json({ ok: true, device: describeTv(p.userAgent) });
});
