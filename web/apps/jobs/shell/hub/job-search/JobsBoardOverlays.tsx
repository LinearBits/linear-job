import { createPortal } from 'react-dom';
import { EyeOffIcon } from 'lucide-react';
import type { Application, JobsPage, JobSummary, MatchMap } from '@jobs/shell/jobs/data/jobsApi';
import type { BoardEligibility } from '@jobs/lib/types/jobTypes';
import { FilterColumn } from './JobsFilterColumn';
import { JobCompareDialog } from './JobCompareDialog';
import { JobComparisonTray } from './JobComparisonTray';
import type { JobsFilterState } from './jobsFilterConstants';

export function JobsBoardFilterSheet({
  open,
  typeDensity,
  filterDialogRef,
  filter,
  eligibility,
  facetSources,
  departments,
  departmentFacetCounts,
  facets,
  matchScoringActive,
  activeCount,
  total,
  filtered,
  guestSave,
  onClose,
  onClear,
  onFilter,
}: {
  open: boolean;
  typeDensity: string;
  filterDialogRef: React.RefObject<HTMLElement | null>;
  filter: JobsFilterState;
  eligibility: BoardEligibility | null;
  facetSources: string[];
  departments: string[];
  departmentFacetCounts: Record<string, number>;
  facets: NonNullable<JobsPage['facets']>;
  matchScoringActive: boolean;
  activeCount: number;
  total: number;
  filtered: boolean;
  guestSave: boolean;
  onClose: () => void;
  onClear: () => void;
  onFilter: (next: JobsFilterState) => void;
}) {
  if (!open) return null;
  return createPortal(
    <div
      data-density={typeDensity}
      data-hue="sky"
      className="jobs-app jobs-dialog-backdrop fixed inset-0 z-50 flex justify-end"
      role="presentation"
      onMouseDown={(event) => {
        if (event.currentTarget === event.target) onClose();
      }}
    >
      <aside
        ref={filterDialogRef}
        id="jobs-all-filters"
        role="dialog"
        aria-modal="true"
        aria-label="Job filters"
        tabIndex={-1}
        className="h-full w-full overflow-hidden border-l border-edge bg-panel shadow-theme-xl outline-none sm:max-w-[26rem] sm:rounded-l-[calc(var(--radius)+0.5rem)]"
      >
        <FilterColumn
          filter={filter}
          eligibility={eligibility}
          sources={facetSources}
          departments={departments}
          departmentCounts={departmentFacetCounts}
          facets={facets}
          showMatchFloor={matchScoringActive}
          activeCount={activeCount}
          total={total}
          filtered={filtered}
          guestSave={guestSave}
          onClose={onClose}
          onClear={onClear}
          onFilter={onFilter}
        />
      </aside>
    </div>,
    document.body,
  );
}

export function JobsBoardSelectionOverlays({
  selected,
  selectedJobs,
  bulkError,
  bulkSaving,
  compareOpen,
  unsavedSelectedCount,
  canSave,
  guestSave,
  matches,
  applicationsByJob,
  onHideSelected,
  onClearSelection,
  onBulkSave,
  onClearTray,
  onCompare,
  onCloseCompare,
  onRemove,
  onOpen,
  onSave,
}: {
  selected: ReadonlyMap<string, JobSummary>;
  selectedJobs: JobSummary[];
  bulkError: string | null;
  bulkSaving: boolean;
  compareOpen: boolean;
  unsavedSelectedCount: number;
  canSave: boolean;
  guestSave: boolean;
  matches: MatchMap;
  applicationsByJob: Map<string, Application>;
  onHideSelected?: ((jobIds: string[]) => void) | undefined;
  onClearSelection: () => void;
  onBulkSave: () => void;
  onClearTray: () => void;
  onCompare: () => void;
  onCloseCompare: () => void;
  onRemove: (id: string) => void;
  onOpen: (id: string) => void;
  onSave: (jobId: string) => Promise<string | null>;
}) {
  return (
    <>
      {selected.size > 0 && onHideSelected && (
        <div className="mx-auto mb-2 flex w-fit items-center gap-2 rounded-full border border-edge bg-panel px-3 py-1 text-[length:var(--fs-2xs)] shadow-theme-sm">
          <span className="font-semibold text-ink2">{selected.size} selected</span>
          <button
            tabIndex={0}
            type="button"
            onClick={() => {
              onHideSelected(Array.from(selected.keys()));
              onClearSelection();
            }}
            className="inline-flex items-center gap-1 font-medium text-ink3 hover:text-ink"
          >
            <EyeOffIcon className="h-3 w-3" aria-hidden />
            Hide selected
          </button>
        </div>
      )}

      <JobComparisonTray
        bulkError={bulkError}
        bulkSaving={bulkSaving}
        canSave={canSave}
        guestSave={guestSave}
        jobs={selectedJobs}
        unsavedSelectedCount={unsavedSelectedCount}
        onBulkSave={onBulkSave}
        onClear={onClearTray}
        onCompare={onCompare}
        onRemove={onRemove}
      />

      {compareOpen && selected.size >= 2 && (
        <JobCompareDialog
          jobs={selectedJobs}
          matches={matches}
          applicationsByJob={applicationsByJob}
          canSave={canSave}
          onClose={onCloseCompare}
          onRemove={onRemove}
          onOpen={onOpen}
          onSave={onSave}
        />
      )}
    </>
  );
}
