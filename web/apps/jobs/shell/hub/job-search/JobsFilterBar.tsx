import {
  forwardRef,
  useCallback,
  useLayoutEffect,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { Building2, EyeOff, FilterX, LayoutGrid, Search, SlidersHorizontal } from 'lucide-react';
import { listFocusables } from '@linearbits/shared/ui/focusable';
import { useFeatureFlag } from '@/platform/config/useSiteConfigFeatures';
import { useMediaQuery } from '@/lib/utils/useMediaQuery';
import { ROLE_VISUALS } from '@jobs/design/roleVisuals';
import { ROLE_CATEGORIES, roleLabel, type RoleCategory } from '@jobs/shell/jobs/data/roleTaxonomy';
import { seniorityLabel } from '@jobs/shell/jobs/data/jobLabels';
import type { JobsPage } from '@jobs/shell/jobs/data/jobsApi';
import { distinctSeniorities, resolveFacetCount } from './facetCounts';
import { DropdownHeader, DropdownList, DropdownOption, FilterDropdown } from './FilterDropdown';
import type { RoleCounts } from './useJobsCatalog';
import { MenuItem } from '../shared/JobsCondense';
import {
  ALL_CONTRACT_TYPES,
  ALL_EMPLOYMENT_TYPES,
  CONTRACT_TYPE_LABELS,
  EMPLOYMENT_TYPE_LABELS,
  FRESHNESS_OPTIONS,
  GHOST_OPTIONS,
  MATCH_FLOOR_OPTIONS,
  POSTED_WITHIN_OPTIONS,
  QUICK_SEARCH_PRESETS,
  WORK_MODE_OPTIONS,
  patchEmploymentTypes,
  selectedEmploymentTypes,
  type JobContractType,
  type JobEmploymentType,
  type JobSponsorship,
  type JobsFilterState,
} from './jobsFilterConstants';
import { AccountMutesSection } from './AccountMutesSection';
import { JobsFilterPayDropdown, payValueLabel } from './JobsFilterPayDropdown';
import { JobsFilterSortView } from './JobsFilterSortView';
import { BoardEligibilityFilters, MatchCoverageNote } from './BoardEligibilityFilters';
import { chosenSponsorship, effectiveSponsorship } from './boardEligibilityState';
import type { BoardEligibility, MatchCoverage } from '@jobs/lib/types/jobTypes';

type Facets = NonNullable<JobsPage['facets']>;

const POSTED_SHORT: Record<string, string> = {
  hour: '<1h Golden Hour',
  '1': '24 hours',
  '3': '3 days',
  '7': 'Past week',
  '14': '2 weeks',
  '30': 'Past month',
};

function jobTypeValueLabel(
  selectedEmps: readonly Exclude<JobEmploymentType, ''>[],
  selectedContracts: readonly JobContractType[],
): string | null {
  const labels = [
    ...selectedEmps.map((e) => EMPLOYMENT_TYPE_LABELS[e]),
    ...selectedContracts.map((c) => CONTRACT_TYPE_LABELS[c]),
  ];
  if (labels.length === 0) return null;
  if (labels.length === 1) return labels[0]!;
  return `${labels[0]} +${labels.length - 1}`;
}

function roleValueLabel(roles: readonly RoleCategory[]): string | null {
  const first = roles[0];
  if (!first) return null;
  return roles.length === 1 ? roleLabel(first) : `${roleLabel(first)} +${roles.length - 1}`;
}

/** Left/Right (and Home/End) walk the bar's controls, as a toolbar promises. */
function onToolbarKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  const items = listFocusables(event.currentTarget);
  // Keys from a portaled panel bubble here through React; they are not ours.
  const index = items.indexOf(event.target as HTMLElement);
  if (index < 0) return;
  event.preventDefault();
  const next =
    event.key === 'Home'
      ? items[0]
      : event.key === 'End'
        ? items[items.length - 1]
        : items[(index + (event.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length];
  next?.focus();
}

function PanelSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col border-t border-edge/70 first:border-t-0">
      <span className="px-3.5 pt-2.5 text-[length:var(--fs-xs)] font-medium text-ink3">
        {title}
      </span>
      {children}
    </div>
  );
}

