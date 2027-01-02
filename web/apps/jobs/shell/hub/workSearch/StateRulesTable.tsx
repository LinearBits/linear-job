import { useMemo, useState } from 'react';
import {
  ExternalLinkIcon,
  FileCheck2Icon,
  FileDownIcon,
  FileTextIcon,
  InfoIcon,
  LayersIcon,
  SearchIcon,
  XIcon,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { cn } from '@/lib/utils/cn';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import {
  DropdownList,
  DropdownOption,
  FilterDropdown,
} from '@jobs/shell/hub/job-search/FilterDropdown';
import { WORK_SEARCH_STATE_LIST, type StateCode, type StateWorkSearchSpec } from './stateRegistry';
import { sentenceStart } from './StateSummaryCard';

type Coverage = 'filled' | 'linked' | 'generic';

const COVERAGE: Record<Coverage, { label: string; detail: string; icon: LucideIcon }> = {
  filled: {
    label: 'Official form filled in',
    detail: 'We fill in the state’s own form for you.',
    icon: FileCheck2Icon,
  },
  linked: {
    label: 'Generic log + state form',
    detail: 'You get our log; the state’s form is one click away.',
    icon: FileTextIcon,
  },
  generic: {
    label: 'Generic log',
    detail: 'The state has no form; our log is your record.',
    icon: FileTextIcon,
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

export function StateRulesTable({
  homeState,
  onInspectRules,
  onOpenExport,
}: {
  homeState: StateCode;
  onInspectRules: (code: StateCode) => void;
  onOpenExport: (code: StateCode) => void;
}) {
  const [query, setQuery] = useState('');
  const [coverage, setCoverage] = useState<Coverage | 'all'>('all');
  // 51 rows is a reference, not the page: your own state shows until you search,
  // filter or ask for the rest.
  const [allStates, setAllStates] = useState(false);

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

  return (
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
          <InfoIcon className="size-3.5 text-ink3" aria-hidden />
        </h3>
        <FilterDropdown
          label="Form"
          icon={LayersIcon}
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
          <SearchIcon
            className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink3"
            aria-hidden
          />
          <input
            id="work-search-state-filter"
            name="stateFilter"
            className="h-8 w-full rounded-lg border border-edge bg-panel pl-8 pr-8 text-[length:var(--fs-xs)] text-ink outline-none transition-colors focus:border-edge2 focus:ring-2 focus:ring-[var(--jh-glow)]"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Find your state"
          />
          {query ? (
            <button
              tabIndex={0}
              type="button"
              aria-label="Clear the state search"
              onClick={() => setQuery('')}
              className="absolute right-1.5 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-md text-ink3 hover:bg-panel2 hover:text-ink"
            >
              <XIcon className="size-3.5" aria-hidden />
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
                    onClick={() => onInspectRules(state.code)}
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
                            <ExternalLinkIcon className="size-3" aria-hidden />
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
                          onClick={() => onInspectRules(state.code)}
                        >
                          <InfoIcon className="size-3.5" aria-hidden />
                          Rules
                        </Button>
                        <Button
                          size="xs"
                          variant="quiet"
                          aria-label={`Export a work search record for ${state.name}`}
                          onClick={() => onOpenExport(state.code)}
                        >
                          <FileDownIcon className="size-3.5" aria-hidden />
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
                tabIndex={0}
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
  );
}
