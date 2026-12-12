/**
 * A6: entrar com Google e com GitHub (OAuth 2.0 com PKCE).
 *
 * 1. A página pede `POST /:provider/begin` e recebe o endereço do provedor e um segredo (`verifier`)
 *    que só ela guarda. No banco fica apenas o sha256 do segredo.
 * 2. A pessoa entra no Google/GitHub, que volta em `GET /:provider/callback`. O servidor troca o código
 *    pelo perfil e entrega um código de uso único: na web redirecionando para `/?oauth=...`; no app
 *    desktop pelo link `concord://oauth?code=...` (o login acontece no navegador do sistema, porque o
 *    Google não aceita entrar dentro de apps, e o navegador devolve para o app).
 * 3. A página manda `POST /finish` com o código e o segredo. Só quem começou termina: quem recebe o
 *    endereço do provedor gerado por outra pessoa entra no Google, mas o código volta para o próprio
 *    navegador/app, que não tem o segredo. Ninguém "pesca" a conta alheia com um link.
 */
import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { createSession, hasPassword, NO_PASSWORD, optionalUserId, requireAuth } from '../auth.js';
import { OAUTH_CREDENTIALS, PUBLIC_URL, type OAuthProviderId } from '../config.js';
import { linkSteam, steamEnabled, steamLoginUrl, steamPersona, SteamError, verifySteamLogin } from '../steam.js';
import { q, tx } from '../db.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import { detectImage, storeImage } from '../media.js';
import { getUser } from '../repo.js';
import { isReservedUsername } from '../superadmin.js';
import { announce } from '../badges.js';
import * as rt from '../realtime.js';
import { AVATAR_COLORS, limiter, notifyNewLogin, selfView } from './auth.js';
import { dropBotsViaGithub, grantBotsViaGithub } from './botAccess.js';
import { announceInvitedFriend, checkSignupInvite, consumeSignupInvite } from '../signupInvites.js';

export const oauthRouter = Router();

/** Quem a pessoa é no provedor (guardado na entrada em andamento até a página terminar). */
interface Identity {
  /** steam: só para conectar (conquistas no perfil), nunca para entrar */
  provider: OAuthProviderId | 'steam';
  id: string;
  /** só e-mail confirmado no provedor; null se não houver */
  email: string | null;
  name: string | null;
  /** @login (GitHub) */
  login: string | null;
  avatarUrl: string | null;
  /** o que aparece em Conta e segurança */
  label: string;
}

interface Provider {
  /** nome para as mensagens ("Google") */
  name: string;
  authorizeUrl(p: { clientId: string; redirectUri: string; state: string; challenge: string }): string;
  /** código do provedor → token de acesso */
  exchange(p: { clientId: string; clientSecret: string; code: string; verifier: string; redirectUri: string }): Promise<string>;
  profile(accessToken: string): Promise<Identity>;
}

/**
 * Falha na conversa com o provedor. Com `forUser`, a mensagem é mostrada à pessoa; sem, ela vê uma
 * mensagem genérica (o detalhe técnico vai para o log).
 */
class OAuthError extends Error {
  constructor(
    message: string,
    readonly forUser = false,
  ) {
    super(message);
  }
}

async function fetchJson<T>(what: string, url: string, init: RequestInit = {}): Promise<T> {
  let res: globalThis.Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
  } catch (err) {
    console.warn(`[oauth] ${what}: sem resposta`, err);
    throw new OAuthError(what);
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* corpo não é JSON */
  }
  if (!res.ok) {
    console.warn(`[oauth] ${what}: HTTP ${res.status} ${text.slice(0, 300)}`);
    throw new OAuthError(what);
  }
  return data as T;
}

const form = (fields: Record<string, string>) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
  body: new URLSearchParams(fields).toString(),
});

