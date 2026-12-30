/**
 * Notificações do sistema (as do navegador / sistema operacional), o push (PWA: avisos com o app
 * fechado) e o contador de menções no título da aba.
 *
 * Com o app aberto, quem avisa é o próprio app (pelo socket). Com ele fechado ou em segundo
 * plano, o servidor manda push e o service worker (public/sw.js) mostra a notificação. Para não
 * avisar duas vezes: o app conta ao servidor se está visível (presence:visible) e, escondido
 * num aparelho com push ligado, deixa o aviso para o push.
 */
import { create } from 'zustand';
import { api } from './api';
import { mentionsUser } from './mentions';
import { DM_SERVER, toast, useApp } from './state';
import type { Message } from './types';
import { errorMessage, readLocal, writeLocal } from './util';

const KEY = 'opendiscord.desktopNotifications';
const KIND_KEY = { messages: 'opendiscord.notify.messages', voice: 'opendiscord.notify.voice' } as const;

export type DesktopPermission = NotificationPermission | 'unsupported';
/** O que avisar: mensagens (conforme as preferências de cada servidor/canal) e amigo entrando na call. */
export type NotifyKind = keyof typeof KIND_KEY;
/**
 * Push neste aparelho: ligado, desligado, ligando, deu erro, sem suporte (app desktop, navegador
 * antigo) ou "instale" (iPhone/iPad: só funciona com o app adicionado à Tela de Início).
 */
export type PushState = 'off' | 'on' | 'working' | 'error' | 'unsupported' | 'install';

interface NotifyState {
  /** a pessoa ligou as notificações neste aparelho */
  enabled: boolean;
  permission: DesktopPermission;
  messages: boolean;
  voice: boolean;
  push: PushState;
  pushError: string | null;
}

/** Aberto onde a pelo navegador não chega: o app desktop (Tauri) e o app Android (WebView). */
function inNativeShell() {
  return ['__CONCORD_DESKTOP__', '__TAURI_INTERNALS__', '__CONCORD_ANDROID__', 'ConcordAndroid'].some((k) => k in window);
}

export function isIos() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

/** Aberto como app instalado (tela inicial / janela própria), não numa aba do navegador. */
export function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
}

function pushAvailability(): PushState {
  if (inNativeShell()) return 'unsupported';
  const ok = 'serviceWorker' in navigator && 'PushManager' in window && typeof Notification !== 'undefined';
  if (ok) return 'off';
  return isIos() && !isStandalone() ? 'install' : 'unsupported';
}

const currentPermission = (): DesktopPermission =>
  typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;

const readKind = (k: NotifyKind) => readLocal(KIND_KEY[k]) !== '0';

export const useNotify = create<NotifyState>(() => ({
  enabled: readLocal(KEY) === '1',
  permission: currentPermission(),
  messages: readKind('messages'),
  voice: readKind('voice'),
  push: pushAvailability(),
  pushError: null,
}));

// --- Push ------------------------------------------------------------------------------

function base64UrlToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array) {
  if (!a || a.byteLength !== b.byteLength) return false;
  const x = new Uint8Array(a);
  return x.every((v, i) => v === b[i]);
}

/** O service worker ativo (espera ele subir, até 15 s). */
async function workerReady(): Promise<ServiceWorkerRegistration> {
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error('O app ainda está terminando de carregar. Tente de novo em instantes.')), 15_000),
  );
  return Promise.race([navigator.serviceWorker.ready, timeout]);
}

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!('serviceWorker' in navigator)) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager?.getSubscription()) ?? null;
}

/** Inscreve este aparelho (ou confirma a inscrição) e manda para o servidor com o que ele quer receber. */
async function syncPush() {
  const s = useNotify.getState();
  const available = pushAvailability();
  if (available !== 'off') {
    useNotify.setState({ push: available });
    return;
  }
  if (!s.enabled || currentPermission() !== 'granted') {
    useNotify.setState({ push: 'off' });
    return;
  }
  useNotify.setState({ push: 'working', pushError: null });
  try {
    const reg = await workerReady();
    const { publicKey } = await api<{ publicKey: string | null }>('/push/key');
    if (!publicKey) throw new Error('As notificações com o app fechado estão desligadas neste servidor.');
    const key = base64UrlToBytes(publicKey);
    let sub = await reg.pushManager.getSubscription();
    // Inscrição feita com outra chave (servidor trocou as chaves): refaz.
    if (sub && !sameKey(sub.options.applicationServerKey, key)) {
      await sub.unsubscribe().catch(() => {});
      sub = null;
    }
    sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const { keys } = sub.toJSON();
    const now = useNotify.getState();
    if (!now.enabled) return; // desligou enquanto inscrevia
    await api('/me/push-subscription', {
      method: 'PUT',
      body: { endpoint: sub.endpoint, keys, messages: now.messages, voice: now.voice },
    });
    useNotify.setState({ push: 'on', pushError: null });
  } catch (err) {
    console.warn('[push]', err);
    const msg =
      err instanceof DOMException && err.name === 'NotAllowedError'
        ? 'O navegador não deixou receber notificações com o app fechado.'
        : errorMessage(err);
    useNotify.setState({ push: 'error', pushError: msg });
  }
}

