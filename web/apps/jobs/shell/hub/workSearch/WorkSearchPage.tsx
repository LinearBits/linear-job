import {
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
} from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CalendarRange,
  Check,
  ExternalLink,
  FileCheck2,
  FileDown,
  FileText,
  Info,
  Layers,
  MapPin,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  X,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { DialogChunkFallback } from '@linearbits/design/components/DialogChunkFallback';
import { cn } from '@/lib/utils/cn';
import { csvCell } from '@linearbits/shared/csv';
import { useToast } from '@linearbits/shared/ui/toast';
import {
  JobsCommandRow,
  JobsStatPills,
  type JobsStat,
} from '@jobs/design/components/JobsCommandRow';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { JobsScrollFrame, JobsSectionBar } from '@jobs/shell/layout/JobsSectionFrame';
import { InPipelineLayout } from '@jobs/shell/pipeline/PipelineActions';
import {
  DropdownList,
  DropdownOption,
  FilterDropdown,
} from '@jobs/shell/hub/job-search/FilterDropdown';
import { MenuItem, MenuLabel, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import '@jobs/shell/hub/shared/jobSearch.css';
import {
  WORK_SEARCH_STATE_LIST,
  stateSpec,
  type StateCode,
  type StateWorkSearchSpec,
} from './stateRegistry';
import {
  fetchAllApplicationsForExport,
  readSavedWorkSearchState,
  saveWorkSearchState,
} from './workSearchData';
import {
  deriveRow,
  fmtShortDate,
  isoDateParts,
  partitionEligible,
  toIsoDate,
  weekEndingOf,
  type IsoDate,
  type WorkSearchRow,
} from './workSearchEntries';
import {
  isManualActivityId,
  manualActivityToRow,
  useManualActivityOwner,
  type ManualActivityOwner,
  type ManualWorkSearchActivity,
} from './manualActivities';
import {
  removeActivity,
  restoreActivity,
  useManualActivities,
  type ManualActivitiesState,
} from './workSearchStore';
import { StateComplianceDrawer } from './StateComplianceDrawer';
import { LogActivityModal, todayIso } from './LogActivityModal';
import { StateSummaryCard, sentenceStart } from './StateSummaryCard';

// The dialog pulls pdf-lib and, per state, its form template — both only on demand.
const WorkSearchExportDialog = lazy(() =>
  import('./WorkSearchExportDialog').then((m) => ({ default: m.WorkSearchExportDialog })),
);

type Coverage = 'filled' | 'linked' | 'generic';

const COVERAGE: Record<Coverage, { label: string; detail: string; icon: LucideIcon }> = {
  filled: {
    label: 'Official form filled in',
    detail: 'We fill in the state’s own form for you.',
    icon: FileCheck2,
  },
  linked: {
    label: 'Generic log + state form',
    detail: 'You get our log; the state’s form is one click away.',
    icon: ExternalLink,
  },
  generic: {
    label: 'Generic log',
    detail: 'The state has no form; our log is your record.',
    icon: FileText,
  },
};

function coverageOf(state: StateWorkSearchSpec): Coverage {
  if (state.officialForm) return 'filled';
  return state.officialFormUrl ? 'linked' : 'generic';
}

function weeklyRequirement(state: StateWorkSearchSpec): string {
  if (state.minActivitiesLabel) return `Each week: ${state.minActivitiesLabel}`;
  const n = state.minActivitiesPerWeek;
  return `At least ${n} work-search ${n === 1 ? 'activity' : 'activities'} a week`;
}

function CoveragePill({ kind }: { kind: Coverage }) {
  const { label, icon: Icon } = COVERAGE[kind];
  return (
    <span className="jobs-tag min-w-0">
      <Icon className={cn('shrink-0', kind === 'filled' ? 'text-good' : 'text-ink3')} aria-hidden />
      <span className="truncate">{label}</span>
    </span>
  );
}

const WEEKS_SHOWN = 6;

/**
 * Whether the state sets a weekly number to check against. States whose rule
 * is "no fixed statewide number" or a recommendation store 1 as a placeholder;
 * passing or failing a week against that would be made up.
 */
function hasFixedMinimum(spec: StateWorkSearchSpec): boolean {
  return !/no fixed|varies|recommend/i.test(spec.minActivitiesLabel ?? '');
}

/** Weeks that have ended; the current benefit week is still in progress. */
function judgedWeeks<T extends { current: boolean }>(weeks: readonly T[]): T[] {
  return weeks.filter((week) => !week.current);
}

type RecentWeeks =
  | { status: 'loading' }
  | { status: 'error'; error: string }
  | {
      status: 'ready';
      weeks: Array<{
        weekEnding: IsoDate;
        count: number;
        current: boolean;
        entries: WorkSearchRow[];
      }>;
      missingDate: number;
    };

/**
 * Activities per benefit week for the last WEEKS_SHOWN weeks, from the same
 * rules the export uses. Nothing is read until the session is known (`owner`
 * null): reading earlier counted a guest's empty history and flashed "0 logged".
 */
function useRecentWeeks(
  signedIn: boolean,
  owner: ManualActivityOwner | null,
  spec: StateWorkSearchSpec,
  manual: ManualActivitiesState & { retry: () => void },
): RecentWeeks & { retry: () => void } {
  const [apps, setApps] = useState<Application[] | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const ready = owner !== null;
  useEffect(() => {
    let cancelled = false;
    setApps(null);
    setError('');
    if (!ready) return;
    void fetchAllApplicationsForExport({ signedIn }).then((res) => {
      if (cancelled) return;
      if (res.ok) setApps(res.applications);
      else setError(res.error);
    });
    return () => {
      cancelled = true;
    };
  }, [signedIn, ready, attempt]);
  const retryManual = manual.retry;
  const retry = useCallback(() => {
    setAttempt((n) => n + 1);
    retryManual();
  }, [retryManual]);
  const weeks = useMemo((): RecentWeeks => {
    if (error) return { status: 'error', error };
    if (manual.status === 'error') return { status: 'error', error: manual.error };
    if (!apps || owner === null || manual.status === 'loading') return { status: 'loading' };
    const { eligible, excluded } = partitionEligible(apps);
    const byWeek = new Map<IsoDate, WorkSearchRow[]>();
    for (const { application, contactDate } of eligible) {
      const row = deriveRow(application, contactDate, spec.weekEndingDay);
      byWeek.set(row.weekEnding, [...(byWeek.get(row.weekEnding) ?? []), row]);
    }

    for (const act of manual.activities) {
      const row = manualActivityToRow(act, spec.weekEndingDay);
      byWeek.set(row.weekEnding, [...(byWeek.get(row.weekEnding) ?? []), row]);
    }

    const [y, m, d] = isoDateParts(weekEndingOf(new Date().toISOString(), spec.weekEndingDay));
    const weeks = Array.from({ length: WEEKS_SHOWN }, (_, index) => {
      const weekEnding = toIsoDate(y, m - 1, d - 7 * (WEEKS_SHOWN - 1 - index));
      const entries = [...(byWeek.get(weekEnding) ?? [])].sort(
        (a, b) =>
          a.contactDate.localeCompare(b.contactDate) ||
          a.applicationId.localeCompare(b.applicationId),
      );
      return {
        weekEnding,
        count: entries.length,
        current: index === WEEKS_SHOWN - 1,
        entries,
      };
    });
    return {
      status: 'ready',
      weeks,
      missingDate: excluded.filter((item) => item.reason === 'missing_date').length,
    };
  }, [apps, error, owner, spec.weekEndingDay, manual.status, manual.error, manual.activities]);
  return { ...weeks, retry };
}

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
            <Plus className="size-3" aria-hidden />
            Add<span className="max-sm:sr-only"> to this week</span>
          </Button>
        ) : null}
        <button
          type="button"
          aria-label="Close week details"
          onClick={onClose}
          className="grid size-8 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
        >
          <X className="size-3.5" aria-hidden />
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
                            type="button"
                            aria-label={`Edit ${name}`}
                            title="Edit"
                            onClick={() => onEditActivity(row.applicationId)}
                            className="grid size-8 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
                          >
                            <Pencil className="size-3.5" aria-hidden />
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete ${name}`}
                            title="Delete"
                            onClick={() => onDeleteActivity(row.applicationId)}
                            className="grid size-8 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-bad focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
                          >
                            <Trash2 className="size-3.5" aria-hidden />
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
            <Plus className="size-3" aria-hidden />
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
                      <AlertTriangle
                        className="ml-auto size-3.5 self-center text-warn"
                        aria-hidden
                        data-verdict="short"
                      />
                    ) : met ? (
                      <Check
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
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden />
        <span>{message}</span>
      </p>
      <Button size="xs" className="self-start max-sm:min-h-10 sm:self-auto" onClick={onRetry}>
        Retry saving
      </Button>
    </div>
  );
}

/**
 * US unemployment work-search log for engineers between jobs: the weekly
 * record most states require, built from the applications tracked in Jobs.
 */
export function WorkSearchPage() {
  const signedIn = useSignedIn();
  const owner = useManualActivityOwner();
  const { push: toast } = useToast();
  const manual = useManualActivities(owner);
  const [exportState, setExportState] = useState<StateCode | null | undefined>(undefined);
  const [drawerState, setDrawerState] = useState<StateCode | null>(null);
  const [logModalOpen, setLogModalOpen] = useState(false);
  const [logModalDate, setLogModalDate] = useState<IsoDate | null>(null);
  const [editing, setEditing] = useState<ManualWorkSearchActivity | null>(null);

  const [homeState, setHomeState] = useState<StateCode>(() => readSavedWorkSearchState());
  const [query, setQuery] = useState('');
  const [coverage, setCoverage] = useState<Coverage | 'all'>('all');
  // 51 rows is a reference, not the page: your own state shows until you search,
  // filter or ask for the rest.
  const [allStates, setAllStates] = useState(false);

  const spec = stateSpec(homeState);
  const recent = useRecentWeeks(signedIn, owner, spec, manual);

  const counts = useMemo(() => {
    const tally: Record<Coverage, number> = { filled: 0, linked: 0, generic: 0 };
    for (const state of WORK_SEARCH_STATE_LIST) tally[coverageOf(state)] += 1;
    return tally;
  }, []);

  const filteredStates = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return WORK_SEARCH_STATE_LIST.filter(
      (state) =>
        (coverage === 'all' || coverageOf(state) === coverage) &&
        (!needle ||
          state.name.toLowerCase().includes(needle) ||
          state.code.toLowerCase() === needle),
    );
  }, [coverage, query]);
  const narrowed = Boolean(query.trim()) || coverage !== 'all';
  const showAllStates = allStates || narrowed;
  const states = showAllStates
    ? filteredStates
    : filteredStates.filter((state) => state.code === homeState);

  const embedded = useContext(InPipelineLayout);
  const fixed = hasFixedMinimum(spec);
  const currentWeek =
    recent.status === 'ready' ? (recent.weeks.find((week) => week.current) ?? null) : null;
  const currentQuotaTarget = Math.max(1, spec.minActivitiesPerWeek || 1);

  const totalActivities =
    recent.status === 'ready' ? recent.weeks.reduce((sum, w) => sum + w.count, 0) : 0;

  const shortWeeks =
    recent.status === 'ready' && fixed && totalActivities > 0
      ? judgedWeeks(recent.weeks).filter((week) => week.count < spec.minActivitiesPerWeek).length
      : 0;

  const stats: JobsStat[] = [];
  if (currentWeek) {
    // The week in progress, against the state's number when it sets one.
    stats.push({
      id: 'week',
      label: 'this week',
      value: fixed ? `${currentWeek.count}/${currentQuotaTarget}` : currentWeek.count,
      hue: !fixed || currentWeek.count >= currentQuotaTarget ? 'emerald' : 'orange',
      icon: CalendarRange,
      title: `Activities logged in the benefit week ending ${fmtShortDate(currentWeek.weekEnding)}`,
    });
  }
  if (totalActivities > 0) {
    if (recent.status === 'ready' && fixed) {
      stats.push(
        shortWeeks
          ? {
              id: 'short',
              label: `week${shortWeeks === 1 ? '' : 's'} short`,
              value: shortWeeks,
              hue: 'rose',
              icon: AlertTriangle,
              alert: true,
              title: `Finished weeks of the last ${WEEKS_SHOWN} below the state minimum`,
            }
          : {
              id: 'met',
              label: 'on track',
              value: <Check className="size-3.5" aria-hidden />,
              hue: 'emerald',
              title: `Every finished week of the last ${WEEKS_SHOWN} meets the minimum`,
            },
      );
    }
  }

  if (recent.status === 'ready' && recent.missingDate) {
    stats.push({
      id: 'undated',
      label: 'without an applied date',
      value: recent.missingDate,
      hue: 'sky',
      title: 'The export can use the date you tracked them instead',
    });
  }

  const handleOpenLogModal = (date?: IsoDate) => {
    // A past week's own last day, never a day still ahead.
    const today = todayIso();
    setEditing(null);
    setLogModalDate(date && date < today ? date : null);
    setLogModalOpen(true);
  };

  const handleEditActivity = (id: string) => {
    if (owner === null) return;
    const activity = manual.activities.find((a) => a.id === id);
    if (!activity) return;
    setEditing(activity);
    setLogModalDate(null);
    setLogModalOpen(true);
  };

  const handleDeleteActivity = (id: string) => {
    if (owner === null) return;
    const removed = removeActivity(owner, id);
    if (!removed) return;
    toast(`Deleted “${removed.organization || 'the activity'}” from your record.`, 'info', {
      label: 'Undo',
      onClick: () => restoreActivity(owner, removed),
    });
  };

  const currentDeficit =
    currentWeek && fixed ? Math.max(0, currentQuotaTarget - currentWeek.count) : 0;

  const copyWeeksCsvSummary = () => {
    if (recent.status !== 'ready') return;
    const lines = [
      'Week Ending,Date,Employer/Organization,Role/Activity,Method,Result',
      ...recent.weeks.flatMap((week) =>
        week.entries.map((entry) =>
          [
            csvCell(week.weekEnding),
            csvCell(entry.contactDate),
            csvCell(entry.employerName),
            csvCell(entry.typeOfWork),
            csvCell(entry.methodOfContact),
            csvCell(entry.resultLong || entry.resultShort),
          ].join(','),
        ),
      ),
    ];
    if (!navigator.clipboard?.writeText) {
      toast('Clipboard unavailable.', 'bad');
      return;
    }
    void navigator.clipboard.writeText(lines.join('\n')).then(
      () => toast('Copied 6-week work search CSV to clipboard.', 'good'),
      () => toast('Clipboard unavailable.', 'bad'),
    );
  };

  const commandRow = (
    <JobsCommandRow
      title="Work search"
      hue="amber"
      // The state card below spells out the weekly rule; the bar names whose weeks these are.
      subtitle={`${spec.name} benefit weeks and your records`}
      stats={stats.length ? <JobsStatPills label="Your benefit weeks" items={stats} /> : null}
      actions={
        <>
          <label className="relative flex h-10 items-center rounded-lg border border-edge bg-panel pl-7 pr-1 sm:h-8 text-[length:var(--fs-xs)] font-medium text-ink2 transition-colors hover:border-edge2">
            <MapPin
              className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink3"
              aria-hidden
            />
            <span className="sr-only">Your state</span>
            <select
              className="h-full max-w-[11rem] cursor-pointer rounded-md bg-transparent pr-1 text-[length:var(--fs-xs)] font-medium text-ink outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
              value={homeState}
              onChange={(event) => {
                const code = event.target.value as StateCode;
                setHomeState(code);
                saveWorkSearchState(code);
              }}
            >
              {WORK_SEARCH_STATE_LIST.map((state) => (
                <option key={state.code} value={state.code}>
                  {state.name}
                </option>
              ))}
            </select>
          </label>
          <Button size="sm" onClick={() => handleOpenLogModal()} className="text-xs font-semibold">
            <Plus className="size-3.5" aria-hidden />
            <span className="max-sm:sr-only">Log activity</span>
          </Button>
          <MoreMenu hue="emerald" width={320} className="jobs-cmd-phone-icon">
            {(close) => (
              <>
                <MenuLabel>How it works</MenuLabel>
                <div className="grid gap-2 px-2 pb-1.5 pt-0.5 text-[length:var(--fs-xs)]">
                  <ol aria-label="How the export works" className="grid gap-1.5">
                    {[
                      'Pick your state',
                      'Choose the weeks',
                      'Download or print, then add ID by hand',
                    ].map((step, index) => (
                      <li key={step} className="flex items-center gap-2">
                        <span
                          aria-hidden
                          className="grid size-5 shrink-0 place-items-center rounded-full bg-panel2 text-[10px] font-semibold tabular-nums text-ink2"
                        >
                          {index + 1}
                        </span>
                        <span className="font-medium text-ink">{step}</span>
                      </li>
                    ))}
                  </ol>
                  <p className="flex items-start gap-1.5 border-t border-edge pt-2 text-ink3">
                    <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-good" aria-hidden />
                    ID and SSN are never filled in, stored or sent; PDFs and CSVs are built in your
                    browser.
                  </p>
                </div>
                <MenuLabel>Go to</MenuLabel>
                <MenuItem
                  icon={Plus}
                  hue="amber"
                  label="Log an application in Tracker"
                  hint="Every application counts as an activity"
                  to={JOBS_PATHS.pipeline}
                  close={close}
                />
                <MenuItem
                  icon={Info}
                  hue="sky"
                  label={`${spec.name} rules & guide`}
                  hint="Inspect full state compliance guidance"
                  close={close}
                  onClick={() => setDrawerState(homeState)}
                />
                {spec.officialFormUrl ? (
                  <MenuItem
                    icon={ExternalLink}
                    hue="sky"
                    label={`${spec.name}’s own form`}
                    hint={spec.officialFormName ?? 'Opens the state’s site'}
                    close={close}
                    onClick={() =>
                      window.open(spec.officialFormUrl, '_blank', 'noopener,noreferrer')
                    }
                  />
                ) : null}
              </>
            )}
          </MoreMenu>
          <button type="button" className="jobs-btn-hue" onClick={() => setExportState(null)}>
            <FileDown className="size-3.5" aria-hidden />
            <span className="max-sm:sr-only">Export record</span>
          </button>
        </>
      }
    />
  );

  const body = (
    <>
      {commandRow}

      {/* Your record and the state table on the left; your state's rules in a rail from xl. */}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 xl:col-start-2 xl:row-start-1">
          <StateSummaryCard rail spec={spec} onInspectRules={() => setDrawerState(homeState)} />
        </div>

        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 xl:col-start-1 xl:row-start-1">
          <section aria-labelledby="work-search-yours" className="jobs-card min-w-0 p-3">
            <h3 id="work-search-yours" className="sr-only">
              Your last {WEEKS_SHOWN} benefit weeks
            </h3>
            {manual.syncProblem ? (
              <SyncProblem message={manual.syncProblem} onRetry={manual.retry} />
            ) : null}
            {recent.status === 'ready' && (currentDeficit > 0 || totalActivities > 0) ? (
              <div
                data-testid="work-search-deficit-bar"
                className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-edge bg-panel2/60 px-3 py-1.5 text-[length:var(--fs-xs)] text-ink2"
              >
                <span>
                  {currentDeficit > 0 ? (
                    <>
                      <strong className="text-ink">
                        {currentDeficit} more {currentDeficit === 1 ? 'activity' : 'activities'}{' '}
                        needed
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
                      type="button"
                      onClick={() => handleOpenLogModal()}
                      className="jobs-btn-soft !h-7 !px-2.5 !text-[length:var(--fs-2xs)]"
                    >
                      <Plus className="size-3" aria-hidden />
                      Quick-log activity
                    </button>
                  ) : null}
                  {totalActivities > 0 ? (
                    <button
                      type="button"
                      onClick={copyWeeksCsvSummary}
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
              unsynced={manual.unsynced}
              onRetry={recent.retry}
              onLogActivity={handleOpenLogModal}
              onEditActivity={handleEditActivity}
              onDeleteActivity={handleDeleteActivity}
            />
          </section>

          <section aria-labelledby="work-search-states" className="jobs-card min-w-0">
            <div className="flex flex-wrap items-center gap-2 border-b border-edge px-3 py-2">
              <h3
                id="work-search-states"
                className="inline-flex items-center gap-1.5 text-sm font-semibold leading-5 tracking-[-0.01em] text-ink"
                title={`${WORK_SEARCH_STATE_LIST.length} states and DC, from each agency’s published rules. Rules change; check with your state.`}
              >
                Rules by state
                <span className="text-[length:var(--fs-xs)] font-normal tabular-nums text-ink3">
                  {WORK_SEARCH_STATE_LIST.length}
                </span>
                <Info className="size-3.5 text-ink3" aria-hidden />
              </h3>
              <FilterDropdown
                label="Form"
                icon={Layers}
                value={coverage === 'all' ? null : COVERAGE[coverage].label}
                active={coverage !== 'all'}
                onClear={() => setCoverage('all')}
                width={300}
              >
                {(close) => (
                  <DropdownList ariaLabel="Filter by form">
                    <DropdownOption
                      selected={coverage === 'all'}
                      label="Every state"
                      count={WORK_SEARCH_STATE_LIST.length}
                      countLabel="states"
                      onSelect={() => {
                        setCoverage('all');
                        close();
                      }}
                    />
                    {(Object.keys(COVERAGE) as Coverage[]).map((key) => {
                      const { label, detail, icon } = COVERAGE[key];
                      return (
                        <DropdownOption
                          key={key}
                          selected={coverage === key}
                          label={label}
                          hint={detail}
                          icon={icon}
                          count={counts[key]}
                          countLabel="states"
                          onSelect={() => {
                            setCoverage(key);
                            close();
                          }}
                        />
                      );
                    })}
                  </DropdownList>
                )}
              </FilterDropdown>
              <label className="relative ml-auto block w-full sm:w-56">
                <span className="sr-only">Find your state</span>
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink3"
                  aria-hidden
                />
                <input
                  className="h-8 w-full rounded-lg border border-edge bg-panel pl-8 pr-8 text-[length:var(--fs-xs)] text-ink outline-none transition-colors focus:border-edge2 focus:ring-2 focus:ring-[var(--jh-glow)]"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Find your state"
                />
                {query ? (
                  <button
                    type="button"
                    aria-label="Clear the state search"
                    onClick={() => setQuery('')}
                    className="absolute right-1.5 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-md text-ink3 hover:bg-panel2 hover:text-ink"
                  >
                    <X className="size-3.5" aria-hidden />
                  </button>
                ) : null}
              </label>
            </div>

            {states.length ? (
              <div className="relative overflow-x-auto">
                <table className="w-full min-w-[36rem] text-left text-[length:var(--fs-xs)]">
                  <thead className="text-[length:var(--fs-xs)] text-ink3">
                    <tr className="border-b border-[var(--jobs-hairline)]">
                      <th scope="col" className="px-3.5 py-1.5 font-medium">
                        State
                      </th>
                      <th scope="col" className="px-2 py-1.5 font-medium">
                        Each week
                      </th>
                      <th scope="col" className="px-2 py-1.5 font-medium">
                        Form
                      </th>
                      <th scope="col" className="px-3.5 py-1.5 text-right font-medium">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[color:var(--jobs-hairline)]">
                    {states.map((state) => {
                      const kind = coverageOf(state);
                      const isHome = state.code === homeState;
                      return (
                        <tr
                          key={state.code}
                          className="jobs-row cursor-pointer"
                          data-selected={isHome || undefined}
                          // Mouse shortcut only: the row's Rules button is its keyboard
                          // path, so the row is not a second tab stop per state.
                          onClick={() => setDrawerState(state.code)}
                        >
                          <th scope="row" className="px-3.5 py-1.5 font-medium text-ink">
                            <span className="mr-2 inline-block w-6 font-semibold tabular-nums text-ink3">
                              {state.code}
                            </span>
                            {state.name}
                            {isHome ? (
                              <span className="jobs-tag ml-2 align-middle">
                                <span aria-hidden className="jobs-dot jobs-dot--good" />
                                Your state
                              </span>
                            ) : null}
                          </th>
                          <td className="max-w-[18rem] px-2 py-1.5 text-ink2">
                            <span className="line-clamp-1" title={weeklyRequirement(state)}>
                              {state.minActivitiesLabel
                                ? sentenceStart(state.minActivitiesLabel)
                                : `${state.minActivitiesPerWeek} ${
                                    state.minActivitiesPerWeek === 1 ? 'activity' : 'activities'
                                  }`}
                            </span>
                          </td>
                          <td className="px-2 py-1.5">
                            <span className="flex min-w-0 items-center gap-1.5">
                              <CoveragePill kind={kind} />
                              {state.officialFormUrl && kind === 'linked' ? (
                                <a
                                  href={state.officialFormUrl}
                                  target="_blank"
                                  rel="noreferrer noopener"
                                  title={state.officialFormName ?? 'State form'}
                                  onClick={(e) => e.stopPropagation()}
                                  className="inline-flex shrink-0 items-center gap-0.5 font-medium text-ink2 hover:text-ink hover:underline"
                                >
                                  State form
                                  <ExternalLink className="size-3" aria-hidden />
                                </a>
                              ) : null}
                            </span>
                          </td>
                          <td className="px-3.5 py-1 text-right whitespace-nowrap">
                            <div
                              className="flex items-center justify-end gap-1.5"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <Button
                                size="xs"
                                variant="quiet"
                                aria-label={`View ${state.name} rules`}
                                onClick={() => setDrawerState(state.code)}
                              >
                                <Info className="size-3.5" aria-hidden />
                                Rules
                              </Button>
                              <Button
                                size="xs"
                                variant="quiet"
                                aria-label={`Export a work search record for ${state.name}`}
                                onClick={() => setExportState(state.code)}
                              >
                                <FileDown className="size-3.5" aria-hidden />
                                Export
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {narrowed ? null : (
                  <div className="border-t border-[var(--jobs-hairline)] px-3.5 py-1.5">
                    <button
                      type="button"
                      aria-expanded={allStates}
                      onClick={() => setAllStates((open) => !open)}
                      className="text-[length:var(--fs-xs)] font-medium text-ink2 hover:text-ink hover:underline"
                    >
                      {allStates
                        ? 'Show only your state'
                        : `Show all ${WORK_SEARCH_STATE_LIST.length} states`}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="p-3">
                <JobsEmptyState
                  inline
                  art="search"
                  title="No state matches"
                  hint="Check the spelling, or clear the form filter."
                  actions={
                    <Button
                      size="xs"
                      onClick={() => {
                        setQuery('');
                        setCoverage('all');
                      }}
                    >
                      Show all states
                    </Button>
                  }
                />
              </div>
            )}
          </section>
        </div>
      </div>
    </>
  );

  return (
    <>
      {embedded ? (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3">{body}</div>
      ) : (
        <>
          <JobsSectionBar title="Work search record" meta="Unemployment · United States" />
          <JobsScrollFrame width="wide">{body}</JobsScrollFrame>
        </>
      )}

      {/* State Detail Inspection Drawer */}
      {drawerState ? (
        <StateComplianceDrawer
          stateCode={drawerState}
          isHomeState={drawerState === homeState}
          onSelectHomeState={(code) => {
            setHomeState(code);
            saveWorkSearchState(code);
          }}
          onOpenExport={(code) => {
            setDrawerState(null);
            setExportState(code);
          }}
          onClose={() => setDrawerState(null)}
        />
      ) : null}

      {/* Log Activity Modal */}
      {logModalOpen && owner !== null ? (
        <LogActivityModal
          owner={owner}
          defaultDate={logModalDate ?? undefined}
          initialActivity={editing ?? undefined}
          onSaved={(saved) => {
            toast(
              editing
                ? 'Activity updated.'
                : `Logged “${saved.organization}” for ${fmtShortDate(saved.date)}.`,
              'good',
            );
          }}
          onClose={() => {
            setLogModalOpen(false);
            setLogModalDate(null);
            setEditing(null);
          }}
        />
      ) : null}

      {/* Export Dialog */}
      {exportState !== undefined ? (
        <Suspense fallback={<DialogChunkFallback label="Opening the export…" />}>
          <WorkSearchExportDialog
            signedIn={signedIn}
            {...(exportState ? { initialState: exportState } : {})}
            onStateChange={setHomeState}
            onClose={() => setExportState(undefined)}
          />
        </Suspense>
      ) : null}
    </>
  );
}
