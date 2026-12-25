import { useRef } from 'react';
import { Clock, Crown } from 'lucide-react';
import { useSlide } from '../motion';
import { Roll } from './Roll';
import { StatusLine } from './CustomStatus';
import { GameAvatar, gameRowStyle, useActivity, WithGameCard } from './GameActivity';
import { isTimedOut, roleColor } from '../permissions';
import { openModal } from '../state';
import { openProfileWhenReady, profilePrefetchProps } from '../profilePrefetch';
import type { Member, ServerDetails } from '../types';
import { cls, formatUntil } from '../util';
import { contextMenuProps } from './ContextMenu';
import { memberMenu } from './menus';
import { presenceOf } from '../presence';
import { BotTag } from './Bots';

/**
 * Online agrupados pelo cargo "em destaque" mais alto de cada um (como no Discord);
 * quem não tem cargo em destaque fica em "Online". Offline sempre num grupo só.
 */
export function MemberList({ details }: { details: ServerDetails }) {
  const hoisted = details.roles.filter((r) => r.hoist && !r.isDefault); // já vem do mais alto ao mais baixo
  const groups = new Map<string, Member[]>();
  const rest: Member[] = [];
  const offline: Member[] = [];

  for (const m of details.members) {
    if (!m.online) {
      offline.push(m);
      continue;
    }
    const top = hoisted.find((r) => m.roleIds.includes(r.id));
    if (top) groups.set(top.id, [...(groups.get(top.id) ?? []), m]);
    else rest.push(m);
  }

  const box = useRef<HTMLElement>(null);
  const order = [...hoisted.map((r) => groups.get(r.id)), rest, offline].map((g) => g?.map((m) => m.id).join() ?? '').join('|');
  useSlide(box, details.server.id, order);

  return (
    <aside className="members" aria-label="Membros" ref={box}>
      {hoisted.map((role) => {
        const list = groups.get(role.id);
        return list ? (
          <MemberGroup key={role.id} id={role.id} title={role.name} members={list} details={details} />
        ) : null;
      })}
      {rest.length > 0 && <MemberGroup id="online" title="Online" members={rest} details={details} />}
      {offline.length > 0 && <MemberGroup id="offline" title="Offline" members={offline} details={details} />}
    </aside>
  );
}

function MemberGroup({ id, title, members, details }: { id: string; title: string; members: Member[]; details: ServerDetails }) {
  return (
    <section className="member-group">
      <h3 className="truncate" data-slide={`g:${id}`}>
        {title} — <Roll value={members.length} />
      </h3>
      {members.map((m) => (
        <MemberRow key={m.id} m={m} details={details} />
      ))}
    </section>
  );
}

function MemberRow({ m, details }: { m: Member; details: ServerDetails }) {
  const activity = useActivity(m.id);
  return (
    <WithGameCard activity={activity} userId={m.id} side="left">
        <button
          data-slide={m.id}
          className={cls('member', !m.online && 'offline', activity && 'in-game')}
          style={gameRowStyle(activity)}
          onClick={() => openProfileWhenReady(m.id, () => openModal({ type: 'member', serverId: details.server.id, userId: m.id }))}
          {...profilePrefetchProps(m.id)}
          {...contextMenuProps(() => memberMenu(m, details.server.id), m.displayName, { hideTitle: true })}
        >
          <GameAvatar user={m} activity={activity} size={32} status={presenceOf(m)} />
          <span className="member-names">
            <span className="member-name truncate" style={{ color: roleColor(details, m) }}>
              {m.displayName}
              <BotTag user={m} />
            </span>
            <StatusLine user={m} />
          </span>
          {isTimedOut(m) && (
            <span className="member-timeout" title={`De castigo até ${formatUntil(m.timeoutUntil!)}`} aria-label="De castigo">
              <Clock size={14} />
            </span>
          )}
          {m.id === details.server.ownerId && (
            <span className="member-owner" title="Dono do servidor">
              <Crown size={14} />
            </span>
          )}
        </button>
    </WithGameCard>
  );
}
