import { Roll } from './Roll';
import { APP_VERSION } from '../version';
import { openWhatsNew } from './WhatsNew';
import { useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { Folder, Plus, Sparkles, Star, Volume2 } from 'lucide-react';
import { hasTitleBar } from './TitleBar';
import { goHome, saveServerLayout, selectServer } from '../actions';
import { isChannelMuted, useNotifPrefs } from '../notifPrefs';
import { DM_SERVER, openModal, useApp } from '../state';
import { useVoice } from '../voice/store';
import {
  addToFolder,
  fromBlocks,
  mergeServers,
  placeFolder,
  placeServer,
  placeServerByFolder,
  toBlocks,
  type Block,
} from '../serverLayout';
import type { ServerFolder, ServerSummary } from '../types';
import { contextMenuProps } from './ContextMenu';
import { serverMenu } from './menus';
import { liftCard, pointerIn, settle } from '../motion';
import { cls, initials, readLocal, writeLocal } from '../util';
import { HomeLogo } from './HomeLogo';
import { usePendingCount } from './Friends';
import { useServerPeek } from './ServerPeek';

type Where = 'before' | 'after' | 'into';
type Drag = { kind: 'server'; id: string } | { kind: 'folder'; id: string };

const OPEN_KEY = 'od:open-folders';
export const FOLDER_DEFAULT_COLOR = '#5b8cff';

function readOpen(): Set<string> {
  try {
    return new Set(JSON.parse(readLocal(OPEN_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

export function ServerRail() {
  const servers = useApp((s) => s.servers);
  const folders = useApp((s) => s.folders);
  const activeId = useApp((s) => s.activeServerId);
  const unread = useApp((s) => s.unread);
  const voiceServerId = useVoice((s) => (s.status === 'idle' ? null : s.serverId));
  const prefs = useNotifPrefs();
  // Canais e servidores silenciados não acendem o marcador de mensagens novas.
  const unreadServers = new Set(
    Object.entries(unread)
      .filter(([channelId, serverId]) => !isChannelMuted(serverId, channelId, prefs))
      .map(([, serverId]) => serverId),
  );
  const mentions = useApp((s) => s.mentions);
  const pending = usePendingCount();
  const { peekProps, closePeek, card: peekCard } = useServerPeek();
  const mentionsByServer = new Map<string, number>();
  for (const m of Object.values(mentions)) mentionsByServer.set(m.serverId, (mentionsByServer.get(m.serverId) ?? 0) + m.count);
  const home = !activeId || activeId === DM_SERVER;
  // No início: pedidos de amizade + mensagens privadas não vistas.
  const homeCount = pending + (mentionsByServer.get(DM_SERVER) ?? 0);

  const byId = useMemo(() => new Map(servers.map((s) => [s.id, s])), [servers]);
  const blocks = useMemo(() => toBlocks(servers.map((s) => s.id), folders), [servers, folders]);
  const [open, setOpen] = useState<Set<string>>(readOpen);
  function toggleFolder(id: string) {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      writeLocal(OPEN_KEY, JSON.stringify([...next]));
      return next;
    });
  }

  // Arrastar: reordenar, soltar um servidor em cima de outro cria uma pasta (S7).
  const [drag, setDrag] = useState<Drag | null>(null);
  const [lifted, setLifted] = useState(false);
  const [over, setOver] = useState<{ key: string; where: Where } | null>(null);
  const leaving = useRef(0);
  const whereFor = (e: DragEvent, allowInto: boolean): Where => {
    const y = pointerIn(e);
    if (allowInto && y > 0.25 && y < 0.75) return 'into';
    return y < 0.5 ? 'before' : 'after';
  };
  function commit(next: Block[]) {
    const layout = fromBlocks(next);
    void saveServerLayout(layout.serverIds, layout.folders);
  }
  function startDrag(e: DragEvent, item: Drag) {
    liftCard(e, e.currentTarget as HTMLElement);
    setDrag(item);
    // Mexer no item dentro deste evento cancelaria o arrasto no Chromium.
    window.setTimeout(() => setLifted(true), 0);
  }
  function endDrag() {
    window.clearTimeout(leaving.current);
    setLifted(false);
    setDrag(null);
    setOver(null);
  }

  /** Soltar no vão entre dois itens vale para o que está com o espaço aberto. */
  let dropHere: (() => void) | undefined;

  /** Alvo de arrastar: um servidor (solto ou dentro de pasta) ou uma pasta. */
  function dropProps(target: { serverId?: string; folderId?: string }, key: string) {
    const isSelf = (d: Drag) => (d.kind === 'server' ? d.id === target.serverId : d.id === target.folderId);
    const canInto = (d: Drag) => d.kind === 'server' && !isSelf(d);
    const drop = (where: Where) => {
      if (!drag) return;
      let next = blocks;
      if (drag.kind === 'server') {
        if (target.serverId) next = where === 'into' ? mergeServers(blocks, drag.id, target.serverId) : placeServer(blocks, drag.id, target.serverId, where);
        else if (target.folderId) next = where === 'into' ? addToFolder(blocks, drag.id, target.folderId) : placeServerByFolder(blocks, drag.id, target.folderId, where);
      } else {
        next = placeFolder(blocks, drag.id, target, where === 'into' ? 'after' : where);
      }
      settle(`[data-dnd="${where === 'into' ? key : `${drag.kind === 'server' ? 's' : 'f'}:${drag.id}`}"]`);
      endDrag();
      if (next !== blocks) commit(next);
    };
    if (over?.key === key) dropHere = () => drop(over.where);
    return {
      'data-dnd': key,
      'data-lifted': lifted && drag && isSelf(drag) ? '' : undefined,
      'data-drop': over?.key === key ? over.where : undefined,
      onDragOver: (e: DragEvent) => {
        window.clearTimeout(leaving.current);
        if (!drag || isSelf(drag)) return;
        e.preventDefault();
        e.stopPropagation();
        const where = whereFor(e, canInto(drag));
        if (over?.key !== key || over.where !== where) setOver({ key, where });
      },
      onDragLeave: () => {
        window.clearTimeout(leaving.current);
        leaving.current = window.setTimeout(() => setOver((o) => (o?.key === key ? null : o)), 240);
      },
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (!drag || isSelf(drag)) return endDrag();
        drop(whereFor(e, canInto(drag)));
      },
    };
  }

  function badges(ids: string[]): { mentions: number; unread: boolean; voice: boolean; active: boolean } {
    return {
      mentions: ids.reduce((n, id) => n + (mentionsByServer.get(id) ?? 0), 0),
      unread: ids.some((id) => id !== activeId && unreadServers.has(id)),
      voice: !!voiceServerId && ids.includes(voiceServerId),
      active: !!activeId && ids.includes(activeId),
    };
  }

  function serverButton(s: ServerSummary, inFolder: boolean) {
    const active = s.id === activeId;
    const hasUnread = !active && unreadServers.has(s.id);
    const count = mentionsByServer.get(s.id) ?? 0;
    return (
      <button
        key={s.id}
        className={cls('rail-item', active && 'active', inFolder && 'in-folder')}
        onClick={() => void selectServer(s.id)}
        {...contextMenuProps(() => serverMenu(s), s.name)}
        {...peekProps(s)}
        aria-label={s.name}
        draggable
        onDragStart={(e) => {
          closePeek();
          e.stopPropagation();
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', s.name);
          startDrag(e, { kind: 'server', id: s.id });
        }}
        onDragEnd={endDrag}
        {...dropProps({ serverId: s.id }, `s:${s.id}`)}
      >
        <span className={cls('rail-pill', active ? 'active' : hasUnread && 'unread')} />
        <span className={cls('rail-icon', s.iconUrl && 'has-image')}>
          {s.iconUrl ? <img src={s.iconUrl} alt="" draggable={false} /> : initials(s.name)}
        </span>
        <MentionBadge count={count} label={`${count} menções`} />
        {voiceServerId === s.id && (
          <span className="rail-badge" title="Você está em uma chamada aqui">
            <Volume2 size={11} />
          </span>
        )}
      </button>
    );
  }

  function folderView(folder: ServerFolder) {
    const list = folder.serverIds.map((id) => byId.get(id)).filter((s): s is ServerSummary => !!s);
    const isOpen = open.has(folder.id);
    const b = badges(folder.serverIds);
    const color = folder.color ?? FOLDER_DEFAULT_COLOR;
    const name = folder.name || list.map((s) => s.name).join(', ');
    const header = (
      <button
        className={cls('rail-item folder', isOpen && 'open', !isOpen && b.active && 'active')}
        style={{ ['--folder-color' as string]: color }}
        onClick={() => toggleFolder(folder.id)}
        onContextMenu={(e) => {
          e.preventDefault();
          openModal({ type: 'folder', folderId: folder.id });
        }}
        title={`${name} (clique direito para configurar)`}
        aria-label={`Pasta ${name}`}
        aria-expanded={isOpen}
        draggable
        onDragStart={(e) => {
          e.stopPropagation();
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', name);
          startDrag(e, { kind: 'folder', id: folder.id });
        }}
        onDragEnd={endDrag}
        {...dropProps({ folderId: folder.id }, `f:${folder.id}`)}
      >
        {!isOpen && <span className={cls('rail-pill', b.active ? 'active' : b.unread && 'unread')} />}
        {isOpen ? (
          <span className="rail-icon folder-icon">
            <Folder size={20} fill={color} color={color} />
          </span>
        ) : (
          <span className="rail-icon folder-grid">
            {list.slice(0, 4).map((s) => (
              <span key={s.id} className="folder-mini">
                {s.iconUrl ? <img src={s.iconUrl} alt="" draggable={false} /> : initials(s.name).slice(0, 1)}
              </span>
            ))}
          </span>
        )}
        {!isOpen && <MentionBadge count={b.mentions} label={`${b.mentions} menções na pasta`} />}
        {!isOpen && b.voice && (
          <span className="rail-badge" title="Você está em uma chamada aqui">
            <Volume2 size={11} />
          </span>
        )}
      </button>
    );
    return (
      <div key={folder.id} className={cls('rail-folder', isOpen && 'open')} style={{ ['--folder-color' as string]: color }}>
        {header}
        {isOpen && list.map((s) => serverButton(s, true))}
      </div>
    );
  }

  return (
    <nav className="rail" aria-label="Servidores">
      <button
        className={cls('rail-item home', home && 'active')}
        onClick={goHome}
        title="Início: amigos"
        aria-label="Início"
      >
        <span className={cls('rail-pill', home && 'active')} />
        <HomeLogo alerts={homeCount} />
        {homeCount > 0 && <MentionBadge count={homeCount} label={`${homeCount} avisos no início`} />}
      </button>
      <div className="rail-sep" />
      <div
        className="rail-list"
        onScroll={closePeek}
        data-dragging={drag ? '' : undefined}
        onDragOver={(e) => {
          if (!drag || !over) return;
          window.clearTimeout(leaving.current);
          e.preventDefault();
        }}
        onDrop={(e) => {
          if (!drag || !dropHere) return;
          e.preventDefault();
          dropHere();
        }}
      >
        {blocks.map((b) => {
          if (b.kind === 'folder') return folderView(b.folder);
          const s = byId.get(b.id);
          return s ? serverButton(s, false) : null;
        })}
        <button
          className="rail-item add"
          onClick={() => openModal({ type: 'createServer' })}
          title="Criar ou entrar em um servidor"
          aria-label="Criar ou entrar em um servidor"
        >
          <span className="rail-icon">
            <Plus size={22} />
          </span>
        </button>
        {/* No app desktop a estrela fica na barra de título. */}
        {!hasTitleBar() && (
          <button className="rail-item add ideas" data-ideas-star onClick={() => openModal({ type: 'ideas' })} title="Ideias da comunidade" aria-label="Ideias da comunidade">
            <span className="rail-icon">
              <Star size={20} />
            </span>
          </button>
        )}
        {!hasTitleBar() && (
          <button className="rail-item add news" onClick={() => openWhatsNew(true)} title="Novidades do Concord" aria-label="Novidades do Concord">
            <span className="rail-icon">
              <Sparkles size={20} />
            </span>
          </button>
        )}
      </div>
      <button
        type="button"
        className="rail-version"
        onClick={() => openWhatsNew(true)}
        aria-label={`Concord ${APP_VERSION.version}: ver as novidades`}
        title={`Concord ${APP_VERSION.version} · clique para ver as novidades
commit ${APP_VERSION.commit}${APP_VERSION.dirty ? ' (com alterações locais)' : ''}
gerado em ${new Date(APP_VERSION.builtAt).toLocaleString('pt-BR')}`}
      >
        v{APP_VERSION.version}
        {APP_VERSION.dirty && <i>*</i>}
      </button>
      {peekCard}
    </nav>
  );
}

function MentionBadge({ count, label }: { count: number; label: string }): ReactNode {
  if (count <= 0) return null;
  return (
    <span className="rail-mentions" aria-label={label}>
      <Roll value={count > 99 ? '99+' : count} />
    </span>
  );
}
