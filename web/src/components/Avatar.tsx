import type { Presence } from '../types';
import type { User } from '../types';
import { cls, initials } from '../util';

interface Props {
  user?: (Pick<User, 'displayName' | 'avatarColor'> & { avatarUrl?: string | null }) | null;
  size?: number;
  status?: Presence | 'invisible';
  speaking?: boolean;
}

export function Avatar({ user, size = 32, status, speaking }: Props) {
  const name = user?.displayName ?? '?';
  const photo = user?.avatarUrl;
  return (
    <span
      className={cls('avatar', speaking && 'speaking')}
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.38),
        background: photo ? '#1f2430' : (user?.avatarColor ?? '#4b5263'),
      }}
      aria-hidden
    >
      {photo ? <img src={photo} alt="" draggable={false} loading="lazy" /> : initials(name)}
      {status && <span className={cls('avatar-status', status)} />}
    </span>
  );
}
