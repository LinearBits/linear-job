import { useCallback, useState } from 'react';
import { CloudOffIcon } from 'lucide-react';
import { Notice } from '@linearbits/design/components';
import { AuthButton } from '@/shell/auth/AuthButton';
import {
  dismissGuestSaveNotice,
  formatPendingSummary,
  getPendingGuestCounts,
  isGuestSaveNoticeDismissed,
} from '@jobs/store/guestPersistence';

export function LocalSaveNotice({
  feature,
  className,
  dismissible = true,
  floating = false,
}: {
  feature?: string;
  className?: string;
  dismissible?: boolean;
  /** Dock the notice to the bottom-right of the viewport as a closeable toast. */
  floating?: boolean;
}) {
  const [dismissed, setDismissed] = useState(() => isGuestSaveNoticeDismissed());
  const counts = getPendingGuestCounts();
  const pending = formatPendingSummary(counts);
  const featureLine = feature ? `Your work in ${feature} is saved on this device only.` : null;

  const handleDismiss = useCallback(() => {
    dismissGuestSaveNotice();
    setDismissed(true);
  }, []);

  if (dismissed) return null;

  return (
    <div
      className={
        floating
          ? `local-save-notice pointer-events-none fixed bottom-4 end-4 z-[var(--z-chrome,40)] w-[min(24rem,calc(100vw-2rem))] ${className ?? ''}`
          : `local-save-notice px-4 py-3 sm:px-6 ${className ?? ''}`
      }
    >
      <Notice
        {...(floating ? {} : { badge: 'This device' })}
        badgeTone="warning"
        title={floating ? 'Sign in to sync your work' : 'Sign in to permanently save your data'}
        description={
          floating ? (
            pending ? (
              <>You have {pending} saved on this device.</>
            ) : (
              <>Saved on this device. Sign in to keep it across devices.</>
            )
          ) : (
            <>
              {featureLine && <>{featureLine} </>}
              {pending ? (
                <>
                  You have {pending} here. Sign in to sync across devices and keep your data
                  permanently.
                </>
              ) : (
                <>Sign in to sync across devices and keep your data permanently.</>
              )}
            </>
          )
        }
        compact={floating}
        className={floating ? 'pointer-events-auto shadow-2xl' : 'max-w-md'}
        {...(floating
          ? {}
          : {
              media: (
                <div className="rounded-lg border border-warn/30 bg-surface-2 p-2 text-warn">
                  <CloudOffIcon className="h-4 w-4" aria-hidden />
                </div>
              ),
            })}
        actions={<AuthButton variant="header" />}
        {...(dismissible ? { onDismiss: handleDismiss } : {})}
      />
    </div>
  );
}
