import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { createSession, forgetSession, hashPassword, requireAuth, verifyPassword } from '../auth.js';
import * as rt from '../realtime.js';
import { q } from '../db.js';
import { currentUserId, HttpError, parse } from '../http.js';
import { getUser, toPublicUser, type UserRow } from '../repo.js';

export const authRouter = Router();

const AVATAR_COLORS = ['#7c5cff', '#5b8cff', '#22b8cf', '#3ecf8e', '#f5b83d', '#ff8a4c', '#f2709c', '#c084fc'];

const registerSchema = z.object({
  username: z
    .string('Informe o nome de usuário')
    .trim()
    .min(3, 'O usuário precisa ter pelo menos 3 caracteres')
    .max(32, 'O usuário pode ter no máximo 32 caracteres')
    .regex(/^[a-zA-Z0-9_.]+$/, 'Use apenas letras, números, _ ou . no usuário'),
  password: z
    .string('Informe a senha')
    .min(6, 'A senha precisa ter pelo menos 6 caracteres')
    .max(128, 'Senha longa demais'),
  displayName: z.string().trim().max(32, 'O nome de exibição pode ter no máximo 32 caracteres').optional(),
});

const loginSchema = z.object({
  username: z.string('Informe o usuário').trim().min(1, 'Informe o usuário'),
  password: z.string('Informe a senha').min(1, 'Informe a senha'),
});

authRouter.post('/register', async (req, res) => {
  const body = parse(registerSchema, req.body);
  const passwordHash = await hashPassword(body.password);
  const id = randomUUID();
  const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)]!;
  try {
    await q.run(
      `INSERT INTO users (id, username, display_name, password_hash, avatar_color, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      id,
      body.username,
      body.displayName || body.username,
      passwordHash,
      color,
      Date.now(),
    );
  } catch (err) {
    if ((err as { code?: string }).code === '23505') throw new HttpError(409, 'Esse nome de usuário já está em uso');
    throw err;
  }
  res.status(201).json({ token: await createSession(id, req), user: toPublicUser((await getUser(id))!) });
});

authRouter.post('/login', async (req, res) => {
  const body = parse(loginSchema, req.body);
  const user = await q.one<UserRow>('SELECT * FROM users WHERE lower(username) = lower($1)', body.username);
  if (!user || !(await verifyPassword(body.password, user.password_hash))) {
    throw new HttpError(401, 'Usuário ou senha incorretos');
  }
  res.json({ token: await createSession(user.id, req), user: { ...toPublicUser(user), status: user.status } });
});

authRouter.get('/me', requireAuth, async (req, res) => {
  const user = (await getUser(currentUserId(req)))!;
  res.json({ ...toPublicUser(user), status: user.status });
});

// --- Sessões e senha (A2) ----------------------------------------------------------

/** "Chrome no Windows", a partir do User-Agent (sem bibliotecas: só os casos comuns). */
function describeDevice(ua: string | null): string {
  if (!ua) return 'Aparelho desconhecido';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\//.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : /OpenDiscord|Electron/.test(ua)
              ? 'App'
              : 'Navegador';
  const os = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad|iPod/.test(ua)
      ? 'iOS'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS X|Macintosh/.test(ua)
          ? 'macOS'
          : /CrOS/.test(ua)
            ? 'ChromeOS'
            : /Linux/.test(ua)
              ? 'Linux'
              : null;
  return os ? `${browser} no ${os}` : browser;
}

authRouter.get('/sessions', requireAuth, async (req, res) => {
  const rows = await q.all<{ id: string; created_at: string; last_seen_at: string; user_agent: string | null; ip: string | null }>(
    'SELECT id, created_at, last_seen_at, user_agent, ip FROM sessions WHERE user_id = $1 ORDER BY last_seen_at DESC',
    currentUserId(req),
  );
  res.json(
    rows.map((r) => ({
      id: r.id,
      current: r.id === req.sessionId,
      device: describeDevice(r.user_agent),
      ip: r.ip,
      createdAt: Number(r.created_at),
      lastSeenAt: Number(r.last_seen_at),
    })),
  );
});

async function endSession(userId: string, sessionId: string) {
  const n = await q.run('DELETE FROM sessions WHERE id = $1 AND user_id = $2', sessionId, userId);
  forgetSession(sessionId);
  rt.disconnectSessions(userId, { only: sessionId });
  return n;
}

/** Encerra todas as sessões menos a atual (e invalida tokens antigos, sem sessão). */
async function endOtherSessions(userId: string, keep: string | null | undefined) {
  const gone = await q.all<{ id: string }>(
    'DELETE FROM sessions WHERE user_id = $1 AND ($2::text IS NULL OR id <> $2) RETURNING id',
    userId,
    keep ?? null,
  );
  for (const g of gone) forgetSession(g.id);
  await q.run('UPDATE users SET sessions_reset_at = $2 WHERE id = $1', userId, Date.now());
  rt.disconnectSessions(userId, { exceptSession: keep ?? null });
  return gone.length;
}

authRouter.delete('/sessions/:id', requireAuth, async (req, res) => {
  const n = await endSession(currentUserId(req), String(req.params.id));
  if (!n) throw new HttpError(404, 'Sessão não encontrada');
  res.status(204).end();
});

authRouter.delete('/sessions', requireAuth, async (req, res) => {
  res.json({ ended: await endOtherSessions(currentUserId(req), req.sessionId) });
});

/** Sair: encerra só esta sessão. */
authRouter.post('/logout', requireAuth, async (req, res) => {
  if (req.sessionId) await endSession(currentUserId(req), req.sessionId);
  res.status(204).end();
});

/** Trocar a senha informando a atual; as outras sessões são encerradas. */
authRouter.post('/password', requireAuth, async (req, res) => {
  const me = currentUserId(req);
  const body = parse(
    z.object({
      current: z.string('Informe a senha atual').min(1, 'Informe a senha atual'),
      next: registerSchema.shape.password,
    }),
    req.body,
  );
  const user = (await getUser(me))!;
  if (!(await verifyPassword(body.current, user.password_hash))) throw new HttpError(400, 'A senha atual não confere.');
  if (body.current === body.next) throw new HttpError(400, 'A nova senha precisa ser diferente da atual.');
  await q.run('UPDATE users SET password_hash = $2 WHERE id = $1', me, await hashPassword(body.next));
  const ended = await endOtherSessions(me, req.sessionId);
  // Token antigo (sem sessão) também caiu: devolve um novo para este aparelho.
  const token = req.sessionId ? undefined : await createSession(me, req);
  res.json({ ok: true, endedSessions: ended, token });
});
