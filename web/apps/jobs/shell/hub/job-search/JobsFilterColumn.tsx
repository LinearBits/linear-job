import { useEffect, useMemo, useState } from 'react';
import {
  BanIcon,
  BriefcaseBusinessIcon,
  BoxesIcon,
  Building2Icon,
  CalendarDaysIcon,
  CircleDollarSignIcon,
  CircleSlashIcon,
  Code2Icon,
  FactoryIcon,
  FilterXIcon,
  GhostIcon,
  GlobeIcon,
  HeartPulseIcon,
  LaptopIcon,
  LayersIcon,
  RefreshCwIcon,
  RouteIcon,
  RssIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  StampIcon,
  UsersIcon,
  XIcon,
} from 'lucide-react';
import { departmentLabel, seniorityLabel } from '@jobs/shell/jobs/data/jobLabels';
import { listCountryFacets, type CountryFacetItem } from '@jobs/shell/jobs/data/featuresApi';
import { deriveJobFilterOptions } from './jobFilterOptions';
import type { JobsPage } from '@jobs/shell/jobs/data/jobsApi';
import { sourceLabel } from '../shared/hubUi';
import '../shared/jobSearch.css';
import {
  ALL_EMPLOYMENT_TYPES,
  APPLICATION_CHANNEL_LABELS,
  CONTRACT_TYPE_LABELS,
  EMPLOYMENT_TYPE_LABELS,
  FRESHNESS_OPTIONS,
  GHOST_OPTIONS,
  MATCH_FLOOR_OPTIONS,
  POSTED_WITHIN_OPTIONS,
  formatCompanySize,
  patchEmploymentTypes,
  selectedEmploymentTypes,
  type JobContractType,
  type JobEmploymentType,
  type JobPostingAge,
  type JobSponsorship,
  type JobsFilterState,
} from './jobsFilterConstants';
import {
  DelimitedFilterInput,
  FilterGroup,
  FilterSection,
  MultiOptionPills,
  OptionPills,
  SELECT_CLASS,
  SingleFacetList,
  salaryBound,
} from './JobsFilterPrimitives';
import type { BoardEligibility } from '@jobs/lib/types/boardRankingTypes';
import { chosenSponsorship, effectiveSponsorship } from './boardEligibilityState';

export { SingleFacetList };

/** Countries change with the nightly sync, not per sheet open: one fetch per session. */
let countryFacetsRequest: Promise<CountryFacetItem[]> | null = null;
function loadCountryFacets(): Promise<CountryFacetItem[]> {
  countryFacetsRequest ??= listCountryFacets('active').catch((error: unknown) => {
    countryFacetsRequest = null;
    throw error;
  });
  return countryFacetsRequest;
}

