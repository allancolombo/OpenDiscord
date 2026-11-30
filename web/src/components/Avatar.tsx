import type { User } from '../types';
import { cls, initials } from '../util';

interface Props {
  user?: Pick<User, 'displayName' | 'avatarColor'> | null;
  size?: number;
  status?: 'online' | 'offline';
  speaking?: boolean;
}

export function Avatar({ user, size = 32, status, speaking }: Props) {
  const name = user?.displayName ?? '?';
  return (
    <span
      className={cls('avatar', speaking && 'speaking')}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.38), background: user?.avatarColor ?? '#4b5263' }}
      aria-hidden
    >
      {initials(name)}
      {status && <span className={cls('avatar-status', status)} />}
    </span>
  );
}
