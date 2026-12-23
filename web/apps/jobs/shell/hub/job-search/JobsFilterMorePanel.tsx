import type { ReactNode } from 'react';
import { Building2Icon, SlidersHorizontalIcon } from 'lucide-react';
import { seniorityLabel } from '@jobs/shell/jobs/data/jobLabels';
import type { JobsPage } from '@jobs/shell/jobs/data/jobsApi';
import type { BoardEligibility } from '@jobs/lib/types/jobTypes';
import { resolveFacetCount } from './facetCounts';
import { DropdownHeader, DropdownList, DropdownOption } from './FilterDropdown';
import { MenuItem } from '../shared/JobsCondense';
import {
  EMPLOYMENT_TYPE_LABELS,
  FRESHNESS_OPTIONS,
  GHOST_OPTIONS,
  MATCH_FLOOR_OPTIONS,
  type JobEmploymentType,
  type JobSponsorship,
  type JobsFilterState,
} from './jobsFilterConstants';
import { AccountMutesSection } from './AccountMutesSection';
import { BoardEligibilityFilters } from './BoardEligibilityFilters';
import { chosenSponsorship, effectiveSponsorship } from './boardEligibilityState';

type Facets = NonNullable<JobsPage['facets']>;

export function PanelSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col border-t border-edge/70 first:border-t-0">
      <span className="px-3.5 pt-2.5 text-[length:var(--fs-xs)] font-medium text-ink3">
        {title}
      </span>
      {children}
    </div>
  );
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

export function JobsFilterMorePanel({
  filter,
  facets,
  seniorities,
  employmentTypes,
  activeEmploymentTypes,
  eligibility,
  showMatchFloor,
  moreCount,
  activeCount,
  hiddenCompanies,
  onToggleEmploymentType,
  onMutesChanged,
  onUnhideCompany,
  onUnhideAllCompanies,
  onOpenAllFilters,
  set,
  close,
}: {
  filter: JobsFilterState;
  facets: Facets;
  seniorities: readonly string[];
  employmentTypes: readonly Exclude<JobEmploymentType, ''>[];
  activeEmploymentTypes: readonly Exclude<JobEmploymentType, ''>[];
  eligibility: BoardEligibility | null | undefined;
  showMatchFloor: boolean;
  moreCount: number;
  activeCount: number;
  hiddenCompanies: readonly string[];
  onToggleEmploymentType: (type: Exclude<JobEmploymentType, ''>) => void;
  onMutesChanged: (() => void) | undefined;
  onUnhideCompany: ((name: string) => void) | undefined;
  onUnhideAllCompanies: (() => void) | undefined;
  onOpenAllFilters: () => void;
  set: (patch: Partial<JobsFilterState>) => void;
  close: () => void;
}) {
  return (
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
                onSelect={() => set({ seniority: filter.seniority === seniority ? '' : seniority })}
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
                onSelect={() => onToggleEmploymentType(type)}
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
        <DropdownList ariaLabel="Filter by freshness" className="grid grid-cols-2 gap-1">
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
                <Building2Icon className="h-3.5 w-3.5 shrink-0 text-ink3" aria-hidden />
                <span className="min-w-0 flex-1 truncate capitalize">{name}</span>
                {onUnhideCompany ? (
                  <button
                    tabIndex={0}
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
                  tabIndex={0}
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
          icon={SlidersHorizontalIcon}
          label={activeCount > 0 ? `All filters (${activeCount})` : 'All filters'}
          hint="Source, skills, company, benefits, exclusions"
          close={close}
          opensDialog
          onClick={onOpenAllFilters}
        />
      </div>
    </>
  );
}