export interface JobsFilterBarProps {
  filter: JobsFilterState;
  facets: Facets;
  roleCounts: RoleCounts | null;
  /** The board's own total; "All tech roles" shows it so the two never disagree. */
  boardTotal: number | null;
  total: number;
  loading: boolean;
  showMatchFloor: boolean;
  hasActiveResume: boolean;
  /** The eligibility filter the last page applied (from the applicant vault). */
  eligibility?: BoardEligibility | null | undefined;
  /** "Scored N of M" for the résumé in use. */
  matchCoverage?: MatchCoverage | null | undefined;
  activeCount: number;
  density: 'grid' | 'list';
  splitPreview: boolean;
  /** Roles on this page the seeker hid; offers to bring them back. */
  hiddenCount?: number;
  onRestoreHidden?: (() => void) | undefined;
  /** Companies the seeker is not interested in (lower-cased names), listed in More filters. */
  hiddenCompanies?: readonly string[];
  onUnhideCompany?: ((name: string) => void) | undefined;
  onUnhideAllCompanies?: (() => void) | undefined;
  /** Signed in: list account mutes (role detail) with Unmute; called after a change. */
  onMutesChanged?: (() => void) | undefined;
  onFilter: (next: JobsFilterState) => void;
  onClearAll: () => void;
  onOpenAllFilters: () => void;
  onDensity: (next: 'grid' | 'list') => void;
  onToggleSplitPreview: () => void;
}

/** The More filters set: everything the bar holds outside its four pills. */
const MORE_FILTERS_CLEARED: Partial<JobsFilterState> = {
  seniority: '',
  sponsorship: '',
  excludeClearance: undefined,
  payTransparency: '',
  ghostRisk: 'any',
  freshness: 'any',
  matchFloor: 'any',
  company: '',
  source: '',
  department: '',
  benefits: [],
  industry: '',
  companySize: '',
  applicationChannel: '',
  skills: [],
  excludedCompanies: [],
  excludedSkills: [],
};

/**
 * The board's one-row filter bar: the four most-used filters (role, work mode,
 * posted, pay) are dropdown pills that show their value once set; level, job
 * type, quality, hidden companies, and the full sheet sit behind one "More
 * filters" pill that counts what is set inside it. Sort and view sit at the
 * end, after the live result count.
 */
