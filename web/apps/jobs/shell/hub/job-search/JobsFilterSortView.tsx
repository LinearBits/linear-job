import {
  ArrowDownUpIcon,
  LayoutGridIcon,
  PanelRightIcon,
  Rows3Icon,
  SparklesIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { DropdownHeader, DropdownList, DropdownOption, FilterDropdown } from './FilterDropdown';
import type { JobSort, JobsFilterState } from './jobsFilterConstants';

const SORT_OPTIONS: { value: JobSort; label: string; short: string }[] = [
  { value: 'fresh', label: 'Freshest first', short: 'Freshest' },
  { value: 'relevance', label: 'Most relevant', short: 'Relevant' },
  { value: 'posted', label: 'Newest posting', short: 'Newest' },
  { value: 'salary', label: 'Highest salary', short: 'Top pay' },
  { value: 'match', label: 'Best match', short: 'Best match' },
  { value: 'distance', label: 'Nearest first', short: 'Nearest' },
  { value: 'ghost', label: 'Lowest ghost risk', short: 'Low ghost risk' },
  { value: 'company', label: 'Company A–Z', short: 'Company A–Z' },
];

function sortLabel(sort: JobSort): string {
  return SORT_OPTIONS.find((option) => option.value === sort)?.label ?? 'Freshest first';
}

export function JobsFilterSortView({
  filter,
  hasActiveResume,
  density,
  splitPreview,
  set,
  onDensity,
  onToggleSplitPreview,
}: {
  filter: JobsFilterState;
  hasActiveResume: boolean;
  density: 'grid' | 'list';
  splitPreview: boolean;
  set: (patch: Partial<JobsFilterState>) => void;
  onDensity: (next: 'grid' | 'list') => void;
  onToggleSplitPreview: () => void;
}) {
  const sortCurrent = SORT_OPTIONS.find((option) => option.value === filter.sort);
  const hasOrigin = filter.nearLat != null && filter.nearLng != null;

  return (
    <>
      <FilterDropdown
        label="Sort"
        value={sortCurrent?.short ?? 'Freshest'}
        active={false}
        icon={ArrowDownUpIcon}
        variant="quiet"
        align="end"
        width={240}
        ariaLabel={`Sort jobs: ${sortLabel(filter.sort)}`}
        className="max-[370px]:[&_.jobs-filter-pill>span]:sr-only [&_.jobs-filter-pill>span]:max-w-[8rem]"
      >
        {(close) => (
          <>
            <DropdownHeader title="Sort roles by" />
            <DropdownList ariaLabel="Sort jobs">
              {SORT_OPTIONS.map((option) => {
                const disabled =
                  (option.value === 'distance' && !hasOrigin) ||
                  (option.value === 'match' && !hasActiveResume);
                const hint = disabled
                  ? option.value === 'distance'
                    ? 'Pick a city or use Near me'
                    : 'Pick a résumé to score fit'
                  : undefined;
                return (
                  <DropdownOption
                    key={option.value}
                    selected={filter.sort === option.value}
                    label={option.label}
                    hint={hint}
                    disabled={disabled}
                    icon={option.value === 'match' ? SparklesIcon : undefined}
                    onSelect={() => {
                      set({ sort: option.value });
                      close();
                    }}
                  />
                );
              })}
            </DropdownList>
          </>
        )}
      </FilterDropdown>

      <FilterDropdown
        label="View"
        value={null}
        icon={density === 'list' ? Rows3Icon : LayoutGridIcon}
        variant="quiet"
        align="end"
        width={230}
        ariaLabel="View options"
        className="[&_.jobs-filter-pill>span]:sr-only sm:[&_.jobs-filter-pill>span]:not-sr-only"
      >
        {(close) => (
          <>
            <DropdownHeader title="Layout" />
            <DropdownList ariaLabel="Results layout">
              <DropdownOption
                selected={density === 'grid'}
                label="Cards"
                hint="Big cards, every signal"
                icon={LayoutGridIcon}
                onSelect={() => {
                  onDensity('grid');
                  close();
                }}
              />
              <DropdownOption
                selected={density === 'list'}
                label="List"
                hint="One row per role"
                icon={Rows3Icon}
                onSelect={() => {
                  onDensity('list');
                  close();
                }}
              />
            </DropdownList>
            <div className={cn('hidden border-t border-edge/70 xl:block')}>
              <DropdownList ariaLabel="Preview">
                <DropdownOption
                  multi
                  selected={splitPreview}
                  label="Quick preview pane"
                  hint="Shortcut: p"
                  icon={PanelRightIcon}
                  onSelect={onToggleSplitPreview}
                />
              </DropdownList>
            </div>
          </>
        )}
      </FilterDropdown>
    </>
  );
}
