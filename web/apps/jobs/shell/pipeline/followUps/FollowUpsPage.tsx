import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  BellRingIcon,
  CalendarClockIcon,
  CheckCircle2Icon,
  DownloadIcon,
  FileUpIcon,
  HistoryIcon,
  RefreshCwIcon,
  SearchIcon,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { Notice, Skeleton } from '@linearbits/design/components';
import { EmptyStatePresentational } from '@linearbits/sdk/ui';
import { ProductAuthGate } from '@/shell/auth/ProductAuthGate';
import { useToast } from '@linearbits/shared/ui/toast';
import {
  JobsCommandRow,
  JobsSegmented,
  type JobsSegment,
} from '@jobs/design/components/JobsCommandRow';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { onApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import { onCompanionApplicationsChanged } from '@jobs/shell/hub/shared/useCompanionBridge';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { actOnFollowUp, type FollowUpQueueItem } from '@jobs/shell/jobs/data/featuresApi';
import {
  getFollowUpHistory,
  type FollowUpHistoryResponse,
} from '@jobs/shell/jobs/data/followUpsHistoryApi';
import { createApplication, listAllApplicationsStrict } from '@jobs/shell/jobs/data/jobsApi';
import { upsertApplicationByUrl } from '../applications/applicationsByUrlApi';
import { CsvImportDialog } from '../applications/CsvImportDialog';
import { FollowUpRow, itemKey } from '../applications/FollowUpRow';
import { usePolishedDrafts } from './usePolishedDrafts';
import { downloadTrackerXlsx } from '../applications/trackerXlsx';
import { FollowUpHistoryRow } from './FollowUpHistoryRow';

const EmailComposeDialog = lazy(() =>
  import('../inbox/EmailComposeDialog').then((m) => ({ default: m.EmailComposeDialog })),
);

type FollowUpView = 'all' | 'due' | 'upcoming' | 'history';

const VIEW_SEGMENTS: readonly JobsSegment<FollowUpView>[] = [
  { id: 'all', label: 'All' },
  { id: 'due', label: 'Due', icon: BellRingIcon },
  { id: 'upcoming', label: 'Upcoming', icon: CalendarClockIcon },
  { id: 'history', label: 'History', icon: HistoryIcon },
];

const HISTORY_CHANNELS = [
  { id: 'all', label: 'All' },
  { id: 'outreach', label: 'Outreach' },
  { id: 'email', label: 'Email' },
  { id: 'linkedin', label: 'LinkedIn' },
  { id: 'reminder', label: 'Reminders' },
  { id: 'call', label: 'Call' },
  { id: 'touch', label: 'CRM touch' },
] as const;

const CHANGE_BATCH_MS = 400;

function EmptyRow({
  filtered,
  onClear,
  children,
}: {
  /** The list has rows that the filters hide. */
  filtered: boolean;
  onClear: () => void;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-edge bg-panel px-4 py-4 text-[12px] text-ink3">
      <p className="m-0">{filtered ? 'Nothing here matches your filter.' : children}</p>
      {filtered ? (
        <Button size="xs" variant="quiet" onClick={onClear}>
          Clear filter
        </Button>
      ) : null}
    </div>
  );
}

export function FollowUpsPage() {
  const signedIn = useSignedIn();
  const navigate = useNavigate();
  const { push } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const rawView = searchParams.get('tab');
  const view: FollowUpView =
    rawView === 'due' || rawView === 'upcoming' || rawView === 'history' || rawView === 'all'
      ? rawView
      : 'all';

  const [data, setData] = useState<FollowUpHistoryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [channelFilter, setChannelFilter] = useState<string>('all');
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [compose, setCompose] = useState<{
    item: FollowUpQueueItem;
    initial: { applicationId?: string; to?: string; subject: string; body: string };
  } | null>(null);

  const requests = useRef(0);
  const { withPolished, keepPolished } = usePolishedDrafts();

  const load = useCallback(
    async (background = false) => {
      requests.current += 1;
      if (background) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        setData(withPolished(await getFollowUpHistory(150)));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not load follow-ups.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [withPolished],
  );

  /** A background check never replaces the list on screen with a spinner or an error. */
  const refreshQuietly = useCallback(async () => {
    const request = ++requests.current;
    const next = await getFollowUpHistory(150).catch(() => null);
    if (!next || request !== requests.current) return;
    setData(withPolished(next));
    setError(null);
  }, [withPolished]);

  useEffect(() => {
    if (!signedIn) return;
    void load(false);
  }, [signedIn, load]);

  // Saves from the Companion or another page arrive in bursts, and nothing says so to a hidden tab.
  useEffect(() => {
    if (!signedIn) return;
    let timer = 0;
    const refreshSoon = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void refreshQuietly(), CHANGE_BATCH_MS);
    };
    const refreshWhenShown = () => {
      if (document.visibilityState !== 'hidden') refreshSoon();
    };
    const stopLocal = onApplicationsChanged(refreshSoon);
    const stopCompanion = onCompanionApplicationsChanged(refreshSoon);
    document.addEventListener('visibilitychange', refreshWhenShown);
    return () => {
      window.clearTimeout(timer);
      stopLocal();
      stopCompanion();
      document.removeEventListener('visibilitychange', refreshWhenShown);
    };
  }, [signedIn, refreshQuietly]);

  const setView = (next: FollowUpView) => {
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev);
        if (next === 'all') params.delete('tab');
        else params.set('tab', next);
        return params;
      },
      { replace: true },
    );
  };

  const normalizedQuery = query.trim().toLowerCase();

  const clearFilters = () => {
    setQuery('');
    setChannelFilter('all');
  };

  const filteredDue = useMemo(() => {
    const list = data?.due ?? [];
    if (!normalizedQuery) return list;
    return list.filter((item) =>
      `${item.jobTitle} ${item.company} ${item.reason} ${item.nextAction ?? ''} ${item.recipientName ?? ''} ${item.recipientEmail ?? ''}`
        .toLowerCase()
        .includes(normalizedQuery),
    );
  }, [data?.due, normalizedQuery]);

  const filteredUpcoming = useMemo(() => {
    const list = data?.upcoming ?? [];
    if (!normalizedQuery) return list;
    return list.filter((item) =>
      `${item.jobTitle} ${item.company} ${item.reason} ${item.nextAction ?? ''} ${item.recipientName ?? ''} ${item.recipientEmail ?? ''}`
        .toLowerCase()
        .includes(normalizedQuery),
    );
  }, [data?.upcoming, normalizedQuery]);

  const filteredHistory = useMemo(() => {
    const list = data?.history ?? [];
    return list.filter((item) => {
      if (channelFilter !== 'all') {
        const kind = (item.channel || item.kind || '').toLowerCase();
        if (channelFilter === 'touch') {
          if (item.targetType !== 'contact' && item.kind !== 'touch') return false;
        } else if (kind !== channelFilter && item.kind !== channelFilter) {
          return false;
        }
      }
      if (!normalizedQuery) return true;
      return `${item.jobTitle} ${item.company} ${item.note} ${item.recipientName ?? ''} ${item.recipientEmail ?? ''} ${item.channel ?? ''}`
        .toLowerCase()
        .includes(normalizedQuery);
    });
  }, [data?.history, channelFilter, normalizedQuery]);

  const views = VIEW_SEGMENTS.map((segment) => ({
    ...segment,
    badge: segment.id === 'all' ? undefined : data?.counts[segment.id],
  }));

  async function handleExportXlsx() {
    if (exporting) return;
    if (!data) {
      push('Your follow-ups have not loaded, so there is nothing to export yet.', 'bad');
      return;
    }
    setExporting(true);
    try {
      const appResult = await listAllApplicationsStrict();
      if (!appResult.ok) {
        push('Could not load your applications, so nothing was exported. Try again.', 'bad');
        return;
      }
      await downloadTrackerXlsx({
        applications: appResult.applications,
        due: data.due,
        upcoming: data.upcoming,
        history: data.history,
      });
      push('Downloaded Excel tracker (.xlsx) with queue & history.', 'good');
    } catch {
      push('Could not export workbook right now.', 'bad');
    } finally {
      setExporting(false);
    }
  }

  async function recordSentEmail(item: FollowUpQueueItem) {
    const recorded = await actOnFollowUp({
      action: 'log_outreach',
      targetType: item.targetType === 'contact' ? 'contact' : 'application',
      ...(item.applicationId ? { applicationId: item.applicationId } : {}),
      ...(item.contactId ? { contactId: item.contactId } : {}),
      channel: 'email',
      followUpDays: 5,
      note: 'Sent follow-up email from Pipeline Follow-ups',
    }).catch(() => null);
    if (!recorded?.ok) {
      push('Email sent. Could not update the reminder. Mark it done without sending again.', 'bad');
    }
    setCompose(null);
    void load(true);
  }

  function updateQueueItem(listKey: 'due' | 'upcoming', updated: FollowUpQueueItem) {
    keepPolished(updated, data?.[listKey]);
    setData((prev) =>
      prev
        ? {
            ...prev,
            [listKey]: prev[listKey].map((row) =>
              itemKey(row) === itemKey(updated) ? updated : row,
            ),
          }
        : prev,
    );
  }

  const openApplication = (appId: string) => {
    navigate(`${JOBS_PATHS.pipeline}?app=${encodeURIComponent(appId)}`);
  };

  if (!signedIn) {
    return (
      <div className="grid gap-3">
        <JobsCommandRow
          title="Follow-ups"
          hue="amber"
          subtitle="Due reminders, scheduled follow-ups, and completed outreach history"
        />
        <ProductAuthGate
          variant="pipeline"
          icon={<CalendarClockIcon className="h-6 w-6" strokeWidth={1.5} />}
          eyebrow="Follow-ups"
          title="Track follow-ups and outreach history"
          lede="Keep every reminder, follow-up date, email, LinkedIn touchpoint, and Excel import synced in one place."
          features={[
            {
              icon: <BellRingIcon className="h-4 w-4" />,
              label: 'Due and upcoming scheduled follow-ups across roles and contacts',
            },
            {
              icon: <HistoryIcon className="h-4 w-4" />,
              label: 'Permanent log of completed emails, LinkedIn touches, and reminders',
            },
            {
              icon: <DownloadIcon className="h-4 w-4" />,
              label: 'Direct Excel (.xlsx) & CSV import/export with priority and rate metadata',
            },
          ]}
        />
      </div>
    );
  }

  const firstVisit =
    data !== null && data.due.length + data.upcoming.length + data.history.length === 0;
  const showDue = !firstVisit && (view === 'all' || view === 'due');
  const showUpcoming = !firstVisit && (view === 'all' || view === 'upcoming');
  const showHistory = !firstVisit && (view === 'all' || view === 'history');

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <JobsCommandRow
        title="Follow-ups"
        hue="amber"
        views={
          firstVisit ? null : (
            <JobsSegmented
              label="Follow-ups view"
              size="sm"
              value={view}
              options={views}
              onChange={setView}
            />
          )
        }
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="xs" variant="quiet" onClick={() => setImporting(true)}>
              <FileUpIcon className="h-3.5 w-3.5" aria-hidden />
              Import XLSX / CSV
            </Button>
            <Button
              size="xs"
              variant="quiet"
              loading={exporting}
              onClick={() => void handleExportXlsx()}
            >
              <DownloadIcon className="h-3.5 w-3.5" aria-hidden />
              Export .xlsx
            </Button>
            <Button
              size="xs"
              variant="quiet"
              aria-label="Refresh follow-ups"
              loading={refreshing}
              onClick={() => void load(true)}
            >
              {refreshing ? null : <RefreshCwIcon className="h-3.5 w-3.5" aria-hidden />}
            </Button>
          </div>
        }
      />

      {firstVisit ? null : (
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative block min-w-0 flex-[1_1_16rem] sm:max-w-sm">
            <SearchIcon
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink3"
              aria-hidden
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter by role, company, note, contact…"
              aria-label="Filter follow-ups"
              className="h-9 w-full max-sm:h-11 rounded-[0.625rem] border border-edge bg-panel pl-8 pr-3 text-[12px] text-ink placeholder:text-ink3 focus:border-edge2 focus:outline-none focus:ring-2 focus:ring-[var(--jh-glow)]"
            />
          </label>

          <Link
            to={JOBS_PATHS.pipeline}
            className="ml-auto text-[12px] font-medium text-ink2 hover:text-ink hover:underline"
          >
            Back to applications
          </Link>
        </div>
      )}

      {firstVisit ? (
        <EmptyStatePresentational
          icon={BellRingIcon}
          title="Schedule your first follow-up"
          description="Set a follow-up date on an application, and this page tells you who to write to and keeps a record of what you sent."
        >
          <Button asChild size="sm" variant="primary">
            <Link to={JOBS_PATHS.pipeline}>Open applications</Link>
          </Button>
        </EmptyStatePresentational>
      ) : null}

      {error ? (
        <Notice
          compact
          badge="Could not load"
          badgeTone="warning"
          title={error}
          actions={
            <Button size="xs" onClick={() => void load(false)}>
              Retry
            </Button>
          }
        />
      ) : null}

      {loading && !data ? (
        <div className="grid gap-2" role="status" aria-label="Loading follow-ups">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : null}

      {data && showDue ? (
        <section className="grid gap-2" aria-labelledby="due-followups-heading">
          <h2 id="due-followups-heading" className="text-[14px] font-semibold text-ink">
            Due &amp; Overdue ({filteredDue.length})
          </h2>
          {filteredDue.length === 0 ? (
            <EmptyRow filtered={Boolean(data.due.length)} onClear={clearFilters}>
              Nothing overdue right now.
            </EmptyRow>
          ) : (
            <ul className="grid divide-y divide-[var(--jobs-hairline)] rounded-lg border border-edge bg-panel">
              {filteredDue.map((item) => (
                <FollowUpRow
                  key={itemKey(item)}
                  item={item}
                  onRemove={() => void load(true)}
                  onOpen={
                    item.applicationId ? () => openApplication(item.applicationId) : undefined
                  }
                  onChange={(updated) => updateQueueItem('due', updated)}
                  onCompose={() =>
                    setCompose({
                      item,
                      initial: {
                        ...(item.applicationId ? { applicationId: item.applicationId } : {}),
                        ...(item.recipientEmail ? { to: item.recipientEmail } : {}),
                        subject: item.suggestedSubject,
                        body: item.suggestedBody,
                      },
                    })
                  }
                />
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {data && showUpcoming ? (
        <section className="grid gap-2" aria-labelledby="upcoming-followups-heading">
          <h2 id="upcoming-followups-heading" className="text-[14px] font-semibold text-ink">
            Upcoming ({filteredUpcoming.length})
          </h2>
          {filteredUpcoming.length === 0 ? (
            <EmptyRow filtered={Boolean(data.upcoming.length)} onClear={clearFilters}>
              No future follow-ups scheduled yet.
            </EmptyRow>
          ) : (
            <ul className="grid divide-y divide-[var(--jobs-hairline)] rounded-lg border border-edge bg-panel">
              {filteredUpcoming.map((item) => (
                <FollowUpRow
                  key={itemKey(item)}
                  item={item}
                  onRemove={() => void load(true)}
                  onOpen={
                    item.applicationId ? () => openApplication(item.applicationId) : undefined
                  }
                  onChange={(updated) => updateQueueItem('upcoming', updated)}
                  onCompose={() =>
                    setCompose({
                      item,
                      initial: {
                        ...(item.applicationId ? { applicationId: item.applicationId } : {}),
                        ...(item.recipientEmail ? { to: item.recipientEmail } : {}),
                        subject: item.suggestedSubject,
                        body: item.suggestedBody,
                      },
                    })
                  }
                />
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {data && showHistory ? (
        <section className="grid gap-2" aria-labelledby="history-followups-heading">
          <div className="flex items-center gap-1.5">
            <CheckCircle2Icon className="h-4 w-4 text-good" aria-hidden />
            <h2 id="history-followups-heading" className="text-[14px] font-semibold text-ink">
              History ({filteredHistory.length})
            </h2>
          </div>
          {data.history.length > 0 ? (
            <JobsSegmented
              label="History channel"
              size="sm"
              value={channelFilter}
              options={HISTORY_CHANNELS}
              onChange={setChannelFilter}
            />
          ) : null}
          {filteredHistory.length === 0 ? (
            <EmptyRow filtered={Boolean(data.history.length)} onClear={clearFilters}>
              No completed follow-ups yet.
            </EmptyRow>
          ) : (
            <ul className="grid divide-y divide-[var(--jobs-hairline)] rounded-lg border border-edge bg-panel">
              {filteredHistory.map((item) => (
                <FollowUpHistoryRow
                  key={item.id}
                  item={item}
                  onOpenApplication={openApplication}
                  onScheduledFollowUp={() => void load(true)}
                />
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {importing ? (
        <CsvImportDialog
          onAddJob={async (jobId, opts) => {
            const created = await createApplication(jobId, opts?.status, opts?.appliedAt);
            return created.ok ? { ok: true } : { ok: false, error: created.error };
          }}
          onAddUrl={upsertApplicationByUrl}
          onClose={() => setImporting(false)}
          onDone={(summary) => {
            setImporting(false);
            push(
              `Imported ${summary.imported} role${summary.imported === 1 ? '' : 's'} (${summary.skipped} skipped${summary.failed ? `, ${summary.failed} failed` : ''}).`,
              summary.failed ? 'warn' : 'good',
            );
            void load(true);
          }}
        />
      ) : null}

      {compose ? (
        <Suspense fallback={null}>
          <EmailComposeDialog
            isOpen
            initial={compose.initial}
            onClose={() => setCompose(null)}
            onSent={() => void recordSentEmail(compose.item)}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
