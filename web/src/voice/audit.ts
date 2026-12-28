/**
 * Auditoria de erros das chamadas e lives: o que falha neste aparelho vai para o servidor, e a
 * administração vê em Comunidades › Erros de chamada.
 *
 * Quase todo erro de chamada acontece junto com queda de internet, então o aviso fica guardado
 * (localStorage) até conseguir ir, por no máximo um dia. O mesmo erro repetido vira um aviso só, com
 * a contagem, e vai no máximo uma vez por minuto. Nada daqui pode atrapalhar a chamada: não lança.
 */
import { api, ApiError, getToken } from '../api';
import { isAndroidApp, isDesktopApp } from '../components/DesktopApp';
import { useApp } from '../state';
import { readLocal, writeLocal } from '../util';
import { APP_VERSION } from '../version';
import { useVoice } from './store';

/** Os mesmos de VOICE_ERROR_KINDS no servidor (server/src/voiceErrors.ts). */
export type VoiceErrorKind =
  | 'join_refused'
  | 'join_timeout'
  | 'join_failed'
  | 'media_connect'
  | 'media_reconnecting'
  | 'media_lost'
  | 'socket_lost'
  | 'peer_failed'
  | 'negotiation'
  | 'publish'
  | 'subscribe'
  | 'mic'
  | 'mic_noise'
  | 'camera'
  | 'screen_start'
  | 'screen_audio'
  | 'screen_frame'
  | 'screen_ended'
  | 'tv'
  | 'companion'
  | 'live_limited'
  | 'bad_network';

interface Item {
  id: string;
  userId: string;
  kind: VoiceErrorKind;
  message: string;
  channelId: string | null;
  transport: string | null;
  platform: string;
  version: string;
  at: number;
  count: number;
}

const KEY = 'opendiscord.voiceErrors';
const MAX_ITEMS = 50;
const MAX_AGE_MS = 24 * 60 * 60_000;
/** Junta os erros que vêm em rajada. */
const FIRST_DELAY_MS = 3000;
const REPEAT_MS = 60_000;

let queue: Item[] = load();
/** erro -> quando foi mandado pela última vez */
const lastSent = new Map<string, number>();
let sending = new Set<string>();
let timer: number | undefined;
let retryAt = 0;

const keyOf = (e: Pick<Item, 'userId' | 'kind' | 'message' | 'channelId'>) => `${e.userId}|${e.kind}|${e.channelId ?? ''}|${e.message}`;

function load(): Item[] {
  try {
    const list = JSON.parse(readLocal(KEY) ?? '[]') as Item[];
    return Array.isArray(list) ? list.filter((e) => e?.id && e.kind && Date.now() - e.at < MAX_AGE_MS).slice(-MAX_ITEMS) : [];
  } catch {
    return [];
  }
}

const save = () => writeLocal(KEY, JSON.stringify(queue));

export function errorText(err: unknown): string {
  if (typeof err === 'string') return err;
  const e = err as { name?: string; message?: string } | null;
  if (!e?.message && !e?.name) return String(err ?? '');
  return e.name && e.name !== 'Error' ? `${e.name}: ${e.message ?? ''}` : (e.message ?? '');
}

/** "App do Windows", "App Android" ou "Chrome 143 · Windows". */
function platform(): string {
  if (isAndroidApp()) return 'App Android';
  if (isDesktopApp()) return 'App do Windows';
  const ua = navigator.userAgent;
  const browser = [
    ['Edge', /Edg(?:A|iOS)?\/(\d+)/],
    ['Opera', /OPR\/(\d+)/],
    ['Firefox', /(?:Firefox|FxiOS)\/(\d+)/],
    ['Chrome', /(?:Chrome|CriOS)\/(\d+)/],
    ['Safari', /Version\/(\d+).*Safari/],
  ] as const;
  const found = browser.map(([name, re]) => [name, re.exec(ua)?.[1]] as const).find(([, v]) => v);
  const os = /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return [found ? `${found[0]} ${found[1]}` : 'Navegador', os].filter(Boolean).join(' · ');
}

/** Registra um erro da chamada. Chame antes de limpar o estado: o canal vem dele. */
export function reportVoice(kind: VoiceErrorKind, err?: unknown) {
  try {
    const userId = useApp.getState().me?.id;
    if (!userId) return;
    const { channelId, transport, status } = useVoice.getState();
    const base = { userId, kind, message: errorText(err).slice(0, 1000), channelId: channelId ?? null };
    const key = keyOf(base);
    const same = queue.find((e) => !sending.has(e.id) && keyOf(e) === key);
    if (same) same.count = Math.min(10_000, same.count + 1);
    else {
      const id = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
      queue.push({
        ...base,
        id,
        // Antes de o servidor responder ainda não se sabe por onde a mídia vai passar.
        transport: status === 'connected' ? transport : null,
        platform: platform(),
        version: APP_VERSION.version,
        at: Date.now(),
        count: 1,
      });
      if (queue.length > MAX_ITEMS) queue = queue.slice(-MAX_ITEMS);
    }
    save();
    schedule();
  } catch (e) {
    console.warn('[voz] auditoria', e);
  }
}

const dueAt = (e: Item) => Math.max(e.at + FIRST_DELAY_MS, (lastSent.get(keyOf(e)) ?? -REPEAT_MS) + REPEAT_MS, retryAt);

function schedule() {
  if (sending.size) return;
  window.clearTimeout(timer);
  timer = undefined;
  if (!queue.length) return;
  const next = Math.min(...queue.map(dueAt));
  timer = window.setTimeout(() => void flush(), Math.max(500, next - Date.now()));
}

async function flush() {
  const now = Date.now();
  queue = queue.filter((e) => now - e.at < MAX_AGE_MS);
  const me = useApp.getState().me?.id;
  // Só os da conta conectada: o que sobrou de outra conta neste aparelho espera ela voltar.
  const batch = me && getToken() ? queue.filter((e) => e.userId === me && dueAt(e) <= now) : [];
  if (!batch.length) {
    if (!me || queue.every((e) => e.userId !== me)) retryAt = now + REPEAT_MS;
    save();
    schedule();
    return;
  }
  sending = new Set(batch.map((e) => e.id));
  let done = true;
  try {
    await api('/voice-errors', {
      method: 'POST',
      body: { errors: batch.map(({ userId: _user, at, ...e }) => ({ ...e, ago: Math.max(0, now - at) })) },
    });
  } catch (err) {
    // Recusado (dados inválidos, servidor antigo): insistir não adianta. O resto tenta de novo.
    const status = err instanceof ApiError ? err.status : 0;
    done = status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 429;
  }
  if (done) {
    for (const [k, at] of lastSent) if (now - at > REPEAT_MS) lastSent.delete(k);
    for (const e of batch) lastSent.set(keyOf(e), now);
    queue = queue.filter((e) => !sending.has(e.id));
  } else retryAt = Date.now() + REPEAT_MS;
  sending = new Set();
  save();
  schedule();
}

schedule();
