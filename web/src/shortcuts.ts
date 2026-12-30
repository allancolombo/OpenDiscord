/**
 * I3: atalhos de teclado do app (a lista aparece com Ctrl+/).
 */
import { markServerRead, selectChannel, selectServer } from './actions';
import { closeContextMenu } from './components/ContextMenu';
import { sortChannels } from './components/ChannelSidebar';
import { closeModal, DM_SERVER, openModal, toast, useApp } from './state';
import type { Channel, ServerDetails } from './types';
import { create } from 'zustand';
import { errorMessage, readLocal, writeLocal } from './util';
import { toggleDeafen, toggleMute } from './voice/engine';
import { desktopOverlay, isDesktopApp } from './components/DesktopApp';

/** Ações que têm atalho e podem ter a tecla trocada (a lista aparece com Ctrl+/). */
export type ShortcutId =
  | 'quickSwitcher'
  | 'channelPrev'
  | 'channelNext'
  | 'unreadPrev'
  | 'unreadNext'
  | 'serverPrev'
  | 'serverNext'
  | 'markServerRead'
  | 'toggleMute'
  | 'toggleDeafen'
  | 'search'
  | 'mentions'
  | 'shortcuts'
  | 'appearance'
  | 'overlayEdit';

export const SHORTCUT_DEFS: { id: ShortcutId; combo: string; what: string }[] = [
  { id: 'quickSwitcher', combo: 'Ctrl+K', what: 'Troca rápida: pular para um servidor, canal, conversa ou pessoa' },
  { id: 'channelPrev', combo: 'Alt+ArrowUp', what: 'Canal anterior' },
  { id: 'channelNext', combo: 'Alt+ArrowDown', what: 'Próximo canal' },
  { id: 'unreadPrev', combo: 'Alt+Shift+ArrowUp', what: 'Canal não lido anterior' },
  { id: 'unreadNext', combo: 'Alt+Shift+ArrowDown', what: 'Próximo canal não lido' },
  { id: 'serverPrev', combo: 'Ctrl+Alt+ArrowUp', what: 'Servidor anterior' },
  { id: 'serverNext', combo: 'Ctrl+Alt+ArrowDown', what: 'Próximo servidor' },
  { id: 'markServerRead', combo: 'Shift+Escape', what: 'Marcar o servidor atual como lido' },
  { id: 'toggleMute', combo: 'Ctrl+Shift+M', what: 'Silenciar ou ativar o microfone' },
  { id: 'toggleDeafen', combo: 'Ctrl+Shift+D', what: 'Ensurdecer ou voltar a ouvir' },
  { id: 'search', combo: 'Ctrl+F', what: 'Buscar mensagens no servidor' },
  { id: 'mentions', combo: 'Ctrl+I', what: 'Abrir as menções' },
  { id: 'shortcuts', combo: 'Ctrl+/', what: 'Mostrar e trocar os atalhos' },
  { id: 'appearance', combo: 'Ctrl+,', what: 'Aparência e acessibilidade' },
  { id: 'overlayEdit', combo: 'Ctrl+Shift+O', what: 'Arrumar a sobreposição por cima do jogo' },
];

/** Atalhos fixos, só para consulta na lista. */
export const FIXED_SHORTCUTS: { keys: string; what: string }[] = [
  { keys: 'Alt + clique na mensagem', what: 'Marcar como não lida a partir dela' },
];

/** Funcionam mesmo com uma janela aberta. */
const WORKS_IN_MODAL = new Set<ShortcutId>(['quickSwitcher', 'shortcuts', 'appearance', 'overlayEdit']);

// ---------------------------------------------------------------------------
// Teclas escolhidas pela pessoa
// ---------------------------------------------------------------------------

const BINDINGS_KEY = 'opendiscord.shortcuts';
const DEFAULT_COMBO = Object.fromEntries(SHORTCUT_DEFS.map((d) => [d.id, d.combo])) as Record<ShortcutId, string>;

function loadBindings(): Partial<Record<ShortcutId, string>> {
  try {
    const raw = readLocal(BINDINGS_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const out: Partial<Record<ShortcutId, string>> = {};
    for (const d of SHORTCUT_DEFS) {
      const v = parsed[d.id];
      if (typeof v === 'string') out[d.id] = v;
    }
    return out;
  } catch {
    return {};
  }
}

/** Só o que difere do padrão fica salvo ("" = atalho desligado). */
export const useShortcutBindings = create<{ custom: Partial<Record<ShortcutId, string>> }>(() => ({ custom: loadBindings() }));

export function comboFor(id: ShortcutId): string {
  return useShortcutBindings.getState().custom[id] ?? DEFAULT_COMBO[id];
}

export function isDefaultCombo(id: ShortcutId): boolean {
  return comboFor(id) === DEFAULT_COMBO[id];
}

function saveCustom(custom: Partial<Record<ShortcutId, string>>) {
  useShortcutBindings.setState({ custom });
  writeLocal(BINDINGS_KEY, JSON.stringify(custom));
}

/** Qual ação já usa esta combinação (para avisar conflito). */
export function shortcutUsing(combo: string, except?: ShortcutId): ShortcutId | null {
  for (const d of SHORTCUT_DEFS) if (d.id !== except && combo && comboFor(d.id) === combo) return d.id;
  return null;
}

export function setShortcut(id: ShortcutId, combo: string) {
  const custom = { ...useShortcutBindings.getState().custom };
  if (combo === DEFAULT_COMBO[id]) delete custom[id];
  else custom[id] = combo;
  saveCustom(custom);
}

export function resetShortcut(id: ShortcutId) {
  const custom = { ...useShortcutBindings.getState().custom };
  delete custom[id];
  saveCustom(custom);
}

export function resetAllShortcuts() {
  saveCustom({});
}

// ---------------------------------------------------------------------------
// Combinações de teclas
// ---------------------------------------------------------------------------

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'OS']);

