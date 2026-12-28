/**
 * Auditoria de erros das chamadas e lives: o app de cada pessoa conta o que falhou (web/src/voice/audit.ts)
 * e a administração vê em Comunidades › Erros de chamada. Fica guardado por 30 dias.
 *
 * O texto técnico vem do navegador e pode trazer o endereço do servidor de mídia com o token de entrada:
 * `scrub` tira tokens e parâmetros de endereço antes de gravar.
 */
import { newId, q } from './db.js';

export const VOICE_ERROR_KINDS = [
  'join_refused',
  'join_timeout',
  'join_failed',
  'media_connect',
  'media_reconnecting',
  'media_lost',
  'socket_lost',
  'peer_failed',
  'negotiation',
  'publish',
  'subscribe',
  'mic',
  'mic_noise',
  'camera',
  'screen_start',
  'screen_audio',
  'screen_frame',
  'screen_ended',
  'tv',
  'companion',
  'live_limited',
  'bad_network',
] as const;
export type VoiceErrorKind = (typeof VOICE_ERROR_KINDS)[number];

/** Não impedem a chamada: pioram, foram recusadas pela regra ou se resolvem sozinhas. */
const WARNINGS = new Set<VoiceErrorKind>(['join_refused', 'media_reconnecting', 'mic_noise', 'screen_audio', 'screen_ended', 'live_limited', 'bad_network']);
export const levelOf = (kind: VoiceErrorKind): 'error' | 'warn' => (WARNINGS.has(kind) ? 'warn' : 'error');

export interface VoiceErrorInput {
  id: string;
  kind: VoiceErrorKind;
  /** há quanto tempo aconteceu, em ms (o relógio do aparelho pode estar errado) */
  ago: number;
  count: number;
  channelId?: string | null;
  message: string;
  transport?: string | null;
  platform: string;
  version: string;
}

const HOUR = 3_600_000;
export const VOICE_ERRORS_KEEP_MS = 30 * 24 * HOUR;
/** Um aviso pode esperar a internet voltar, mas não mais que um dia. */
export const VOICE_ERRORS_MAX_AGO = 24 * HOUR;

export function scrub(text: string): string {
  return text
    .replace(/\b((?:https?|wss?):\/\/[^\s?#"']+)[?#][^\s"']*/gi, '$1')
    .replace(/\beyJ[\w-]+\.[\w-]+(?:\.[\w-]*)?/g, '[token]')
    .replace(/\b(access_token|token|authorization)(["']?\s*[=:]\s*["']?)(?:Bearer\s+)?[^\s&"']+/gi, '$1$2[token]')
    .replace(/\0/g, '')
    .slice(0, 500);
}

/** Avisos por pessoa: um app em laço de erro não enche o banco. */
const RATE = { windowMs: 10 * 60_000, max: 100 };
const rate = new Map<string, { at: number; n: number }>();

/** Quantos dos `n` avisos ainda cabem no limite da pessoa. */
export function takeQuota(userId: string, n: number, now = Date.now()): number {
  let r = rate.get(userId);
  if (!r || now - r.at >= RATE.windowMs) rate.set(userId, (r = { at: now, n: 0 }));
  const ok = Math.max(0, Math.min(n, RATE.max - r.n));
  r.n += ok;
  return ok;
}

export async function saveVoiceErrors(userId: string, list: VoiceErrorInput[]) {
  const now = Date.now();
  for (const e of list.slice(0, takeQuota(userId, list.length, now))) {
    // O servidor vem do canal, não do app. O mesmo aviso reenviado (a resposta se perdeu) não repete.
    await q.run(
      `INSERT INTO voice_errors (id, user_id, client_id, at, kind, level, channel_id, server_id, message, transport, platform, version, count)
       VALUES ($1, $2, $3, $4, $5, $6, $7, (SELECT server_id FROM channels WHERE id = $7), $8, $9, $10, $11, $12)
       ON CONFLICT (user_id, client_id) DO NOTHING`,
      newId(),
      userId,
      e.id,
      now - Math.min(e.ago, VOICE_ERRORS_MAX_AGO),
      e.kind,
      levelOf(e.kind),
      e.channelId ?? null,
      scrub(e.message),
      e.transport ?? null,
      e.platform,
      e.version,
      e.count,
    );
  }
}

async function prune() {
  const now = Date.now();
  for (const [id, r] of rate) if (now - r.at >= RATE.windowMs) rate.delete(id);
  await q.run('DELETE FROM voice_errors WHERE at < $1', now - VOICE_ERRORS_KEEP_MS);
}

export function startVoiceErrors() {
  const run = () => void prune().catch((err) => console.error('[erros de chamada] falha na limpeza', err));
  run();
  setInterval(run, HOUR).unref();
}
