import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangleIcon,
  CheckIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { cn } from '@/lib/utils/cn';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import type { StateWorkSearchSpec } from './stateRegistry';
import { fmtShortDate, type IsoDate, type WorkSearchRow } from './workSearchEntries';
import { isManualActivityId } from './manualActivities';
import { hasFixedMinimum, WEEKS_SHOWN, type RecentWeek, type RecentWeeks } from './workSearchWeeks';

function WeekActivities({
  id,
  week,
  unsynced,
  onClose,
  onLogActivity,
  onEditActivity,
  onDeleteActivity,
}: {
  id: string;
  week: { weekEnding: IsoDate; current: boolean; entries: WorkSearchRow[] };
  unsynced: ReadonlySet<string>;
  onClose: () => void;
  onLogActivity: (date?: IsoDate) => void;
  onEditActivity: (id: string) => void;
  onDeleteActivity: (id: string) => void;
}) {
  const headingId = `${id}-heading`;
  const count = week.entries.length;
  return (
    <section
      id={id}
      aria-labelledby={headingId}
      className="mt-3 min-w-0 border-t border-[var(--jobs-hairline)] pt-2"
    >
      <div className="flex items-center gap-2 px-1 py-1">
        <h3
          id={headingId}
          className="min-w-0 flex-1 text-[length:var(--fs-sm)] font-medium text-ink"
        >
          {week.current ? 'This week · ends' : 'Week ending'} {fmtShortDate(week.weekEnding)} ·{' '}
          {count} {count === 1 ? 'activity' : 'activities'}
        </h3>
        {count ? (
          <Button size="xs" variant="quiet" onClick={() => onLogActivity(week.weekEnding)}>
            <PlusIcon className="size-3" aria-hidden />
            Add<span className="max-sm:sr-only"> to this week</span>
          </Button>
        ) : null}
        <button
          tabIndex={0}
          type="button"
          aria-label="Close week details"
          onClick={onClose}
          className="grid size-8 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
        >
          <XIcon className="size-3.5" aria-hidden />
        </button>
      </div>
      {count ? (
        <div className="relative overflow-x-auto">
          <table className="w-full min-w-[34rem] text-left text-[length:var(--fs-xs)]">
            <thead className="text-[length:var(--fs-xs)] text-ink3">
              <tr>
                <th scope="col" className="px-3 py-1 font-medium">
                  Date
                </th>
                <th scope="col" className="px-2 py-1 font-medium">
                  Employer or host
                </th>
                <th scope="col" className="px-2 py-1 font-medium">
                  Position or topic
                </th>
                <th scope="col" className="px-2 py-1 font-medium">
                  Method
                </th>
                <th scope="col" className="px-3 py-1 font-medium">
                  Result
                </th>
                <th scope="col" className="px-2 py-1 text-right font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[color:var(--jobs-hairline)]">
              {week.entries.map((row) => {
                const manual = isManualActivityId(row.applicationId);
                const name = row.employerName || 'this activity';
                return (
                  <tr key={row.applicationId}>
                    <td className="px-3 py-1.5 tabular-nums text-ink3">
                      {fmtShortDate(row.contactDate)}
                      {unsynced.has(row.applicationId) ? (
                        <span
                          className="block whitespace-nowrap text-[length:var(--fs-2xs)] font-medium text-warn"
                          title="Kept on this device until your account has it"
                        >
                          Not saved yet
                        </span>
                      ) : null}
                    </td>
                    <th
                      scope="row"
                      className="max-w-[12rem] truncate px-2 py-1.5 font-medium text-ink"
                    >
                      {row.employerName || <span className="text-warn">Employer missing</span>}
                    </th>
                    <td className="max-w-[14rem] truncate px-2 py-1.5 text-ink2">
                      {row.typeOfWork || <span className="text-warn">Title missing</span>}
                    </td>
                    <td className="px-2 py-1.5 text-ink3">{row.methodOfContact}</td>
                    <td className="px-3 py-1.5 text-ink2">{row.resultShort}</td>
                    <td className="whitespace-nowrap px-2 py-1 text-right">
                      {manual ? (
                        <span className="inline-flex items-center gap-0.5">
                          <button
                            tabIndex={0}
                            type="button"
                            aria-label={`Edit ${name}`}
                            title="Edit"
                            onClick={() => onEditActivity(row.applicationId)}
                            className="grid size-8 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
                          >
                            <PencilIcon className="size-3.5" aria-hidden />
                          </button>
                          <button
                            tabIndex={0}
                            type="button"
                            aria-label={`Delete ${name}`}
                            title="Delete"
                            onClick={() => onDeleteActivity(row.applicationId)}
                            className="grid size-8 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-bad focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
                          >
                            <Trash2Icon className="size-3.5" aria-hidden />
                          </button>
                        </span>
                      ) : (
                        <span className="text-[length:var(--fs-2xs)] text-ink3">From Tracker</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex flex-col gap-2 rounded-lg bg-[var(--jobs-muted-fill)] px-3 py-2.5 text-[length:var(--fs-xs)] text-ink2 sm:flex-row sm:items-center sm:justify-between">
          <p>
            No applications sent this week. Applications you track in{' '}
            <Link to={JOBS_PATHS.pipeline} className="jobs-card__link">
              Tracker
            </Link>{' '}
            count automatically.
          </p>
          <Button
            size="xs"
            className="self-start sm:self-auto"
            onClick={() => onLogActivity(week.weekEnding)}
          >
            <PlusIcon className="size-3" aria-hidden />
            Log activity for this week
          </Button>
        </div>
      )}
    </section>
  );
}

function RecentWeeksStrip({
  recent,
  spec,
  unsynced,
  onRetry,
  onLogActivity,
  onEditActivity,
  onDeleteActivity,
}: {
  recent: RecentWeeks;
  spec: StateWorkSearchSpec;
  unsynced: ReadonlySet<string>;
  onRetry: () => void;
  onLogActivity: (date?: IsoDate) => void;
  onEditActivity: (id: string) => void;
  onDeleteActivity: (id: string) => void;
}) {
  const min = spec.minActivitiesPerWeek;
  const fixed = hasFixedMinimum(spec);
  const detailsId = useId();
  const [openWeek, setOpenWeek] = useState<IsoDate | null>(null);

  if (recent.status === 'error') {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-2 text-[length:var(--fs-xs)] text-ink2"
      >
        <span className="flex min-w-0 items-center gap-2">
          <span aria-hidden className="jobs-dot jobs-dot--bad" />
          Your weeks could not be loaded. {recent.error}
        </span>
        <Button size="xs" onClick={onRetry}>
          Retry
        </Button>
      </div>
    );
  }

  const weeks =
    recent.status === 'ready'
      ? recent.weeks
      : Array.from({ length: WEEKS_SHOWN }, (_, index) => ({
          weekEnding: String(index),
          count: -1,
          current: false,
          entries: [] as WorkSearchRow[],
        }));

  const totalActivities =
    recent.status === 'ready' ? recent.weeks.reduce((sum, w) => sum + w.count, 0) : 0;

  const opened =
    recent.status === 'ready'
      ? recent.weeks.find((week) => week.weekEnding === openWeek)
      : undefined;

  return (
    <>
      <ol
        aria-label="Activities logged per benefit week"
        aria-busy={recent.status === 'loading'}
        className="grid grid-cols-3 gap-1.5 sm:grid-cols-6"
      >
        {weeks.map(({ weekEnding, count, current }) => {
          const loading = count < 0;
          // Reassuring guidance: don't flash alarms if claimant has 0 activities logged overall yet
          const judged = !loading && fixed && !current && totalActivities > 0;
          const short = judged && count < min;
          const met = judged && count >= min;
          const expanded = opened?.weekEnding === weekEnding;
          const verdict = short
            ? ', below the weekly minimum'
            : met
              ? ', meets the weekly minimum'
              : '';
          const label = loading
            ? ''
            : `${current ? 'This week, ends' : 'Week ending'} ${fmtShortDate(weekEnding)}: ${count}${
                fixed ? ` of ${min}` : ''
              } ${count === 1 && !fixed ? 'activity' : 'activities'}${verdict}`;
          return (
            <li key={weekEnding} className="min-w-0">
              {loading ? (
                <span
                  className="block h-[3.25rem] animate-pulse rounded-lg bg-panel2"
                  aria-hidden
                />
              ) : (
                <button
                  tabIndex={0}
                  type="button"
                  aria-label={label}
                  aria-expanded={expanded}
                  aria-controls={expanded ? detailsId : undefined}
                  onClick={() => setOpenWeek(expanded ? null : weekEnding)}
                  className={cn(
                    'block w-full min-w-0 rounded-lg border bg-panel px-2.5 py-1.5 text-left transition-colors hover:border-edge2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]',
                    current ? 'border-dashed border-edge2' : 'border-[var(--jobs-hairline)]',
                    expanded &&
                      'border-[color-mix(in_srgb,var(--text)_40%,var(--border))] bg-[var(--jobs-muted-fill)]',
                  )}
                >
                  <span className="block truncate text-[length:var(--fs-xs)] text-ink3">
                    <span className="max-sm:hidden">
                      {current ? 'This week · ends ' : 'Week ending '}
                    </span>
                    <span className="sm:hidden">{current ? 'This week · ' : 'Ends '}</span>
                    {fmtShortDate(weekEnding)}
                  </span>
                  <span className="flex items-baseline gap-1">
                    <span
                      className={cn(
                        'text-base font-bold tabular-nums leading-6',
                        judged ? 'text-[var(--jh-ink)]' : 'text-ink',
                      )}
                    >
                      {count}
                    </span>
                    {fixed ? (
                      <span className="text-[length:var(--fs-xs)] text-ink3">/ {min}</span>
                    ) : null}
                    {short ? (
                      <AlertTriangleIcon
                        className="ml-auto size-3.5 self-center text-warn"
                        aria-hidden
                        data-verdict="short"
                      />
                    ) : met ? (
                      <CheckIcon
                        className="ml-auto size-3.5 self-center text-good"
                        aria-hidden
                        data-verdict="met"
                      />
                    ) : null}
                  </span>
                </button>
              )}
            </li>
          );
        })}
      </ol>
      {opened ? (
        <WeekActivities
          id={detailsId}
          week={opened}
          unsynced={unsynced}
          onClose={() => setOpenWeek(null)}
          onLogActivity={onLogActivity}
          onEditActivity={onEditActivity}
          onDeleteActivity={onDeleteActivity}
        />
      ) : null}
    </>
  );
}

/** Changes the account has not taken yet; they stay on this device meanwhile. */
function SyncProblem({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div
      role="status"
      className="mb-2.5 flex flex-col gap-2 rounded-lg border border-edge border-l-2 border-l-warn bg-panel2 px-3 py-2 text-[length:var(--fs-xs)] text-ink2 sm:flex-row sm:items-center sm:justify-between"
    >
      <p className="flex min-w-0 items-start gap-2">
        <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden />
        <span>{message}</span>
      </p>
      <Button size="xs" className="self-start max-sm:min-h-10 sm:self-auto" onClick={onRetry}>
        Retry saving
      </Button>
    </div>
  );
}

export function WorkSearchRecentWeeksSection({
  recent,
  spec,
  unsynced,
  syncProblem,
  currentWeek,
  currentQuotaTarget,
  currentDeficit,
  totalActivities,
  onRetrySync,
  onRetryWeeks,
  onLogActivity,
  onEditActivity,
  onDeleteActivity,
  onCopyWeeksCsv,
}: {
  recent: RecentWeeks;
  spec: StateWorkSearchSpec;
  unsynced: ReadonlySet<string>;
  syncProblem?: string | null | undefined;
  currentWeek: RecentWeek | null;
  currentQuotaTarget: number;
  currentDeficit: number;
  totalActivities: number;
  onRetrySync: () => void;
  onRetryWeeks: () => void;
  onLogActivity: (date?: IsoDate) => void;
  onEditActivity: (id: string) => void;
  onDeleteActivity: (id: string) => void;
  onCopyWeeksCsv: () => void;
}) {
  const fixed = hasFixedMinimum(spec);
  return (
    <section aria-labelledby="work-search-yours" className="jobs-card min-w-0 p-3">
      <h3 id="work-search-yours" className="sr-only">
        Your last {WEEKS_SHOWN} benefit weeks
      </h3>
      {syncProblem ? <SyncProblem message={syncProblem} onRetry={onRetrySync} /> : null}
      {recent.status === 'ready' && (currentDeficit > 0 || totalActivities > 0) ? (
        <div
          data-testid="work-search-deficit-bar"
          className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-edge bg-panel2/60 px-3 py-1.5 text-[length:var(--fs-xs)] text-ink2"
        >
          <span>
            {currentDeficit > 0 ? (
              <>
                <strong className="text-ink">
                  {currentDeficit} more {currentDeficit === 1 ? 'activity' : 'activities'} needed
                </strong>{' '}
                this week to meet {spec.name}’s {currentQuotaTarget}/wk target.
              </>
            ) : fixed ? (
              <>
                <strong className="text-good">Weekly target met</strong> for {spec.name} (
                {currentWeek?.count ?? 0}/{currentQuotaTarget} this week).
              </>
            ) : (
              // A state with no fixed number has no target to "meet": 0/1 read as met.
              <>
                <strong className="text-ink">
                  {currentWeek?.count ?? 0}{' '}
                  {(currentWeek?.count ?? 0) === 1 ? 'activity' : 'activities'}
                </strong>{' '}
                logged this week. {spec.name} sets no fixed weekly number.
              </>
            )}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {currentDeficit > 0 ? (
              <button
                tabIndex={0}
                type="button"
                onClick={() => onLogActivity()}
                className="jobs-btn-soft !h-7 !px-2.5 !text-[length:var(--fs-2xs)]"
              >
                <PlusIcon className="size-3" aria-hidden />
                Quick-log activity
              </button>
            ) : null}
            {totalActivities > 0 ? (
              <button
                tabIndex={0}
                type="button"
                onClick={onCopyWeeksCsv}
                className="jobs-btn-soft !h-7 !px-2.5 !text-[length:var(--fs-2xs)]"
              >
                Copy 6-wk CSV
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      <RecentWeeksStrip
        recent={recent}
        spec={spec}
        unsynced={unsynced}
        onRetry={onRetryWeeks}
        onLogActivity={onLogActivity}
        onEditActivity={onEditActivity}
        onDeleteActivity={onDeleteActivity}
      />
    </section>
  );
}