/** Nome da tecla independente do layout (letras e números pela posição física). */
function keyName(e: KeyboardEvent): string {
  if (e.code.startsWith('Key')) return e.code.slice(3);
  if (e.code.startsWith('Digit')) return e.code.slice(5);
  if (e.code === 'Slash') return '/';
  if (e.code === 'Comma') return ',';
  if (e.code === 'Period') return '.';
  if (e.code === 'Space') return 'Space';
  return e.key.length === 1 ? e.key.toUpperCase() : e.key;
}

/** "Ctrl+Shift+M" a partir do evento; null se só um modificador foi apertado. */
export function comboFromEvent(e: KeyboardEvent): string | null {
  if (MODIFIER_KEYS.has(e.key)) return null;
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  parts.push(keyName(e));
  return parts.join('+');
}

/** Uma tecla sem Ctrl/Alt atrapalharia a digitação (exceto F1–F12 e Shift+Esc). */
export function comboProblem(combo: string): string | null {
  const parts = combo.split('+');
  const key = parts[parts.length - 1]!;
  const mods = parts.slice(0, -1);
  if (mods.includes('Ctrl') || mods.includes('Alt')) return null;
  if (/^F([1-9]|1[0-2])$/.test(key)) return null;
  if (key === 'Escape' && mods.includes('Shift')) return null;
  return 'Use junto com Ctrl ou Alt (ou uma tecla de F1 a F12) para não atrapalhar a digitação.';
}

const KEY_LABEL: Record<string, string> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Escape: 'Esc',
  Space: 'Espaço',
};

export function formatCombo(combo: string): string {
  if (!combo) return 'Desligado';
  return combo
    .split('+')
    .map((p) => KEY_LABEL[p] ?? p)
    .join(' + ');
}

/** Enquanto a pessoa escolhe uma tecla nova, nenhum atalho dispara. */
let recording = false;
export function setRecordingShortcut(on: boolean) {
  recording = on;
}

export function matchesShortcut(e: KeyboardEvent, id: ShortcutId): boolean {
  if (recording || e.repeat) return false;
  const combo = comboFor(id);
  return !!combo && comboFromEvent(e) === combo;
}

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
  const actions: Record<Exclude<ShortcutId, 'search' | 'mentions'>, () => void> = {
    quickSwitcher: () => (useApp.getState().modal?.type === 'quickSwitcher' ? closeModal() : openModal({ type: 'quickSwitcher' })),
    shortcuts: () => openModal({ type: 'shortcuts' }),
    appearance: () => openModal({ type: 'appearance' }),
    overlayEdit: () => void desktopOverlay.edit().catch(() => {}),
    toggleMute: () => void toggleMute(),
    toggleDeafen: () => toggleDeafen(),
    channelPrev: () => moveChannel(-1, false),
    channelNext: () => moveChannel(1, false),
    unreadPrev: () => moveChannel(-1, true),
    unreadNext: () => moveChannel(1, true),
    serverPrev: () => moveServer(-1),
    serverNext: () => moveServer(1),
    markServerRead: () => {
      const serverId = useApp.getState().activeServerId;
      if (!serverId || serverId === DM_SERVER) return;
      void markServerRead(serverId)
        .then(() => toast('Servidor marcado como lido.'))
        .catch((err) => toast(errorMessage(err)));
    },
  };
  const onKey = (e: KeyboardEvent) => {
    const modalOpen = !!useApp.getState().modal;
    for (const [id, fn] of Object.entries(actions) as [keyof typeof actions, () => void][]) {
      if (!matchesShortcut(e, id)) continue;
      // Com uma janela aberta, só a troca rápida, a lista e a aparência funcionam.
      if (modalOpen && !WORKS_IN_MODAL.has(id)) return;
      // Só existe no app para Windows: no navegador a tecla continua sendo dele.
      if (id === 'overlayEdit' && !isDesktopApp()) continue;
      if (id === 'markServerRead') {
        const serverId = useApp.getState().activeServerId;
        if (!serverId || serverId === DM_SERVER) return;
      }
      e.preventDefault();
      e.stopPropagation();
      closeContextMenu();
      fn();
      return;
    }
  };
  window.addEventListener('keydown', onKey, true);
  return () => window.removeEventListener('keydown', onKey, true);
}
