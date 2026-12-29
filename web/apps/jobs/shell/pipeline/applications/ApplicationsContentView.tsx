import type { AIApplyOpenApplication } from '@jobs/shell/apply/ai-apply/aiApplyApi';
import { Link } from 'react-router-dom';
import { PlusIcon, SearchIcon } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import type {
  Application,
  ApplicationCounts,
  ApplicationStatus,
} from '@jobs/shell/jobs/data/jobsApi';
import type { InterviewEvent } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import type { PipelineStage, PipelineStageId } from '@jobs/shell/hub/applications/pipelineMeta';
import { preloadApplicationDetail } from './ApplicationDetailPanel';
import { PipelinePagination } from './PipelineViewControls';
import { FirstRunPanel } from './FirstRunPanel';
import { PipelineBoard } from './PipelineBoard';
import { PipelineTable, type TableSort } from './PipelineTable';
import { formatWake } from './trackerSnooze';
import type { SnoozedEntry, TrackerSignal } from './TrackerSignalsMenu';
import type { ApplicationMailIndex } from './useApplicationMail';

export function ApplicationsContentView({
  empty,
  pipelineError,
  filtering,
  canWrite,
  signedIn,
  canAutoApply,
  pipelineView,
  query,
  signal,
  activeStage,
  showHistory,
  historyCount,
  onToggleHistory,
  onArchive,
  awakeCount,
  visible,
  pageRows,
  awakeCounts,
  snoozedEntries,
  nextInterviews,
  applicationMail,
  tableSort,
  selectedId,
  selectedIds,
  aiOpenRuns,
  aiApplyingAppId,
  listRef,
  currentPage,
  pageSize,
  pageTotal,
  loadingMore,
  onOpenAdd,
  onWakeAll,
  onClearFilters,
  onSortChange,
  onToggleSelect,
  onToggleAll,
  onOpenApplication,
  onMoveToStage,
  onMoveStatus,
  onAIApply,
  onSnooze,
  onPage,
  onPageSize,
}: {
  empty: boolean;
  pipelineError: string | null;
  filtering: boolean;
  canWrite: boolean;
  signedIn: boolean;
  canAutoApply: boolean;
  pipelineView: 'table' | 'board';
  query: string;
  signal: TrackerSignal | null;
  activeStage: PipelineStageId | 'all';
  showHistory: boolean;
  historyCount: number;
  onToggleHistory: () => void;
  onArchive: (app: Application, archived: boolean) => void;
  awakeCount: number;
  visible: Application[];
  pageRows: Application[];
  awakeCounts: ApplicationCounts | undefined;
  snoozedEntries: readonly SnoozedEntry[];
  nextInterviews: ReadonlyMap<string, InterviewEvent>;
  applicationMail: ApplicationMailIndex;
  tableSort: TableSort;
  selectedId: string | null;
  selectedIds: ReadonlySet<string>;
  aiOpenRuns: ReadonlyMap<string, AIApplyOpenApplication>;
  aiApplyingAppId: string | null;
  listRef: React.RefObject<HTMLDivElement | null>;
  currentPage: number;
  pageSize: number;
  pageTotal: number;
  loadingMore: boolean;
  onOpenAdd: () => void;
  onWakeAll: () => void;
  onClearFilters: () => void;
  onSortChange: (sort: TableSort) => void;
  onToggleSelect: (id: string) => void;
  onToggleAll: (checked: boolean) => void;
  onOpenApplication: (id: string) => void;
  onMoveToStage: (app: Application, stage: PipelineStage) => void;
  onMoveStatus: (app: Application, status: ApplicationStatus) => void;
  onAIApply: (app: Application) => void;
  onSnooze: (app: Application, days: number) => void;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
}) {
  const noMatch = query
    ? {
        title: `No applications match “${query}”`,
        hint: 'Try a different role, company, or location.',
      }
    : {
        title:
          signal === 'follow-up'
            ? 'No applications need a follow-up'
            : signal === 'stale'
              ? 'No stale applications'
              : 'No applications in this stage',
        hint: 'Try another filter or view all applications.',
      };
  const clearButton = (
    <Button size="sm" onClick={onClearFilters}>
      Clear search and filters
    </Button>
  );
  return (
    <>
      {empty && !pipelineError ? (
        <FirstRunPanel
          actions={
            <>
              <Button asChild size="sm" variant={canWrite ? 'ghost' : 'primary'}>
                <Link to={JOBS_PATHS.search}>
                  <SearchIcon className="h-3.5 w-3.5" aria-hidden />
                  Find jobs
                </Link>
              </Button>
              {canWrite ? (
                <Button size="sm" variant="primary" onClick={onOpenAdd} aria-haspopup="dialog">
                  <PlusIcon className="h-3.5 w-3.5" aria-hidden />
                  Add application
                </Button>
              ) : null}
            </>
          }
        />
      ) : null}

      {!empty && visible.length === 0 && awakeCount === 0 && !filtering ? (
        <JobsEmptyState
          art="board"
          title="Every application is snoozed"
          hint={`The next one comes back ${formatWake(snoozedEntries[0]?.until ?? '')}.`}
          actions={
            <Button size="sm" onClick={onWakeAll}>
              Wake all now
            </Button>
          }
          className="jobs-card py-6"
        />
      ) : !empty && !showHistory && visible.length === 0 && historyCount > 0 ? (
        <JobsEmptyState
          art="board"
          title={filtering ? noMatch.title : 'No active applications'}
          hint="History includes closed and archived roles and those inactive for 60 days."
          actions={
            <Button size="sm" onClick={onToggleHistory}>
              View history
            </Button>
          }
          className="jobs-card py-6"
        />
      ) : !empty && visible.length === 0 && pipelineView === 'board' ? (
        <JobsEmptyState
          art="board"
          title={noMatch.title}
          hint={noMatch.hint}
          actions={clearButton}
          className="jobs-card py-6"
        />
      ) : !empty ? (
        <div
          ref={listRef}
          className="min-w-0 scroll-mt-20"
          onPointerOver={preloadApplicationDetail}
          onFocus={preloadApplicationDetail}
        >
          {pipelineView === 'table' ? (
            <PipelineTable
              applications={pageRows}
              interviews={nextInterviews}
              mail={applicationMail}
              sort={tableSort}
              onSortChange={onSortChange}
              selectedId={selectedId}
              selectedIds={selectedIds}
              canMove={canWrite}
              onToggleSelect={onToggleSelect}
              onToggleAll={onToggleAll}
              onOpen={onOpenApplication}
              onMoveToStage={onMoveToStage}
              onMoveStatus={onMoveStatus}
              onAIApply={signedIn && canWrite ? onAIApply : undefined}
              aiApplyProLocked={!canAutoApply}
              onSnooze={canWrite ? onSnooze : undefined}
              onArchive={canWrite ? onArchive : undefined}
              aiOpenRuns={aiOpenRuns}
              aiApplyingAppId={aiApplyingAppId}
              emptyMessage={{
                title: noMatch.title,
                description: (
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    {noMatch.hint}
                    {clearButton}
                  </span>
                ),
              }}
            />
          ) : (
            <PipelineBoard
              preferredStage={activeStage === 'all' ? undefined : activeStage}
              showPeripheral={showHistory}
              onTogglePeripheral={onToggleHistory}
              applications={visible}
              interviews={nextInterviews}
              mail={applicationMail}
              counts={filtering ? undefined : awakeCounts}
              selectedId={selectedId}
              canMove={canWrite}
              onOpen={onOpenApplication}
              onMoveToStage={onMoveToStage}
              onAIApply={signedIn && canWrite ? onAIApply : undefined}
              aiApplyProLocked={!canAutoApply}
              onSnooze={canWrite ? onSnooze : undefined}
              onArchive={canWrite ? onArchive : undefined}
              aiOpenRuns={aiOpenRuns}
              aiApplyingAppId={aiApplyingAppId}
            />
          )}
        </div>
      ) : null}

      {!empty && pipelineView === 'table' ? (
        <PipelinePagination
          page={currentPage}
          pageSize={pageSize}
          total={pageTotal}
          shown={pageRows.length}
          loading={loadingMore}
          onPage={onPage}
          onPageSize={onPageSize}
        />
      ) : null}
    </>
  );
}
