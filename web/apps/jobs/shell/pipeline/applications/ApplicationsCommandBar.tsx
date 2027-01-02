import type { ReactNode } from 'react';
import { useToast } from '@linearbits/shared/ui/toast';
import {
  ActivityIcon,
  BarChart3Icon,
  BellRingIcon,
  BotIcon,
  BracesIcon,
  DownloadIcon,
  FileDownIcon,
  FileUpIcon,
  KanbanIcon,
  PackagePlusIcon,
  PlusIcon,
  RefreshCwIcon,
  RocketIcon,
  Settings2Icon,
  SheetIcon,
  SparklesIcon,
  Table2Icon,
} from 'lucide-react';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import {
  JobsCommandRow,
  JobsSegmented,
  type JobsSegment,
} from '@jobs/design/components/JobsCommandRow';
import { applicationsExportPath } from '@jobs/shell/jobs/data/featuresApi';
import type { Application, ApplicationCounts } from '@jobs/shell/jobs/data/jobsApi';
import {
  PIPELINE_STAGES,
  statusLabel,
  type PipelineStageId,
} from '@jobs/shell/hub/applications/pipelineMeta';
import { MenuItem, MenuLabel, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import { openJobsTool } from '@jobs/shell/tools/jobsToolsStore';
import { preloadPipelineRules } from './PipelineRulesMenu';
import { downloadTrackerCsv } from './trackerCsv';
import { pipelineSummary } from './useApplicationsPageNavigation';

/** False when the follow-up sheets had to be left empty. */
async function exportWorkbook(
  applications: readonly Application[],
  signedIn: boolean,
): Promise<boolean> {
  const [{ getFollowUpHistory }, { downloadTrackerXlsx }] = await Promise.all([
    import('@jobs/shell/jobs/data/followUpsHistoryApi'),
    import('./trackerXlsx'),
  ]);
  const hist = signedIn ? await getFollowUpHistory(200).catch(() => null) : null;
  await downloadTrackerXlsx({
    applications,
    due: hist?.due ?? [],
    upcoming: hist?.upcoming ?? [],
    history: hist?.history ?? [],
  });
  return !signedIn || hist !== null;
}

const VIEW_OPTIONS: readonly JobsSegment<'table' | 'board'>[] = [
  { id: 'table', label: 'Table', icon: Table2Icon },
  { id: 'board', label: 'Board', icon: KanbanIcon },
];

export function ApplicationsCommandBar({
  empty,
  filtering,
  signedIn,
  canWrite,
  canAutoApply,
  privateHidden,
  pipelineView,
  applications,
  counts,
  hasMore,
  snoozedCount,
  visibleCount,
  ordered,
  pageRows,
  pageCount,
  activeStage,
  renderTabImportMenuItem,
  onViewChange,
  onOpenAdd,
  onOpenImport,
  onOpenNewKit,
  onOpenFollowUps,
  onOpenVelocity,
  onOpenRules,
  onRefresh,
  onOpenWeeklyReport,
  onOpenWorkSearchExport,
}: {
  empty: boolean;
  filtering: boolean;
  signedIn: boolean;
  canWrite: boolean;
  canAutoApply: boolean;
  privateHidden: boolean;
  pipelineView: 'table' | 'board';
  applications: readonly Application[];
  counts: ApplicationCounts | undefined;
  hasMore: boolean;
  snoozedCount: number;
  visibleCount: number;
  ordered: readonly Application[];
  pageRows: readonly Application[];
  pageCount: number;
  activeStage: PipelineStageId | 'all';
  renderTabImportMenuItem: (close: () => void) => ReactNode;
  onViewChange: (view: 'table' | 'board') => void;
  onOpenAdd: () => void;
  onOpenImport: () => void;
  onOpenNewKit: () => void;
  onOpenFollowUps: () => void;
  onOpenVelocity: () => void;
  onOpenRules: () => void;
  onRefresh: () => void;
  onOpenWeeklyReport: () => void;
  onOpenWorkSearchExport: () => void;
}) {
  const { push } = useToast();
  const downloadWorkbook = () =>
    exportWorkbook(ordered, signedIn).then(
      (complete) => {
        if (!complete) {
          push('Downloaded without follow-ups: they could not be loaded. Try again.', 'warn');
        }
      },
      () => push('Could not build the workbook. Try again.', 'bad'),
    );
  // The export takes one status; Closed spans two, so it exports everything.
  const exportStatuses = PIPELINE_STAGES.find((stage) => stage.id === activeStage)?.statuses;
  const exportStatus = exportStatuses?.length === 1 ? exportStatuses[0] : undefined;
  // Both account exports take the stage filter, so both say which roles they hold.
  const exportScope = exportStatus
    ? `Every ${statusLabel(exportStatus).toLowerCase()} role on your account`
    : 'Every role on your account';

  return (
    <JobsCommandRow
      title="Applications"
      hue="amber"
      subtitle={
        empty
          ? undefined
          : filtering
            ? `${visibleCount} matching ${visibleCount === 1 ? 'role' : 'roles'}`
            : pipelineSummary(applications, counts, snoozedCount)
      }
      views={
        empty ? null : (
          <JobsSegmented
            label="Pipeline view mode"
            size="sm"
            value={pipelineView}
            options={VIEW_OPTIONS}
            onChange={onViewChange}
          />
        )
      }
      actions={
        <>
          {canAutoApply || canWrite || !empty ? (
            <MoreMenu className="jobs-cmd-phone-icon">
              {(close) => (
                <>
                  {canWrite ? (
                    <>
                      <MenuLabel>Add</MenuLabel>
                      <MenuItem
                        icon={FileUpIcon}
                        label="Import from CSV…"
                        hint="Up to 600 roles from .csv or .xlsx"
                        opensDialog
                        close={close}
                        onClick={onOpenImport}
                      />
                      {renderTabImportMenuItem(close)}
                      <MenuItem
                        icon={PackagePlusIcon}
                        label="New application kit…"
                        hint="Paste a job description: résumé, cover letter and follow-up"
                        opensDialog
                        close={close}
                        onClick={onOpenNewKit}
                      />
                    </>
                  ) : null}
                  {signedIn && !privateHidden && (
                    <>
                      <MenuItem
                        icon={BellRingIcon}
                        label="Follow-up queue"
                        hint="Thank-you notes and nudges that are due"
                        opensDialog
                        close={close}
                        onClick={onOpenFollowUps}
                      />
                      <MenuItem
                        icon={ActivityIcon}
                        label="Follow-ups & history"
                        hint="Due, upcoming schedules, and completed outreach"
                        to={JOBS_PATHS.followUps}
                        close={close}
                      />
                    </>
                  )}
                  {!empty && signedIn ? (
                    <>
                      <MenuLabel>Insights &amp; Elastic Tools</MenuLabel>
                      <MenuItem
                        icon={RocketIcon}
                        label="Smart Apply & Express"
                        hint="Auto-route channel, attach best résumé, and submit"
                        opensDialog
                        close={close}
                        onClick={() => openJobsTool('smart-apply')}
                      />
                      <MenuItem
                        icon={SparklesIcon}
                        label="Health & ghost-risk radar"
                        hint="Momentum scores and revive actions across active roles"
                        opensDialog
                        close={close}
                        onClick={() => openJobsTool('pipeline-health')}
                      />
                      <MenuItem
                        icon={BarChart3Icon}
                        label="Funnel forecast & Offer ETA"
                        hint="30-day interview projection and weeks to next offer"
                        opensDialog
                        close={close}
                        onClick={() => openJobsTool('pipeline-forecast')}
                      />
                      <MenuItem
                        icon={PackagePlusIcon}
                        label="Bulk pipeline triage"
                        hint="Batch stage moves, tags, priority, snooze, and follow-ups"
                        opensDialog
                        close={close}
                        onClick={() => openJobsTool('pipeline-bulk')}
                      />
                      <MenuItem
                        icon={ActivityIcon}
                        label="Pipeline velocity"
                        hint="Time in each stage and reply rate by channel"
                        opensDialog
                        close={close}
                        onClick={onOpenVelocity}
                      />
                      <MenuItem
                        icon={BarChart3Icon}
                        label="Weekly report"
                        hint="Applications and study, as CSV or Markdown"
                        opensDialog
                        close={close}
                        onClick={onOpenWeeklyReport}
                      />
                    </>
                  ) : null}
                  {!empty ? (
                    <>
                      <MenuLabel>Export</MenuLabel>
                      <MenuItem
                        icon={SheetIcon}
                        label="Excel workbook (.xlsx)"
                        hint="Applications, follow-up queue, and outreach history"
                        close={close}
                        onClick={() => void downloadWorkbook()}
                      />
                      <MenuItem
                        icon={DownloadIcon}
                        label="CSV of this view"
                        hint={
                          filtering
                            ? 'The roles that match your filters'
                            : hasMore
                              ? `The ${applications.length} roles loaded, in this order`
                              : 'Every role on the tracker, in this order'
                        }
                        close={close}
                        onClick={() => downloadTrackerCsv(ordered)}
                      />
                      {pipelineView === 'table' && pageCount > 1 ? (
                        <MenuItem
                          icon={DownloadIcon}
                          label="CSV of this page"
                          hint="Only the rows on this page"
                          close={close}
                          onClick={() => downloadTrackerCsv(pageRows)}
                        />
                      ) : null}
                      {signedIn ? (
                        <>
                          <MenuItem
                            icon={SheetIcon}
                            label="All applications · CSV"
                            hint={exportScope}
                            href={applicationsExportPath('csv', exportStatus)}
                            download="applications.csv"
                            close={close}
                          />
                          <MenuItem
                            icon={BracesIcon}
                            label="All applications · JSON"
                            hint={`${exportScope}, for scripts and backups`}
                            href={applicationsExportPath('json', exportStatus)}
                            download="applications.json"
                            close={close}
                          />
                          <MenuItem
                            icon={FileDownIcon}
                            label="Work search log…"
                            hint="Records for an unemployment claim"
                            opensDialog
                            close={close}
                            onClick={onOpenWorkSearchExport}
                          />
                        </>
                      ) : null}
                    </>
                  ) : null}
                  {!empty || (signedIn && canWrite && !privateHidden) ? (
                    <>
                      <MenuLabel>Tracker</MenuLabel>
                      {!empty ? (
                        <MenuItem
                          icon={RefreshCwIcon}
                          label="Refresh applications"
                          hint="Load the latest stages and mail"
                          close={close}
                          onClick={onRefresh}
                        />
                      ) : null}
                      {signedIn && canWrite && !privateHidden ? (
                        <span
                          className="contents"
                          onPointerOver={preloadPipelineRules}
                          onFocus={preloadPipelineRules}
                        >
                          <MenuItem
                            icon={Settings2Icon}
                            label="Pipeline rules…"
                            hint="Close applications that go quiet"
                            opensDialog
                            close={close}
                            onClick={onOpenRules}
                          />
                        </span>
                      ) : null}
                    </>
                  ) : null}
                  {signedIn ? (
                    <>
                      <MenuLabel>Apply</MenuLabel>
                      <MenuItem
                        icon={BotIcon}
                        label={canAutoApply ? 'Open AI Apply' : 'Open AI Apply · Pro'}
                        hint={
                          canAutoApply
                            ? 'Runs, queue, and results'
                            : 'Pro feature · automated applying'
                        }
                        to={JOBS_PATHS.applyAI}
                        close={close}
                      />
                    </>
                  ) : null}
                </>
              )}
            </MoreMenu>
          ) : null}
          {canWrite && !empty ? (
            <button
              tabIndex={0}
              type="button"
              className="jobs-btn-hue"
              onClick={onOpenAdd}
              aria-haspopup="dialog"
              aria-label="Add application"
            >
              <PlusIcon className="h-3.5 w-3.5" aria-hidden />
              <span aria-hidden className="sm:hidden">
                Add
              </span>
              <span aria-hidden className="max-sm:hidden">
                Add application
              </span>
            </button>
          ) : null}
        </>
      }
    />
  );
}
