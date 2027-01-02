import { useAuth } from '@/platform/session/authContext';
import type { AuthApi } from '@linearbits/shell-kit/session/authContext';
import { openAuthDialog } from '@/platform/session/authDialogStore';
import { cn } from '@/lib/utils/cn';

export function ProfileCharacterAvatar({
  size = 'sm',
  seed: _seed,
  name: explicitName,
  className,
}: {
  size?: 'xs' | 'sm' | 'md' | 'lg' | number | undefined;
  seed?: string | undefined;
  name?: string | undefined;
  className?: string | undefined;
}) {
  let auth: AuthApi | null = null;
  try {
    auth = useAuth();
  } catch {
    auth = null;
  }
  const name = explicitName || auth?.profile?.display_name || auth?.profile?.email || 'Account';
  const initials =
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? '')
      .join('') || 'U';
  const dim =
    size === 'xs'
      ? 'size-6 text-[12px]'
      : size === 'md'
        ? 'size-9 text-xs'
        : size === 'lg'
          ? 'size-11 text-sm'
          : 'size-7 text-[12px]';
  const style =
    typeof size === 'number' ? { width: `${size}px`, height: `${size}px` } : undefined;

  return (
    <button
      tabIndex={0}
      type="button"
      onClick={() => openAuthDialog({ source: 'profile-avatar' })}
      title={name}
      aria-label={name}
      style={style}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full border border-border-default bg-surface-200 font-semibold text-foreground',
        typeof size === 'string' ? dim : 'text-[12px]',
        className,
      )}
    >
      {initials}
    </button>
  );
}
