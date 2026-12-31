import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRightIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { openAuthDialog } from '@/platform/session/authDialogStore';
import { Skeleton } from '@linearbits/design/components';
import { CompanyLogo } from '@jobs/shell/market/marketUi';
import type { JobSummary } from '@jobs/lib/types/jobTypes';
import type { Tile } from './useJobsHomeData';

export const cardLinkClass = 'jobs-card__link';

/** A list row: rows sit flush with the card's padding and only tint on hover. */
export const rowLinkClass =
  'jobs-row -mx-2 flex items-center gap-2.5 rounded-md px-2 py-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]';

export const metaClass = 'text-[12px] text-ink3';

/**
 * The list rows' leading mark: the employer's logo when the catalog has one
 * (or Learn's bundled mark for the big names), its initials otherwise; the
 * same mark Home's role and company tiles show.
 */
export function RowMark({ name, job }: { name: string; job?: JobSummary | null | undefined }) {
  return (
    <span aria-hidden className="shrink-0">
      <CompanyLogo
        name={name}
        slug={job?.companySlug ?? ''}
        {...(job?.companyLogoUrl ? { logoUrl: job.companyLogoUrl } : {})}
        size="xs"
      />
    </span>
  );
}

/** A small sentence-case label over a group of rows inside a card. */
export function RowsLabel({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <h3 id={id} className="heading-meta text-foreground-lighter">
      {children}
    </h3>
  );
}

/** A Home card: a flat hairline panel with a title row (and one link) over its body. */
export function HomeCard({
  id,
  title,
  count = 0,
  action,
  children,
}: {
  id: string;
  title: string;
  /** Shown beside the title when something waits. */
  count?: number;
  action?: { label: string; to: string } | undefined;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="jobs-card jobs-home-card flex min-w-0 flex-col border-border-default bg-surface-100"
    >
      <header className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border-muted/70 px-4 py-1.5">
        <h2
          id={id}
          className="min-w-0 flex-[1_1_8rem] break-words text-[14px] font-semibold tracking-[-0.01em] text-foreground"
        >
          {title}
          {count > 0 ? <span className="jobs-home-card__count">{count}</span> : null}
        </h2>
        {action ? (
          <Link to={action.to} className="jobs-card__link group/link ms-auto shrink-0">
            {action.label}
            <ArrowRightIcon
              className="h-3 w-3 transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] group-hover/link:translate-x-0.5 motion-reduce:transition-none rtl:-scale-x-100 rtl:group-hover/link:-translate-x-0.5"
              aria-hidden
            />
          </Link>
        ) : null}
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 pb-4 pt-3">{children}</div>
    </section>
  );
}

/** The small sign-in control a signed-out card offers. */
function SignInButton() {
  return (
    <button
      tabIndex={0}
      type="button"
      onClick={() => openAuthDialog({ source: 'jobs-home-card' })}
      className={cardLinkClass}
    >
      Sign in
      <ArrowRightIcon className="h-3.5 w-3.5" aria-hidden />
    </button>
  );
}

/** A card with nothing to list: one line of guidance and its next step. */
export function CompactPrompt({
  title,
  hint,
  action,
}: {
  title: string;
  hint?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-[13px] leading-5">
      <span className="text-ink2">{title}</span>
      {hint ? <span className={metaClass}>{hint}</span> : null}
      {action}
    </p>
  );
}

export function ActionLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className={cardLinkClass}>
      {children}
      <ArrowRightIcon className="h-3.5 w-3.5" aria-hidden />
    </Link>
  );
}

function RetryButton({ onRetry }: { onRetry: () => void }) {
  return (
    <button tabIndex={0} type="button" onClick={onRetry} className={cardLinkClass}>
      Try again
    </button>
  );
}

/** A card body that waits for its tile, and says plainly when it cannot show it. */
export function TileBody<T>({
  tile,
  signedOut,
  onRetry,
  children,
}: {
  tile: Tile<T>;
  signedOut: string;
  onRetry: () => void;
  children: (data: T) => ReactNode;
}) {
  switch (tile.status) {
    case 'loading':
      return (
        <div className="grid gap-2" aria-busy="true" aria-label="Loading">
          <Skeleton className="h-5 w-24" />
          <Skeleton className="h-3 w-3/4" />
        </div>
      );
    case 'signed-out':
      return <CompactPrompt title={signedOut} action={<SignInButton />} />;
    case 'private':
      return (
        <CompactPrompt
          title="Private to the member"
          hint="Hidden while you view this account as its member."
        />
      );
    case 'error':
      return (
        <p className={cn(metaClass, 'leading-5')}>
          Couldn’t load this right now. <RetryButton onRetry={onRetry} />
        </p>
      );
    default:
      return <>{children(tile.data)}</>;
  }
}
