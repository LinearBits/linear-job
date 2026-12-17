import { cloneElement, isValidElement, useId, type ReactNode } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { NETWORK_ERROR_MESSAGE, SERVER_ERROR_MESSAGE } from '@linearbits/shared/api/request';
import { Notice, Skeleton } from '@linearbits/design/components';
import { cn } from '@/lib/utils/cn';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import type { JobsArt } from '@jobs/design/components/JobsIllustration';
import type {
  ApplicantStage,
  EmployerJobStatus,
  EmployerOrganization,
  OrganizationVerificationStatus,
} from '@jobs/platform/api/employerApi';

export const inputClass =
  'min-h-9 w-full rounded-theme border border-border-control bg-field px-2.5 text-[length:var(--fs-sm)] text-foreground outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/20 disabled:cursor-not-allowed disabled:opacity-60 aria-[invalid=true]:border-bad';
export const textareaClass = cn(inputClass, 'min-h-24 resize-y py-2 leading-relaxed');
/** Toolbar-sized input: filters, saved views and inline pickers. */
export const compactInputClass = cn(inputClass, 'min-h-8 py-1 text-xs');

/** A filter toggle in the shared tag shape, outlined on the surface while it is on. */
export function filterChipClass(active: boolean): string {
  return cn(
    // Phone: a 36px chip in a wrapping row (40px with the row gap) is a real tap target.
    'jobs-tag h-6 gap-1.5 px-2 text-[length:var(--fs-xs)] tabular-nums max-sm:h-9 max-sm:px-3',
    active &&
      'bg-panel text-ink shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--text)_28%,var(--border))]',
  );
}

/** A two-or-three-way switch on a grey track; the picked segment sits on the surface. */
export const segmentTrackClass =
  'flex items-center gap-0.5 rounded-lg bg-[var(--jobs-muted-fill)] p-0.5';
export function segmentClass(active: boolean): string {
  return cn(
    'rounded-md outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent',
    active
      ? 'bg-panel text-ink shadow-[inset_0_0_0_1px_var(--jobs-hairline)]'
      : 'text-ink3 hover:text-ink',
  );
}

/** The dot a pipeline stage or status reads in; neutral states get a grey one. */
export function StageDot({ stage, className }: { stage: string; className?: string }) {
  const color = statusColor(stage);
  return (
    <span
      aria-hidden
      data-tone={color ? stage : undefined}
      style={color ? { background: color } : undefined}
      className={cn('size-1.5 shrink-0 rounded-full', color ? null : 'bg-ink3/50', className)}
    />
  );
}

/** A role that has no title yet still reads as something in lists. */
export function roleTitle(title: string | null | undefined): string {
  return title?.trim() || 'Untitled role';
}

export function isVerified(organization: EmployerOrganization): boolean {
  return (
    organization.verificationStatus === 'verified' ||
    organization.verificationStatus === 'manual_verified'
  );
}

/** Section heading inside the Hiring workspace: one title, one line of context, one primary action. */
export function EmployerPageHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border-default pb-2.5">
      <div className="min-w-0 flex-1">
        <h2 className="heading-subSection truncate text-foreground">
          {title}
        </h2>
        {description ? (
          <p className="line-clamp-2 text-[length:var(--fs-xs)] leading-snug text-foreground-lighter">
            {description}
          </p>
        ) : null}
      </div>
      {action ? <div className="flex shrink-0 flex-wrap items-center gap-1.5">{action}</div> : null}
    </header>
  );
}

