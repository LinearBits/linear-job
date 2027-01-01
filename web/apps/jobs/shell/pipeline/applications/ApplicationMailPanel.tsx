import { lazy, Suspense, useCallback, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { Link } from 'react-router-dom';
import { InboxIcon, MailIcon, PenSquareIcon, RefreshCwIcon } from 'lucide-react';
import { relativeTime } from '@linearbits/shared/ui/relativeTime';
import { Button } from '@linearbits/shared/ui/formControls';
import { Skeleton } from '@linearbits/design/components';
import { cn } from '@/lib/utils/cn';
import { useJobsPrivateSurface } from '@jobs/hooks/useJobsPrivateSurface';
import { inboxPath, inboxThreadPath } from '@jobs/jobsPaths';
import { listMailThreads, type EmailThread } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { MailAvatar, MailLabelChip, NUDGE_AFTER_DAYS, waitingLabel } from '../inbox/mailUi';
import { daysSince } from '@jobs/lib/format';
import { applicationCompany, applicationTitle } from './applicationText';

const EmailComposeDialog = lazy(() =>
  import('../inbox/EmailComposeDialog').then((m) => ({ default: m.EmailComposeDialog })),
);

const THREAD_LIMIT = 10;

type MailState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; threads: EmailThread[]; total: number };

/** A new mail's subject when the candidate writes about this role from its sheet. */
function applicationMailSubject(app: Application): string {
  const title = applicationTitle(app);
  const company = applicationCompany(app);
  return company ? `${title} application — ${company}` : `${title} application`;
}

function MailRow({ thread }: { thread: EmailThread }) {
  const sender = thread.counterpartName || thread.counterpart || 'Unknown sender';
  const unread = thread.unreadCount > 0;
  const waitingDays = thread.lastDirection === 'outbound' ? daysSince(thread.lastMessageAt) : 0;
  return (
    <li>
      <Link
        to={inboxThreadPath(thread.id)}
        className="-mx-1.5 flex items-start gap-2.5 rounded-lg px-1.5 py-1.5 transition-colors hover:bg-[var(--jobs-muted-fill)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
      >
        <MailAvatar name={sender} size="sm" className="mt-0.5" />
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="flex min-w-0 items-center gap-1.5">
            {unread ? (
              <>
                <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-accent" />
                <span className="sr-only">Unread. </span>
              </>
            ) : null}
            <span
              className={cn(
                'min-w-0 truncate text-[13px]',
                unread ? 'font-semibold text-ink' : 'font-medium text-ink2',
              )}
            >
              {sender}
            </span>
            <MailLabelChip
              label={thread.label}
              tagged={thread.labelSource === 'user'}
              className="shrink-0"
            />
            {waitingDays >= 1 ? (
              <span
                className="mx-chip mx-chip--quiet shrink-0"
                data-hue={waitingDays >= NUDGE_AFTER_DAYS ? 'amber' : undefined}
                title="You wrote last; no reply yet"
              >
                {waitingLabel(thread.lastMessageAt)}
              </span>
            ) : null}
            <time
              dateTime={thread.lastMessageAt}
              className="ms-auto shrink-0 ps-1 text-[12px] tabular-nums text-ink3"
            >
              {relativeTime(thread.lastMessageAt)}
            </time>
          </span>
          <span
            className={cn(
              'truncate text-[length:var(--fs-xs)]',
              unread ? 'text-ink2' : 'text-ink3',
            )}
          >
            {thread.subject || '(no subject)'}
          </span>
        </span>
      </Link>
    </li>
  );
}

/**
 * The role sheet's Messages section: this application's mail threads, newest
 * first, each opening in the inbox, and a compose filed under the role.
 * Private mail: nothing renders signed out or while an admin views the member.
 */
