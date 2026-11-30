import { Crown } from 'lucide-react';
import type { Member, ServerDetails } from '../types';
import { cls } from '../util';
import { Avatar } from './Avatar';

export function MemberList({ details }: { details: ServerDetails }) {
  const online = details.members.filter((m) => m.online);
  const offline = details.members.filter((m) => !m.online);
  return (
    <aside className="members" aria-label="Membros">
      <MemberGroup title={`Online — ${online.length}`} members={online} ownerId={details.server.ownerId} />
      {offline.length > 0 && (
        <MemberGroup title={`Offline — ${offline.length}`} members={offline} ownerId={details.server.ownerId} />
      )}
    </aside>
  );
}

function MemberGroup({ title, members, ownerId }: { title: string; members: Member[]; ownerId: string }) {
  return (
    <section className="member-group">
      <h3>{title}</h3>
      {members.map((m) => (
        <div key={m.id} className={cls('member', !m.online && 'offline')}>
          <Avatar user={m} size={32} status={m.online ? 'online' : 'offline'} />
          <span className="member-name truncate" style={{ color: m.online ? m.avatarColor : undefined }}>
            {m.displayName}
          </span>
          {m.id === ownerId && (
            <span className="member-owner" title="Dono do servidor">
              <Crown size={14} />
            </span>
          )}
        </div>
      ))}
    </section>
  );
}
