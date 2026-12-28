import { isReservedUsername, isSuperadmin } from '../superadmin.js';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { clientIp, confirmUserPassword, createSession, forgetSession, hasPassword, hashPassword, requireAuth, verifyPassword } from '../auth.js';
import * as rt from '../realtime.js';
import { PUBLIC_URL } from '../config.js';
import { emailConfigured, sendMail } from '../mail.js';
import { q, tx } from '../db.js';
import { currentUserId, HttpError, parse } from '../http.js';
import { getUser, toPublicUser, type UserRow } from '../repo.js';
import { broadcastUserUpdate, removeMember } from '../membership.js';
import { removeFromGroup } from './dms.js';
import { deleteMedia } from '../media.js';
import { deleteApplicationsOf } from '../applications.js';
import { describeTv } from './tv.js';
import { announceInvitedFriend, checkSignupInvite, consumeSignupInvite } from '../signupInvites.js';

export const authRouter = Router();

export const AVATAR_COLORS = ['#7c5cff', '#5b8cff', '#22b8cf', '#3ecf8e', '#f5b83d', '#ff8a4c', '#f2709c', '#c084fc'];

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
  /** Código de indicação (cadastro só por convite). */
  invite: z.string().max(40).optional(),
});

const loginSchema = z.object({
  username: z.string('Informe o usuário').trim().min(1, 'Informe o usuário'),
  password: z.string('Informe a senha').min(1, 'Informe a senha'),
});

