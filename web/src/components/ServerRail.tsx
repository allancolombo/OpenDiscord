import { useState, type DragEvent } from 'react';
import { Plus, Volume2 } from 'lucide-react';
import { goHome, reorderServers, selectServer } from '../actions';
import { isChannelMuted, useNotifPrefs } from '../notifPrefs';
import { DM_SERVER, openModal, useApp } from '../state';
import { useVoice } from '../voice/store';
import { cls, initials } from '../util';
import { Logo } from './Logo';
import { usePendingCount } from './Friends';

export function ServerRail() {
  const servers = useApp((s) => s.servers);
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
  const mentionsByServer = new Map<string, number>();
  for (const m of Object.values(mentions)) mentionsByServer.set(m.serverId, (mentionsByServer.get(m.serverId) ?? 0) + m.count);
  const home = !activeId || activeId === DM_SERVER;
  // No início: pedidos de amizade + mensagens privadas não vistas.
  const homeCount = pending + (mentionsByServer.get(DM_SERVER) ?? 0);
  // Arrastar para reordenar: a ordem é só sua.
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<{ id: string; where: 'before' | 'after' } | null>(null);
  const whereFor = (e: DragEvent) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
  };
  function drop(targetId: string, where: 'before' | 'after') {
    if (!dragId || dragId === targetId) return;
    const ids = servers.map((s) => s.id).filter((id) => id !== dragId);
    ids.splice(ids.indexOf(targetId) + (where === 'after' ? 1 : 0), 0, dragId);
    void reorderServers(ids);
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
        <span className="rail-logo">
          <Logo size={30} />
        </span>
        {homeCount > 0 && (
          <span className="rail-mentions" aria-label={`${homeCount} avisos no início`}>
            {Math.min(homeCount, 99)}
            {homeCount > 99 ? '+' : ''}
          </span>
        )}
      </button>
      <div className="rail-sep" />
      <div className="rail-list">
        {servers.map((s) => {
          const active = s.id === activeId;
          const hasUnread = !active && unreadServers.has(s.id);
          return (
            <button
              key={s.id}
              className={cls('rail-item', active && 'active')}
              onClick={() => void selectServer(s.id)}
              title={s.name}
              aria-label={s.name}
              draggable
              data-drop={over?.id === s.id ? over.where : undefined}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', s.name);
                setDragId(s.id);
              }}
              onDragEnd={() => {
                setDragId(null);
                setOver(null);
              }}
              onDragOver={(e) => {
                if (!dragId || dragId === s.id) return;
                e.preventDefault();
                const where = whereFor(e);
                if (over?.id !== s.id || over.where !== where) setOver({ id: s.id, where });
              }}
              onDragLeave={() => setOver((o) => (o?.id === s.id ? null : o))}
              onDrop={(e) => {
                e.preventDefault();
                drop(s.id, whereFor(e));
                setDragId(null);
                setOver(null);
              }}
            >
              <span className={cls('rail-pill', active ? 'active' : hasUnread && 'unread')} />
              <span className={cls('rail-icon', s.iconUrl && 'has-image')}>
                {s.iconUrl ? <img src={s.iconUrl} alt="" draggable={false} /> : initials(s.name)}
              </span>
              {(mentionsByServer.get(s.id) ?? 0) > 0 && (
                <span className="rail-mentions" aria-label={`${mentionsByServer.get(s.id)} menções`}>
                  {Math.min(mentionsByServer.get(s.id)!, 99)}
                  {mentionsByServer.get(s.id)! > 99 ? '+' : ''}
                </span>
              )}
              {voiceServerId === s.id && (
                <span className="rail-badge" title="Você está em uma chamada aqui">
                  <Volume2 size={11} />
                </span>
              )}
            </button>
          );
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
      </div>
    </nav>
  );
}