/** Desliga o push deste aparelho (no servidor e no navegador). */
async function stopPush(opts: { remote: boolean }) {
  try {
    const sub = await currentSubscription();
    if (sub) {
      if (opts.remote) await api('/me/push-subscription', { method: 'DELETE', body: { endpoint: sub.endpoint } }).catch(() => {});
      await sub.unsubscribe().catch(() => {});
    }
  } catch (err) {
    console.warn('[push] desligar', err);
  }
  useNotify.setState({ push: pushAvailability(), pushError: null });
}

/** Liga ou desliga. Ligar pede a permissão do navegador na primeira vez (precisa vir de um toque/clique). */
export async function setDesktopNotifications(on: boolean) {
  if (on && currentPermission() === 'default') {
    await Notification.requestPermission();
  }
  const permission = currentPermission();
  const enabled = on && permission === 'granted';
  writeLocal(KEY, enabled ? '1' : '0');
  useNotify.setState({ enabled, permission });
  if (enabled) await syncPush();
  else await stopPush({ remote: true });
}

/** Liga ou desliga um tipo de aviso neste aparelho (vale para o app aberto e para o push). */
export async function setNotifyKind(kind: NotifyKind, on: boolean) {
  writeLocal(KIND_KEY[kind], on ? '1' : '0');
  useNotify.setState({ [kind]: on } as Pick<NotifyState, NotifyKind>);
  if (useNotify.getState().push === 'on') await syncPush();
}

/** Manda uma notificação de teste pelo push, só para este aparelho. */
export async function sendTestPush() {
  const sub = await currentSubscription();
  if (!sub) throw new Error('Este aparelho não está inscrito. Desligue e ligue as notificações de novo.');
  await api('/me/push-subscription/test', { method: 'POST', body: { endpoint: sub.endpoint } });
}

/** O push vai avisar disto neste aparelho (então o app, escondido, não avisa de novo). */
const pushCovers = (kind: NotifyKind) => {
  const s = useNotify.getState();
  return s.push === 'on' && s[kind];
};

// --- Mostrar e abrir -------------------------------------------------------------------

export interface NotificationTarget {
  serverId: string;
  channelId?: string;
  messageId?: number;
}

let openTarget: (target: NotificationTarget) => void = () => {};
/** Para o clique na notificação abrir o canal (evita import circular com actions). */
export function setNotificationOpener(fn: (target: NotificationTarget) => void) {
  openTarget = fn;
}

/**
 * Mostra pelo service worker quando dá (o único jeito no Android, e o clique cai no mesmo
 * lugar que o do push); senão, pela API simples do navegador.
 */
async function showNotification(title: string, options: NotificationOptions & { renotify?: boolean }, target: NotificationTarget) {
  try {
    // App desktop: as notificações da janela (Notification) é que o app libera e mostra no Windows.
    const reg = 'serviceWorker' in navigator && !inNativeShell() ? await navigator.serviceWorker.getRegistration() : undefined;
    if (reg?.active) {
      await reg.showNotification(title, { badge: '/badge-96.png', ...options, data: { open: target } });
      return;
    }
  } catch (err) {
    console.warn('[notificação] service worker', err);
  }
  try {
    const n = new Notification(title, options);
    n.onclick = () => {
      window.focus();
      openTarget(target);
      n.close();
    };
  } catch (err) {
    console.warn('[notificação]', err);
  }
}

/** Decide se a mensagem merece notificação. Trocável pelas preferências por servidor/canal (N2). */
let rule: (m: Message) => boolean = (m) => {
  const s = useApp.getState();
  return mentionsUser(m, s.me, s.details[m.serverId]);
};
export function setNotificationRule(fn: (m: Message) => boolean) {
  rule = fn;
}

/** Igual ao título que o servidor põe no push (pushNotify.ts). */
const OFFICIAL_TITLE = '📣 O Concord mandou uma mensagem para você';

/** O Concord cobrando quem não leu a mensagem dele. Na tela já há o balão; aqui é para o app escondido. */
export function notifyConcord(nag: { channelId: string; messageId: number; title: string; text: string; joke: boolean }) {
  const { enabled, messages } = useNotify.getState();
  if (!enabled || !messages || currentPermission() !== 'granted') return;
  if (!document.hidden && document.hasFocus()) return;
  if (document.hidden && pushCovers('messages')) return;
  void showNotification(
    `Concord: ${nag.title}`,
    { body: nag.joke ? `${nag.text} (É brincadeira!)` : nag.text, icon: '/icon-192.png', tag: `channel-${nag.channelId}`, renotify: true, requireInteraction: true },
    { serverId: DM_SERVER, channelId: nag.channelId, messageId: nag.messageId },
  );
}

