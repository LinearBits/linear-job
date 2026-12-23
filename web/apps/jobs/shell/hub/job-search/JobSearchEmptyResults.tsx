import { BellPlusIcon, FilterXIcon } from 'lucide-react';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { ActiveFilterChips } from './ActiveFilterChips';
import { RADIUS_MI_OPTIONS, type JobsFilterState } from './jobsFilterConstants';
import type { BoardEligibility } from '@jobs/lib/types/boardRankingTypes';

const ACTION = 'jobs-btn-soft !h-9';

export function JobSearchEmptyResults({
  filter,
  eligibility,
  activeCount,
  activeTotal,
  nearby,
  onFilter,
  onClearAll,
  onReturnFocus,
  onSaveAlert,
}: {
  filter: JobsFilterState;
  eligibility?: BoardEligibility | null | undefined;
  activeCount: number;
  activeTotal: number;
  nearby: { active: boolean; label: string | null; clear: () => void };
  onFilter: (next: JobsFilterState) => void;
  onClearAll: () => void;
  onReturnFocus: () => void;
  onSaveAlert?: (() => void) | undefined;
}) {
  const filtered = activeCount > 0;
  const hasRadius = filter.nearLat != null && filter.nearLng != null;
  const location = nearby.active && nearby.label ? nearby.label : filter.location;
  const nextRadius = RADIUS_MI_OPTIONS.find((radius) => radius > filter.radiusMi);

  return (
    <JobsEmptyState
      art="search"
      className="jobs-card"
      title={
        filtered
          ? location
            ? `No tech roles near ${location}`
            : 'No tech roles match your filters'
          : activeTotal > 0
            ? filter.country
              ? `No live roles in ${filter.country}`
              : 'No live roles available right now'
            : 'No postings yet'
      }
      hint={
        filtered
          ? hasRadius
            ? 'Widen the radius, try a nearby hub city, or search for remote roles.'
            : location
              ? 'Try another city, switch country to Global, or set Work mode to Remote.'
              : 'Try fewer filters or save this search to hear when a role matches.'
          : 'New roles arrive through the day. Check back soon, or save a search to hear first.'
      }
      actions={
        filtered ? (
          <>
            {activeCount > 1 ? (
              <div className="flex w-full flex-col items-center gap-1.5">
                <span className="text-[length:var(--fs-xs)] text-ink3">Or drop one filter:</span>
                <ActiveFilterChips
                  filter={filter}
                  eligibility={eligibility}
                  onFilter={onFilter}
                  onClearAll={onClearAll}
                  onReturnFocus={onReturnFocus}
                  nearMeActive={nearby.active}
                  nearMeLabel={nearby.label}
                  onClearNearMe={nearby.clear}
                  showClearAll={false}
                  className="justify-center"
                />
              </div>
            ) : null}
            {hasRadius ? (
              <div className="flex flex-wrap justify-center gap-2">
                {nextRadius != null ? (
                  <button
                    tabIndex={0}
                    type="button"
                    className={ACTION}
                    onClick={() => onFilter({ ...filter, radiusMi: nextRadius })}
                  >
                    Widen search radius
                  </button>
                ) : null}
                <button
                  tabIndex={0}
                  type="button"
                  className={ACTION}
                  onClick={() => {
                    nearby.clear();
                    onFilter({
                      ...filter,
                      location: '',
                      nearLat: null,
                      nearLng: null,
                      workMode: 'remote',
                      sort: filter.sort === 'distance' ? 'fresh' : filter.sort,
                    });
                  }}
                >
                  Search remote roles
                </button>
              </div>
            ) : null}
            <button tabIndex={0} type="button" onClick={onClearAll} className={ACTION}>
              <FilterXIcon className="size-3.5" aria-hidden />
              Clear filters
            </button>
            {onSaveAlert ? (
              <button
                tabIndex={0}
                type="button"
                onClick={onSaveAlert}
                className="jobs-btn-hue !h-9"
              >
                <BellPlusIcon className="size-3.5" aria-hidden />
                Save as an alert
              </button>
            ) : null}
          </>
        ) : undefined
      }
    />
  );
}