export function FilterColumn({
  filter,
  eligibility,
  sources,
  departments,
  departmentCounts,
  facets,
  showMatchFloor,
  activeCount,
  total,
  filtered,
  guestSave,
  onClose,
  onClear,
  onFilter,
}: {
  filter: JobsFilterState;
  eligibility?: BoardEligibility | null | undefined;
  sources: string[];
  departments: string[];
  departmentCounts: Record<string, number>;
  facets: NonNullable<JobsPage['facets']>;
  showMatchFloor: boolean;
  activeCount: number;
  total: number;
  filtered: boolean;
  guestSave: boolean;
  onClose: () => void;
  onClear: () => void;
  onFilter: (next: JobsFilterState) => void;
}) {
  const [countryFacets, setCountryFacets] = useState<CountryFacetItem[]>([]);
  useEffect(() => {
    let active = true;
    loadCountryFacets()
      .then((rows) => {
        if (active) setCountryFacets(rows);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  const {
    countryOptions,
    benefits,
    seniorities,
    salaryCurrencies,
    industries,
    companySizes,
    employmentTypes,
    contractTypes,
    applicationChannels,
    departmentOptions,
    workModeOptions,
  } = useMemo(
    () => deriveJobFilterOptions({ facets, filter, countryFacets, departments }),
    [countryFacets, departments, facets, filter],
  );
  const activeEmploymentTypes = selectedEmploymentTypes(filter);
  const allEmploymentOptions = Array.from(new Set([...ALL_EMPLOYMENT_TYPES, ...employmentTypes]));
  return (
    <div className="flex h-full flex-col bg-panel">
      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-edge bg-panel px-3.5 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-7 shrink-0 place-items-center rounded-lg border border-edge bg-panel2 text-ink3">
            <SlidersHorizontalIcon className="size-3.5" aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[13.5px] font-semibold leading-5 text-ink">All filters</span>
              {activeCount > 0 && (
                <span className="jobs-pill h-[18px] min-w-[18px] justify-center px-1.5 tabular-nums">
                  {activeCount}
                </span>
              )}
            </div>
            <p className="truncate text-[length:var(--fs-xs)] leading-5 text-ink3">
              <span className="font-semibold tabular-nums text-ink2">{total.toLocaleString()}</span>{' '}
              matching job{total === 1 ? '' : 's'} · updates instantly
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {filtered && (
            <button
              tabIndex={0}
              type="button"
              onClick={onClear}
              className="flex h-7 items-center gap-1 rounded-md px-2 text-[length:var(--fs-xs)] font-medium text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
            >
              <FilterXIcon className="h-3.5 w-3.5" aria-hidden />
              Clear
            </button>
          )}
          <button
            tabIndex={0}
            type="button"
            onClick={onClose}
            autoFocus
            aria-label="Close filters"
            className="grid size-8 place-items-center rounded-lg text-ink3 transition hover:bg-panel2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
          >
            <XIcon className="h-4 w-4" aria-hidden />
          </button>
        </div>
      </div>

      <div className="flex flex-1 flex-col overflow-y-auto overscroll-contain px-4 pb-4 [scrollbar-width:thin]">
        <FilterGroup title="Where & when" />
        <FilterSection label="Market / Country" icon={GlobeIcon}>
          <select
            value={filter.country}
            onChange={(event) => onFilter({ ...filter, country: event.target.value })}
            aria-label="Filter by country"
            className={SELECT_CLASS}
          >
            <option value="">All countries (Global)</option>
            {countryOptions.map((c) => (
              <option key={c.country} value={c.country}>
                {c.count > 0 ? `${c.country} (${c.count.toLocaleString()})` : c.country}
              </option>
            ))}
          </select>
        </FilterSection>
        {workModeOptions.length > 1 && (
          <FilterSection label="Work mode" icon={LaptopIcon}>
            <OptionPills
              value={filter.workMode || (filter.remoteOnly ? 'remote' : '')}
              options={workModeOptions}
              counts={filter.remoteOnly ? undefined : facets.counts?.workModes}
              orientation="vertical"
              onChange={(workMode) => onFilter({ ...filter, workMode, remoteOnly: false })}
              ariaLabel="Filter by work mode"
            />
          </FilterSection>
        )}
        <FilterSection label="Posted" icon={CalendarDaysIcon}>
          <select
            value={filter.postedWithinDays}
            onChange={(event) =>
              onFilter({
                ...filter,
                postedWithinDays: event.target.value as JobPostingAge,
              })
            }
            aria-label="Filter by posting date"
            className={SELECT_CLASS}
          >
            {POSTED_WITHIN_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </FilterSection>
        <FilterSection label="Recently updated" icon={RefreshCwIcon}>
          <OptionPills
            value={filter.freshness}
            options={FRESHNESS_OPTIONS}
            onChange={(freshness) => onFilter({ ...filter, freshness })}
            ariaLabel="Filter by freshness"
          />
        </FilterSection>
        {(seniorities.length > 0 ||
          employmentTypes.length > 0 ||
          Boolean(filter.department && departmentOptions.length > 0)) && (
          <FilterGroup title="Role" />
        )}
        {seniorities.length > 0 && (
          <FilterSection label="Seniority" icon={LayersIcon}>
            <SingleFacetList
              value={filter.seniority}
              options={seniorities}
              counts={facets.counts?.seniorities}
              onChange={(seniority) => onFilter({ ...filter, seniority })}
              ariaLabel="Filter by seniority"
              getLabel={seniorityLabel}
            />
          </FilterSection>
        )}
        {allEmploymentOptions.length > 0 && (
          <FilterSection label="Employment type" icon={BriefcaseBusinessIcon}>
            <MultiOptionPills
              values={activeEmploymentTypes}
              options={allEmploymentOptions}
              counts={facets.counts?.employmentTypes}
              onChange={(next) =>
                onFilter({
                  ...filter,
                  ...patchEmploymentTypes(next as Exclude<JobEmploymentType, ''>[]),
                })
              }
              ariaLabel="Filter by employment type"
              getLabel={(value) =>
                EMPLOYMENT_TYPE_LABELS[value as Exclude<JobEmploymentType, ''>] ?? value
              }
            />
          </FilterSection>
        )}
        {contractTypes.length > 0 && (
          <FilterSection label="Contract & gig subtype" icon={BriefcaseBusinessIcon}>
            <MultiOptionPills
              values={filter.contractTypes ?? []}
              options={contractTypes}
              counts={facets.counts?.contractTypes}
              onChange={(next) =>
                onFilter({
                  ...filter,
                  contractTypes: next.length > 0 ? (next as JobContractType[]) : undefined,
                })
              }
              ariaLabel="Filter by contract subtype"
              getLabel={(value) => CONTRACT_TYPE_LABELS[value as JobContractType] ?? value}
            />
          </FilterSection>
        )}
        {/* Raw ATS department strings ("AI/ML/Data", "Data-Scientist") duplicate the
            role chips, so the facet only appears to clear a department a link set. */}
        {filter.department && departmentOptions.length > 0 && (
          <FilterSection label="Department" icon={BoxesIcon}>
            <SingleFacetList
              value={filter.department}
              options={departmentOptions}
              counts={departmentCounts}
              onChange={(department) => onFilter({ ...filter, department })}
              ariaLabel="Filter by department"
              getLabel={departmentLabel}
            />
          </FilterSection>
        )}
        <FilterGroup title="Pay & perks" />
        <FilterSection label="Salary range" icon={CircleDollarSignIcon}>
          <div className="mb-1.5 grid grid-cols-2 gap-1 rounded-lg bg-panel2 p-0.5">
            {(
              [
                { value: 'year', label: 'Yearly' },
                { value: 'hour', label: 'Hourly ($/hr)' },
              ] as const
            ).map((opt) => {
              const active = (filter.payPeriod ?? 'year') === opt.value;
              return (
                <button
                  tabIndex={0}
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    onFilter({
                      ...filter,
                      payPeriod: opt.value === 'hour' ? 'hour' : undefined,
                      salaryMin: null,
                      salaryMax: null,
                    })
                  }
                  className={`h-7 rounded-md text-[length:var(--fs-xs)] font-medium transition-colors ${
                    active ? 'bg-panel text-ink shadow-xs' : 'text-ink3 hover:text-ink'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
          <div className="grid grid-cols-[1fr_1fr_86px] gap-1.5">
            <input
              type="number"
              min="0"
              inputMode="numeric"
              value={filter.salaryMin ?? ''}
              onChange={(event) =>
                onFilter({
                  ...filter,
                  salaryMin: salaryBound(event.target.value, filter.salaryMin),
                })
              }
              placeholder="Min"
              aria-label="Minimum salary"
              className={SELECT_CLASS}
            />
            <input
              type="number"
              min="0"
              inputMode="numeric"
              value={filter.salaryMax ?? ''}
              onChange={(event) =>
                onFilter({
                  ...filter,
                  salaryMax: salaryBound(event.target.value, filter.salaryMax),
                })
              }
              placeholder="Max"
              aria-label="Maximum salary"
              className={SELECT_CLASS}
            />
            <select
              value={filter.salaryCurrency}
              onChange={(event) => onFilter({ ...filter, salaryCurrency: event.target.value })}
              aria-label="Salary currency"
              className={SELECT_CLASS}
            >
              <option value="">Any</option>
              {salaryCurrencies.map((currency) => (
                <option key={currency} value={currency}>
                  {currency}
                </option>
              ))}
            </select>
          </div>
        </FilterSection>
        <FilterSection label="Sponsorship" icon={StampIcon}>
          <select
            value={effectiveSponsorship(filter, eligibility)}
            onChange={(event) =>
              onFilter({
                ...filter,
                sponsorship: chosenSponsorship(
                  event.target.value as JobSponsorship,
                  filter,
                  eligibility,
                ),
              })
            }
            aria-label="Filter by sponsorship"
            className={SELECT_CLASS}
          >
            <option value="">Any sponsorship status</option>
            <option value="true">Sponsorship available</option>
            <option value="not_false">Hide won't-sponsor</option>
            <option value="false">No sponsorship</option>
          </select>
        </FilterSection>
        {benefits.length > 0 && (
          <FilterSection label="Benefits" icon={HeartPulseIcon}>
            <MultiOptionPills
              values={filter.benefits}
              options={benefits}
              counts={facets.counts?.benefits}
              onChange={(nextBenefits) => onFilter({ ...filter, benefits: nextBenefits })}
              ariaLabel="Filter by benefits"
            />
          </FilterSection>
        )}
        <FilterGroup title="Company" />
        <FilterSection label="Company" icon={Building2Icon}>
          <input
            type="text"
            value={filter.company}
            onChange={(event) => onFilter({ ...filter, company: event.target.value })}
            placeholder="Company name or slug"
            aria-label="Filter by company"
            className={SELECT_CLASS}
          />
        </FilterSection>
        <FilterSection label="Exclude companies" icon={BanIcon}>
          <DelimitedFilterInput
            values={filter.excludedCompanies}
            onChange={(excludedCompanies) => onFilter({ ...filter, excludedCompanies })}
            placeholder="Company A, Company B"
            ariaLabel="Exclude companies"
          />
        </FilterSection>
        {industries.length > 0 && (
          <FilterSection label="Industry" icon={FactoryIcon}>
            <SingleFacetList
              value={filter.industry}
              options={industries}
              counts={facets.counts?.industries}
              onChange={(industry) => onFilter({ ...filter, industry })}
              ariaLabel="Filter by industry"
            />
          </FilterSection>
        )}
        {companySizes.length > 0 && (
          <FilterSection label="Company size" icon={UsersIcon}>
            <SingleFacetList
              value={filter.companySize}
              options={companySizes}
              counts={facets.counts?.companySizes}
              onChange={(companySize) => onFilter({ ...filter, companySize })}
              ariaLabel="Filter by company size"
              getLabel={formatCompanySize}
            />
          </FilterSection>
        )}
        <FilterGroup title="Skills" />
        <FilterSection label="Required skills" icon={Code2Icon}>
          <DelimitedFilterInput
            values={filter.skills}
            onChange={(skills) => onFilter({ ...filter, skills })}
            placeholder="Go, React, SQL"
            ariaLabel="Filter by skills"
          />
        </FilterSection>
        <FilterSection label="Exclude skills" icon={CircleSlashIcon}>
          <DelimitedFilterInput
            values={filter.excludedSkills}
            onChange={(excludedSkills) => onFilter({ ...filter, excludedSkills })}
            placeholder="PHP, COBOL"
            ariaLabel="Exclude skills"
          />
        </FilterSection>
        <FilterGroup title="Source & trust" />
        {sources.length > 0 && (
          <FilterSection label="Source" icon={RssIcon}>
            <SingleFacetList
              value={filter.source}
              options={sources}
              counts={facets.counts?.sources}
              onChange={(source) => onFilter({ ...filter, source })}
              ariaLabel="Filter by source"
              getLabel={sourceLabel}
            />
          </FilterSection>
        )}
        {applicationChannels.length > 0 && (
          <FilterSection label="Application route" icon={RouteIcon}>
            <SingleFacetList
              value={filter.applicationChannel}
              options={applicationChannels}
              counts={facets.counts?.applicationChannels}
              onChange={(applicationChannel) => onFilter({ ...filter, applicationChannel })}
              ariaLabel="Filter by application route"
              getLabel={(applicationChannel) =>
                applicationChannel
                  ? APPLICATION_CHANNEL_LABELS[applicationChannel]
                  : 'All application routes'
              }
            />
          </FilterSection>
        )}
        <FilterSection label="Ghost risk" icon={GhostIcon}>
          <OptionPills
            value={filter.ghostRisk}
            options={GHOST_OPTIONS}
            onChange={(ghostRisk) => onFilter({ ...filter, ghostRisk })}
            ariaLabel="Filter by ghost risk"
          />
        </FilterSection>
        {showMatchFloor && (
          <FilterSection label="Résumé fit" icon={SparklesIcon}>
            <OptionPills
              value={filter.matchFloor}
              options={MATCH_FLOOR_OPTIONS}
              onChange={(matchFloor) => onFilter({ ...filter, matchFloor })}
              ariaLabel="Filter by minimum resume match"
            />
          </FilterSection>
        )}

        {guestSave && (
          <p className="py-3.5 text-[length:var(--fs-xs)] leading-5 text-ink3">
            Guest saves stay in this browser and appear in your Pipeline.
          </p>
        )}
      </div>
      <div className="sticky bottom-0 border-t border-edge bg-panel/95 p-3 backdrop-blur">
        <button
          tabIndex={0}
          type="button"
          onClick={onClose}
          className="jobs-primary-btn flex h-10 w-full items-center justify-center rounded-lg px-4 text-[length:var(--fs-xs)] font-semibold"
        >
          Show {total.toLocaleString()} job{total === 1 ? '' : 's'}
        </button>
      </div>
    </div>
  );
}
