import { FilterXIcon, XIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { sourceLabel } from '../shared/hubUi';
import { departmentLabel, seniorityLabel } from '@jobs/shell/jobs/data/jobLabels';
import { roleLabel } from '@jobs/shell/jobs/data/roleTaxonomy';
import { formatMoney } from '@jobs/lib/format';
import {
  APPLICATION_CHANNEL_LABELS,
  CONTRACT_TYPE_LABELS,
  EMPLOYMENT_TYPE_LABELS,
  FRESHNESS_LABELS,
  GHOST_LABELS,
  POSTED_WITHIN_OPTIONS,
  WORK_MODE_OPTIONS,
  formatCompanySize,
  patchEmploymentTypes,
  selectedEmploymentTypes,
  type JobSponsorship,
  type JobsFilterState,
} from './jobsFilterConstants';
import type { BoardEligibility } from '@jobs/lib/types/boardRankingTypes';
import { eligibleOnlyActive } from './boardEligibilityState';

const SPONSORSHIP_CHIP_LABELS: Record<Exclude<JobSponsorship, '' | 'any'>, string> = {
  true: 'Sponsorship available',
  false: 'No sponsorship',
  not_false: "Hides won't-sponsor",
};

/** "Salary $120K–$200K", "Hourly $75–$110/hr", "Salary from €60K", "Salary · GBP". */
function salaryFilterLabel(
  min: number | null,
  max: number | null,
  currency: string,
  payPeriod: 'year' | 'hour' = 'year',
): string {
  if (payPeriod === 'hour') {
    const sym = currency === 'EUR' ? '€' : currency === 'GBP' ? '£' : '$';
    if (min != null && max != null) return `Rate ${sym}${min}–${sym}${max}/hr`;
    if (min != null) return `Rate ${sym}${min}+/hr`;
    if (max != null) return `Rate up to ${sym}${max}/hr`;
    return `Hourly · ${currency || 'USD'}`;
  }
  const money = (n: number) => formatMoney(n, currency || 'USD');
  if (min != null && max != null) return `Salary ${money(min)}–${money(max)}`;
  if (min != null) return `Salary from ${money(min)}`;
  if (max != null) return `Salary up to ${money(max)}`;
  return `Salary · ${currency}`;
}

export function ActiveFilterChips({
  filter,
  onFilter,
  onClearAll,
  nearMeActive = false,
  nearMeLabel = null,
  onClearNearMe,
  onReturnFocus,
  omit,
  showClearAll = true,
  className,
  eligibility,
}: {
  filter: JobsFilterState;
  /** The board's applied eligibility; its vault filter shows as a removable chip. */
  eligibility?: BoardEligibility | null | undefined;
  onFilter: (next: JobsFilterState) => void;
  onClearAll: () => void;
  nearMeActive?: boolean;
  nearMeLabel?: string | null;
  onClearNearMe?: () => void;
  onReturnFocus?: () => void;
  /** Chip keys another control already shows (e.g. a filter pill's value). */
  omit?: ReadonlySet<string>;
  showClearAll?: boolean;
  className?: string;
}) {
  const chips: { key: string; label: string; clear: () => void }[] = [];
  if (filter.query)
    chips.push({
      key: 'q',
      label: `“${filter.query}”`,
      clear: () => onFilter({ ...filter, query: '' }),
    });
  if (filter.roles.length > 0)
    chips.push({
      key: 'role',
      label: filter.roles.map(roleLabel).join(', '),
      clear: () => onFilter({ ...filter, roles: [] }),
    });
  if (filter.company)
    chips.push({
      key: 'company',
      label: `Company · ${filter.company}`,
      clear: () => onFilter({ ...filter, company: '' }),
    });
  if (filter.country)
    chips.push({
      key: 'country',
      label: filter.country,
      clear: () => onFilter({ ...filter, country: '' }),
    });
  if (filter.remoteOnly)
    chips.push({
      key: 'remote',
      label: 'Remote',
      clear: () => onFilter({ ...filter, remoteOnly: false }),
    });
  if (filter.location || (filter.nearLat != null && filter.nearLng != null))
    chips.push({
      key: 'loc',
      label:
        nearMeActive && nearMeLabel
          ? // Only claim a radius when an origin is actually being searched.
            filter.nearLat != null && filter.nearLng != null
            ? `Near ${nearMeLabel} · ${filter.radiusMi} mi`
            : `Near ${nearMeLabel}`
          : filter.location || 'Nearby',
      clear: () => {
        onClearNearMe?.();
        onFilter({
          ...filter,
          location: '',
          nearLat: null,
          nearLng: null,
          includeRemote: undefined,
          sort: filter.sort === 'distance' ? 'fresh' : filter.sort,
        });
      },
    });
  if (
    filter.includeRemote === false &&
    (filter.location || (filter.nearLat != null && filter.nearLng != null))
  )
    chips.push({
      key: 'include-remote',
      label: 'Exclude remote',
      clear: () => onFilter({ ...filter, includeRemote: undefined }),
    });
  if (filter.source)
    chips.push({
      key: 'source',
      label: sourceLabel(filter.source),
      clear: () => onFilter({ ...filter, source: '' }),
    });
  if (filter.department)
    chips.push({
      key: 'dept',
      label: departmentLabel(filter.department),
      clear: () => onFilter({ ...filter, department: '' }),
    });
  if (filter.workMode)
    chips.push({
      key: 'work-mode',
      label:
        WORK_MODE_OPTIONS.find(({ value }) => value === filter.workMode)?.label ?? filter.workMode,
      clear: () => onFilter({ ...filter, workMode: '' }),
    });
  const empTypes = selectedEmploymentTypes(filter);
  const singleType = empTypes.length + (filter.contractTypes?.length ?? 0) === 1;
  for (const emp of empTypes) {
    chips.push({
      key: singleType ? 'job-type' : `employment-type-${emp}`,
      label: EMPLOYMENT_TYPE_LABELS[emp],
      clear: () =>
        onFilter({
          ...filter,
          ...patchEmploymentTypes(empTypes.filter((value) => value !== emp)),
        }),
    });
  }
  for (const ct of filter.contractTypes ?? []) {
    chips.push({
      key: singleType ? 'job-type' : `contract-type-${ct}`,
      label: CONTRACT_TYPE_LABELS[ct],
      clear: () =>
        onFilter({
          ...filter,
          contractTypes: (filter.contractTypes ?? []).filter((value) => value !== ct),
        }),
    });
  }
  if (filter.seniority)
    chips.push({
      key: 'seniority',
      label: seniorityLabel(filter.seniority),
      clear: () => onFilter({ ...filter, seniority: '' }),
    });
  if (filter.salaryMin != null || filter.salaryMax != null || filter.salaryCurrency)
    chips.push({
      key: 'salary',
      label: salaryFilterLabel(
        filter.salaryMin,
        filter.salaryMax,
        filter.salaryCurrency,
        filter.payPeriod === 'hour' ? 'hour' : 'year',
      ),
      clear: () =>
        onFilter({
          ...filter,
          salaryMin: null,
          salaryMax: null,
          salaryCurrency: '',
          payPeriod: undefined,
        }),
    });
  if (filter.payUnit)
    chips.push({
      key: 'pay-unit',
      label: filter.payUnit === 'hour' ? 'Hourly posted' : `Pay per ${filter.payUnit}`,
      clear: () => onFilter({ ...filter, payUnit: undefined }),
    });
  if (eligibleOnlyActive(filter, eligibility))
    chips.push({
      key: 'eligible-only',
      label: 'Eligible roles only',
      clear: () => onFilter({ ...filter, eligibleOnly: false }),
    });
  if (filter.sponsorship && filter.sponsorship !== 'any')
    chips.push({
      key: 'sponsorship',
      label: SPONSORSHIP_CHIP_LABELS[filter.sponsorship],
      clear: () => onFilter({ ...filter, sponsorship: '' }),
    });
  if (filter.excludeClearance)
    chips.push({
      key: 'exclude-clearance',
      label: 'No clearance needed',
      clear: () => onFilter({ ...filter, excludeClearance: undefined }),
    });
  if (filter.payTransparency === 'disclosed')
    chips.push({
      key: 'pay-transparency',
      label: 'Pay posted',
      clear: () => onFilter({ ...filter, payTransparency: '' }),
    });
  for (const benefit of filter.benefits) {
    chips.push({
      key: `benefit-${benefit}`,
      label: benefit,
      clear: () =>
        onFilter({
          ...filter,
          benefits: filter.benefits.filter((value) => value !== benefit),
        }),
    });
  }
  if (filter.industry)
    chips.push({
      key: 'industry',
      label: filter.industry,
      clear: () => onFilter({ ...filter, industry: '' }),
    });
  if (filter.companySize)
    chips.push({
      key: 'company-size',
      label: `Company size · ${formatCompanySize(filter.companySize)}`,
      clear: () => onFilter({ ...filter, companySize: '' }),
    });
  if (filter.applicationChannel)
    chips.push({
      key: 'application-channel',
      label: APPLICATION_CHANNEL_LABELS[filter.applicationChannel],
      clear: () => onFilter({ ...filter, applicationChannel: '' }),
    });
  if (filter.postedWithinDays !== 'any')
    chips.push({
      key: 'posted',
      label:
        POSTED_WITHIN_OPTIONS.find(({ value }) => value === filter.postedWithinDays)?.label ??
        'Posted recently',
      clear: () => onFilter({ ...filter, postedWithinDays: 'any' }),
    });
  for (const skill of filter.skills) {
    chips.push({
      key: `skill-${skill}`,
      label: `Skill · ${skill}`,
      clear: () =>
        onFilter({ ...filter, skills: filter.skills.filter((value) => value !== skill) }),
    });
  }
  for (const company of filter.excludedCompanies) {
    chips.push({
      key: `excluded-company-${company}`,
      label: `Exclude · ${company}`,
      clear: () =>
        onFilter({
          ...filter,
          excludedCompanies: filter.excludedCompanies.filter((value) => value !== company),
        }),
    });
  }
  for (const skill of filter.excludedSkills) {
    chips.push({
      key: `excluded-skill-${skill}`,
      label: `Exclude skill · ${skill}`,
      clear: () =>
        onFilter({
          ...filter,
          excludedSkills: filter.excludedSkills.filter((value) => value !== skill),
        }),
    });
  }
  if (filter.freshness !== 'any')
    chips.push({
      key: 'fresh',
      label: FRESHNESS_LABELS[filter.freshness],
      clear: () => onFilter({ ...filter, freshness: 'any' }),
    });
  if (filter.ghostRisk !== 'any')
    chips.push({
      key: 'ghost',
      label: `${GHOST_LABELS[filter.ghostRisk]} risk`,
      clear: () => onFilter({ ...filter, ghostRisk: 'any' }),
    });
  if (filter.matchFloor !== 'any')
    chips.push({
      key: 'match',
      label: `Fit ${filter.matchFloor}%+`,
      clear: () => onFilter({ ...filter, matchFloor: 'any' }),
    });
  const shown = omit ? chips.filter((chip) => !omit.has(chip.key)) : chips;
  if (shown.length === 0) return null;

  return (
    <div
      role="group"
      aria-label="Applied job filters"
      className={cn('flex flex-wrap items-center gap-1.5', className)}
    >
      {shown.map((chip) => (
        <span
          key={chip.key}
          className="inline-flex h-6 max-w-full items-center gap-1 rounded-md bg-[var(--jobs-muted-fill)] pl-2 pr-0.5 text-[length:var(--fs-xs)] font-medium text-ink2"
        >
          <span className="truncate" title={chip.label}>
            {chip.label}
          </span>
          <button
            tabIndex={0}
            type="button"
            onClick={(event) => {
              const current = event.currentTarget.parentElement;
              const adjacent =
                current?.nextElementSibling?.querySelector<HTMLButtonElement>(
                  '[data-remove-job-filter]',
                ) ??
                current?.previousElementSibling?.querySelector<HTMLButtonElement>(
                  '[data-remove-job-filter]',
                );
              if (adjacent) adjacent.focus();
              else onReturnFocus?.();
              chip.clear();
            }}
            data-remove-job-filter
            aria-label={`Remove filter ${chip.label}`}
            className="grid size-5 shrink-0 place-items-center rounded text-ink3 transition-colors hover:bg-panel2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
          >
            <XIcon className="h-3 w-3" aria-hidden />
          </button>
        </span>
      ))}
      {showClearAll ? (
        <button
          tabIndex={0}
          type="button"
          onClick={() => {
            onReturnFocus?.();
            onClearAll();
          }}
          className="inline-flex h-6 items-center gap-1 rounded-md px-2 text-[length:var(--fs-xs)] font-medium text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
        >
          <FilterXIcon className="h-3 w-3" aria-hidden />
          Clear all
        </button>
      ) : null}
    </div>
  );
}
