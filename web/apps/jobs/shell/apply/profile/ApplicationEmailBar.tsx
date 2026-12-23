import { Link } from 'react-router-dom';
import { CopyIcon, MailIcon, PuzzleIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { APPLY_CARDS } from '@jobs/jobsPaths';
import { guardUnsavedLinkClick } from '@jobs/hooks/useUnsavedEdits';
import type { ApplyInboxHealth } from '@jobs/shell/hub/auto-apply/autoApplyApi';

/** Private application-email address, inbox status pill, and extension shortcut. */
export function ApplicationEmailBar({
  inboxAddress,
  inboxHealth,
  onCopyAddress,
}: {
  inboxAddress: string;
  inboxHealth: ApplyInboxHealth | null;
  onCopyAddress: (address: string) => void;
}) {
  const inboxActive = Boolean(inboxHealth?.active);
  const inboxNote =
    inboxHealth?.status === 'degraded'
      ? 'Mail to this address is paused for now. Your profile still fills your kits.'
      : 'Mail starts once setup finishes. Your profile already fills your kits.';

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-[var(--jobs-hairline)] pb-3">
      <div className="flex min-w-0 flex-[1_1_16rem] items-start gap-2.5">
        <MailIcon className="mt-0.5 size-3.5 shrink-0 text-ink3" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-[length:var(--fs-xs)] font-semibold text-ink">Application email</p>
          {inboxAddress ? (
            <p className="flex min-w-0 items-center gap-1">
              {/* A narrow screen wraps after the @, not mid-word. */}
              <span className="min-w-0 font-mono text-[12px] text-ink2 [overflow-wrap:anywhere]">
                {inboxAddress.includes('@') ? (
                  <>
                    {inboxAddress.slice(0, inboxAddress.indexOf('@') + 1)}
                    <wbr />
                    {inboxAddress.slice(inboxAddress.indexOf('@') + 1)}
                  </>
                ) : (
                  inboxAddress
                )}
              </span>
              <button
                tabIndex={0}
                type="button"
                onClick={() => onCopyAddress(inboxAddress)}
                aria-label="Copy application email"
                title="Copy application email"
                className="grid size-7 shrink-0 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] max-sm:size-10"
              >
                <CopyIcon className="size-3.5" aria-hidden />
              </button>
            </p>
          ) : (
            <p className="text-[12px] text-ink3">Setting up your private application email…</p>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 max-sm:pl-6">
        <span
          className="inline-flex shrink-0 items-center gap-1.5 text-[12px] text-ink2"
          title={inboxActive ? 'Replies from employers arrive in your Jobs inbox.' : inboxNote}
        >
          <span
            aria-hidden
            className={cn(
              'jobs-dot',
              inboxActive
                ? 'jobs-dot--good'
                : inboxHealth?.status === 'degraded'
                  ? 'jobs-dot--warn'
                  : 'jobs-dot--neutral',
            )}
          />
          {inboxActive
            ? 'Active'
            : inboxHealth?.status === 'degraded'
              ? 'Mail paused'
              : 'Setting up'}
        </span>
        <Link
          to={APPLY_CARDS.extension.to}
          onClick={guardUnsavedLinkClick}
          className="inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-ink2 hover:text-ink hover:underline max-sm:min-h-10"
        >
          <PuzzleIcon className="size-3" aria-hidden />
          Use in the extension
        </Link>
      </div>
      {inboxHealth && !inboxActive ? (
        <p className="w-full text-[12px] leading-relaxed text-ink3">{inboxNote}</p>
      ) : null}
    </div>
  );
}
