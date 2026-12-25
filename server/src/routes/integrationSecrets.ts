import { Router, type Request } from 'express';
import { z } from 'zod';
import { hasPassword, verifyPassword } from '../auth.js';
import { PUBLIC_URL } from '../config.js';
import { q, tx } from '../db.js';
import { fetchGameDeals } from '../dealProvider.js';
import { currentUserId, HttpError, parse } from '../http.js';
import { integrationKeySnapshot, integrationStatus, secretEvent, secretVaultReady, storeIntegrationSecret } from '../integrationSecrets.js';
import { PANEL_USERNAMES } from '../config.js';

export const integrationSecretsRouter = Router();
integrationSecretsRouter.use('/admin/integrations', async (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  const me = currentUserId(req);
  // Relê a autorização para que tirar o acesso de alguém seja imediato nesta área.
  const user = await q.one<{ is_superadmin: boolean; username: string }>('SELECT is_superadmin, username FROM users WHERE id = $1 AND deleted_at IS NULL AND disabled_at IS NULL', me);
  if (req.isBot || !req.sessionId || !user || !(user.is_superadmin || PANEL_USERNAMES.has(user.username.toLowerCase()))) throw new HttpError(403, 'Só para administradores com uma sessão de pessoa ativa.');
  next();
});

const confirmation = z.object({ password: z.string().max(128).optional() });
async function confirmMutation(req: Request, password: string | undefined) {
  const publicUrl = new URL(PUBLIC_URL);
  const remote = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
  const local = ['127.0.0.1', '::1'].includes(remote) && ['localhost', '127.0.0.1', '[::1]'].includes(publicUrl.hostname);
  const proxies = (process.env.INTEGRATION_TRUSTED_PROXY_IPS ?? '').split(',').map((ip) => ip.trim()).filter(Boolean);
  const secureProxy = publicUrl.protocol === 'https:' && proxies.includes(remote) && req.headers['x-forwarded-proto'] === 'https';
  if (!req.secure && !secureProxy && !local) throw new HttpError(403, 'Use HTTPS e configure o endereço do proxy confiável para gerenciar as chaves.');
  // O proxy de produção deve terminar TLS. A origem aceita é fixa, nunca derivada de Host/X-Forwarded-*.
  if (req.headers.origin && req.headers.origin !== publicUrl.origin) throw new HttpError(403, 'Origem não autorizada.');
  if (!req.is('application/json')) throw new HttpError(415, 'Envie application/json.');
  if (!secretVaultReady()) throw new HttpError(503, 'O cofre precisa ser configurado pela infraestrutura antes de receber chaves.');
  const me = currentUserId(req);
  const now = Date.now();
  const limit = await q.one<{ attempts: number }>(
    `INSERT INTO integration_secret_limits (user_id, window_at, attempts) VALUES ($1,$2,1)
     ON CONFLICT (user_id) DO UPDATE SET
       attempts = CASE WHEN integration_secret_limits.window_at <= $3 THEN 1 ELSE integration_secret_limits.attempts + 1 END,
       window_at = CASE WHEN integration_secret_limits.window_at <= $3 THEN $2 ELSE integration_secret_limits.window_at END RETURNING attempts`,
    me, now, now - 15 * 60_000,
  );
  if (limit!.attempts > 5) throw new HttpError(429, 'Limite de cinco operações sensíveis em 15 minutos. Aguarde antes de tentar novamente.');
  const user = await q.one<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', me);
  if (!user) throw new HttpError(403, 'Conta indisponível.');
  if (hasPassword(user)) {
    if (!password || !(await verifyPassword(password, user.password_hash))) throw new HttpError(403, 'Confirme a senha atual da sua conta.');
  } else {
    // Nunca usa a confirmação permissiva de conta sem senha. Exige login recente.
    const recent = await q.one('SELECT 1 FROM sessions WHERE id = $1 AND user_id = $2 AND kind = $3 AND created_at >= $4', req.sessionId!, me, 'app', now - 5 * 60_000);
    if (!recent) throw new HttpError(403, 'Entre novamente pela sua conta Google/GitHub e confirme em até cinco minutos.');
  }
}

integrationSecretsRouter.get('/admin/integrations/itad', async (_req, res) => {
  res.json(await integrationStatus());
});
integrationSecretsRouter.put('/admin/integrations/itad', async (req, res) => {
  const body = parse(confirmation.extend({ key: z.string().trim().min(16).max(512).regex(/^[\x21-\x7e]+$/, 'Chave inválida.') }), req.body);
  await confirmMutation(req, body.password);
  try { await fetchGameDeals(body.key, 50); }
  catch { throw new HttpError(502, 'Não foi possível validar a nova chave na IsThereAnyDeal. A configuração anterior foi mantida.'); }
  await storeIntegrationSecret(body.key, currentUserId(req), 'save', true);
  res.json(await integrationStatus());
});
integrationSecretsRouter.post('/admin/integrations/itad/test', async (req, res) => {
  const body = parse(confirmation, req.body);
  await confirmMutation(req, body.password);
  let snapshot;
  try { snapshot = await integrationKeySnapshot(); }
  catch { throw new HttpError(503, 'O cofre não conseguiu abrir a chave. Confira a configuração da infraestrutura.'); }
  if (!snapshot) throw new HttpError(400, 'Nenhuma chave configurada.');
  try { await fetchGameDeals(snapshot.key, 50); }
  catch {
    await secretEvent(q, currentUserId(req), 'test-failed');
    throw new HttpError(502, 'A consulta à IsThereAnyDeal falhou. Confira a chave e tente novamente mais tarde.');
  }
  await tx(async (t) => {
    await t.run("UPDATE integration_secrets SET validated_at = $1 WHERE provider = 'itad' AND revision = $2", Date.now(), snapshot.revision);
    await secretEvent(t, currentUserId(req), 'test');
  });
  res.json(await integrationStatus());
});
integrationSecretsRouter.delete('/admin/integrations/itad', async (req, res) => {
  const body = parse(confirmation, req.body);
  await confirmMutation(req, body.password);
  await storeIntegrationSecret(null, currentUserId(req), 'remove');
  res.json(await integrationStatus());
});