/** A flat Jobs card with an optional plain head (title, one line of context, an action) over flush content. */
export function EmployerPanel({
  children,
  className,
  title,
  description,
  action,
}: {
  children: ReactNode;
  className?: string;
  title?: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <section className={cn('jobs-card min-w-0 border-border-default bg-surface-100', className)}>
      {title || action ? (
        <div className="flex items-center gap-2 border-b border-border-default px-3.5 py-2.5">
          <div className="min-w-0 flex-1">
            {title ? (
              <h3 className="heading-default truncate text-foreground">
                {title}
              </h3>
            ) : null}
            {description ? (
              <p className="truncate text-[length:var(--fs-xs)] leading-4 text-foreground-lighter">
                {description}
              </p>
            ) : null}
          </div>
          {action ? <div className="flex shrink-0 items-center gap-1.5">{action}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function EmployerField({
  label,
  hint,
  error,
  required,
  children,
}: {
  label: string;
  hint?: ReactNode;
  /** A field-level problem: marks the control invalid and describes it. */
  error?: string | undefined;
  required?: boolean;
  children: ReactNode;
}) {
  const controlId = useId();
  const hintId = useId();
  const errorId = useId();
  const labelText = (
    <span>
      {label}
      {/* The asterisk is visual only; the control itself carries the requirement. */}
      {required ? (
        <span className="ml-1 text-bad" aria-hidden>
          *
        </span>
      ) : null}
    </span>
  );
  const errorText = error ? (
    <span id={errorId} className="text-[length:var(--fs-xs)] font-normal leading-snug text-bad">
      {error}
    </span>
  ) : null;
  const hintText = hint ? (
    <span id={hintId} className="text-[length:var(--fs-xs)] font-normal leading-snug text-ink3">
      {hint}
    </span>
  ) : null;
  // content-start: in a form grid a field beside a taller one (a hint, an error)
  // must not stretch its control to fill the row.
  const fieldClass =
    'grid min-w-0 content-start gap-1 text-[length:var(--fs-xs)] font-medium text-ink2';

  if (
    !isValidElement<{
      id?: string;
      'aria-required'?: boolean;
      'aria-invalid'?: boolean;
      'aria-describedby'?: string;
    }>(children)
  ) {
    // Several children (a control plus its own message): the label wraps them all.
    return (
      <label className={fieldClass}>
        {labelText}
        {children}
        {errorText}
        {hintText}
      </label>
    );
  }

  // One control: the label names it, and the hint and error describe it rather
  // than run on into its accessible name.
  const id = children.props.id ?? controlId;
  const describedBy = [
    children.props['aria-describedby'],
    error ? errorId : null,
    hint ? hintId : null,
  ]
    .filter(Boolean)
    .join(' ');
  const control = cloneElement(children, {
    id,
    ...(required ? { 'aria-required': true } : {}),
    ...(error ? { 'aria-invalid': true } : {}),
    ...(describedBy ? { 'aria-describedby': describedBy } : {}),
  });
  return (
    <div className={fieldClass}>
      <label htmlFor={id}>{labelText}</label>
      {control}
      {errorText}
      {hintText}
    </div>
  );
}

/** A quiet note while a background refresh runs; what is on screen stays put. */
export function UpdatingNote({ active }: { active: boolean }) {
  if (!active) return null;
  return (
    <span
      role="status"
      className="inline-flex items-center gap-1.5 text-[length:var(--fs-xs)] text-ink3"
    >
      <RefreshCw className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
      Updating…
    </span>
  );
}

/** Rows shaped like the list that is loading, so nothing jumps when it arrives. */
export function LoadingState({ label, rows = 3 }: { label: string; rows?: number }) {
  return (
    <div role="status" aria-label={label} className="jobs-card grid gap-1.5 p-3">
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} className="h-10 rounded-theme" />
      ))}
    </div>
  );
}

export function ErrorState({
  title = 'This could not load',
  message,
  onRetry,
  action,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
  action?: ReactNode;
}) {
  return (
    <div role="alert">
      <Notice
        badge="Error"
        badgeTone="warning"
        title={title}
        description={message}
        media={<AlertCircle className="size-4 text-bad" aria-hidden />}
        actions={
          onRetry || action ? (
            <>
              {onRetry ? <Button onClick={onRetry}>Try again</Button> : null}
              {action}
            </>
          ) : undefined
        }
      />
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
  art = 'inbox',
  compact = false,
  inline = false,
}: {
  title: string;
  description: string;
  action?: ReactNode;
  art?: JobsArt;
  compact?: boolean;
  /** One ~56px row, for empty panels/lists that sit beside real data. */
  inline?: boolean;
}) {
  return (
    <JobsEmptyState
      art={art}
      title={title}
      hint={description}
      actions={action}
      compact={compact}
      inline={inline}
    />
  );
}

/** A small inline alert row: what went wrong and the one thing to do about it. */
export function InlineAlert({
  tone = 'bad',
  children,
  action,
}: {
  tone?: 'bad' | 'warn';
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-wrap items-center justify-between gap-2 rounded-theme border bg-panel px-3 py-1.5 text-[length:var(--fs-xs)]',
        tone === 'bad' ? 'border-bad/30 text-bad' : 'border-warn/40 text-warn',
      )}
    >
      <span className="min-w-0">{children}</span>
      {action}
    </div>
  );
}

/*
 * Status colours carry meaning, so they use the semantic tokens rather than the
 * brand section hues (which are all greens and blues and made "Rejected" and
 * "Pending" read like "Verified"): good for live/verified/hired, warn for
 * waiting or paused, bad for rejected, and the brand inks for the open
 * pipeline stages. Neutral states (draft, closed, withdrawn) stay grey.
 */
const STATUS_COLORS: Partial<Record<string, string>> = {
  verified: 'var(--good)',
  manual_verified: 'var(--good)',
  published: 'var(--good)',
  hired: 'var(--good)',
  pending: 'var(--warn)',
  manual_pending: 'var(--warn)',
  paused: 'var(--warn)',
  rejected: 'var(--bad)',
  new: 'var(--jobs-sky-ink, var(--accent))',
  screening: 'var(--jobs-aqua-ink, var(--accent))',
  interview: 'var(--jobs-green-ink, var(--accent))',
  offer:
    'color-mix(in oklab, var(--jobs-green-ink, var(--accent)) 55%, var(--jobs-sky-ink, var(--accent)))',
};

/** The colour a job, applicant or verification status reads in; neutral states have none. */
export function statusColor(status: string): string | undefined {
  return STATUS_COLORS[status];
}

const STATUS_LABELS: Record<string, string> = {
  manual_verified: 'verified',
  manual_pending: 'review pending',
};