authRouter.post('/register', async (req, res) => {
  const body = parse(registerSchema, req.body);
  if (isReservedUsername(body.username)) throw new HttpError(409, 'Esse nome de usuário já está em uso');
  await checkSignupInvite(body.invite, null);
  const passwordHash = await hashPassword(body.password);
  const id = randomUUID();
  const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)]!;
  let inviter: string | null = null;
  try {
    inviter = await tx(async (t) => {
      await t.run(
        `INSERT INTO users (id, username, display_name, password_hash, avatar_color, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        id,
        body.username,
        body.displayName || body.username,
        passwordHash,
        color,
        Date.now(),
      );
      return consumeSignupInvite(t, id, body.invite, null);
    });
  } catch (err) {
    if ((err as { code?: string }).code === '23505') throw new HttpError(409, 'Esse nome de usuário já está em uso');
    throw err;
  }
  announceInvitedFriend(inviter, id);
  res.status(201).json({ token: await createSession(id, req), user: selfView((await getUser(id))!) });
});

authRouter.post('/login', async (req, res) => {
  const body = parse(loginSchema, req.body);
  const user = await q.one<UserRow>('SELECT * FROM users WHERE lower(username) = lower($1)', body.username);
  if (!user || user.deleted_at || !(await verifyPassword(body.password, user.password_hash))) {
    throw new HttpError(401, 'Usuário ou senha incorretos');
  }
  // A5: entrar de novo reativa a conta desativada.
  const reactivated = !!user.disabled_at;
  if (reactivated) await q.run('UPDATE users SET disabled_at = NULL WHERE id = $1', user.id);
  const token = await createSession(user.id, req);
  // A1: avisa por e-mail se o acesso veio de um aparelho novo (não trava a resposta).
  void notifyNewLogin(user, req);
  res.json({ token, user: selfView(user), ...(reactivated ? { reactivated: true } : {}) });
});

/** Dados da própria conta: o perfil público mais o que só o dono vê. */
export const selfView = (user: UserRow) => ({
  ...toPublicUser(user),
  status: user.status,
  email: user.email,
  emailVerified: user.email_verified,
  emailEnabled: emailConfigured(),
  /** A6: false = conta criada pelo Google/GitHub que ainda não definiu senha */
  hasPassword: hasPassword(user),
});

authRouter.get('/me', requireAuth, async (req, res) => {
  res.json(selfView((await getUser(currentUserId(req)))!));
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
            : /Concord|OpenDiscord|Electron/.test(ua)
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
  const rows = await q.all<{ id: string; created_at: string; last_seen_at: string; user_agent: string | null; ip: string | null; kind: string }>(
    'SELECT id, created_at, last_seen_at, user_agent, ip, kind FROM sessions WHERE user_id = $1 ORDER BY last_seen_at DESC',
    currentUserId(req),
  );
  res.json(
    rows.map((r) => ({
      id: r.id,
      current: r.id === req.sessionId,
      device: r.kind === 'tv' ? `TV · ${describeTv(r.user_agent)}` : describeDevice(r.user_agent),
      tv: r.kind === 'tv',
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

/** A3: quantas trocas de nome de usuário cabem em USERNAME_WINDOW. */
export const USERNAME_LIMIT = 2;
export const USERNAME_WINDOW = 60 * 60 * 1000;

/** A3: trocar o nome de usuário (@) confirmando a senha; o nome antigo fica livre na hora. */
authRouter.post('/username', requireAuth, async (req, res) => {
  const me = currentUserId(req);
  const body = parse(
    z.object({
      username: registerSchema.shape.username,
      // A6: conta sem senha não tem o que confirmar.
      password: z.string('Informe a senha').max(200).optional(),
    }),
    req.body,
  );
  const user = (await getUser(me))!;
  if (!(await confirmUserPassword(user, body.password))) throw new HttpError(400, hasPassword(user) && !body.password ? 'Informe a senha' : 'A senha não confere.');
  if (body.username === user.username) throw new HttpError(400, 'Esse já é o seu nome de usuário.');
  // Só mudar maiúsculas/minúsculas não conta para o limite (e quem tem um nome reservado pode).
  const caseOnly = body.username.toLowerCase() === user.username.toLowerCase();
  if (!caseOnly && isReservedUsername(body.username) && !isSuperadmin(me)) throw new HttpError(409, 'Esse nome de usuário já está em uso');
  const since = Date.now() - USERNAME_WINDOW;
  const recent = await q.all<{ changed_at: string }>(
    'SELECT changed_at FROM username_changes WHERE user_id = $1 AND changed_at > $2 ORDER BY changed_at',
    me,
    since,
  );
  if (!caseOnly && recent.length >= USERNAME_LIMIT) {
    const retryAt = Number(recent[0]!.changed_at) + USERNAME_WINDOW;
    const minutes = Math.max(1, Math.ceil((retryAt - Date.now()) / 60000));
    throw new HttpError(429, `Você trocou o nome de usuário muitas vezes. Tente de novo em ${minutes} min.`);
  }
  try {
    await q.run('UPDATE users SET username = $2 WHERE id = $1', me, body.username);
  } catch (err) {
    if ((err as { code?: string }).code === '23505') throw new HttpError(409, 'Esse nome de usuário já está em uso');
    throw err;
  }
  if (!caseOnly) await q.run('INSERT INTO username_changes (user_id, old_name, changed_at) VALUES ($1, $2, $3)', me, user.username, Date.now());
  const updated = (await getUser(me))!;
  await broadcastUserUpdate(updated);
  res.json(toPublicUser(updated));
});

// --- Desativar ou excluir a conta (A5) ---------------------------------------

/** Dono de servidor precisa transferir ou excluir os servidores antes. */
async function requireNoOwnedServers(me: string) {
  const owned = await q.all<{ name: string }>('SELECT name FROM servers WHERE owner_id = $1 ORDER BY name', me);
  if (owned.length) {
    const names = owned.map((s) => `"${s.name}"`).join(', ');
    throw new HttpError(
      400,
      `Você é dono de ${owned.length === 1 ? 'um servidor' : `${owned.length} servidores`} (${names}). Transfira a propriedade ou exclua ${owned.length === 1 ? 'o servidor' : 'os servidores'} antes.`,
    );
  }
}

async function confirmPassword(me: string, password: unknown) {
  const { password: pw } = parse(z.object({ password: z.string('Informe a senha').max(200).optional() }), { password });
  const user = (await getUser(me))!;
  // A6: conta sem senha (Google/GitHub) confirma só com a sessão aberta.
  if (hasPassword(user) && !pw) throw new HttpError(400, 'Informe a senha');
  if (!(await confirmUserPassword(user, pw))) throw new HttpError(400, 'A senha não confere.');
  return user;
}

/** Desativar: some das listas de pedidos e conversas novas; volta ao entrar de novo. */
authRouter.post('/account/disable', requireAuth, async (req, res) => {
  const me = currentUserId(req);
  await confirmPassword(me, req.body?.password);
  await requireNoOwnedServers(me);
  await q.run('UPDATE users SET disabled_at = $2 WHERE id = $1', me, Date.now());
  await endOtherSessions(me, null);
  res.status(204).end();
});

/**
 * Excluir: a conta vira anônima ("Conta excluída") e não dá mais para entrar. As mensagens
 * ficam onde estão, com esse autor. Sai de todos os servidores e grupos, perde as amizades.
 */
authRouter.post('/account/delete', requireAuth, async (req, res) => {
  const me = currentUserId(req);
  const user = await confirmPassword(me, req.body?.password);
  await requireNoOwnedServers(me);
  // B2: os bots da pessoa saem dos servidores e deixam de funcionar.
  await deleteApplicationsOf(me);
  await tx(async (t) => {
    await t.run(
      `UPDATE users SET username = $2, display_name = 'Conta excluída', password_hash = '!', email = NULL, email_verified = FALSE,
              avatar_color = '#747f8d', avatar_id = NULL, banner_id = NULL, banner_color = NULL, profile_bg_id = NULL, bio = '', pronouns = '',
              favorite_game = NULL, profile_music = NULL,
              cs_text = NULL, cs_emoji = NULL, cs_expires = NULL, disabled_at = NULL, deleted_at = $3
        WHERE id = $1`,
      me,
      `conta_excluida_${me.replace(/-/g, '').slice(0, 12)}`,
      Date.now(),
    );
    await deleteMedia(t, user.avatar_id ?? null);
    await deleteMedia(t, user.banner_id ?? null);
    await deleteMedia(t, user.profile_bg_id ?? null);
    // A6: o Google/GitHub fica livre para criar ou conectar outra conta.
    await t.run('DELETE FROM oauth_accounts WHERE user_id = $1', me);
    await t.run('DELETE FROM voice_errors WHERE user_id = $1', me);
  });
  // Todos que ainda me veem passam a ver "Conta excluída".
  await broadcastUserUpdate((await getUser(me))!);
  for (const s of await q.all<{ server_id: string }>('SELECT server_id FROM members WHERE user_id = $1', me)) {
    await removeMember(s.server_id, me, 'leave');
  }
  const groups = await q.all<{ id: string; dm_owner_id: string | null; icon_id: string | null }>(
    `SELECT c.id, c.dm_owner_id, c.icon_id FROM channels c JOIN dm_participants p ON p.channel_id = c.id
      WHERE p.user_id = $1 AND c.dm_group`,
    me,
  );
  for (const g of groups) await removeFromGroup(g, me, me);
  const others = await q.all<{ id: string }>(
    'DELETE FROM relationships WHERE user_id = $1 OR target_id = $1 RETURNING CASE WHEN user_id = $1 THEN target_id ELSE user_id END AS id',
    me,
  );
  for (const o of new Set(others.map((x) => x.id))) rt.emitToUser(o, 'relationship:remove', { userId: me });
  await endOtherSessions(me, null);
  res.status(204).end();
});

/**
 * Trocar a senha informando a atual; as outras sessões são encerradas. Conta sem senha (A6, criada
 * pelo Google/GitHub) define a primeira sem informar nada: depois disso entra também com usuário e senha.
 */
authRouter.post('/password', requireAuth, async (req, res) => {
  const me = currentUserId(req);
  const body = parse(
    z.object({
      current: z.string('Informe a senha atual').max(200).optional(),
      next: registerSchema.shape.password,
    }),
    req.body,
  );
  const user = (await getUser(me))!;
  if (hasPassword(user)) {
    if (!body.current) throw new HttpError(400, 'Informe a senha atual');
    if (!(await verifyPassword(body.current, user.password_hash))) throw new HttpError(400, 'A senha atual não confere.');
    if (body.current === body.next) throw new HttpError(400, 'A nova senha precisa ser diferente da atual.');
  }
  await q.run('UPDATE users SET password_hash = $2 WHERE id = $1', me, await hashPassword(body.next));
  const ended = await endOtherSessions(me, req.sessionId);
  // Token antigo (sem sessão) também caiu: devolve um novo para este aparelho.
  const token = req.sessionId ? undefined : await createSession(me, req);
  res.json({ ok: true, endedSessions: ended, token });
});

// --- E-mail e recuperação de senha (A1) ---------------------------------------------

const VERIFY_TTL = 24 * 60 * 60_000;
const RESET_TTL = 30 * 60_000;
/** O código de vínculo de e-mail (A1) vale por 15 minutos. */
const CODE_TTL = 15 * 60_000;
const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');
const emailSchema = z.string('Informe o e-mail').trim().max(254, 'E-mail longo demais').email('E-mail inválido');

/** Limite simples em memória: no máximo `max` pedidos por chave a cada `windowMs`. */
export function limiter(max: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return (key: string) => {
    const now = Date.now();
    const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= max) throw new HttpError(429, 'Muitas tentativas. Espere alguns minutos e tente de novo.');
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 10_000) hits.clear();
  };
}
const mailLimit = limiter(5, 15 * 60_000);
/** Tentativas de confirmar o código (A1): trava força bruta dos 6 dígitos. */
const confirmLimit = limiter(10, 15 * 60_000);

async function issueToken(userId: string, kind: 'verify' | 'reset', email: string, ttl: number) {
  // Um link válido por vez para cada tipo: pedir outro invalida o anterior.
  await q.run('DELETE FROM email_tokens WHERE user_id = $1 AND kind = $2', userId, kind);
  const token = randomBytes(32).toString('base64url');
  await q.run(
    'INSERT INTO email_tokens (token_hash, user_id, kind, email, expires_at) VALUES ($1, $2, $3, $4, $5)',
    hashToken(token),
    userId,
    kind,
    email,
    Date.now() + ttl,
  );
  return token;
}

/** Consome um token (uso único). Devolve null se não existe, venceu ou é de outro tipo. */
async function takeToken(token: string, kind: 'verify' | 'reset') {
  const row = await q.one<{ user_id: string; email: string; expires_at: string }>(
    'DELETE FROM email_tokens WHERE token_hash = $1 AND kind = $2 RETURNING user_id, email, expires_at',
    hashToken(token),
    kind,
  );
  if (!row || Number(row.expires_at) < Date.now()) return null;
  return row;
}

async function sendVerification(user: UserRow, email: string) {
  const token = await issueToken(user.id, 'verify', email, VERIFY_TTL);
  const link = `${PUBLIC_URL}/?verify=${token}`;
  await sendMail(email, 'Confirme seu e-mail no Concord', {
    heading: 'Confirme seu e-mail',
    paragraphs: [
      `Olá, ${user.display_name}! Para confirmar este e-mail na conta @${user.username}, toque no botão abaixo. O link vale por 24 horas.`,
    ],
    button: { label: 'Confirmar e-mail', href: link },
    rawLink: link,
    footer: 'Se não foi você, ignore esta mensagem.',
  });
}

/**
 * Vínculo de e-mail por código (A1): um código de 6 dígitos, por vez, por usuário. O hash guarda o
 * usuário junto do código, para o código valer só para quem pediu (e não colidir entre contas).
 */
async function issueEmailCode(userId: string, email: string): Promise<string> {
  await q.run("DELETE FROM email_tokens WHERE user_id = $1 AND kind = 'verify'", userId);
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await q.run(
    'INSERT INTO email_tokens (token_hash, user_id, kind, email, expires_at) VALUES ($1, $2, $3, $4, $5)',
    hashToken(`${userId}:${code}`),
    userId,
    'verify',
    email,
    Date.now() + CODE_TTL,
  );
  return code;
}

/** Consome o código (uso único) do próprio usuário. Null se não bate ou venceu. */
async function takeEmailCode(userId: string, code: string) {
  const row = await q.one<{ email: string; expires_at: string }>(
    "DELETE FROM email_tokens WHERE token_hash = $1 AND kind = 'verify' AND user_id = $2 RETURNING email, expires_at",
    hashToken(`${userId}:${code}`),
    userId,
  );
  if (!row || Number(row.expires_at) < Date.now()) return null;
  return row;
}

/**
 * Aviso por e-mail de acesso em dispositivo novo (A1). Só com e-mail confirmado, nunca em sessão de
 * TV. "Novo" = esta é a única sessão (fora TV) com este user-agent. Dispara sem travar a resposta.
 */
export async function notifyNewLogin(user: UserRow, req: Request) {
  if (!user.email || !user.email_verified) return;
  const ua = (req.headers['user-agent'] ?? '').slice(0, 300) || null;
  const seen = await q.one<{ n: number }>(
    "SELECT COUNT(*)::int AS n FROM sessions WHERE user_id = $1 AND kind <> 'tv' AND user_agent IS NOT DISTINCT FROM $2",
    user.id,
    ua,
  );
  // >1 significa que já havia uma sessão deste aparelho antes desta: não é novo.
  if (!seen || seen.n > 1) return;
  const when = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
  await sendMail(user.email, 'Novo acesso à sua conta do Concord', {
    heading: 'Novo acesso à sua conta',
    paragraphs: [
      `Olá, ${user.display_name}! Detectamos um acesso novo à conta @${user.username}.`,
      `Dispositivo: ${describeDevice(ua)}`,
      `IP: ${clientIp(req) ?? 'desconhecido'}`,
      `Quando: ${when}`,
    ],
    footer: 'Se não foi você, troque sua senha em Configurações > Conta e segurança.',
  }).catch((err) => console.error('[e-mail] falha ao avisar novo acesso:', err));
}

/** Define ou troca o e-mail da conta. Pede a senha, porque o e-mail permite redefini-la. */
authRouter.put('/email', requireAuth, async (req, res) => {
  const me = currentUserId(req);
  const body = parse(z.object({ email: emailSchema, password: z.string('Informe a senha').max(200).optional() }), req.body);
  const user = (await getUser(me))!;
  if (hasPassword(user) && !body.password) throw new HttpError(400, 'Informe a senha');
  if (!(await confirmUserPassword(user, body.password))) throw new HttpError(400, 'A senha não confere.');
  mailLimit(`email:${me}`);
  const same = user.email?.toLowerCase() === body.email.toLowerCase();
  if (!same) {
    try {
      await q.run('UPDATE users SET email = $2, email_verified = FALSE WHERE id = $1', me, body.email);
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new HttpError(409, 'Esse e-mail já está em uso em outra conta.');
      throw err;
    }
    await q.run("DELETE FROM email_tokens WHERE user_id = $1 AND kind = 'reset'", me);
  }
  const updated = (await getUser(me))!;
  if (!updated.email_verified) await sendVerification(updated, body.email);
  res.json(selfView(updated));
});

/** Reenvia o link de confirmação. */
authRouter.post('/email/resend', requireAuth, async (req, res) => {
  const me = currentUserId(req);
  const user = (await getUser(me))!;
  if (!user.email) throw new HttpError(400, 'Cadastre um e-mail primeiro.');
  if (user.email_verified) throw new HttpError(400, 'Este e-mail já está confirmado.');
  mailLimit(`email:${me}`);
  await sendVerification(user, user.email);
  res.json({ ok: true });
});

/** Confirma o e-mail pelo link (não exige estar logado: o link pode abrir em outro aparelho). */
authRouter.post('/email/verify', async (req, res) => {
  const { token } = parse(z.object({ token: z.string().min(1).max(200) }), req.body);
  const row = await takeToken(token, 'verify');
  // Só vale se o e-mail ainda for o mesmo para o qual o link foi enviado.
  const n = row
    ? await q.run('UPDATE users SET email_verified = TRUE WHERE id = $1 AND lower(email) = lower($2)', row.user_id, row.email)
    : 0;
  if (!n) throw new HttpError(400, 'Este link de confirmação é inválido ou já venceu.');
  const user = (await getUser(row!.user_id))!;
  rt.emitToUser(user.id, 'user:email', { email: user.email, emailVerified: true });
  res.json({ ok: true, email: user.email });
});

/**
 * Passo 1 do vínculo por código (A1): manda um código de 6 dígitos para o e-mail informado, sem
 * pedir senha (quem recebe o código prova que é dono do e-mail). Serve também para reenviar.
 */
authRouter.post('/email/code', requireAuth, async (req, res) => {
  const me = currentUserId(req);
  const { email } = parse(z.object({ email: emailSchema }), req.body);
  mailLimit(`email:${me}`);
  const taken = await q.one<{ id: string }>(
    'SELECT id FROM users WHERE lower(email) = lower($1) AND email_verified AND id <> $2',
    email,
    me,
  );
  if (taken) throw new HttpError(409, 'Esse e-mail já está em uso em outra conta.');
  const user = (await getUser(me))!;
  const code = await issueEmailCode(me, email);
  await sendMail(email, 'Seu código de confirmação do Concord', {
    heading: 'Seu código de confirmação',
    paragraphs: [
      `Olá, ${user.display_name}! Use o código abaixo para vincular este e-mail à conta @${user.username}. Ele vale por 15 minutos.`,
      code,
    ],
    footer: 'Se não foi você, ignore esta mensagem: nada muda na sua conta.',
  });
  res.json({ ok: true });
});

/** Passo 2: confirma o código e vincula o e-mail (sem senha). */
authRouter.post('/email/confirm', requireAuth, async (req, res) => {
  const me = currentUserId(req);
  const { code } = parse(z.object({ code: z.string().trim().regex(/^\d{6}$/, 'O código tem 6 dígitos.') }), req.body);
  confirmLimit(`email-confirm:${me}`);
  const row = await takeEmailCode(me, code);
  if (!row) throw new HttpError(400, 'Código inválido ou vencido. Peça outro.');
  try {
    await q.run('UPDATE users SET email = $2, email_verified = TRUE WHERE id = $1', me, row.email);
  } catch (err) {
    if ((err as { code?: string }).code === '23505') throw new HttpError(409, 'Esse e-mail já está em uso em outra conta.');
    throw err;
  }
  // Trocar o e-mail invalida pedidos de redefinição de senha pendentes.
  await q.run("DELETE FROM email_tokens WHERE user_id = $1 AND kind = 'reset'", me);
  const user = (await getUser(me))!;
  rt.emitToUser(me, 'user:email', { email: user.email, emailVerified: true });
  res.json(selfView(user));
});

/**
 * "Esqueci a senha": aceita usuário ou e-mail. Responde sempre igual, para não revelar
 * quais contas existem ou têm e-mail; o link só vai para e-mail confirmado.
 */
authRouter.post('/forgot', async (req, res) => {
  const { login } = parse(z.object({ login: z.string('Informe o usuário ou e-mail').trim().min(1, 'Informe o usuário ou e-mail').max(254) }), req.body);
  mailLimit(`forgot:${login.toLowerCase()}`);
  mailLimit(`forgot-ip:${req.ip}`);
  const user = await q.one<UserRow>(
    'SELECT * FROM users WHERE lower(username) = lower($1) OR (email_verified AND lower(email) = lower($1))',
    login,
  );
  if (user?.email && user.email_verified) {
    const token = await issueToken(user.id, 'reset', user.email, RESET_TTL);
    const link = `${PUBLIC_URL}/?reset=${token}`;
    await sendMail(user.email, 'Redefinir sua senha do Concord', {
      heading: 'Redefinir sua senha',
      paragraphs: [
        `Olá, ${user.display_name}! Recebemos um pedido para redefinir a senha da conta @${user.username}. Toque no botão abaixo para escolher uma nova senha — o link vale por 30 minutos.`,
      ],
      button: { label: 'Escolher nova senha', href: link },
      rawLink: link,
      footer: 'Se não foi você, ignore esta mensagem: sua senha continua a mesma.',
    }).catch((err) => console.error('[e-mail] falha ao enviar redefinição:', err));
  }
  res.json({ ok: true });
});

/** Define a nova senha pelo link do e-mail; todas as sessões abertas são encerradas. */
authRouter.post('/reset', async (req, res) => {
  const body = parse(z.object({ token: z.string().min(1).max(200), password: registerSchema.shape.password }), req.body);
  const row = await takeToken(body.token, 'reset');
  const user = row ? await getUser(row.user_id) : null;
  if (!row || !user || user.email?.toLowerCase() !== row.email.toLowerCase()) {
    throw new HttpError(400, 'Este link de redefinição é inválido ou já venceu. Peça outro.');
  }
  await q.run('UPDATE users SET password_hash = $2 WHERE id = $1', user.id, await hashPassword(body.password));
  await endOtherSessions(user.id, null);
  res.json({ token: await createSession(user.id, req), user: selfView((await getUser(user.id))!) });
});
