import type { ReactNode } from 'react';
import {
  Activity,
  BarChart3,
  BellRing,
  Bot,
  Braces,
  Download,
  FileDown,
  FileUp,
  Kanban,
  PackagePlus,
  Plus,
  Sheet,
  Table2,
} from 'lucide-react';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import {
  JobsCommandRow,
  JobsSegmented,
  type JobsSegment,
  type JobsStat,
} from '@jobs/design/components/JobsCommandRow';
import { applicationsExportPath } from '@jobs/shell/jobs/data/featuresApi';
import type { Application, ApplicationCounts } from '@jobs/shell/jobs/data/jobsApi';
import {
  PIPELINE_STAGES,
  statusLabel,
  type PipelineStageId,
} from '@jobs/shell/hub/applications/pipelineMeta';
import {
  FoldedStatPills,
  MenuItem,
  MenuLabel,
  MoreMenu,
} from '@jobs/shell/hub/shared/JobsCondense';
import type { stageCounts } from './PipelineBoard';
import { downloadTrackerCsv } from './trackerCsv';
import { downloadTrackerXlsx } from './trackerXlsx';
import { getFollowUpHistory } from '@jobs/shell/jobs/data/followUpsHistoryApi';
import { pipelineSummary } from './useApplicationsPageNavigation';

/** Stage pills shown in the command row; the rest fold into a "+N" popover. */
const STAGE_PILLS_SHOWN = 3;

const VIEW_OPTIONS: readonly JobsSegment<'table' | 'board'>[] = [
  { id: 'table', label: 'Table', icon: Table2 },
  { id: 'board', label: 'Board', icon: Kanban },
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
  stageTotals,
  renderTabImportMenuItem,
  onSelectStage,
  onViewChange,
  onOpenAdd,
  onOpenImport,
  onOpenNewKit,
  onOpenFollowUps,
  onOpenVelocity,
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
  stageTotals: ReturnType<typeof stageCounts>;
  renderTabImportMenuItem: (close: () => void) => ReactNode;
  onSelectStage: (stage: PipelineStageId | 'all') => void;
  onViewChange: (view: 'table' | 'board') => void;
  onOpenAdd: () => void;
  onOpenImport: () => void;
  onOpenNewKit: () => void;
  onOpenFollowUps: () => void;
  onOpenVelocity: () => void;
  onOpenWeeklyReport: () => void;
  onOpenWorkSearchExport: () => void;
}) {
  const stageItems: JobsStat[] = PIPELINE_STAGES.map((stage) => ({
    id: stage.id,
    label: stage.label,
    value: stageTotals[stage.id].total,
    hue: stage.hue,
    title: `${stage.hint}. Show only ${stage.label}.`,
    active: activeStage === stage.id,
    onClick: () => onSelectStage(activeStage === stage.id ? 'all' : stage.id),
  }));
  // The active stage always keeps a visible pill, so the filter can be seen and cleared.
  const activeStageIndex = stageItems.findIndex((item) => item.active);
  const stagePills =
    activeStageIndex >= STAGE_PILLS_SHOWN
      ? [
          ...stageItems.slice(0, STAGE_PILLS_SHOWN - 1),
          stageItems[activeStageIndex]!,
          ...stageItems.filter(
            (_, index) => index >= STAGE_PILLS_SHOWN - 1 && index !== activeStageIndex,
          ),
        ]
      : stageItems;
  // The export takes one status; Closed spans two, so it exports everything.
  const exportStatuses = PIPELINE_STAGES.find((stage) => stage.id === activeStage)?.statuses;
  const exportStatus = exportStatuses?.length === 1 ? exportStatuses[0] : undefined;
  // Both account exports take the stage filter, so both say which roles they hold.
  const exportScope = exportStatus
    ? `Every ${statusLabel(exportStatus).toLowerCase()} role on your account`
    : 'Every role on your account';

  return (
    <JobsCommandRow
      title="Pipeline"
      hue="amber"
      subtitle={
        empty
          ? 'Every role from saved to offer'
          : filtering
            ? `${visibleCount} matching ${visibleCount === 1 ? 'role' : 'roles'}`
            : pipelineSummary(applications, counts, snoozedCount)
      }
      stats={
        empty ? null : (
          // On phones the board has its own stage switcher; a stage filter keeps its pills so it can be cleared.
          <FoldedStatPills
            label="Filter by stage"
            items={stagePills}
            max={STAGE_PILLS_SHOWN}
            className={
              pipelineView === 'board' && activeStage === 'all' ? 'max-md:!hidden' : undefined
            }
          />
        )
      }
      views={
        empty ? null : (
          <JobsSegmented
            label="Pipeline view mode"
            size="sm"
            className="max-2xl:[&_button>span]:sr-only"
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
                        icon={FileUp}
                        label="Import from CSV…"
                        hint="Up to 600 roles from .csv or .xlsx"
                        opensDialog
                        close={close}
                        onClick={onOpenImport}
                      />
                      {renderTabImportMenuItem(close)}
                      <MenuItem
                        icon={PackagePlus}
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
                        icon={BellRing}
                        label="Follow-up queue"
                        hint="Thank-you notes and nudges that are due"
                        opensDialog
                        close={close}
                        onClick={onOpenFollowUps}
                      />
                      <MenuItem
                        icon={Activity}
                        label="Follow-ups & history"
                        hint="Due, upcoming schedules, and completed outreach"
                        to={JOBS_PATHS.followUps}
                        close={close}
                      />
                    </>
                  )}
                  {!empty && signedIn ? (
                    <>
                      <MenuLabel>Insights</MenuLabel>
                      <MenuItem
                        icon={Activity}
                        label="Pipeline velocity"
                        hint="Time in each stage and reply rate by channel"
                        opensDialog
                        close={close}
                        onClick={onOpenVelocity}
                      />
                      <MenuItem
                        icon={BarChart3}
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
                        icon={Sheet}
                        label="Excel workbook (.xlsx)"
                        hint="Applications, follow-up queue, and outreach history"
                        close={close}
                        onClick={() => {
                          void getFollowUpHistory(200)
                            .catch(() => null)
                            .then((hist) =>
                              downloadTrackerXlsx({
                                applications: ordered,
                                due: hist?.due ?? [],
                                upcoming: hist?.upcoming ?? [],
                                history: hist?.history ?? [],
                              }),
                            );
                        }}
                      />
                      <MenuItem
                        icon={Download}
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
                          icon={Download}
                          label="CSV of this page"
                          hint="Only the rows on this page"
                          close={close}
                          onClick={() => downloadTrackerCsv(pageRows)}
                        />
                      ) : null}
                      {signedIn ? (
                        <>
                          <MenuItem
                            icon={Sheet}
                            label="All applications · CSV"
                            hint={exportScope}
                            href={applicationsExportPath('csv', exportStatus)}
                            download="applications.csv"
                            close={close}
                          />
                          <MenuItem
                            icon={Braces}
                            label="All applications · JSON"
                            hint={`${exportScope}, for scripts and backups`}
                            href={applicationsExportPath('json', exportStatus)}
                            download="applications.json"
                            close={close}
                          />
                          <MenuItem
                            icon={FileDown}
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
                  {signedIn ? (
                    <>
                      <MenuLabel>Apply</MenuLabel>
                      <MenuItem
                        icon={Bot}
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
          {canWrite ? (
            <button
              type="button"
              className="jobs-btn-hue"
              onClick={onOpenAdd}
              aria-haspopup="dialog"
              aria-label="Add application"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden />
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