export function StatusPill({
  status,
}: {
  status: EmployerJobStatus | ApplicantStage | OrganizationVerificationStatus | string;
}) {
  return (
    <span className="jobs-tag gap-1.5 capitalize">
      <StageDot stage={status} />
      {STATUS_LABELS[status] ?? status.replace(/_/g, ' ')}
    </span>
  );
}

const MONOGRAM_SIZES = {
  sm: 'size-7 text-[10.5px]',
  md: 'size-9 text-xs',
  lg: 'size-11 text-sm',
} as const;

/** A person's initials on a quiet grey disc. */
export function Monogram({
  name,
  size = 'sm',
  className,
}: {
  name: string;
  size?: keyof typeof MONOGRAM_SIZES;
  className?: string;
}) {
  const parts = name
    .trim()
    .split(/[\s@._-]+/)
    .filter(Boolean);
  // "Test 12" reads as "TE", not "T1": numbers are not initials.
  const lettered = parts.filter((part) => /^\p{L}/u.test(part));
  const words = lettered.length ? lettered : parts;

  const initials = (
    words.length > 1
      ? `${words[0]![0]}${words[words.length - 1]![0]}`
      : (words[0] ?? '?').slice(0, 2)
  ).toUpperCase();
  return (
    <span
      aria-hidden
      className={cn(
        'grid shrink-0 place-items-center rounded-full bg-[var(--jobs-muted-fill)] font-medium text-ink2',
        MONOGRAM_SIZES[size],
        className,
      )}
    >
      {initials}
    </span>
  );
}

/** Go zero times ("0001-01-01T00:00:00Z") and unparseable values read as missing. */
function parseEmployerTime(value?: string | null): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) || parsed.getUTCFullYear() < 1971 ? null : parsed;
}

export function formatEmployerDate(value?: string | null): string {
  const parsed = parseEmployerTime(value);
  if (!parsed) return '—';
  return parsed.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: parsed.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
  });
}

/** Today's items read as a time ("3:42 PM"); older ones as a date. */
export function formatEmployerTimestamp(value?: string | null): string {
  const parsed = parseEmployerTime(value);
  if (!parsed) return '—';
  if (parsed.toDateString() === new Date().toDateString()) {
    return parsed.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }
  return formatEmployerDate(value);
}

/*
 * Older servers (and a few shared routes) answer with terse keys. The ones a
 * Hiring page can meet read here in plain words; anything else passes through.
 */
const SERVER_MESSAGES: Record<string, string> = {
  'not found': 'That item no longer exists. Reload the page to see the latest.',
  'organization not found': 'You don’t have access to this company. Ask an owner to add you.',
  'insufficient organization role': 'Your role on this team can’t do that. Ask an owner or admin.',
  'verified organization required': 'Verify your company in Settings first.',
  'invalid lifecycle transition': 'That change isn’t possible from the current status.',
  'posting is incomplete':
    'Some role details are missing or invalid. Check the form and try again.',
  'invalid organization': 'Enter a company name of at least 2 characters.',
  'organization slug already exists': 'That company name is taken. Try a slightly different name.',
  'member already exists': 'This person is already on your hiring team.',
  'invalid member': 'Enter a valid work email and choose a role.',
  'invalid domain': 'Enter your company domain, like acme.com.',
  'invalid interview':
    'Check the interview time: it must be in the future and end after it starts.',
  'invalid note': 'A note needs 1 to 10,000 characters.',
  'invalid stage': 'Choose a stage from the list.',
  'organization must retain an owner':
    'A company needs at least one owner. Make someone else an owner first.',
  'job changed; reload and retry': 'This role changed in another tab. Reload it and try again.',
  'idempotency key already used': 'That was already sent. Reload to see it.',
  conflict: 'Someone else changed this at the same time. Reload and try again.',
  'rate limit exceeded': 'Too many requests at once. Wait a few seconds and try again.',
  'too many requests': 'Too many requests at once. Wait a few seconds and try again.',
  'invalid json': 'Something went wrong sending that. Reload the page and try again.',
};

export function employerErrorMessage(raw: string, fallback: string = SERVER_ERROR_MESSAGE): string {
  const message = raw.trim();
  if (
    !message ||
    message === SERVER_ERROR_MESSAGE ||
    /^(?:request failed(?: \(\d{3}\))?|http \d{3}|internal server error|bad gateway|service unavailable)\.?$/i.test(
      message,
    )
  )
    return fallback;
  if (
    message === NETWORK_ERROR_MESSAGE ||
    /^(?:failed to fetch|fetch failed|load failed|network request failed|network error|networkerror when attempting to fetch resource)\.?$/i.test(
      message,
    )
  )
    return 'Check your internet connection and try again.';
  const key = message.toLowerCase();
  return Object.hasOwn(SERVER_MESSAGES, key) ? SERVER_MESSAGES[key]! : message;
}

export function compactError(error: unknown, fallback: string = SERVER_ERROR_MESSAGE): string {
  return error instanceof Error ? employerErrorMessage(error.message, fallback) : fallback;
}
