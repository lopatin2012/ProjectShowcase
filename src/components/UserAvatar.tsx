import {
  getAccountDisplayName,
  getAccountInitials,
  type AccountOption,
} from '../lib/auth';

export type AvatarAccount = Pick<
  AccountOption,
  'login' | 'role' | 'lastName' | 'firstName' | 'middleName' | 'avatar'
>;

type StackAccount = AvatarAccount & { id?: string };

interface UserAvatarProps {
  account: AvatarAccount;
  size?: 'xs' | 'sm' | 'md' | 'lg';
}

export function UserAvatar({ account, size = 'md' }: UserAvatarProps) {
  return (
    <span
      className={`avatar avatar--${size}`}
      data-role={account.role}
      aria-hidden="true"
      title={getAccountDisplayName(account)}
    >
      {account.avatar ? (
        <img className="avatar__img" src={account.avatar} alt="" />
      ) : (
        <span className="avatar__initials">{getAccountInitials(account)}</span>
      )}
    </span>
  );
}

interface AvatarStackProps {
  accounts: readonly StackAccount[];
  max?: number;
  size?: 'xs' | 'sm' | 'md';
  label?: string;
  className?: string;
}

/**
 * Compact stack of avatars: shows the first `max` people, then a "+N"
 * ellipsis badge for the rest. Full names are available via title/aria-label.
 */
export function AvatarStack({
  accounts,
  max = 3,
  size = 'xs',
  label,
  className,
}: AvatarStackProps) {
  if (accounts.length === 0) return null;

  const visible = accounts.slice(0, max);
  const rest = accounts.length - visible.length;
  const names = accounts.map((account) => getAccountDisplayName(account)).join(', ');

  return (
    <span
      className={`avatar-stack avatar-stack--${size}${className ? ` ${className}` : ''}`}
      role="img"
      aria-label={`${label ? `${label}: ` : ''}${names}`}
      title={names}
    >
      {visible.map((account) => (
        <span className="avatar-stack__item" key={account.id ?? account.login}>
          <UserAvatar account={account} size={size} />
        </span>
      ))}
      {rest > 0 ? (
        <span className="avatar-stack__more" aria-hidden="true">
          +{rest}
        </span>
      ) : null}
    </span>
  );
}
