/**
 * Notificações push (PWA): o servidor entrega o aviso ao serviço de push do navegador
 * (Google, Mozilla, Apple) e o service worker do app (web/public/sw.js) mostra a notificação,
 * mesmo com o app fechado ou o celular bloqueado.
 *
 * Chaves VAPID: VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY no ambiente, ou geradas na primeira
 * execução e guardadas no banco (app_settings). Trocar as chaves invalida as inscrições
 * existentes: cada aparelho precisa ligar as notificações de novo.
 */
import webpush, { type PushSubscription, WebPushError } from 'web-push';
import { MAIL_FROM, PUBLIC_URL } from './config.js';
import { getOrCreateSetting, q } from './db.js';

export type PushKind = 'messages' | 'voice';

export interface PushPayload {
  title: string;
  body: string;
  /** foto de quem mandou (caminho do próprio app, ex.: /api/media/…) */
  icon?: string | null;
  /** notificações com a mesma etiqueta se substituem (uma por canal, uma por amigo) */
  tag: string;
  /** do próprio Concord: fica na tela até a pessoa agir, com vibração e botão próprios */
  special?: boolean;
  /** o que abrir ao tocar na notificação */
  open: { serverId: string; channelId?: string; messageId?: number };
}

let publicKey: string | null = null;

/** Contato exigido pelo VAPID: endereço https do app ou um e-mail. */
function vapidSubject(): string {
  const env = process.env.VAPID_SUBJECT?.trim();
  if (env) return env;
  if (PUBLIC_URL.startsWith('https://')) return PUBLIC_URL;
  const mail = /<([^>]+@[^>]+)>/.exec(MAIL_FROM)?.[1] ?? (MAIL_FROM.includes('@') ? MAIL_FROM.trim() : null);
  return `mailto:${mail ?? 'no-reply@concord.invalid'}`;
}

export async function initPush() {
  const envPublic = process.env.VAPID_PUBLIC_KEY?.trim();
  const envPrivate = process.env.VAPID_PRIVATE_KEY?.trim();
  let keys: { publicKey: string; privateKey: string };
  if (envPublic && envPrivate) {
    keys = { publicKey: envPublic, privateKey: envPrivate };
  } else {
    if (envPublic || envPrivate) console.warn('[push] VAPID_PUBLIC_KEY e VAPID_PRIVATE_KEY precisam vir juntas: usando as chaves do banco.');
    keys = JSON.parse(await getOrCreateSetting('vapid_keys', () => JSON.stringify(webpush.generateVAPIDKeys())));
  }
  try {
    webpush.setVapidDetails(vapidSubject(), keys.publicKey, keys.privateKey);
    publicKey = keys.publicKey;
  } catch (err) {
    console.error('[push] chaves VAPID inválidas: notificações push desligadas.', err);
  }
}

/** Chave pública que o navegador usa ao se inscrever (null = push desligado). */
export const pushPublicKey = () => publicKey;

interface SubRow {
  endpoint: string;
  user_id: string;
  p256dh: string;
  auth: string;
}

/** Quem tem algum aparelho inscrito para este tipo de aviso (entre os candidatos). */
export async function usersWithPush(userIds: string[], kind: PushKind): Promise<Set<string>> {
  if (!publicKey || !userIds.length) return new Set();
  const rows = await q.all<{ user_id: string }>(
    `SELECT DISTINCT user_id FROM push_subscriptions WHERE user_id = ANY($1) AND ${kind === 'messages' ? 'messages' : 'voice'}`,
    userIds,
  );
  return new Set(rows.map((r) => r.user_id));
}

const PARALLEL = 16;

/**
 * Manda o aviso para todos os aparelhos inscritos dessas pessoas (ou só para `onlyEndpoint`).
 * Inscrição que o serviço de push diz que não existe mais (404/410) é apagada. Nunca lança:
 * push é melhor esforço. Devolve se chegou a pelo menos um aparelho.
 */
export async function sendPush(
  userIds: string[],
  kind: PushKind,
  payload: PushPayload,
  opts: { ttl: number; urgency: 'very-low' | 'low' | 'normal' | 'high'; topic?: string; onlyEndpoint?: string },
): Promise<boolean> {
  if (!publicKey || !userIds.length) return false;
  try {
    const subs = opts.onlyEndpoint
      ? await q.all<SubRow>(
          'SELECT endpoint, user_id, p256dh, auth FROM push_subscriptions WHERE user_id = ANY($1) AND endpoint = $2',
          userIds,
          opts.onlyEndpoint,
        )
      : await q.all<SubRow>(
          `SELECT endpoint, user_id, p256dh, auth FROM push_subscriptions
            WHERE user_id = ANY($1) AND ${kind === 'messages' ? 'messages' : 'voice'}`,
          userIds,
        );
    if (!subs.length) return false;
    const body = JSON.stringify({ kind, ...payload });
    const gone: string[] = [];
    const delivered: string[] = [];
    for (let i = 0; i < subs.length; i += PARALLEL) {
      await Promise.all(
        subs.slice(i, i + PARALLEL).map(async (s) => {
          const sub: PushSubscription = { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } };
          try {
            await webpush.sendNotification(sub, body, { TTL: opts.ttl, urgency: opts.urgency, topic: opts.topic, timeout: 10_000 });
            delivered.push(s.endpoint);
          } catch (err) {
            if (err instanceof WebPushError && (err.statusCode === 404 || err.statusCode === 410)) gone.push(s.endpoint);
            else if (err instanceof WebPushError && (err.statusCode === 401 || err.statusCode === 403)) {
              // Chaves VAPID trocadas desde a inscrição: o aparelho precisa se inscrever de novo.
              gone.push(s.endpoint);
            } else console.warn('[push] falha ao entregar', err instanceof WebPushError ? `${err.statusCode} ${err.body}` : err);
          }
        }),
      );
    }
    if (gone.length) await q.run('DELETE FROM push_subscriptions WHERE endpoint = ANY($1)', gone);
    if (delivered.length) await q.run('UPDATE push_subscriptions SET last_used_at = $2 WHERE endpoint = ANY($1)', delivered, Date.now());
    return delivered.length > 0;
  } catch (err) {
    console.error('[push] envio', err);
    return false;
  }
}