export function notifyMessage(m: Message, text: string) {
  const { enabled, messages } = useNotify.getState();
  if (!enabled || !messages || currentPermission() !== 'granted') return;
  const s = useApp.getState();
  if (m.author.id === s.me?.id) return;
  // Não perturbe (U1): nada de notificação de mensagem.
  if (s.myStatus === 'dnd') return;
  const active = s.activeServerId ? s.activeChannelByServer[s.activeServerId] : undefined;
  // Quem está olhando para o canal não precisa de aviso.
  if (active === m.channelId && !document.hidden && document.hasFocus()) return;
  // App escondido com push ligado: o push avisa (sem notificação dobrada).
  if (document.hidden && pushCovers('messages')) return;
  if (!rule(m)) return;

  const details = s.details[m.serverId];
  const author = details?.members.find((x) => x.id === m.author.id)?.displayName ?? m.author.displayName;
  const channel = details?.channels.find((c) => c.id === m.channelId)?.name;
  const server = s.servers.find((x) => x.id === m.serverId)?.name;
  const body = text.trim() || (m.attachments.length ? `📎 ${m.attachments.length} anexo(s)` : '');
  const title = m.author.official ? OFFICIAL_TITLE : m.serverId === DM_SERVER || !channel ? author : `${author} (#${channel}${server ? `, ${server}` : ''})`;
  void showNotification(
    title,
    {
      body: body.length > 180 ? `${body.slice(0, 177)}…` : body,
      icon: m.author.avatarUrl ?? '/icon-192.png',
      // Uma notificação por canal: a nova substitui a anterior (a do push usa a mesma etiqueta).
      tag: `channel-${m.channelId}`,
      renotify: true,
      requireInteraction: !!m.author.official,
    },
    { serverId: m.serverId, channelId: m.channelId, messageId: m.id },
  );
}

export interface FriendVoiceJoin {
  userId: string;
  serverId: string;
  channelId: string;
  name: string;
  avatarUrl: string | null;
  channelName: string;
  serverName: string | null;
}

/** Um amigo entrou numa call de um servidor em comum (o servidor já filtrou quem vê o canal). */
export function notifyFriendJoinedVoice(e: FriendVoiceJoin) {
  const { enabled, voice } = useNotify.getState();
  if (!enabled || !voice || useApp.getState().myStatus === 'dnd') return;
  if (document.hidden && pushCovers('voice')) return;
  const where = `${e.channelName}${e.serverName ? ` (${e.serverName})` : ''}`;
  if (!document.hidden && document.hasFocus()) {
    toast(`🔊 ${e.name} entrou na call em ${where}`);
    return;
  }
  if (currentPermission() !== 'granted') return;
  void showNotification(
    `${e.name} entrou na call`,
    {
      body: `🔊 ${e.channelName}${e.serverName ? ` · ${e.serverName}` : ''}`,
      icon: e.avatarUrl ?? '/icon-192.png',
      tag: `voice-${e.userId}`,
      renotify: true,
    },
    { serverId: e.serverId, channelId: e.channelId },
  );
}

// --- Início e fim da sessão ------------------------------------------------------------

let listening = false;

/** Depois de entrar: confere a inscrição do push e ouve os cliques vindos do service worker. */
export function startNotifications() {
  if (!listening && 'serviceWorker' in navigator) {
    listening = true;
    navigator.serviceWorker.addEventListener('message', (e: MessageEvent) => {
      const data = e.data as { type?: string; open?: NotificationTarget } | null;
      if (data?.type === 'concord:open' && data.open?.serverId) openTarget(data.open);
    });
  }
  useNotify.setState({ permission: currentPermission() });
  void syncPush();
}

/**
 * Ao sair da conta: o aparelho para de receber push (o servidor já apaga a inscrição junto com a
 * sessão) e as notificações voltam a ficar desligadas, para a próxima conta escolher de novo.
 */
export function stopNotifications() {
  writeLocal(KEY, '0');
  useNotify.setState({ enabled: false });
  void stopPush({ remote: false });
}

// Título da aba com o total de menções não vistas: "(3) Concord".
const BASE_TITLE = document.title || 'Concord';
useApp.subscribe((s, prev) => {
  if (s.mentions === prev.mentions) return;
  const total = Object.values(s.mentions).reduce((n, m) => n + m.count, 0);
  document.title = total ? `(${total > 99 ? '99+' : total}) ${BASE_TITLE}` : BASE_TITLE;
});

// A permissão pode mudar nas configurações do navegador enquanto o app está aberto.
window.addEventListener('focus', () => {
  const permission = currentPermission();
  if (permission !== useNotify.getState().permission) {
    const enabled = readLocal(KEY) === '1' && permission === 'granted';
    useNotify.setState({ permission, enabled });
    void (enabled ? syncPush() : stopPush({ remote: true }));
  }
});
