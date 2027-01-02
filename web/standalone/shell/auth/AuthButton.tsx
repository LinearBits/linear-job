import { LogInIcon } from 'lucide-react';
import { useAuthOptional } from '@/platform/session/authContext';
import { openAuthDialog } from '@/platform/session/authDialogStore';
import { cn } from '@/lib/utils/cn';
import { ProfileCharacterAvatar } from '@/shell/ProfileCharacterAvatar';

export function AuthButton({
  variant = 'header',
  compact = false,
  signInLabel = 'Sign in',
  className,
}: {
  variant?: 'header' | 'inline' | string | undefined;
  compact?: boolean | undefined;
  signInLabel?: string | undefined;
  className?: string | undefined;
}) {
  const auth = useAuthOptional();
  if (auth && !auth.isAnonymous && auth.userId) {
    return <ProfileCharacterAvatar size={compact ? 'xs' : 'sm'} className={className} />;
  }
  return (
    <button
      tabIndex={0}
      type="button"
      onClick={() => openAuthDialog({ source: 'auth-button' })}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md border border-border-default bg-surface-100 px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-surface-200',
        compact ? 'h-7 px-2' : variant === 'inline' ? 'h-9 px-3' : 'h-8',
        className,
      )}
    >
      <LogInIcon aria-hidden="true" className="size-3.5" />
      <span>{signInLabel}</span>
    </button>
  );
}
