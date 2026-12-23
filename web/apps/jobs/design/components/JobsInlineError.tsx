import { AlertCircleIcon, RotateCwIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';

/**
 * A load or save that failed, said in one plain sentence inside the card or
 * list it belongs to, with Retry when trying again can help. Announced as an
 * alert. For a whole page that failed, use JobsEmptyState with a Retry action.
 */
export function JobsInlineError({
  message,
  onRetry,
  retryLabel = 'Retry',
  className,
}: {
  message: string;
  onRetry?: (() => void) | undefined;
  retryLabel?: string;
  className?: string;
}) {
  return (
    <div role="alert" className={cn('jobs-inline-error', className)}>
      <AlertCircleIcon className="jobs-inline-error__icon" aria-hidden />
      <p className="min-w-0 flex-1">{message}</p>
      {onRetry ? (
        <button
          tabIndex={0}
          type="button"
          className="jobs-btn-soft jobs-inline-error__retry"
          onClick={onRetry}
        >
          <RotateCwIcon className="size-3.5" aria-hidden />
          {retryLabel}
        </button>
      ) : null}
    </div>
  );
}
