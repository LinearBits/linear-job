import { useState } from 'react';
import {
  BookmarkIcon,
  BookmarkPlusIcon,
  DownloadIcon,
  GitCompareArrowsIcon,
  SearchIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { Button } from '@linearbits/shared/ui/formControls';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';
import { Tooltip } from '@linearbits/design/components';
import {
  APPLICANT_STAGES,
  type ApplicantStage,
  type ApplicantSummary,
  type EmployerJob,
  type EmployerMembership,
} from '@jobs/platform/api/employerApi';
import { StageDot, compactInputClass, filterChipClass, roleTitle } from './employerUi';
import type { CandidateSavedView } from './employerPreferences';
import { STAGE_LABELS, type TriageFilter } from './employerCandidatesHelpers';

/**
 * Saved filter sets behind one "Views" pill: pick one, delete one, or name the
 * current filters, instead of a select, a save button and a delete icon in the bar.
 */
function SavedViewsMenu({
  views,
  activeViewId,
  canSave,
  onApply,
  onSave,
  onDelete,
}: {
  views: CandidateSavedView[];
  activeViewId: string;
  canSave: boolean;
  onApply: (viewId: string) => void;
  onSave: (name: string) => void;
  onDelete: (viewId: string) => void;
}) {
  const [name, setName] = useState('');
  const active = views.find((view) => view.id === activeViewId);
  return (
    <FilterDropdown
      label="Views"
      value={active?.name ?? null}
      active={Boolean(active)}
      icon={BookmarkIcon}
      align="end"
      width={280}
      panelAriaLabel="Saved views"
    >
      {(close) => (
        <div className="grid gap-1 p-1.5">
          {views.length ? (
            <ul aria-label="Saved views" className="grid gap-px">
              {views.map((view) => (
                <li key={view.id} className="flex items-center gap-1">
                  <button
                    tabIndex={0}
                    type="button"
                    data-option
                    aria-current={view.id === activeViewId ? 'true' : undefined}
                    onClick={() => {
                      onApply(view.id);
                      close();
                    }}
                    className={cn(
                      'min-h-8 min-w-0 flex-1 truncate rounded-md px-2 text-left text-[length:var(--fs-xs)] font-medium text-ink2 hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent',
                      view.id === activeViewId && 'bg-[var(--jobs-muted-fill)] text-ink',
                    )}
                  >
                    {view.name}
                  </button>
                  <button
                    tabIndex={0}
                    type="button"
                    aria-label={`Delete saved view ${view.name}`}
                    onClick={() => onDelete(view.id)}
                    className="grid size-7 shrink-0 place-items-center rounded-md text-ink3 hover:bg-[var(--jobs-muted-fill)] hover:text-bad focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <Trash2Icon className="size-3.5" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-2 py-1.5 text-[length:var(--fs-xs)] text-ink3">
              No saved views yet. Filter the pipeline, then save it here.
            </p>
          )}
          <form
            className="flex items-center gap-1 border-t border-[var(--jobs-hairline)] pt-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              if (!name.trim() || !canSave) return;
              onSave(name);
              setName('');
              close();
            }}
          >
            <label className="min-w-0 flex-1">
              <span className="sr-only">Saved view name</span>
              <input
                className={compactInputClass}
                value={name}
                disabled={!canSave}
                onChange={(event) => setName(event.target.value)}
                placeholder={canSave ? 'Name these filters' : 'Set a filter first'}
              />
            </label>
            <Button type="submit" size="xs" variant="primary" disabled={!canSave || !name.trim()}>
              <BookmarkPlusIcon className="size-3.5" aria-hidden />
              Save
            </Button>
          </form>
        </div>
      )}
    </FilterDropdown>
  );
}

export function EmployerCandidatesToolbar({
  layout,
  query,
  jobId,
  stageFilter,
  assigneeId,
  triageFilter,
  jobs,
  assignable,
  savedViews,
  activeViewId,
  hasFilters,
  onQueryChange,
  onSearchNow,
  onJobChange,
  onStageChange,
  onAssigneeChange,
  onTriageChange,
  onApplyView,
  onSaveView,
  onDeleteView,
}: {
  layout: 'board' | 'list';
  query: string;
  jobId: string;
  stageFilter: ApplicantStage | '';
  assigneeId: string;
  triageFilter: TriageFilter;
  jobs: EmployerJob[];
  assignable: EmployerMembership[];
  savedViews: CandidateSavedView[];
  activeViewId: string;
  hasFilters: boolean;
  onQueryChange: (value: string) => void;
  onSearchNow: (value: string) => void;
  onJobChange: (value: string) => void;
  onStageChange: (value: ApplicantStage | '') => void;
  onAssigneeChange: (value: string) => void;
  onTriageChange: (value: TriageFilter) => void;
  onApplyView: (viewId: string) => void;
  onSaveView: (name: string) => void;
  onDeleteView: (viewId: string) => void;
}) {
  return (
    /* One flat toolbar. The board's columns are the stages, so the stage
       chips only show in the list layout. */
    <div className="grid gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <label className="relative min-w-[12rem] flex-1 max-sm:basis-full">
          <span className="sr-only">Search candidates</span>
          <SearchIcon
            className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink3"
            aria-hidden
          />
          <input
            className={cn(compactInputClass, 'pl-8')}
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') onSearchNow(query);
            }}
            placeholder="Search candidates"
          />
        </label>
        <label className="min-w-0 max-sm:basis-[calc(50%-0.1875rem)] sm:w-52">
          <span className="sr-only">Filter by role</span>
          <select
            className={compactInputClass}
            value={jobId}
            onChange={(event) => onJobChange(event.target.value)}
          >
            <option value="">All roles</option>
            {jobs.map((job) => (
              <option key={job.id} value={job.id}>
                {roleTitle(job.title)}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0 max-sm:basis-[calc(50%-0.1875rem)] sm:w-40">
          <span className="sr-only">Filter by owner</span>
          <select
            className={compactInputClass}
            value={assigneeId}
            onChange={(event) => onAssigneeChange(event.target.value)}
          >
            <option value="">All owners</option>
            {assignable.map((member) => (
              <option key={member.id} value={member.profileId ?? ''}>
                {member.displayName || member.email || 'Team member'}
              </option>
            ))}
          </select>
        </label>
        <span
          data-testid="employer-candidate-triage-chips"
          className="flex flex-wrap items-center gap-1"
        >
          {(
            [
              ['unassigned', 'Unassigned'],
              ['stale', 'Waiting 7d+'],
            ] as const
          ).map(([id, label]) => {
            const active = triageFilter === id;
            return (
              <button
                tabIndex={0}
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => onTriageChange(active ? 'all' : id)}
                className={filterChipClass(active)}
              >
                {label}
              </button>
            );
          })}
          {layout === 'board' && stageFilter ? (
            <button
              tabIndex={0}
              type="button"
              aria-label={`Clear the ${STAGE_LABELS[stageFilter]} stage filter`}
              onClick={() => onStageChange('')}
              className={filterChipClass(true)}
            >
              <StageDot stage={stageFilter} />
              {STAGE_LABELS[stageFilter]}
              <XIcon className="size-3" aria-hidden />
            </button>
          ) : null}
        </span>
        <SavedViewsMenu
          views={savedViews}
          activeViewId={activeViewId}
          canSave={hasFilters}
          onApply={onApplyView}
          onSave={onSaveView}
          onDelete={onDeleteView}
        />
      </div>
      {layout === 'list' ? (
        <div
          role="group"
          aria-label="Quick stage filters"
          className="flex items-center gap-1 max-sm:-mx-3 max-sm:overflow-x-auto max-sm:px-3 max-sm:[scrollbar-width:none] sm:flex-wrap"
        >
          <button
            tabIndex={0}
            type="button"
            aria-pressed={stageFilter === ''}
            onClick={() => onStageChange('')}
            className={cn(filterChipClass(stageFilter === ''), 'shrink-0')}
          >
            All stages
          </button>
          {APPLICANT_STAGES.map((stage) => {
            const active = stageFilter === stage;
            return (
              <button
                tabIndex={0}
                key={stage}
                type="button"
                aria-pressed={active}
                onClick={() => onStageChange(active ? '' : stage)}
                className={cn(filterChipClass(active), 'shrink-0')}
              >
                <StageDot stage={stage} />
                {STAGE_LABELS[stage]}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export function CandidateBulkActionBar({
  selectedCount,
  selectedApplicants,
  assignable,
  mutating,
  onCompare,
  onExportSelected,
  onBulkAssign,
  onBulkMove,
  onClear,
}: {
  selectedCount: number;
  selectedApplicants: ApplicantSummary[];
  assignable: EmployerMembership[];
  mutating: string;
  onCompare: () => void;
  onExportSelected: () => void;
  onBulkAssign: (profileId: string) => void;
  onBulkMove: (stage: ApplicantStage) => void;
  onClear: () => void;
}) {
  const compareHint =
    selectedApplicants.length > 4
      ? 'Compare up to four candidates at a time'
      : selectedApplicants.length < 2
        ? 'Select two to four candidates to compare'
        : 'Compare the selected candidates';

  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-[var(--jobs-hairline)] bg-panel px-3 py-1.5">
      <span className="mr-auto flex items-center gap-1 text-xs text-ink2">
        <span className="font-semibold tabular-nums text-ink">{selectedCount}</span>
        selected
      </span>
      <Tooltip label={compareHint}>
        <Button
          size="xs"
          variant="quiet"
          aria-disabled={selectedApplicants.length < 2 || selectedApplicants.length > 4}
          onClick={() => {
            if (selectedApplicants.length >= 2 && selectedApplicants.length <= 4) {
              onCompare();
            }
          }}
        >
          <GitCompareArrowsIcon className="size-3.5" aria-hidden />
          Compare
        </Button>
      </Tooltip>
      <Button size="xs" variant="quiet" onClick={onExportSelected}>
        <DownloadIcon className="size-3.5" aria-hidden />
        Export
      </Button>
      <label className="flex items-center gap-1.5 text-xs text-ink3">
        Owner
        <select
          className={cn(compactInputClass, 'w-auto')}
          defaultValue=""
          disabled={mutating === 'bulk-assign'}
          onChange={(event) => {
            onBulkAssign(event.target.value === '__unassigned__' ? '' : event.target.value);
            event.target.value = '';
          }}
        >
          <option value="" disabled>
            Choose
          </option>
          <option value="__unassigned__">Unassigned</option>
          {assignable.map((member) => (
            <option key={member.id} value={member.profileId ?? ''}>
              {member.displayName || member.email || 'Team member'}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-1.5 text-xs text-ink3">
        Move to
        <select
          className={cn(compactInputClass, 'w-auto')}
          defaultValue=""
          disabled={mutating === 'bulk'}
          onChange={(event) => {
            const value = event.target.value as ApplicantStage;
            if (value) onBulkMove(value);
            event.target.value = '';
          }}
        >
          <option value="" disabled>
            Choose
          </option>
          {APPLICANT_STAGES.map((stage) => (
            <option key={stage} value={stage}>
              {STAGE_LABELS[stage]}
            </option>
          ))}
        </select>
      </label>
      <Button variant="quiet" size="xs" onClick={onClear}>
        Clear
      </Button>
    </div>
  );
}
