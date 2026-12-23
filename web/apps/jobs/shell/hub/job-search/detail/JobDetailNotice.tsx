import { Link } from 'react-router-dom';
import { CheckCircle2Icon, PackageCheckIcon, XCircleIcon } from 'lucide-react';
import { isSafeHttpUrl } from '@jobs/lib/utils/url';
import { Notice } from '@linearbits/design/components';
import type { JobDrawerNotice } from './jobDetailHelpers';

export function JobDetailNotice({
  notice,
  applyUrl,
  assistedApplyDisabled,
  onAssistedApply,
}: {
  notice: JobDrawerNotice;
  applyUrl: string | undefined;
  assistedApplyDisabled: boolean;
  onAssistedApply: () => void;
}) {
  return (
    <Notice
      badge={
        notice.kind === 'ok'
          ? 'Saved'
          : notice.kind === 'mail-setup'
            ? 'Setup'
            : notice.kind === 'todo'
              ? 'To do'
              : 'Error'
      }
      badgeTone={notice.kind === 'ok' ? 'success' : 'warning'}
      title={
        notice.kind === 'ok'
          ? 'All set'
          : notice.kind === 'mail-setup'
            ? 'Mail not configured'
            : notice.kind === 'todo'
              ? 'Finish your application kit'
              : 'Something went wrong'
      }
      description={notice.text}
      className="mb-4"
      media={
        notice.kind === 'ok' ? (
          <CheckCircle2Icon className="h-4 w-4 text-good" aria-hidden />
        ) : notice.kind === 'todo' ? (
          <PackageCheckIcon className="h-4 w-4 text-ink3" aria-hidden />
        ) : (
          <XCircleIcon className="h-4 w-4 text-bad" aria-hidden />
        )
      }
      actions={
        notice.kind === 'mail-setup' ? (
          <div className="flex flex-wrap gap-3">
            <button
              tabIndex={assistedApplyDisabled ? -1 : 0}
              type="button"
              onClick={onAssistedApply}
              disabled={assistedApplyDisabled}
              className="text-[length:var(--fs-xs)] font-semibold text-[var(--jh-ink)] hover:underline disabled:opacity-50"
            >
              Use assisted apply instead
            </button>
            {applyUrl && isSafeHttpUrl(applyUrl) ? (
              <a
                href={applyUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[length:var(--fs-xs)] font-semibold text-[var(--jh-ink)] hover:underline"
              >
                Open employer URL
              </a>
            ) : null}
          </div>
        ) : notice.onAction || (notice.actionLabel && notice.actionTo) ? (
          <div className="flex flex-wrap items-center gap-3">
            {notice.onAction && notice.actionButtonLabel ? (
              <button
                tabIndex={0}
                type="button"
                onClick={notice.onAction}
                className="inline-flex h-7 items-center rounded-md border border-edge bg-panel px-2.5 text-[length:var(--fs-xs)] font-medium text-ink2 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink"
              >
                {notice.actionButtonLabel}
              </button>
            ) : null}
            {notice.actionLabel && notice.actionTo ? (
              <Link
                to={notice.actionTo}
                className="inline-flex items-center gap-1 text-[length:var(--fs-xs)] font-semibold text-[var(--jh-ink)] hover:underline"
              >
                {notice.actionLabel}
              </Link>
            ) : null}
          </div>
        ) : undefined
      }
    />
  );
}
