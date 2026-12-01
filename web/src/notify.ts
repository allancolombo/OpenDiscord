/**
 * Notificações do sistema (as do navegador / sistema operacional) e o contador de
 * menções no título da aba.
 */
import { create } from 'zustand';
import { mentionsUser } from './mentions';
import { DM_SERVER, useApp } from './state';
import type { Message } from './types';
import { readLocal, writeLocal } from './util';

const KEY = 'opendiscord.desktopNotifications';

export type DesktopPermission = NotificationPermission | 'unsupported';

interface NotifyState {
  /** a pessoa ligou as notificações no app */
  enabled: boolean;
  permission: DesktopPermission;
}

const currentPermission = (): DesktopPermission =>
  typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;

export const useNotify = create<NotifyState>(() => ({
  enabled: readLocal(KEY) === '1',
  permission: currentPermission(),
}));

/** Liga ou desliga. Ligar pede a permissão do navegador na primeira vez. */
export async function setDesktopNotifications(on: boolean) {
  if (on && currentPermission() === 'default') {
    await Notification.requestPermission();
  }
  const permission = currentPermission();
  const enabled = on && permission === 'granted';
  writeLocal(KEY, enabled ? '1' : '0');
  useNotify.setState({ enabled, permission });
}

/** Decide se a mensagem merece notificação. Trocável pelas preferências por servidor/canal (N2). */
let rule: (m: Message) => boolean = (m) => {
  const s = useApp.getState();
  return mentionsUser(m, s.me, s.details[m.serverId]);
};
export function setNotificationRule(fn: (m: Message) => boolean) {
  rule = fn;
}

let openChannel: (serverId: string, channelId: string) => void = () => {};
/** Para o clique na notificação abrir o canal (evita import circular com actions). */
export function setNotificationOpener(fn: (serverId: string, channelId: string) => void) {
  openChannel = fn;
}

export function notifyMessage(m: Message, text: string) {
  const { enabled } = useNotify.getState();
  if (!enabled || currentPermission() !== 'granted') return;
  const s = useApp.getState();
  if (m.author.id === s.me?.id) return;
  // Não perturbe (U1): nada de notificação de mensagem.
  if (s.myStatus === 'dnd') return;
  const active = s.activeServerId ? s.activeChannelByServer[s.activeServerId] : undefined;
  // Quem está olhando para o canal não precisa de aviso.
  if (active === m.channelId && !document.hidden && document.hasFocus()) return;
  if (!rule(m)) return;

  const details = s.details[m.serverId];
  const author = details?.members.find((x) => x.id === m.author.id)?.displayName ?? m.author.displayName;
  const channel = details?.channels.find((c) => c.id === m.channelId)?.name;
  const server = s.servers.find((x) => x.id === m.serverId)?.name;
  const body = text.trim() || (m.attachments.length ? `📎 ${m.attachments.length} anexo(s)` : '');
  try {
    const title = m.serverId === DM_SERVER || !channel ? author : `${author} (#${channel}${server ? `, ${server}` : ''})`;
    const n = new Notification(title, {
      body: body.length > 180 ? `${body.slice(0, 177)}…` : body,
      icon: m.author.avatarUrl ?? undefined,
      // Uma notificação por canal: a nova substitui a anterior.
      tag: `channel-${m.channelId}`,
    });
    n.onclick = () => {
      window.focus();
      openChannel(m.serverId, m.channelId);
      n.close();
    };
  } catch (err) {
    // Alguns navegadores (Android) só aceitam notificações via service worker.
    console.warn('[notificação]', err);
  }
}

// Título da aba com o total de menções não vistas: "(3) OpenDiscord".
const BASE_TITLE = document.title || 'OpenDiscord';
useApp.subscribe((s, prev) => {
  if (s.mentions === prev.mentions) return;
  const total = Object.values(s.mentions).reduce((n, m) => n + m.count, 0);
  document.title = total ? `(${total > 99 ? '99+' : total}) ${BASE_TITLE}` : BASE_TITLE;
});

// A permissão pode mudar nas configurações do navegador enquanto o app está aberto.
window.addEventListener('focus', () => {
  const permission = currentPermission();
  if (permission !== useNotify.getState().permission) {
    useNotify.setState({ permission, enabled: useNotify.getState().enabled && permission === 'granted' });
  }
});
