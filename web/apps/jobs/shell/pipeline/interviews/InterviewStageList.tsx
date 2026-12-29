import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { useInterviewChanges } from '../applications/useTrackerInterviews';
import { Link } from 'react-router-dom';
import { ArrowRightIcon, ArrowUpRightIcon, MessagesSquareIcon, UsersIcon } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { Skeleton } from '@linearbits/design/components';
import { hueForName } from '@jobs/design/jobsHue';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { formatShortDate } from '@jobs/lib/format';
import { fetchApplicationsPage, type Application } from '@jobs/shell/jobs/data/jobsApi';
import '../playCards.css';
import {
  applicationCompany,
  applicationTitle,
  trackerCardPath,
} from '../applications/applicationText';

export { trackerCardPath };

const MAX_ROWS = 8;

/**
 * Roles you moved to Interviewing on the board. Requests above only cover what
 * reached your apply inbox or an employer scheduled here, so a loop arranged by
 * email elsewhere would otherwise leave this page empty.
 */
export function InterviewStageList() {
  const runtime = useAppRuntime();
  const stageQuery = useQuery(
    {
      queryKey: ['jobs', 'interview-stage-list'],
      queryFn: async () => {
        const page = await fetchApplicationsPage(MAX_ROWS, 'interviewing');
        if (!page) throw new Error('interview-stage-load-failed');
        return {
          apps: (page.applications ?? []).filter((app) => app.status === 'interviewing'),
          totalInterviewing: page.counts?.interviewing ?? page.total ?? 0,
        };
      },
      staleTime: 0,
    },
    runtime.queryClient,
  );

  useInterviewChanges(true, stageQuery.refetch);
  const error = stageQuery.isError && !stageQuery.isFetching;
  const loading = stageQuery.isPending || (stageQuery.isFetching && !stageQuery.data);
  const apps: Application[] | null = stageQuery.data?.apps ?? null;
  const totalInterviewing = stageQuery.data?.totalInterviewing ?? 0;
  // Loaded with no interviewing row to list: an empty card with an "All" link helps no one.
  if (!loading && !error && (apps ?? []).length === 0) return null;
  const shown = (apps ?? []).slice(0, MAX_ROWS);
  const count = Math.max(totalInterviewing, shown.length);
  return (
    <section aria-labelledby="interview-stage-title" data-hue="amber" className="jobs-play">
      <div className="jobs-play__band">
        <span aria-hidden className="jobs-play-tile">
          <UsersIcon className="h-4 w-4" strokeWidth={2.2} />
        </span>
        <h3
          id="interview-stage-title"
          className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink"
        >
          In interview stage
        </h3>
        {loading ? null : (
          <span
            className="inline-grid h-6 min-w-6 place-items-center rounded-full border border-[var(--jh-line)] bg-[var(--jh-soft)] px-2 text-[12px] font-bold tabular-nums text-[var(--jh-ink)]"
            aria-label={`${count} interviewing`}
          >
            {count}
          </span>
        )}
        {totalInterviewing > shown.length ? (
          <Link
            to={`${JOBS_PATHS.pipeline}?stage=interviewing`}
            className="jobs-card__link shrink-0"
          >
            All<span className="sr-only"> {count} interviewing roles</span>
            <ArrowRightIcon className="h-3 w-3" aria-hidden />
          </Link>
        ) : null}
      </div>
      <div className="jobs-play__body gap-1 py-1.5">
        {error ? (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 text-[length:var(--fs-xs)] text-bad"
          >
            <span>Couldn’t load your interviewing roles.</span>
            <Button variant="quiet" size="xs" onClick={() => void stageQuery.refetch()}>
              Retry
            </Button>
          </div>
        ) : null}
        {loading ? (
          <div
            role="status"
            aria-label="Loading your interviewing roles"
            className="grid gap-1 py-1"
          >
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
          </div>
        ) : null}
        <ul className="grid grid-cols-[minmax(0,1fr)] divide-y divide-edge">
          {shown.map((app) => {
            const company = applicationCompany(app);
            const title = applicationTitle(app);
            return (
              <li key={app.id} className="flex items-center gap-1">
                <Link
                  to={trackerCardPath(app.id)}
                  title={`${title} · ${company}`}
                  className="group flex min-w-0 flex-1 items-center gap-3 rounded-lg px-1.5 py-2 transition hover:bg-[var(--jh-soft)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
                >
                  <span
                    aria-hidden
                    data-hue={hueForName(company)}
                    className="grid size-8 shrink-0 place-items-center rounded-lg border border-[var(--jh-line)] bg-[var(--jh-soft-2)] text-[12px] font-bold text-[var(--jh-ink)]"
                  >
                    {company.trim().charAt(0).toUpperCase() || '·'}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[length:var(--fs-sm)] font-medium text-ink">
                      {title}
                    </span>
                    <span className="block truncate text-[length:var(--fs-xs)] text-ink3">
                      {company} · Updated {formatShortDate(app.updatedAt, { empty: '—' })}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1 text-[length:var(--fs-xs)] font-semibold text-[var(--jh-ink)]">
                    <span className="max-sm:sr-only">Open in tracker</span>
                    <ArrowUpRightIcon className="size-3.5" aria-hidden />
                  </span>
                </Link>
                <Link
                  to={`${JOBS_PATHS.mockInterviews}?applicationId=${encodeURIComponent(app.id)}`}
                  aria-label={`Practice a mock interview for ${title}`}
                  className="flex shrink-0 items-center gap-1 rounded-lg px-2 py-2 text-[length:var(--fs-xs)] font-semibold text-[var(--jh-ink)] transition hover:bg-[var(--jh-soft)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
                >
                  <MessagesSquareIcon className="size-3.5" aria-hidden />
                  Practice
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
