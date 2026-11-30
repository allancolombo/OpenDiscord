import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { hashPassword, requireAuth, signToken, verifyPassword } from '../auth.js';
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
  res.status(201).json({ token: signToken(id), user: toPublicUser((await getUser(id))!) });
});

authRouter.post('/login', async (req, res) => {
  const body = parse(loginSchema, req.body);
  const user = await q.one<UserRow>('SELECT * FROM users WHERE lower(username) = lower($1)', body.username);
  if (!user || !(await verifyPassword(body.password, user.password_hash))) {
    throw new HttpError(401, 'Usuário ou senha incorretos');
  }
  res.json({ token: signToken(user.id), user: { ...toPublicUser(user), status: user.status } });
});

authRouter.get('/me', requireAuth, async (req, res) => {
  const user = (await getUser(currentUserId(req)))!;
  res.json({ ...toPublicUser(user), status: user.status });
});
