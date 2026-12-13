/**
 * Cadastro por indicação. Com o parâmetro `signup_invite_only` ligado (padrão), só entra quem tem
 * uma indicação: um código (ou o link com ele) gerado por quem já tem conta, ou uma indicação
 * atrelada ao e-mail com que a pessoa entra pelo Google/GitHub.
 *
 * Saldo (o funil): users.invite_quota é quantas indicações a pessoa pode ter em uso (pendentes ou
 * usadas). Indicação vencida ou cancelada volta para o saldo. Quem entra por indicação recebe o
 * total de quem indicou menos 1; os superadmins não têm limite e quem eles indicam recebe 5.
 */
import { randomInt, randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { q, tx, type Queries } from './db.js';
import { currentUserId, HttpError, param, parse } from './http.js';
import { PUBLIC_URL } from './config.js';
import { emailConfigured, sendMail } from './mail.js';
import { isSuperadmin } from './superadmin.js';
import { pushRelationship } from './relationships.js';
import { getUser } from './repo.js';

export const DEFAULT_INVITE_QUOTA = 5;
const SETTING_KEY = 'signup_invite_only';
const DAY = 24 * 60 * 60_000;
export const INVITE_DAYS = [1, 7, 30] as const;

// --- Parâmetro --------------------------------------------------------------------

let inviteOnly = true;

export async function loadInviteSetting() {
  const row = await q.one<{ value: string }>('SELECT value FROM app_settings WHERE key = $1', SETTING_KEY);
  inviteOnly = row ? row.value !== '0' : true;
}

export const isInviteOnly = () => inviteOnly;

export async function setInviteOnly(on: boolean) {
  await q.run(
    'INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2',
    SETTING_KEY,
    on ? '1' : '0',
  );
  inviteOnly = on;
}

// --- Códigos ----------------------------------------------------------------------

/** Sem 0/O, 1/I/L: fácil de ditar e digitar. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function newCode() {
  let s = '';
  for (let i = 0; i < 8; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

/** "k7m2 qx9p" → "K7M2-QX9P". Devolve null se não tem cara de código. */
export function normalizeCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (s.length !== 8) return null;
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

export const inviteLink = (code: string) => `${PUBLIC_URL}/convite/${code}`;

// --- Saldo ------------------------------------------------------------------------

interface InviteRow {
  id: string;
  code: string;
  created_by: string;
  email: string | null;
  created_at: string;
  expires_at: string;
  used_by: string | null;
  used_at: string | null;
  canceled_at: string | null;
}

/** Indicações que ocupam o saldo: usadas, ou pendentes ainda no prazo. */
async function inUse(t: Queries, userId: string, now: number) {
  const row = await t.one<{ n: number }>(
    `SELECT count(*)::int AS n FROM signup_invites
      WHERE created_by = $1 AND canceled_at IS NULL AND (used_at IS NOT NULL OR expires_at > $2)`,
    userId,
    now,
  );
  return row?.n ?? 0;
}

async function quotaOf(t: Queries, userId: string) {
  const row = await t.one<{ invite_quota: number }>('SELECT invite_quota FROM users WHERE id = $1', userId);
  return row?.invite_quota ?? 0;
}

// --- Validação e consumo no cadastro -------------------------------------------

/** Indicação válida agora (pendente, no prazo, de alguém que ainda existe). */
async function findValid(t: Queries, where: string, value: string, now: number, lock = false) {
  return t.one<InviteRow>(
    `SELECT i.* FROM signup_invites i JOIN users u ON u.id = i.created_by
      WHERE ${where} AND i.used_at IS NULL AND i.canceled_at IS NULL AND i.expires_at > $2 AND u.deleted_at IS NULL
      ORDER BY i.created_at ASC LIMIT 1 ${lock ? 'FOR UPDATE OF i' : ''}`,
    value,
    now,
  );
}

export class InviteRequired extends HttpError {
  constructor(message = 'O cadastro é só por convite. Peça um código de convite para quem já usa o Concord e digite abaixo.') {
    super(403, message, { code: 'invite_required' });
  }
}

/**
 * Confere, antes de criar a conta, se há indicação (pelo código ou pelo e-mail confirmado).
 * Com o parâmetro desligado e sem código, deixa passar. Código inválido sempre dá erro.
 */
export async function checkSignupInvite(rawCode: unknown, verifiedEmail: string | null) {
  const now = Date.now();
  const hasCode = typeof rawCode === 'string' && rawCode.trim() !== '';
  if (hasCode) {
    const code = normalizeCode(rawCode);
    const inv = code ? await findValid(q, 'i.code = $1', code, now) : null;
    if (!inv) throw new InviteRequired('Esse código de convite não existe, já foi usado ou venceu. Peça outro para quem te convidou.');
    return;
  }
  if (verifiedEmail && (await findValid(q, 'lower(i.email) = lower($1)', verifiedEmail, now))) return;
  if (inviteOnly) throw new InviteRequired();
}

/**
 * Dentro da transação que cria a conta: marca a indicação como usada e grava o saldo e quem
 * indicou. Devolve quem indicou (para virar amigo) ou null se entrou sem indicação.
 */
export async function consumeSignupInvite(t: Queries, newUserId: string, rawCode: unknown, verifiedEmail: string | null): Promise<string | null> {
  const now = Date.now();
  const hasCode = typeof rawCode === 'string' && rawCode.trim() !== '';
  let inv: InviteRow | null | undefined = null;
  if (hasCode) {
    const code = normalizeCode(rawCode);
    inv = code ? await findValid(t, 'i.code = $1', code, now, true) : null;
    if (!inv) throw new InviteRequired('Esse código de convite acabou de ser usado ou venceu. Peça outro para quem te convidou.');
  } else if (verifiedEmail) {
    inv = await findValid(t, 'lower(i.email) = lower($1)', verifiedEmail, now, true);
  }
  if (!inv) {
    if (inviteOnly) throw new InviteRequired();
    return null;
  }
  await t.run('UPDATE signup_invites SET used_by = $2, used_at = $3 WHERE id = $1', inv.id, newUserId, now);
  const quota = isSuperadmin(inv.created_by) ? DEFAULT_INVITE_QUOTA : Math.max((await quotaOf(t, inv.created_by)) - 1, 0);
  await t.run('UPDATE users SET invite_quota = $2, invited_by = $3 WHERE id = $1', newUserId, quota, inv.created_by);
  for (const [a, b] of [
    [newUserId, inv.created_by],
    [inv.created_by, newUserId],
  ]) {
    await t.run(
      `INSERT INTO relationships (user_id, target_id, kind, since) VALUES ($1, $2, 'friend', $3)
       ON CONFLICT (user_id, target_id) DO UPDATE SET kind = 'friend', since = EXCLUDED.since`,
      a!,
      b!,
      now,
    );
  }
  return inv.created_by;
}

/** Depois do commit: avisa quem indicou que a amizade nova apareceu. */
export function announceInvitedFriend(inviterId: string | null, newUserId: string) {
  if (!inviterId) return;
  void pushRelationship(inviterId, newUserId).catch(() => {});
}

// --- Rotas ------------------------------------------------------------------------

const status = (r: InviteRow, now: number) =>
  r.used_at ? 'used' : r.canceled_at ? 'canceled' : Number(r.expires_at) <= now ? 'expired' : 'pending';

async function summary(userId: string) {
  const now = Date.now();
  const rows = await q.all<InviteRow & { used_name: string | null; used_username: string | null }>(
    `SELECT i.*, u.display_name AS used_name, u.username AS used_username
       FROM signup_invites i LEFT JOIN users u ON u.id = i.used_by
      WHERE i.created_by = $1 ORDER BY i.created_at DESC LIMIT 100`,
    userId,
  );
  const unlimited = isSuperadmin(userId);
  const quota = await quotaOf(q, userId);
  const used = await inUse(q, userId, now);
  return {
    unlimited,
    quota,
    remaining: unlimited ? null : Math.max(quota - used, 0),
    emailEnabled: emailConfigured(),
    invites: rows.map((r) => ({
      id: r.id,
      code: r.code,
      link: inviteLink(r.code),
      email: r.email,
      createdAt: Number(r.created_at),
      expiresAt: Number(r.expires_at),
      status: status(r, now),
      usedAt: r.used_at ? Number(r.used_at) : null,
      usedBy: r.used_by ? { id: r.used_by, displayName: r.used_name, username: r.used_username } : null,
    })),
  };
}

/** Rotas com login (montadas sob requireAuth). */
export const signupInvitesRouter = Router();

signupInvitesRouter.get('/me/signup-invites', async (req, res) => {
  res.json(await summary(currentUserId(req)));
});

const createSchema = z.object({
  days: z.coerce.number().refine((d) => (INVITE_DAYS as readonly number[]).includes(d), 'Validade inválida').default(7),
  email: z.string().trim().max(254).email('E-mail inválido').optional().or(z.literal('').transform(() => undefined)),
});

signupInvitesRouter.post('/me/signup-invites', async (req, res) => {
  const me = currentUserId(req);
  const body = parse(createSchema, req.body ?? {});
  const now = Date.now();
  if (body.email) {
    const taken = await q.one('SELECT 1 FROM users WHERE lower(email) = lower($1) AND deleted_at IS NULL', body.email);
    if (taken) throw new HttpError(409, 'Esse e-mail já é de uma conta do Concord.');
  }
  const code = await tx(async (t) => {
    // Trava a linha de quem convida: dois cliques ao mesmo tempo não furam o saldo.
    const user = await t.one<{ invite_quota: number }>('SELECT invite_quota FROM users WHERE id = $1 FOR UPDATE', me);
    if (!isSuperadmin(me)) {
      const quota = user?.invite_quota ?? 0;
      if (quota <= 0) throw new HttpError(403, 'Sua conta não pode convidar ninguém.');
      if ((await inUse(t, me, now)) >= quota) throw new HttpError(403, 'Você já usou todos os seus convites. Convites vencidos ou cancelados voltam para o saldo.');
    }
    for (let attempt = 0; ; attempt++) {
      const c = newCode();
      try {
        await t.run(
          `INSERT INTO signup_invites (id, code, created_by, email, created_at, expires_at) VALUES ($1, $2, $3, $4, $5, $6)`,
          randomUUID(),
          c,
          me,
          body.email ?? null,
          now,
          now + body.days * DAY,
        );
        return c;
      } catch (err) {
        if ((err as { code?: string }).code !== '23505' || attempt >= 4) throw err;
      }
    }
  });
  if (body.email) {
    const inviter = await getUser(me);
    const name = inviter?.display_name || inviter?.username || 'Alguém';
    void sendMail(body.email, `${name} convidou você para o Concord`, {
      heading: 'Você foi convidado para o Concord',
      paragraphs: [
        `${name} (@${inviter?.username}) convidou você para criar uma conta no Concord.`,
        `Seu código de convite: ${code}`,
        `O convite vale por ${body.days === 1 ? '1 dia' : `${body.days} dias`}. Ao entrar, vocês já viram amigos.`,
      ],
      button: { href: inviteLink(code), label: 'Criar minha conta' },
      rawLink: inviteLink(code),
      footer: 'Se você não esperava este convite, pode ignorar este e-mail.',
    }).catch((err) => console.error('[convite] falha ao mandar e-mail', err));
  }
  res.status(201).json({ ...await summary(me), createdInvite: { code, link: inviteLink(code) } });
});

signupInvitesRouter.delete('/me/signup-invites/:id', async (req, res) => {
  const me = currentUserId(req);
  const n = await q.run(
    'UPDATE signup_invites SET canceled_at = $3 WHERE id = $1 AND created_by = $2 AND used_at IS NULL AND canceled_at IS NULL',
    param(req, 'id'),
    me,
    Date.now(),
  );
  if (!n) throw new HttpError(404, 'Esse convite não existe ou já foi usado.');
  res.json(await summary(me));
});

/** Rotas públicas (tela de cadastro). */
export const signupInvitesPublicRouter = Router();

const lookupHits = new Map<string, number[]>();
signupInvitesPublicRouter.get('/signup-invites/:code', async (req, res) => {
  // Freio contra quem tenta adivinhar códigos (31^8 combinações; isto só não deixa varrer).
  const now = Date.now();
  const key = req.ip ?? '';
  const recent = (lookupHits.get(key) ?? []).filter((t) => now - t < 10 * 60_000);
  if (recent.length >= 30) throw new HttpError(429, 'Muitas tentativas. Espere alguns minutos e tente de novo.');
  recent.push(now);
  lookupHits.set(key, recent);
  if (lookupHits.size > 10_000) lookupHits.clear();

  const code = normalizeCode(param(req, 'code'));
  const inv = code ? await findValid(q, 'i.code = $1', code, now) : null;
  if (!inv) throw new HttpError(404, 'Esse código de convite não existe, já foi usado ou venceu.');
  const inviter = await getUser(inv.created_by);
  res.json({
    code: inv.code,
    expiresAt: Number(inv.expires_at),
    inviter: inviter ? { displayName: inviter.display_name, username: inviter.username } : null,
  });
});

/** Para a tela de entrada saber se mostra o campo de código. */
signupInvitesPublicRouter.get('/signup-config', (_req, res) => {
  res.json({ inviteOnly });
});
