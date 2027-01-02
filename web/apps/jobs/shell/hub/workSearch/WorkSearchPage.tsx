import { lazy, Suspense, useContext, useState } from 'react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import {
  AlertTriangleIcon,
  CalendarRangeIcon,
  CheckIcon,
  ExternalLinkIcon,
  FileDownIcon,
  InfoIcon,
  MapPinIcon,
  PlusIcon,
  ShieldCheckIcon,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { DialogChunkFallback } from '@linearbits/design/components/DialogChunkFallback';
import { useToast } from '@linearbits/shared/ui/toast';
import {
  JobsCommandRow,
  JobsStatPills,
  type JobsStat,
} from '@jobs/design/components/JobsCommandRow';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { openJobsTool } from '@jobs/shell/tools/jobsToolsStore';
import { JobsScrollFrame, JobsSectionBar } from '@jobs/shell/layout/JobsSectionFrame';
import { InPipelineLayout } from '@jobs/shell/pipeline/PipelineActions';
import { MenuItem, MenuLabel, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import '@jobs/shell/hub/shared/jobSearch.css';
import { WORK_SEARCH_STATE_LIST, stateSpec, type StateCode } from './stateRegistry';
import { readSavedWorkSearchState, saveWorkSearchState } from './workSearchData';
import { fmtShortDate, type IsoDate } from './workSearchEntries';
import { useManualActivityOwner, type ManualWorkSearchActivity } from './manualActivities';
import { removeActivity, restoreActivity, useManualActivities } from './workSearchStore';
import { StateComplianceDrawer } from './StateComplianceDrawer';
import { LogActivityModal, todayIso } from './LogActivityModal';
import { StateSummaryCard } from './StateSummaryCard';
import {
  buildWeeksCsvSummary,
  hasFixedMinimum,
  judgedWeeks,
  useRecentWeeks,
  WEEKS_SHOWN,
} from './workSearchWeeks';
import { WorkSearchRecentWeeksSection } from './WorkSearchRecentWeeks';
import { StateRulesTable } from './StateRulesTable';

// The dialog pulls pdf-lib and, per state, its form template — both only on demand.
const WorkSearchExportDialog = lazy(() =>
  import('./WorkSearchExportDialog').then((m) => ({ default: m.WorkSearchExportDialog })),
);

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

  const spec = stateSpec(homeState);
  const recent = useRecentWeeks(signedIn, owner, spec, manual);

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
      icon: CalendarRangeIcon,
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
              icon: AlertTriangleIcon,
              alert: true,
              title: `Finished weeks of the last ${WEEKS_SHOWN} below the state minimum`,
            }
          : {
              id: 'met',
              label: 'on track',
              value: <CheckIcon className="size-3.5" aria-hidden />,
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

  const runtime = useAppRuntime();
  const handleDeleteActivity = (id: string) => {
    if (owner === null) return;
    const removed = removeActivity(runtime, owner, id);
    if (!removed) return;
    toast(`Deleted “${removed.organization || 'the activity'}” from your record.`, 'info', {
      label: 'Undo',
      onClick: () => restoreActivity(runtime, owner, removed),
    });
  };

  const currentDeficit =
    currentWeek && fixed ? Math.max(0, currentQuotaTarget - currentWeek.count) : 0;

  const copyWeeksCsvSummary = () => {
    if (recent.status !== 'ready') return;
    if (!navigator.clipboard?.writeText) {
      toast('Clipboard unavailable.', 'bad');
      return;
    }
    void navigator.clipboard.writeText(buildWeeksCsvSummary(recent.weeks)).then(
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
            <MapPinIcon
              className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink3"
              aria-hidden
            />
            <span className="sr-only">Your state</span>
            <select
              id="work-search-state"
              name="state"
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
          <Button size="sm" variant="quiet" onClick={() => openJobsTool('work-search-audit')}>
            <ShieldCheckIcon className="size-3.5" aria-hidden />
            <span className="max-sm:sr-only">Compliance audit</span>
          </Button>
          <Button size="sm" onClick={() => handleOpenLogModal()} className="text-xs font-semibold">
            <PlusIcon className="size-3.5" aria-hidden />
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
                          className="grid size-5 shrink-0 place-items-center rounded-full bg-panel2 text-[12px] font-semibold tabular-nums text-ink2"
                        >
                          {index + 1}
                        </span>
                        <span className="font-medium text-ink">{step}</span>
                      </li>
                    ))}
                  </ol>
                  <p className="flex items-start gap-1.5 border-t border-edge pt-2 text-ink3">
                    <ShieldCheckIcon className="mt-0.5 size-3.5 shrink-0 text-good" aria-hidden />
                    ID and SSN are never filled in, stored or sent; PDFs and CSVs are built in your
                    browser.
                  </p>
                </div>
                <MenuLabel>Go to</MenuLabel>
                <MenuItem
                  icon={PlusIcon}
                  hue="amber"
                  label="Log an application in Tracker"
                  hint="Every application counts as an activity"
                  to={JOBS_PATHS.pipeline}
                  close={close}
                />
                <MenuItem
                  icon={InfoIcon}
                  hue="sky"
                  label={`${spec.name} rules & guide`}
                  hint="Inspect full state compliance guidance"
                  close={close}
                  onClick={() => setDrawerState(homeState)}
                />
                {spec.officialFormUrl ? (
                  <MenuItem
                    icon={ExternalLinkIcon}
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
          <button
            tabIndex={0}
            type="button"
            className="jobs-btn-hue"
            onClick={() => setExportState(null)}
          >
            <FileDownIcon className="size-3.5" aria-hidden />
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
          <WorkSearchRecentWeeksSection
            recent={recent}
            spec={spec}
            unsynced={manual.unsynced}
            syncProblem={manual.syncProblem}
            currentWeek={currentWeek}
            currentQuotaTarget={currentQuotaTarget}
            currentDeficit={currentDeficit}
            totalActivities={totalActivities}
            onRetrySync={manual.retry}
            onRetryWeeks={recent.retry}
            onLogActivity={handleOpenLogModal}
            onEditActivity={handleEditActivity}
            onDeleteActivity={handleDeleteActivity}
            onCopyWeeksCsv={copyWeeksCsvSummary}
          />

          <StateRulesTable
            homeState={homeState}
            onInspectRules={setDrawerState}
            onOpenExport={setExportState}
          />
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
