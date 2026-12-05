/**
 * Notificações push (PWA): cada aparelho que liga as notificações manda a inscrição dele
 * (endereço no serviço de push do navegador + chaves) e o que quer receber.
 */
import { Router } from 'express';
import { z } from 'zod';
import { q } from '../db.js';
import { currentUserId, HttpError, parse } from '../http.js';
import { pushPublicKey, sendPush } from '../push.js';

export const pushRouter = Router();

/**
 * O servidor faz POST no endereço da inscrição: só aceita os serviços de push dos navegadores
 * (sem isso, daria para fazer o servidor chamar qualquer endereço, inclusive da rede interna).
 * PUSH_EXTRA_HOSTS (separados por vírgula) libera outros, para quem usa um serviço próprio.
 */
const PUSH_HOSTS = [
  'fcm.googleapis.com', // Chrome, Edge no Android, Samsung Internet, Opera, Brave
  '.googleapis.com',
  '.push.services.mozilla.com', // Firefox
  '.push.apple.com', // Safari (macOS e iPhone com o app na tela inicial)
  '.notify.windows.com', // Edge no Windows
  ...(process.env.PUSH_EXTRA_HOSTS ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean),
];

function allowedEndpoint(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
    const host = url.hostname.toLowerCase();
    return PUSH_HOSTS.some((h) => (h.startsWith('.') ? host.endsWith(h) : host === h));
  } catch {
    return false;
  }
}

const endpointSchema = z
  .string()
  .max(1024)
  .refine(allowedEndpoint, 'Serviço de notificações deste navegador não é aceito.');

const subscribeSchema = z.object({
  endpoint: endpointSchema,
  keys: z.object({
    p256dh: z.string().min(10).max(200),
    auth: z.string().min(4).max(100),
  }),
  messages: z.boolean().optional(),
  voice: z.boolean().optional(),
});

pushRouter.get('/push/key', (_req, res) => {
  res.json({ publicKey: pushPublicKey() });
});

/** Liga (ou atualiza) as notificações push deste aparelho. */
pushRouter.put('/me/push-subscription', async (req, res) => {
  const me = currentUserId(req);
  if (!pushPublicKey()) throw new HttpError(503, 'As notificações push estão desligadas neste servidor.');
  const body = parse(subscribeSchema, req.body);
  // Até 20 aparelhos por pessoa: o mais antigo sai.
  await q.run(
    `DELETE FROM push_subscriptions WHERE endpoint IN (
       SELECT endpoint FROM push_subscriptions WHERE user_id = $1 AND endpoint <> $2
        ORDER BY COALESCE(last_used_at, created_at) DESC OFFSET 19)`,
    me,
    body.endpoint,
  );
  const row = await q.one<{ messages: boolean; voice: boolean }>(
    `INSERT INTO push_subscriptions (endpoint, user_id, session_id, p256dh, auth, messages, voice, user_agent, created_at)
     VALUES ($1, $2, $3, $4, $5, COALESCE($6, TRUE), COALESCE($7, TRUE), $8, $9)
     ON CONFLICT (endpoint) DO UPDATE SET
       user_id = EXCLUDED.user_id,
       session_id = EXCLUDED.session_id,
       p256dh = EXCLUDED.p256dh,
       auth = EXCLUDED.auth,
       messages = COALESCE($6, CASE WHEN push_subscriptions.user_id = EXCLUDED.user_id THEN push_subscriptions.messages ELSE TRUE END),
       voice = COALESCE($7, CASE WHEN push_subscriptions.user_id = EXCLUDED.user_id THEN push_subscriptions.voice ELSE TRUE END),
       user_agent = EXCLUDED.user_agent
     RETURNING messages, voice`,
    body.endpoint,
    me,
    req.sessionId ?? null,
    body.keys.p256dh,
    body.keys.auth,
    body.messages ?? null,
    body.voice ?? null,
    (req.headers['user-agent'] ?? '').slice(0, 300) || null,
    Date.now(),
  );
  res.json(row);
});

/** Desliga as notificações push deste aparelho. */
pushRouter.delete('/me/push-subscription', async (req, res) => {
  const me = currentUserId(req);
  const { endpoint } = parse(z.object({ endpoint: z.string().max(1024) }), req.body);
  await q.run('DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2', endpoint, me);
  res.status(204).end();
});

/** Notificação de teste, só para este aparelho. */
pushRouter.post('/me/push-subscription/test', async (req, res) => {
  const me = currentUserId(req);
  const { endpoint } = parse(z.object({ endpoint: z.string().max(1024) }), req.body);
  const sub = await q.one('SELECT 1 FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2', endpoint, me);
  if (!sub) throw new HttpError(404, 'Este aparelho não está com as notificações ligadas.');
  const ok = await sendPush(
    [me],
    'messages',
    {
      title: 'Concord',
      body: 'As notificações estão funcionando neste aparelho. 🎉',
      icon: '/icon-192.png',
      tag: 'concord-test',
      open: { serverId: '@me' },
    },
    { ttl: 60, urgency: 'high', onlyEndpoint: endpoint },
  );
  if (!ok) throw new HttpError(502, 'O serviço de notificações do navegador recusou o envio. Desligue e ligue de novo.');
  res.status(204).end();
});