export function ApplicationMailPanel({
  app,
  signedIn,
  canWrite,
}: {
  app: Application;
  signedIn: boolean;
  canWrite: boolean;
}) {
  const runtime = useAppRuntime();
  const { hidden } = useJobsPrivateSurface();
  const enabled = signedIn && !hidden;
  const [composing, setComposing] = useState(false);

  const mailQuery = useQuery(
    {
      queryKey: ['jobs', 'application-mail', app.id],
      queryFn: () => listMailThreads({ folder: 'all', application: app.id, limit: THREAD_LIMIT }),
      enabled,
      staleTime: 0,
    },
    runtime.queryClient,
  );
  const refetchMail = mailQuery.refetch;
  const reload = useCallback(() => {
    void refetchMail();
  }, [refetchMail]);

  const state: MailState =
    mailQuery.isPending || mailQuery.isFetching
      ? { status: 'loading' }
      : mailQuery.isError
        ? {
            status: 'error',
            message:
              mailQuery.error instanceof Error && mailQuery.error.message
                ? mailQuery.error.message
                : 'Try again.',
          }
        : { status: 'ready', threads: mailQuery.data.threads, total: mailQuery.data.total };

  if (!enabled) return null;

  const empty = state.status === 'ready' && state.threads.length === 0;
  const unread =
    state.status === 'ready'
      ? state.threads.reduce((sum, thread) => sum + (thread.unreadCount > 0 ? 1 : 0), 0)
      : 0;

  const composeButton = canWrite ? (
    <Button size="xs" variant={empty ? 'ghost' : 'quiet'} onClick={() => setComposing(true)}>
      <PenSquareIcon className="h-3.5 w-3.5" aria-hidden />
      Email
    </Button>
  ) : null;

  return (
    <section
      aria-labelledby={`application-mail-${app.id}`}
      className="grid gap-2.5 border-t border-[var(--jobs-hairline)] pt-5"
    >
      {/* One header row: the title, unread count, and the section's actions. */}
      <div className="ad-section__head">
        <h3 id={`application-mail-${app.id}`} className="ad-section__title">
          <MailIcon aria-hidden />
          Messages
          {unread > 0 ? (
            <span className="jobs-tag ms-1 tabular-nums">
              <span aria-hidden className="jobs-dot jobs-dot--accent" />
              {unread} unread
            </span>
          ) : null}
        </h3>
        <span className="flex flex-wrap items-center gap-1">
          <Button
            size="xs"
            variant="quiet"
            disabled={state.status === 'loading'}
            onClick={reload}
            aria-label="Refresh messages"
            title="Refresh messages"
          >
            <RefreshCwIcon size={12} aria-hidden />
          </Button>
          <Button asChild size="xs" variant="quiet">
            <Link to={inboxPath({ app: app.id })}>
              <InboxIcon className="h-3.5 w-3.5" aria-hidden />
              {state.status === 'ready' && state.total > state.threads.length
                ? `All ${state.total}`
                : 'Open in inbox'}
            </Link>
          </Button>
          {empty ? null : composeButton}
        </span>
      </div>
      {state.status === 'loading' ? (
        <div role="status" aria-label="Loading messages" className="grid gap-1.5">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      ) : state.status === 'error' ? (
        <div role="alert" className="flex items-center justify-between gap-3">
          <p className="text-[length:var(--fs-xs)] text-ink3">
            Mail could not be loaded. {state.message}
          </p>
          <Button size="xs" onClick={reload}>
            Retry
          </Button>
        </div>
      ) : empty ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-[length:var(--fs-xs)] text-ink3">No mail about this role yet.</p>
          {composeButton}
        </div>
      ) : (
        <ul aria-label={`Mail about ${applicationTitle(app)}`} className="grid gap-0.5">
          {state.threads.map((thread) => (
            <MailRow key={thread.id} thread={thread} />
          ))}
        </ul>
      )}

      {composing ? (
        <Suspense
          fallback={
            <div
              role="status"
              className="fixed bottom-4 end-4 z-[var(--z-modal,100)] rounded-full border border-edge bg-panel px-3 py-1.5 text-[12px] text-ink2 shadow-sm"
            >
              Loading composer…
            </div>
          }
        >
          <EmailComposeDialog
            isOpen
            onClose={() => setComposing(false)}
            onSent={reload}
            initial={{
              applicationId: app.id,
              ...(app.jobId ? { jobId: app.jobId } : {}),
              subject: applicationMailSubject(app),
            }}
          />
        </Suspense>
      ) : null}
    </section>
  );
}
