import { Plus, Volume2 } from 'lucide-react';
import { selectServer } from '../actions';
import { openModal, useApp } from '../state';
import { useVoice } from '../voice/store';
import { cls, initials } from '../util';
import { Logo } from './Logo';

export function ServerRail() {
  const servers = useApp((s) => s.servers);
  const activeId = useApp((s) => s.activeServerId);
  const unread = useApp((s) => s.unread);
  const voiceServerId = useVoice((s) => (s.status === 'idle' ? null : s.serverId));
  const unreadServers = new Set(Object.values(unread));

  return (
    <nav className="rail" aria-label="Servidores">
      <div className="rail-logo" title="OpenDiscord">
        <Logo size={30} />
      </div>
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
            >
              <span className={cls('rail-pill', active ? 'active' : hasUnread && 'unread')} />
              <span className={cls('rail-icon', s.iconUrl && 'has-image')}>
                {s.iconUrl ? <img src={s.iconUrl} alt="" draggable={false} /> : initials(s.name)}
              </span>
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