export const JobsFilterBar = forwardRef<HTMLButtonElement, JobsFilterBarProps>(
  function JobsFilterBar(
    {
      filter,
      facets,
      roleCounts,
      boardTotal,
      total,
      loading,
      showMatchFloor,
      hasActiveResume,
      eligibility,
      matchCoverage,
      activeCount,
      density,
      splitPreview,
      hiddenCount = 0,
      onRestoreHidden,
      hiddenCompanies = [],
      onUnhideCompany,
      onUnhideAllCompanies,
      onMutesChanged,
      onFilter,
      onClearAll,
      onOpenAllFilters,
      onDensity,
      onToggleSplitPreview,
    },
    allFiltersRef,
  ) {
    const hasInbox = useFeatureFlag('jobs_inbox');
    const phone = useMediaQuery('(max-width: 639px)');
    const set = (patch: Partial<JobsFilterState>) => onFilter({ ...filter, ...patch });
    // The More filters pill opens the full sheet, so the sheet hands focus back
    // to it; Clear all unmounts itself and lands there too instead of <body>.
    const moreWrapRef = useRef<HTMLSpanElement | null>(null);
    const allFiltersButton = useRef<HTMLButtonElement | null>(null);
    const setAllFiltersButton = useCallback(
      (node: HTMLButtonElement | null) => {
        allFiltersButton.current = node;
        if (typeof allFiltersRef === 'function') allFiltersRef(node);
        else if (allFiltersRef) allFiltersRef.current = node;
      },
      [allFiltersRef],
    );
    useLayoutEffect(() => {
      if (phone) return;
      setAllFiltersButton(
        moreWrapRef.current?.querySelector<HTMLButtonElement>('button[aria-haspopup]') ?? null,
      );
      return () => setAllFiltersButton(null);
    }, [setAllFiltersButton, phone]);

    // ── Role ────────────────────────────────────────────────────────────────
    const selectedRoles = new Set(filter.roles);
    const summedRoles = roleCounts
      ? ROLE_CATEGORIES.reduce((sum, category) => sum + (roleCounts[category] ?? 0), 0)
      : null;
    const allRolesCount =
      filter.roles.length === 0 && boardTotal != null && roleCounts ? boardTotal : summedRoles;
    const visibleRoles = ROLE_CATEGORIES.filter(
      (category) => selectedRoles.has(category) || !roleCounts || (roleCounts[category] ?? 0) > 0,
    );
    const toggleRole = (category: RoleCategory) =>
      set({
        roles: ROLE_CATEGORIES.filter((candidate) =>
          candidate === category ? !selectedRoles.has(candidate) : selectedRoles.has(candidate),
        ),
      });

    // ── Work mode (Remote toggle folded in) ────────────────────────────────
    const availableModes = new Set([
      ...facets.workModes,
      ...(filter.workMode ? [filter.workMode] : []),
    ]);
    // `remote=true` narrows the work-mode facet to remote roles, so its counts and
    // options would hide Hybrid/On-site; offer every mode then, without counts.
    const modeOptions = filter.remoteOnly
      ? WORK_MODE_OPTIONS
      : WORK_MODE_OPTIONS.filter(
          ({ value }) => value === '' || availableModes.size === 0 || availableModes.has(value),
        );
    const modeCounts = filter.remoteOnly ? undefined : facets.counts?.workModes;
    const workModeActive = Boolean(filter.workMode) || filter.remoteOnly;
    const workModeValue = filter.workMode
      ? (WORK_MODE_OPTIONS.find(({ value }) => value === filter.workMode)?.label ?? null)
      : filter.remoteOnly
        ? 'Remote'
        : null;

    // ── Level ───────────────────────────────────────────────────────────────
    const seniorities = distinctSeniorities(
      facets.seniorities,
      filter.seniority,
      facets.counts?.seniorities,
    );

    // ── Job type (multi-select + contract/gig subtypes) ─────────────────────
    const activeEmploymentTypes = selectedEmploymentTypes(filter);
    const activeContractTypes = filter.contractTypes ?? [];
    const employmentTypes = Array.from(
      new Set([...ALL_EMPLOYMENT_TYPES, ...facets.employmentTypes, ...activeEmploymentTypes]),
    ).filter((value): value is Exclude<JobEmploymentType, ''> => value in EMPLOYMENT_TYPE_LABELS);
    const contractTypes: JobContractType[] = Array.from(
      new Set([...ALL_CONTRACT_TYPES, ...(facets.contractTypes ?? []), ...activeContractTypes]),
    ).filter((value): value is JobContractType => value in CONTRACT_TYPE_LABELS);
    const jobTypeValue = jobTypeValueLabel(activeEmploymentTypes, activeContractTypes);
    const toggleEmploymentType = (type: Exclude<JobEmploymentType, ''>) => {
      const exists = activeEmploymentTypes.includes(type);
      const next = exists
        ? activeEmploymentTypes.filter((v) => v !== type)
        : [...activeEmploymentTypes, type];
      set(patchEmploymentTypes(next));
    };
    const toggleContractType = (ct: JobContractType) => {
      const exists = activeContractTypes.includes(ct);
      const next = exists
        ? activeContractTypes.filter((v) => v !== ct)
        : [...activeContractTypes, ct];
      set({ contractTypes: next.length > 0 ? next : undefined });
    };

    // ── Pay ─────────────────────────────────────────────────────────────────
    const payValue = payValueLabel(filter);

    // ── More filters ────────────────────────────────────────────────────────
    const shownOnPills =
      (filter.query ? 1 : 0) +
      (filter.location || (filter.nearLat != null && filter.nearLng != null) ? 1 : 0) +
      (filter.roles.length > 0 ? 1 : 0) +
      (filter.workMode ? 1 : 0) +
      (filter.remoteOnly ? 1 : 0) +
      (filter.postedWithinDays !== 'any' ? 1 : 0) +
      (payValue != null ? 1 : 0) +
      (filter.payUnit &&
      filter.salaryMin == null &&
      filter.salaryMax == null &&
      !filter.salaryCurrency
        ? 0
        : filter.payUnit
          ? 1
          : 0) +
      (activeEmploymentTypes.length > 0 ? 1 : 0) +
      (activeContractTypes.length > 0 ? 1 : 0);
    const moreCount = Math.max(0, activeCount - shownOnPills);

    const results = (
      <>
        <span
          className="mr-1 whitespace-nowrap text-[length:var(--fs-xs)] text-ink3"
          aria-live="polite"
        >
          {loading && total === 0 ? (
            'Loading live roles…'
          ) : (
            <>
              <strong className="text-[length:var(--fs-sm)] font-semibold tabular-nums text-ink">
                {total.toLocaleString()}
              </strong>{' '}
              {total === 1 ? 'role' : 'roles'}
              {hasActiveResume ? (
                <span
                  className="ml-1.5 inline-flex items-center gap-1"
                  title="Each role shows how well your résumé fits"
                >
                  <span className="jobs-dot jobs-dot--accent" aria-hidden />
                  <span className="hidden sm:inline">with résumé fit</span>
                  <MatchCoverageNote coverage={matchCoverage} />
                </span>
              ) : null}
            </>
          )}
        </span>
        {hiddenCount > 0 && onRestoreHidden ? (
          <button
            type="button"
            onClick={onRestoreHidden}
            title="Bring back roles you hid"
            className="mr-1 inline-flex h-7 items-center gap-1 rounded-md px-2 text-[length:var(--fs-xs)] font-medium text-ink2 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
          >
            <EyeOff className="h-3 w-3" aria-hidden />
            Show {hiddenCount} hidden
          </button>
        ) : null}

        <JobsFilterSortView
          filter={filter}
          hasActiveResume={hasActiveResume}
          density={density}
          splitPreview={splitPreview}
          set={set}
          onDensity={onDensity}
          onToggleSplitPreview={onToggleSplitPreview}
        />
      </>
    );
    return (
      <div className="flex flex-col gap-2">
        <div
          role="toolbar"
          aria-label="Job filters"
          onKeyDown={onToolbarKeyDown}
          className="flex min-w-0 flex-wrap items-center gap-1.5"
        >
          <FilterDropdown
            label="Role"
            value={roleValueLabel(filter.roles)}
            active={filter.roles.length > 0}
            width={300}
            onClear={() => set({ roles: [] })}
          >
            {() => (
              <>
                <DropdownHeader
                  title="Tech role"
                  onClear={filter.roles.length > 0 ? () => set({ roles: [] }) : undefined}
                />
                <DropdownList ariaLabel="Filter by tech role" className="max-h-[22rem]">
                  <DropdownOption
                    selected={filter.roles.length === 0}
                    label="All tech roles"
                    count={allRolesCount}
                    countLabel="roles"
                    icon={LayoutGrid}
                    onSelect={() => set({ roles: [] })}
                  />
                  {visibleRoles.map((category) => (
                    <DropdownOption
                      key={category}
                      multi
                      selected={selectedRoles.has(category)}
                      label={roleLabel(category)}
                      count={roleCounts ? (roleCounts[category] ?? 0) : null}
                      countLabel="roles"
                      icon={ROLE_VISUALS[category].icon}
                      hue={ROLE_VISUALS[category].hue}
                      onSelect={() => toggleRole(category)}
                    />
                  ))}
                </DropdownList>
              </>
            )}
          </FilterDropdown>

          <FilterDropdown
            label="Work mode"
            value={workModeValue}
            active={workModeActive}
            width={240}
            onClear={() => set({ workMode: '', remoteOnly: false })}
          >
            {(close) => (
              <DropdownList ariaLabel="Filter by work mode">
                {modeOptions.map((option) => (
                  <DropdownOption
                    key={option.value || 'any'}
                    selected={
                      option.value === ''
                        ? !workModeActive
                        : filter.workMode === option.value ||
                          (option.value === 'remote' && filter.remoteOnly && !filter.workMode)
                    }
                    label={option.label}
                    count={option.value ? resolveFacetCount(modeCounts, option.value) : undefined}
                    onSelect={() => {
                      set({ workMode: option.value, remoteOnly: false });
                      close();
                    }}
                  />
                ))}
              </DropdownList>
            )}
          </FilterDropdown>

          <FilterDropdown
            label="Posted"
            value={POSTED_SHORT[filter.postedWithinDays] ?? null}
            active={filter.postedWithinDays !== 'any'}
            width={220}
            onClear={() => set({ postedWithinDays: 'any' })}
          >
            {(close) => (
              <DropdownList ariaLabel="Filter by posting date">
                {POSTED_WITHIN_OPTIONS.map((option) => (
                  <DropdownOption
                    key={option.value}
                    selected={filter.postedWithinDays === option.value}
                    label={option.label}
                    onSelect={() => {
                      set({ postedWithinDays: option.value });
                      close();
                    }}
                  />
                ))}
              </DropdownList>
            )}
          </FilterDropdown>

          <JobsFilterPayDropdown filter={filter} facets={facets} payValue={payValue} set={set} />

          <FilterDropdown
            label="Job type"
            value={jobTypeValue}
            active={jobTypeValue != null}
            width={280}
            onClear={() =>
              set({ employmentType: '', employmentTypes: undefined, contractTypes: undefined })
            }
          >
            {() => (
              <>
                <DropdownHeader
                  title="Job type & contract"
                  onClear={
                    jobTypeValue != null
                      ? () =>
                          set({
                            employmentType: '',
                            employmentTypes: undefined,
                            contractTypes: undefined,
                          })
                      : undefined
                  }
                />
                <DropdownList ariaLabel="Filter by job type">
                  <DropdownOption
                    selected={
                      activeEmploymentTypes.length === 0 && activeContractTypes.length === 0
                    }
                    label="Any job type"
                    onSelect={() =>
                      set({
                        employmentType: '',
                        employmentTypes: undefined,
                        contractTypes: undefined,
                      })
                    }
                  />
                  {employmentTypes.map((type) => (
                    <DropdownOption
                      key={type}
                      multi
                      selected={activeEmploymentTypes.includes(type)}
                      label={EMPLOYMENT_TYPE_LABELS[type]}
                      count={resolveFacetCount(facets.counts?.employmentTypes, type)}
                      onSelect={() => toggleEmploymentType(type)}
                    />
                  ))}
                </DropdownList>
                <PanelSection title="Contract & gig subtype">
                  <DropdownList
                    ariaLabel="Filter by contract subtype"
                    className="grid grid-cols-2 gap-1"
                  >
                    {contractTypes.map((ct) => (
                      <DropdownOption
                        key={ct}
                        multi
                        selected={activeContractTypes.includes(ct)}
                        label={CONTRACT_TYPE_LABELS[ct]}
                        count={resolveFacetCount(facets.counts?.contractTypes, ct)}
                        onSelect={() => toggleContractType(ct)}
                      />
                    ))}
                  </DropdownList>
                </PanelSection>
              </>
            )}
          </FilterDropdown>

          <span ref={moreWrapRef} className="inline-flex shrink-0">
            <FilterDropdown
              label="More filters"
              value={moreCount > 0 ? `More filters · ${moreCount}` : null}
              active={moreCount > 0}
              icon={SlidersHorizontal}
              width={300}
              ariaLabel={moreCount > 0 ? `More filters, ${moreCount} set` : 'More filters'}
            >
              {(close) => (
                <>
                  <DropdownHeader
                    title="More filters"
                    onClear={moreCount > 0 ? () => set(MORE_FILTERS_CLEARED) : undefined}
                  />
                  {seniorities.length > 0 && (
                    <PanelSection title="Level">
                      <DropdownList ariaLabel="Filter by seniority">
                        <DropdownOption
                          selected={!filter.seniority}
                          label="Any level"
                          onSelect={() => set({ seniority: '' })}
                        />
                        {seniorities.map((seniority) => (
                          <DropdownOption
                            key={seniority}
                            selected={filter.seniority === seniority}
                            label={seniorityLabel(seniority)}
                            count={resolveFacetCount(facets.counts?.seniorities, seniority)}
                            onSelect={() =>
                              set({ seniority: filter.seniority === seniority ? '' : seniority })
                            }
                          />
                        ))}
                      </DropdownList>
                    </PanelSection>
                  )}
                  {employmentTypes.length > 0 && (
                    <PanelSection title="Employment">
                      <DropdownList ariaLabel="Filter by employment type">
                        <DropdownOption
                          selected={activeEmploymentTypes.length === 0}
                          label="Any type"
                          onSelect={() => set({ employmentType: '', employmentTypes: undefined })}
                        />
                        {employmentTypes.map((type) => (
                          <DropdownOption
                            key={type}
                            multi
                            selected={activeEmploymentTypes.includes(type)}
                            label={EMPLOYMENT_TYPE_LABELS[type]}
                            count={resolveFacetCount(facets.counts?.employmentTypes, type)}
                            onSelect={() => toggleEmploymentType(type)}
                          />
                        ))}
                      </DropdownList>
                    </PanelSection>
                  )}
                  <PanelSection title="Visa sponsorship">
                    <DropdownList ariaLabel="Filter by visa sponsorship">
                      {(
                        [
                          { value: '', label: 'Any' },
                          { value: 'true', label: 'Sponsors visas' },
                          { value: 'not_false', label: "Hide won't-sponsor" },
                          { value: 'false', label: 'No sponsorship' },
                        ] as { value: JobSponsorship; label: string }[]
                      ).map((option) => (
                        <DropdownOption
                          key={option.value || 'any'}
                          selected={effectiveSponsorship(filter, eligibility) === option.value}
                          label={option.label}
                          onSelect={() =>
                            set({
                              sponsorship: chosenSponsorship(option.value, filter, eligibility),
                            })
                          }
                        />
                      ))}
                    </DropdownList>
                  </PanelSection>
                  <PanelSection title="Eligibility & pay">
                    <BoardEligibilityFilters
                      filter={filter}
                      eligibility={eligibility}
                      payPostedCount={facets.counts?.payTransparency?.disclosed}
                      set={set}
                    />
                  </PanelSection>
                  <PanelSection title="Ghost risk">
                    <DropdownList ariaLabel="Filter by ghost risk">
                      {GHOST_OPTIONS.map((option) => (
                        <DropdownOption
                          key={option.value}
                          selected={filter.ghostRisk === option.value}
                          label={option.label}
                          onSelect={() => set({ ghostRisk: option.value })}
                        />
                      ))}
                    </DropdownList>
                  </PanelSection>
                  <PanelSection title="Recently updated">
                    <DropdownList
                      ariaLabel="Filter by freshness"
                      className="grid grid-cols-2 gap-1"
                    >
                      {FRESHNESS_OPTIONS.map((option) => (
                        <DropdownOption
                          key={option.value}
                          selected={filter.freshness === option.value}
                          label={option.label}
                          onSelect={() => set({ freshness: option.value })}
                        />
                      ))}
                    </DropdownList>
                  </PanelSection>
                  {showMatchFloor && (
                    <PanelSection title="Résumé fit">
                      <DropdownList
                        ariaLabel="Filter by minimum resume match"
                        className="grid grid-cols-2 gap-1"
                      >
                        {MATCH_FLOOR_OPTIONS.map((option) => (
                          <DropdownOption
                            key={option.value}
                            selected={filter.matchFloor === option.value}
                            label={option.label}
                            onSelect={() => set({ matchFloor: option.value })}
                          />
                        ))}
                      </DropdownList>
                    </PanelSection>
                  )}
                  {onMutesChanged ? (
                    <PanelSection title="Muted on your account">
                      <AccountMutesSection onChanged={onMutesChanged} />
                    </PanelSection>
                  ) : null}
                  <PanelSection title={`Hidden companies (${hiddenCompanies.length})`}>
                    {hiddenCompanies.length === 0 ? (
                      <p className="px-3.5 pb-2.5 pt-1 text-[length:var(--fs-xs)] leading-5 text-ink3">
                        None. Pick “Not interested in …” in a role’s ⋯ menu to hide a company.
                      </p>
                    ) : (
                      <ul aria-label="Hidden companies" className="flex flex-col gap-px p-1.5">
                        {hiddenCompanies.map((name) => (
                          <li
                            key={name}
                            className="flex min-h-8 items-center gap-2 rounded-lg px-2 text-[length:var(--fs-xs)] text-ink2"
                          >
                            <Building2 className="h-3.5 w-3.5 shrink-0 text-ink3" aria-hidden />
                            <span className="min-w-0 flex-1 truncate capitalize">{name}</span>
                            {onUnhideCompany ? (
                              <button
                                type="button"
                                data-option
                                onClick={() => onUnhideCompany(name)}
                                aria-label={`Unhide ${name}`}
                                className="shrink-0 rounded-md px-1.5 py-0.5 text-[length:var(--fs-xs)] font-medium text-ink2 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
                              >
                                Unhide
                              </button>
                            ) : null}
                          </li>
                        ))}
                        {onUnhideAllCompanies && hiddenCompanies.length > 1 ? (
                          <li className="px-2 pt-0.5">
                            <button
                              type="button"
                              data-option
                              onClick={onUnhideAllCompanies}
                              className="rounded-md px-1.5 py-0.5 text-[length:var(--fs-xs)] font-medium text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
                            >
                              Unhide all
                            </button>
                          </li>
                        ) : null}
                      </ul>
                    )}
                  </PanelSection>
                  <div className="border-t border-edge/70 p-1.5">
                    <MenuItem
                      icon={SlidersHorizontal}
                      label={activeCount > 0 ? `All filters (${activeCount})` : 'All filters'}
                      hint="Source, skills, company, benefits, exclusions"
                      close={close}
                      opensDialog
                      onClick={onOpenAllFilters}
                    />
                  </div>
                </>
              )}
            </FilterDropdown>
          </span>

          <FilterDropdown
            label={phone ? 'Quick' : 'Quick searches'}
            ariaLabel="Quick searches"
            icon={phone ? undefined : Search}
            width={320}
          >
            {(close) => (
              <div className="flex flex-col gap-px p-1.5">
                <DropdownHeader title="Quick searches" />
                {QUICK_SEARCH_PRESETS.filter(
                  (preset) => hasInbox || preset.patch.applicationChannel !== 'email',
                ).map((preset) => (
                  <MenuItem
                    key={preset.id}
                    icon={Search}
                    label={preset.label}
                    hint={preset.hint}
                    onClick={() => set(preset.patch)}
                    close={close}
                  />
                ))}
              </div>
            )}
          </FilterDropdown>
          {activeCount > 0 && (
            <button
              type="button"
              onClick={() => {
                onClearAll();
                allFiltersButton.current?.focus();
              }}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-[length:var(--fs-xs)] font-semibold text-ink3 transition hover:bg-panel2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
            >
              <FilterX className="h-3.5 w-3.5" aria-hidden />
              Clear all
            </button>
          )}
          {!phone && (
            <div className="ml-auto flex flex-wrap items-center justify-end gap-1">{results}</div>
          )}
        </div>
        {phone && (
          <div className="flex flex-wrap items-center justify-end gap-1">
            <button
              type="button"
              className="jobs-btn-soft mr-auto"
              ref={setAllFiltersButton}
              aria-haspopup="dialog"
              onClick={onOpenAllFilters}
            >
              <SlidersHorizontal className="size-3.5" aria-hidden />
              All filters
            </button>
            {results}
          </div>
        )}
      </div>
    );
  },
);