const PROVIDERS: Record<OAuthProviderId, Provider> = {
  google: {
    name: 'Google',
    authorizeUrl: ({ clientId, redirectUri, state, challenge }) =>
      `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        // Sempre deixa escolher a conta (quem tem várias no navegador).
        prompt: 'select_account',
      })}`,
    async exchange({ clientId, clientSecret, code, verifier, redirectUri }) {
      const data = await fetchJson<{ access_token?: string }>(
        'troca do código no Google',
        'https://oauth2.googleapis.com/token',
        form({ client_id: clientId, client_secret: clientSecret, code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: redirectUri }),
      );
      if (!data?.access_token) throw new OAuthError('Google sem token');
      return data.access_token;
    },
    async profile(token) {
      const p = await fetchJson<{ sub?: string; email?: string; email_verified?: boolean | string; name?: string; picture?: string }>(
        'perfil do Google',
        'https://openidconnect.googleapis.com/v1/userinfo',
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (!p?.sub) throw new OAuthError('perfil do Google sem id');
      const verified = p.email_verified === true || p.email_verified === 'true';
      const email = verified && p.email ? p.email : null;
      return {
        provider: 'google',
        id: String(p.sub),
        email,
        name: p.name?.trim() || null,
        login: null,
        // A foto vem em 96 px; pede uma maior.
        avatarUrl: p.picture ? p.picture.replace(/=s\d+(-c)?$/, '=s256-c') : null,
        label: p.email || p.name || 'Conta Google',
      };
    },
  },
  github: {
    name: 'GitHub',
    authorizeUrl: ({ clientId, redirectUri, state, challenge }) =>
      `https://github.com/login/oauth/authorize?${new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        scope: 'read:user user:email',
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        allow_signup: 'true',
      })}`,
    async exchange({ clientId, clientSecret, code, verifier, redirectUri }) {
      // O GitHub responde 200 mesmo com erro: o erro vem no corpo.
      const data = await fetchJson<{ access_token?: string; error?: string; error_description?: string }>(
        'troca do código no GitHub',
        'https://github.com/login/oauth/access_token',
        form({ client_id: clientId, client_secret: clientSecret, code, code_verifier: verifier, redirect_uri: redirectUri }),
      );
      if (!data?.access_token) {
        console.warn(`[oauth] GitHub recusou o código: ${data?.error ?? '?'} ${data?.error_description ?? ''}`);
        throw new OAuthError('GitHub sem token');
      }
      return data.access_token;
    },
    async profile(token) {
      const headers = {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Concord',
        'X-GitHub-Api-Version': '2022-11-28',
      };
      const u = await fetchJson<{ id?: number; login?: string; name?: string | null; avatar_url?: string }>('perfil do GitHub', 'https://api.github.com/user', {
        headers,
      });
      if (!u?.id || !u.login) throw new OAuthError('perfil do GitHub sem id');
      // O e-mail do perfil pode estar escondido: a lista traz o principal e se está confirmado.
      let email: string | null = null;
      try {
        const emails = await fetchJson<{ email: string; primary: boolean; verified: boolean }[]>('e-mails do GitHub', 'https://api.github.com/user/emails', {
          headers,
        });
        const list = Array.isArray(emails) ? emails.filter((e) => e.verified && !e.email.endsWith('@users.noreply.github.com')) : [];
        email = (list.find((e) => e.primary) ?? list[0])?.email ?? null;
      } catch {
        /* sem e-mail: a conta fica sem e-mail */
      }
      return {
        provider: 'github',
        id: String(u.id),
        email,
        name: u.name?.trim() || null,
        login: u.login,
        avatarUrl: u.avatar_url ? `${u.avatar_url}${u.avatar_url.includes('?') ? '&' : '?'}s=256` : null,
        label: `@${u.login}`,
      };
    },
  },
};

const isProvider = (id: string): id is OAuthProviderId => Object.hasOwn(PROVIDERS, id);
/** Provedores ligados neste servidor (com id e segredo configurados). */
const configured = () => (Object.keys(PROVIDERS) as OAuthProviderId[]).filter((id) => OAUTH_CREDENTIALS[id]);
const redirectUri = (id: OAuthProviderId) => `${PUBLIC_URL}/api/auth/oauth/${id}/callback`;

function providerFrom(req: Request) {
  const id = param(req, 'provider');
  if (!isProvider(id)) throw new HttpError(404, 'Provedor desconhecido.');
  const creds = OAUTH_CREDENTIALS[id];
  if (!creds) throw new HttpError(404, `Entrar com ${PROVIDERS[id].name} não está ativado neste servidor.`);
  return { id, provider: PROVIDERS[id], creds };
}

const FLOW_TTL = 10 * 60_000;
/** Depois da volta do provedor, a página tem este tempo para terminar. */
const CODE_TTL = 5 * 60_000;
/** sha256 em base64url: o mesmo formato do code_challenge do PKCE. */
const sha = (s: string) => createHash('sha256').update(s).digest('base64url');
const secret = () => randomBytes(32).toString('base64url');
const sameHash = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

interface FlowRow {
  state_hash: string;
  provider: OAuthProviderId | 'steam';
  intent: 'login' | 'link';
  client: 'web' | 'desktop';
  user_id: string | null;
  challenge: string;
  provider_verifier: string;
  identity: Identity | null;
  expires_at: string;
}

// Atrás de proxy (Cloudflare, EasyPanel) todo mundo pode chegar com o mesmo IP: o limite é folgado.
// Adivinhar códigos não adianta (256 bits); o que importa é não encher o banco, daí o teto de pendentes.
const beginLimit = limiter(60, 5 * 60_000);
const finishLimit = limiter(60, 5 * 60_000);
const MAX_PENDING_FLOWS = 5_000;

/** Quais botões mostrar na tela de entrada. */
oauthRouter.get('/providers', (_req, res) => {
  res.json({ providers: configured() });
});

/** Começa a entrada (ou a conexão de uma conta, `intent: link`, que exige estar logado). */
oauthRouter.post('/:provider/begin', async (req, res) => {
  const steam = param(req, 'provider') === 'steam';
  if (steam && !steamEnabled()) throw new HttpError(404, 'A Steam não está ativada neste servidor.');
  const target = steam ? null : providerFrom(req);
  const id = target?.id ?? 'steam';
  const body = parse(
    z.object({ intent: z.enum(['login', 'link']).default('login'), client: z.enum(['web', 'desktop']).default('web') }),
    req.body ?? {},
  );
  // A Steam só conecta (conquistas no perfil): não dá para entrar no Concord com ela.
  if (steam && body.intent !== 'link') throw new HttpError(400, 'A Steam só pode ser conectada a uma conta que já existe.');
  beginLimit(`ip:${req.ip}`);
  let userId: string | null = null;
  if (body.intent === 'link') {
    userId = await optionalUserId(req);
    if (!userId) throw new HttpError(401, 'Sessão inválida ou expirada');
  }
  const state = secret();
  const verifier = secret();
  const providerVerifier = secret();
  await q.run('DELETE FROM oauth_flows WHERE expires_at < $1', Date.now());
  const pending = await q.one<{ n: string }>('SELECT count(*) AS n FROM oauth_flows');
  if (Number(pending?.n ?? 0) >= MAX_PENDING_FLOWS) throw new HttpError(429, 'Muitas entradas em andamento. Tente de novo em alguns minutos.');
  await q.run(
    `INSERT INTO oauth_flows (state_hash, provider, intent, client, user_id, challenge, provider_verifier, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    sha(state),
    id,
    body.intent,
    body.client,
    userId,
    sha(verifier),
    providerVerifier,
    Date.now() + FLOW_TTL,
  );
  res.json({
    url: target
      ? target.provider.authorizeUrl({ clientId: target.creds.clientId, redirectUri: redirectUri(target.id), state, challenge: sha(providerVerifier) })
      : steamLoginUrl(state),
    verifier,
  });
});

/** Volta do Google/GitHub. */
oauthRouter.get('/:provider/callback', async (req, res) => {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  const id = param(req, 'provider');
  const state = typeof req.query.state === 'string' ? req.query.state : '';
  const flow = (isProvider(id) || id === 'steam') && state ? await q.one<FlowRow>('SELECT * FROM oauth_flows WHERE state_hash = $1 AND provider = $2', sha(state), id) : null;
  if (!flow || flow.identity || Number(flow.expires_at) < Date.now()) {
    sendPage(res, 400, {
      title: 'Esta entrada expirou',
      text: 'O link de entrada venceu ou já foi usado. Volte ao Concord e tente de novo.',
      button: { href: `${PUBLIC_URL}/`, label: 'Ir para o Concord' },
    });
    return;
  }
  if (flow.provider === 'steam') {
    await steamCallback(req, res, flow, state);
    return;
  }
  const provider = PROVIDERS[flow.provider];
  const creds = OAUTH_CREDENTIALS[flow.provider];
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  try {
    if (req.query.error || !code) {
      const denied = req.query.error === 'access_denied';
      if (!denied) console.warn(`[oauth] ${provider.name} voltou com erro: ${String(req.query.error ?? 'sem código')} ${String(req.query.error_description ?? '')}`);
      throw new OAuthError(denied ? `Você cancelou a entrada com o ${provider.name}.` : `O ${provider.name} não confirmou a entrada. Tente de novo.`, true);
    }
    if (!creds) throw new OAuthError(`Entrar com ${provider.name} não está mais ativado neste servidor.`, true);
    const accessToken = await provider.exchange({ ...creds, code, verifier: flow.provider_verifier, redirectUri: redirectUri(flow.provider) });
    const identity = await provider.profile(accessToken);
    const oneTime = secret();
    const n = await q.run(
      'UPDATE oauth_flows SET identity = $2, code_hash = $3, expires_at = $4 WHERE state_hash = $1 AND identity IS NULL',
      flow.state_hash,
      JSON.stringify(identity),
      sha(oneTime),
      Date.now() + CODE_TTL,
    );
    if (!n) throw new OAuthError('Esta entrada já foi usada. Tente de novo.', true);
    deliver(res, flow.client, { code: oneTime });
  } catch (err) {
    // Só a entrada que não terminou: se a mesma volta chegou duas vezes, a que deu certo continua valendo.
    await q.run('DELETE FROM oauth_flows WHERE state_hash = $1 AND identity IS NULL', flow.state_hash);
    if (!(err instanceof OAuthError)) console.error('[oauth] falha na volta do provedor', err);
    const message =
      err instanceof OAuthError && err.forUser ? err.message : `Não foi possível falar com o ${provider.name}. Tente de novo em instantes.`;
    deliver(res, flow.client, { error: message });
  }
});

/** Volta da Steam (OpenID 2.0): confere com a própria Steam e guarda o SteamID na entrada em andamento. */
async function steamCallback(req: Request, res: Response, flow: FlowRow, state: string) {
  try {
    let steamId: string | null;
    try {
      steamId = await verifySteamLogin(req.query as Record<string, unknown>, state);
    } catch (err) {
      console.warn(`[oauth] Steam: ${err instanceof SteamError ? err.message : String(err)}`);
      throw new OAuthError('Não foi possível confirmar o login na Steam. Tente de novo.', true);
    }
    if (!steamId) throw new OAuthError('Você cancelou a entrada na Steam.', true);
    const p = await steamPersona(steamId);
    const identity: Identity = { provider: 'steam', id: steamId, email: null, name: p.persona || null, login: null, avatarUrl: p.avatarUrl, label: p.persona || steamId };
    const oneTime = secret();
    const n = await q.run(
      'UPDATE oauth_flows SET identity = $2, code_hash = $3, expires_at = $4 WHERE state_hash = $1 AND identity IS NULL',
      flow.state_hash,
      JSON.stringify(identity),
      sha(oneTime),
      Date.now() + CODE_TTL,
    );
    if (!n) throw new OAuthError('Esta entrada já foi usada. Tente de novo.', true);
    deliver(res, flow.client, { code: oneTime });
  } catch (err) {
    await q.run('DELETE FROM oauth_flows WHERE state_hash = $1 AND identity IS NULL', flow.state_hash);
    if (!(err instanceof OAuthError)) console.error('[oauth] falha na volta da Steam', err);
    deliver(res, flow.client, { error: err instanceof OAuthError && err.forUser ? err.message : 'Não foi possível falar com a Steam. Tente de novo em instantes.' });
  }
}

/** Entrega o código (ou o erro) a quem começou: a página web ou o app desktop. */
function deliver(res: Response, client: 'web' | 'desktop', result: { code: string } | { error: string }) {
  if (client === 'web') {
    const query = 'code' in result ? `oauth=${encodeURIComponent(result.code)}` : `oauth_error=${encodeURIComponent(result.error)}`;
    res.redirect(302, `/?${query}`);
    return;
  }
  const link = `concord://oauth?${new URLSearchParams(result)}`;
  if ('code' in result) {
    sendPage(res, 200, {
      title: 'Volte para o Concord',
      text: 'Pronto! O Concord vai abrir e terminar a entrada. Se ele não abrir sozinho, clique no botão abaixo. Depois, pode fechar esta aba.',
      button: { href: link, label: 'Abrir o Concord' },
      autoOpen: link,
    });
  } else {
    sendPage(res, 400, {
      title: 'Não deu para entrar',
      text: `${result.error} Volte ao Concord para tentar de novo.`,
      button: { href: link, label: 'Voltar ao Concord' },
      autoOpen: link,
    });
  }
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Página simples mostrada no navegador do sistema (fluxo do app desktop e links vencidos). */
function sendPage(res: Response, status: number, p: { title: string; text: string; button: { href: string; label: string }; autoOpen?: string }) {
  const script = p.autoOpen
    ? `<script>setTimeout(function(){location.href=${JSON.stringify(p.autoOpen).replace(/</g, '\\u003c')}},150)</script>`
    : '';
  res
    .status(status)
    .type('html')
    .send(`<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(p.title)} · Concord</title>
<style>
  html,body{height:100%;margin:0}
  body{display:grid;place-items:center;background:#0d0f14;color:#e6e8ee;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;padding:16px;box-sizing:border-box}
  main{max-width:420px;width:100%;background:#161a22;border:1px solid #262c38;border-radius:16px;padding:28px;box-shadow:0 30px 80px rgba(0,0,0,.45);text-align:center}
  .logo{width:56px;height:56px;border-radius:16px;background:#10b4af;display:inline-grid;place-items:center;color:#fff;font-weight:800;font-size:26px;margin-bottom:12px}
  h1{font-size:20px;margin:0 0 8px}
  p{color:#a9b0be;margin:0 0 20px}
  a{display:inline-block;background:#0e8f8b;color:#fff;text-decoration:none;font-weight:600;padding:10px 20px;border-radius:8px}
  a:hover{background:#0b7a76}
</style></head>
<body><main><div class="logo">C</div><h1>${escapeHtml(p.title)}</h1><p>${escapeHtml(p.text)}</p><a href="${escapeHtml(p.button.href)}">${escapeHtml(p.button.label)}</a></main>${script}</body></html>`);
}

/** Termina a entrada: só funciona com o segredo que a página recebeu em /begin. */
oauthRouter.post('/finish', async (req, res) => {
  finishLimit(`ip:${req.ip}`);
  const body = parse(
    z.object({ code: z.string().min(1).max(200), verifier: z.string().min(1).max(200), invite: z.string().max(40).optional() }),
    req.body,
  );
  // Uso único: some do banco na primeira tentativa, dê certo ou não.
  const flow = await q.one<FlowRow>('DELETE FROM oauth_flows WHERE code_hash = $1 RETURNING *', sha(body.code));
  if (!flow?.identity || Number(flow.expires_at) < Date.now() || !sameHash(sha(body.verifier), flow.challenge)) {
    throw new HttpError(400, 'Esta entrada venceu ou não foi começada nesta janela. Tente de novo.');
  }
  const identity = flow.identity;
  if (identity.provider === 'steam') {
    const me = await optionalUserId(req);
    if (!me || me !== flow.user_id) throw new HttpError(401, 'Entre na sua conta de novo para conectar.');
    res.json({ linked: await linkSteam(me, identity.id, identity.label) });
    return;
  }
  const name = PROVIDERS[identity.provider].name;

  if (flow.intent === 'link') {
    const me = await optionalUserId(req);
    if (!me || me !== flow.user_id) throw new HttpError(401, 'Entre na sua conta de novo para conectar.');
    res.json({ linked: await link(me, identity as Identity & { provider: OAuthProviderId }, name) });
    return;
  }

  // Já conectada a uma conta do Concord: entra nela.
  const linked = await q.one<{ user_id: string }>(
    'SELECT user_id FROM oauth_accounts WHERE provider = $1 AND provider_user_id = $2',
    identity.provider,
    identity.id,
  );
  if (linked) {
    const user = await getUser(linked.user_id);
    if (!user || user.deleted_at) throw new HttpError(403, 'Esta conta foi excluída.');
    // A5: entrar de novo reativa a conta desativada.
    const reactivated = !!user.disabled_at;
    if (reactivated) await q.run('UPDATE users SET disabled_at = NULL WHERE id = $1', user.id);
    await q.run('UPDATE oauth_accounts SET label = $3 WHERE provider = $1 AND provider_user_id = $2', identity.provider, identity.id, identity.label);
    // A1: conta sem e-mail entrando pelo Google/GitHub ganha o e-mail (já confirmado) do provedor.
    await autolinkEmail(user.id, identity.email);
    const fresh = (await getUser(user.id))!;
    const token = await createSession(user.id, req);
    void notifyNewLogin(fresh, req);
    res.json({ token, user: selfView(fresh), ...(reactivated ? { reactivated: true } : {}) });
    return;
  }

  // Conta nova. Se o e-mail já é de uma conta (confirmado), pode ser a mesma pessoa: em vez de criar
  // outra ou juntar sozinho, pede para entrar nela e conectar (juntar sem a senha abriria a conta
  // para quem controlasse o e-mail no provedor).
  let email = identity.email;
  if (email) {
    const owner = await q.one<{ email_verified: boolean }>('SELECT email_verified FROM users WHERE lower(email) = lower($1)', email);
    if (owner?.email_verified) {
      throw new HttpError(
        409,
        `Já existe uma conta do Concord com o e-mail ${email}. Entre nela com usuário e senha e conecte o ${name} em Configurações > Conta e segurança.`,
      );
    }
    // Outra conta cadastrou o e-mail sem confirmar: a nova fica sem e-mail.
    if (owner) email = null;
  }
  // Cadastro só por convite: vale o código digitado ou uma indicação para o e-mail (já confirmado) do provedor.
  await checkSignupInvite(body.invite, identity.email);
  const { id: userId, inviter } = await createUser(identity, email, body.invite);
  announceInvitedFriend(inviter, userId);
  // Conta criada pelo GitHub já nasce podendo criar bots (e com a insígnia Dev).
  if (identity.provider === 'github') await grantBotsViaGithub(userId);
  res.status(201).json({ token: await createSession(userId, req), user: selfView((await getUser(userId))!), created: true });
});

/**
 * A1: se a conta ainda não tem e-mail, adota o e-mail (já confirmado) vindo do Google/GitHub,
 * desde que nenhuma outra conta já o use. Não sobrescreve um e-mail existente.
 */
async function autolinkEmail(userId: string, email: string | null) {
  if (!email) return;
  const user = await getUser(userId);
  if (!user || (user.email && user.email.trim())) return;
  const taken = await q.one<{ id: string }>('SELECT id FROM users WHERE lower(email) = lower($1) AND id <> $2', email, userId);
  if (taken) return;
  try {
    await q.run('UPDATE users SET email = $2, email_verified = TRUE WHERE id = $1', userId, email);
    rt.emitToUser(userId, 'user:email', { email, emailVerified: true });
  } catch (err) {
    if ((err as { code?: string }).code !== '23505') throw err;
  }
}

async function link(me: string, identity: Identity & { provider: OAuthProviderId }, name: string) {
  const other = await q.one<{ user_id: string }>(
    'SELECT user_id FROM oauth_accounts WHERE provider = $1 AND provider_user_id = $2',
    identity.provider,
    identity.id,
  );
  if (other && other.user_id !== me) throw new HttpError(409, `Essa conta do ${name} já está conectada a outro usuário do Concord.`);
  if (other) {
    await q.run('UPDATE oauth_accounts SET label = $3 WHERE provider = $1 AND provider_user_id = $2', identity.provider, identity.id, identity.label);
  } else {
    try {
      await q.run(
        'INSERT INTO oauth_accounts (provider, provider_user_id, user_id, label, created_at) VALUES ($1, $2, $3, $4, $5)',
        identity.provider,
        identity.id,
        me,
        identity.label,
        Date.now(),
      );
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        throw new HttpError(409, `Sua conta já tem outra conta do ${name} conectada. Desconecte a atual antes.`);
      }
      throw err;
    }
    // GitHub conectado: libera criar bots na hora e dá a insígnia Dev (vale enquanto estiver conectado).
    if (identity.provider === 'github') {
      await grantBotsViaGithub(me);
      announce(me, [{ id: 'dev', tier: 1 }]);
    }
  }
  // A1: conectar o Google/GitHub também adota o e-mail do provedor quando a conta não tem nenhum.
  await autolinkEmail(me, identity.email);
  return { provider: identity.provider, label: identity.label };
}

// --- Conta nova pelo Google/GitHub --------------------------------------------------

/** Nome de usuário a partir do @login, do e-mail ou do nome ("João Silva" → "Joao_Silva"). */
function usernameBase(identity: Identity): string {
  for (const raw of [identity.login, identity.email?.split('@')[0], identity.name]) {
    const clean = (raw ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[\s-]+/g, '_')
      .replace(/[^a-zA-Z0-9_.]/g, '')
      .replace(/^[._]+|[._]+$/g, '')
      .slice(0, 32);
    if (clean.length >= 3) return clean;
  }
  return 'usuario';
}

/** Primeiro nome livre: o próprio, ou com números no fim. */
async function freeUsername(base: string): Promise<string> {
  for (let i = 0; i < 25; i++) {
    const suffix = i === 0 ? '' : String(i < 10 ? randomInt(10, 100) : randomInt(1000, 100_000));
    const name = base.slice(0, 32 - suffix.length) + suffix;
    if (isReservedUsername(name)) continue;
    if (!(await q.one('SELECT 1 FROM users WHERE lower(username) = lower($1)', name))) return name;
  }
  return `usuario${randomInt(100_000, 1_000_000)}`;
}

/** Foto do perfil no provedor (só dos servidores de imagem deles, até 2 MB). */
async function fetchAvatar(url: string | null): Promise<Buffer | null> {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || !/(^|\.)(googleusercontent\.com|githubusercontent\.com)$/.test(u.hostname)) return null;
    const res = await fetch(u, { signal: AbortSignal.timeout(5_000), redirect: 'error' });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length <= 2 * 1024 * 1024 && detectImage(buf) ? buf : null;
  } catch {
    return null;
  }
}

async function createUser(identity: Identity, email: string | null, invite: string | undefined): Promise<{ id: string; inviter: string | null }> {
  const avatar = await fetchAvatar(identity.avatarUrl);
  const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)]!;
  for (let attempt = 0; ; attempt++) {
    const username = await freeUsername(usernameBase(identity));
    const displayName = (identity.name || identity.login || username).trim().slice(0, 32);
    const id = randomUUID();
    try {
      const inviter = await tx(async (t) => {
        await t.run(
          `INSERT INTO users (id, username, display_name, password_hash, avatar_color, created_at, email, email_verified)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          id,
          username,
          displayName,
          NO_PASSWORD,
          color,
          Date.now(),
          email,
          !!email,
        );
        if (avatar) await t.run('UPDATE users SET avatar_id = $2 WHERE id = $1', id, await storeImage(t, avatar, id));
        await t.run(
          'INSERT INTO oauth_accounts (provider, provider_user_id, user_id, label, created_at) VALUES ($1, $2, $3, $4, $5)',
          identity.provider,
          identity.id,
          id,
          identity.label,
          Date.now(),
        );
        return consumeSignupInvite(t, id, invite, identity.email);
      });
      return { id, inviter };
    } catch (err) {
      const e = err as { code?: string; constraint?: string };
      if (e.code !== '23505' || attempt >= 3) throw err;
      // Corrida: alguém pegou o nome, o e-mail ou conectou a mesma conta ao mesmo tempo.
      if (e.constraint?.includes('email')) email = null;
      if (e.constraint?.startsWith('oauth_accounts')) throw new HttpError(409, 'Esta conta acabou de ser criada. Tente entrar de novo.');
    }
  }
}

// --- Contas conectadas (Conta e segurança) ------------------------------------------

oauthRouter.get('/accounts', requireAuth, async (req, res) => {
  const rows = await q.all<{ provider: OAuthProviderId; label: string; created_at: string }>(
    'SELECT provider, label, created_at FROM oauth_accounts WHERE user_id = $1 ORDER BY created_at',
    currentUserId(req),
  );
  res.json({
    providers: configured(),
    accounts: rows.map((r) => ({ provider: r.provider, label: r.label, createdAt: Number(r.created_at) })),
  });
});

/** Desconectar. Não deixa a conta sem nenhum jeito de entrar. */
oauthRouter.delete('/accounts/:provider', requireAuth, async (req, res) => {
  const me = currentUserId(req);
  const id = param(req, 'provider');
  const user = (await getUser(me))!;
  if (!hasPassword(user)) {
    const others = await q.one<{ n: string }>('SELECT count(*) AS n FROM oauth_accounts WHERE user_id = $1 AND provider <> $2', me, id);
    if (Number(others?.n ?? 0) === 0) {
      throw new HttpError(400, 'Defina uma senha antes de desconectar: sem ela (ou outra conta conectada) você não conseguiria mais entrar.');
    }
  }
  const n = await q.run('DELETE FROM oauth_accounts WHERE user_id = $1 AND provider = $2', me, id);
  if (!n) throw new HttpError(404, 'Essa conta não está conectada.');
  // Sem o GitHub, sai a insígnia Dev e a liberação de bots que veio dele.
  if (id === 'github') await dropBotsViaGithub(me);
  res.status(204).end();
});
