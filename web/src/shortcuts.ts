/**
 * I3: atalhos de teclado do app (a lista aparece com Ctrl+/).
 */
import { markServerRead, selectChannel, selectServer } from './actions';
import { closeContextMenu } from './components/ContextMenu';
import { sortChannels } from './components/ChannelSidebar';
import { closeModal, DM_SERVER, openModal, toast, useApp } from './state';
import type { Channel, ServerDetails } from './types';
import { errorMessage } from './util';
import { toggleDeafen, toggleMute } from './voice/engine';

export const SHORTCUTS: { keys: string; what: string }[] = [
  { keys: 'Ctrl + K', what: 'Troca rápida: pular para um servidor, canal, conversa ou pessoa' },
  { keys: 'Alt + ↑ / ↓', what: 'Canal anterior / próximo' },
  { keys: 'Alt + Shift + ↑ / ↓', what: 'Canal não lido anterior / próximo' },
  { keys: 'Ctrl + Alt + ↑ / ↓', what: 'Servidor anterior / próximo' },
  { keys: 'Shift + Esc', what: 'Marcar o servidor atual como lido' },
  { keys: 'Ctrl + Shift + M', what: 'Silenciar ou ativar o microfone' },
  { keys: 'Ctrl + Shift + D', what: 'Ensurdecer ou voltar a ouvir' },
  { keys: 'Ctrl + F', what: 'Buscar mensagens no servidor' },
  { keys: 'Ctrl + I', what: 'Abrir as menções' },
  { keys: 'Alt + clique na mensagem', what: 'Marcar como não lida a partir dela' },
  { keys: 'Ctrl + /', what: 'Mostrar esta lista' },
  { keys: 'Ctrl + ,', what: 'Aparência e acessibilidade' },
];

/** Canais navegáveis na ordem do menu lateral (soltos, depois cada categoria). */
export function orderedChannels(d: ServerDetails): Channel[] {
  const nav = (c: Channel) => c.type === 'text' || c.type === 'voice';
  const loose = sortChannels(d.channels.filter((c) => nav(c) && !c.parentId));
  const cats = d.channels.filter((c) => c.type === 'category').sort((a, b) => a.position - b.position);
  return [...loose, ...cats.flatMap((cat) => sortChannels(d.channels.filter((c) => nav(c) && c.parentId === cat.id)))];
}

function moveChannel(dir: 1 | -1, unreadOnly: boolean) {
  const s = useApp.getState();
  const serverId = s.activeServerId;
  if (!serverId || serverId === DM_SERVER) return;
  if (!unreadOnly) {
    const d = s.details[serverId];
    if (!d) return;
    const list = orderedChannels(d);
    const at = list.findIndex((c) => c.id === s.activeChannelByServer[serverId]);
    const next = list[(at + dir + list.length) % list.length];
    if (next) selectChannel(serverId, next.id);
    return;
  }
  // Não lidos de todos os servidores carregados, na ordem da barra lateral.
  const all: { serverId: string; channel: Channel }[] = [];
  for (const sv of s.servers) {
    const d = s.details[sv.id];
    if (d) for (const c of orderedChannels(d)) all.push({ serverId: sv.id, channel: c });
  }
  const at = all.findIndex((x) => x.serverId === serverId && x.channel.id === s.activeChannelByServer[serverId]);
  for (let i = 1; i <= all.length; i++) {
    const x = all[(at + dir * i + all.length * 2) % all.length]!;
    if (s.unread[x.channel.id] || s.mentions[x.channel.id]) {
      selectChannel(x.serverId, x.channel.id);
      return;
    }
  }
  toast('Nenhum canal com mensagens novas.');
}

function moveServer(dir: 1 | -1) {
  const s = useApp.getState();
  const list = s.servers.map((x) => x.id);
  if (!list.length) return;
  const at = list.indexOf(s.activeServerId ?? '');
  void selectServer(list[(at + dir + list.length) % list.length]!);
}

export function installShortcuts() {
  const onKey = (e: KeyboardEvent) => {
    if (e.repeat) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const key = e.key;
    const run = (fn: () => void) => {
      e.preventDefault();
      e.stopPropagation();
      closeContextMenu();
      fn();
    };
    if (ctrl && !e.shiftKey && !e.altKey && key.toLowerCase() === 'k') {
      return run(() => (useApp.getState().modal?.type === 'quickSwitcher' ? closeModal() : openModal({ type: 'quickSwitcher' })));
    }
    if (ctrl && !e.altKey && (key === '/' || e.code === 'Slash')) return run(() => openModal({ type: 'shortcuts' }));
    if (ctrl && !e.altKey && !e.shiftKey && key === ',') return run(() => openModal({ type: 'appearance' }));
    // Com uma janela aberta, só a troca rápida e a lista funcionam.
    if (useApp.getState().modal) return;
    if (ctrl && e.shiftKey && !e.altKey && key.toLowerCase() === 'm') return run(() => void toggleMute());
    if (ctrl && e.shiftKey && !e.altKey && key.toLowerCase() === 'd') return run(() => toggleDeafen());
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      const dir = key === 'ArrowUp' ? -1 : 1;
      if (ctrl && e.altKey && !e.shiftKey) return run(() => moveServer(dir));
      if (e.altKey && e.shiftKey && !ctrl) return run(() => moveChannel(dir, true));
      if (e.altKey && !e.shiftKey && !ctrl) return run(() => moveChannel(dir, false));
    }
    if (key === 'Escape' && e.shiftKey && !ctrl && !e.altKey) {
      const serverId = useApp.getState().activeServerId;
      if (serverId && serverId !== DM_SERVER) {
        return run(() =>
          void markServerRead(serverId)
            .then(() => toast('Servidor marcado como lido.'))
            .catch((err) => toast(errorMessage(err))),
        );
      }
    }
  };
  window.addEventListener('keydown', onKey, true);
  return () => window.removeEventListener('keydown', onKey, true);
}
