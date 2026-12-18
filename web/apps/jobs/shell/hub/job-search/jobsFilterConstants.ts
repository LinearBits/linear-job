import type { BoardEligibility } from '@jobs/lib/types/boardRankingTypes';
import type { RoleCategory } from '@jobs/shell/jobs/data/roleTaxonomy';
import { eligibleOnlyActive } from './boardEligibilityState';

export type JobSort =
  | 'relevance'
  | 'fresh'
  | 'posted'
  | 'salary'
  | 'match'
  | 'ghost'
  | 'company'
  | 'distance';
export type JobFreshness = 'any' | '1' | '3' | '7' | '30';
export type JobPostingAge = 'any' | 'hour' | '1' | '3' | '7' | '14' | '30';
export type JobGhostRisk = 'any' | 'fresh' | 'aging' | 'stale';
export type JobMatchFloor = 'any' | '40' | '60' | '80';
export type JobWorkMode = '' | 'remote' | 'hybrid' | 'on_site';
export type JobEmploymentType =
  | ''
  | 'full_time'
  | 'part_time'
  | 'contract'
  | 'temporary'
  | 'internship';
export type JobContractType =
  | 'w2'
  | 'c2c'
  | '1099'
  | 'contract_to_hire'
  | 'freelance'
  | 'fractional';
export type JobPayPeriod = 'year' | 'hour';
export type JobPayUnit = '' | 'hour' | 'day' | 'week' | 'month' | 'year';
export type JobApplicationChannel = '' | 'internal' | 'email' | 'external';
/** '' follows the applicant vault's default; 'any' turns that default off. */
export type JobSponsorship = '' | 'true' | 'false' | 'not_false' | 'any';

export interface JobsFilterState {
  query: string;
  /** Server-side tech role filter (`role=`); empty means every tech role. */
  roles: RoleCategory[];
  company: string;
  country: string;
  remoteOnly: boolean;
  source: string;
  location: string;
  department: string;
  workMode: JobWorkMode;
  employmentType: JobEmploymentType;
  /** Present when 2+ employment types are selected simultaneously. */
  employmentTypes?: Exclude<JobEmploymentType, ''>[] | undefined;
  /** Contract/gig subtypes: W2, C2C, 1099, Contract-to-Hire, Freelance, Fractional. */
  contractTypes?: JobContractType[] | undefined;
  /** Pay filter unit toggle: annual salary ('year') vs hourly rate ('hour'). */
  payPeriod?: JobPayPeriod | undefined;
  /** Filter strictly to postings stating pay in a given unit (e.g. 'hour'). */
  payUnit?: JobPayUnit | undefined;
  seniority: string;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string;
  sponsorship: JobSponsorship;
  /**
   * "Only roles I'm eligible for": unset follows the applicant vault (on when
   * it states a sponsorship need or no clearance); false turns it off.
   */
  eligibleOnly?: boolean | undefined;
  /** Hide roles that need a security clearance; unset follows the vault, false turns it off. */
  excludeClearance?: boolean | undefined;
  /** 'disclosed' keeps only roles that post pay. */
  payTransparency?: '' | 'disclosed' | undefined;
  benefits: string[];
  industry: string;
  companySize: string;
  applicationChannel: JobApplicationChannel;
  postedWithinDays: JobPostingAge;
  skills: string[];
  excludedCompanies: string[];
  excludedSkills: string[];
  freshness: JobFreshness;
  ghostRisk: JobGhostRisk;
  matchFloor: JobMatchFloor;
  sort: JobSort;
  /** Browser GPS origin for radius search (Phase 2). Null = text location only. */
  nearLat: number | null;
  nearLng: number | null;
  radiusMi: number;
  /** Include remote jobs matching the selected location/country (default true unless non-remote mode). */
  includeRemote?: boolean | undefined;
}

export const EMPTY_JOBS_FILTER: JobsFilterState = {
  query: '',
  roles: [],
  company: '',
  country: '',
  remoteOnly: false,
  source: '',
  location: '',
  department: '',
  workMode: '',
  employmentType: '',
  seniority: '',
  salaryMin: null,
  salaryMax: null,
  salaryCurrency: '',
  sponsorship: '',
  benefits: [],
  industry: '',
  companySize: '',
  applicationChannel: '',
  postedWithinDays: 'any',
  skills: [],
  excludedCompanies: [],
  excludedSkills: [],
  freshness: 'any',
  ghostRisk: 'any',
  matchFloor: 'any',
  sort: 'fresh',
  nearLat: null,
  nearLng: null,
  radiusMi: 50,
};

export const RADIUS_MI_OPTIONS: number[] = [25, 50, 100];

export const FRESHNESS_OPTIONS: { value: JobFreshness; label: string }[] = [
  { value: 'any', label: 'Any age' },
  { value: '1', label: 'Today' },
  { value: '3', label: '3 days' },
  { value: '7', label: 'This week' },
  { value: '30', label: 'This month' },
];

export const POSTED_WITHIN_OPTIONS: { value: JobPostingAge; label: string }[] = [
  { value: 'any', label: 'Any date' },
  { value: 'hour', label: 'Past hour (<1h)' },
  { value: '1', label: 'Past 24 hours' },
  { value: '3', label: 'Past 3 days' },
  { value: '7', label: 'Past week' },
  { value: '14', label: 'Past 2 weeks' },
  { value: '30', label: 'Past month' },
];

export const WORK_MODE_OPTIONS: { value: JobWorkMode; label: string }[] = [
  { value: '', label: 'Any mode' },
  { value: 'remote', label: 'Remote' },
  { value: 'hybrid', label: 'Hybrid' },
  { value: 'on_site', label: 'On-site' },
];

export const EMPLOYMENT_TYPE_LABELS: Record<Exclude<JobEmploymentType, ''>, string> = {
  full_time: 'Full-time',
  part_time: 'Part-time',
  contract: 'Contract',
  temporary: 'Temporary',
  internship: 'Internship',
};

export const ALL_EMPLOYMENT_TYPES: readonly Exclude<JobEmploymentType, ''>[] = [
  'full_time',
  'part_time',
  'contract',
  'temporary',
  'internship',
];

export const CONTRACT_TYPE_LABELS: Record<JobContractType, string> = {
  w2: 'W2 Contract',
  c2c: 'C2C',
  '1099': '1099',
  contract_to_hire: 'Contract-to-Hire',
  freelance: 'Freelance',
  fractional: 'Fractional',
};

export const ALL_CONTRACT_TYPES: readonly JobContractType[] = [
  'w2',
  'c2c',
  '1099',
  'contract_to_hire',
  'freelance',
  'fractional',
];

/** Effective list of selected employment types (supports both single and multi-select). */
export function selectedEmploymentTypes(
  filter: Pick<JobsFilterState, 'employmentType' | 'employmentTypes'>,
): Exclude<JobEmploymentType, ''>[] {
  if (filter.employmentTypes && filter.employmentTypes.length > 0) {
    return filter.employmentTypes;
  }
  return filter.employmentType ? [filter.employmentType] : [];
}

/** Updates employment type selection while keeping single-select URL/state canonical. */
export function patchEmploymentTypes(
  next: Exclude<JobEmploymentType, ''>[],
): Pick<JobsFilterState, 'employmentType' | 'employmentTypes'> {
  const unique = Array.from(new Set(next));
  if (unique.length === 0) return { employmentType: '', employmentTypes: undefined };
  if (unique.length === 1) return { employmentType: unique[0]!, employmentTypes: undefined };
  return { employmentType: '', employmentTypes: unique };
}

export interface QuickSearchPreset {
  id: string;
  label: string;
  hint: string;
  patch: Partial<JobsFilterState>;
}

export const QUICK_SEARCH_PRESETS: readonly QuickSearchPreset[] = [
  {
    id: 'fresh-24h',
    label: 'Last 24 hours',
    hint: 'Newest roles posted in the last 24 hours',
    patch: { postedWithinDays: '1', sort: 'fresh' },
  },
  {
    id: 'contract-hourly',
    label: 'Hourly contracts',
    hint: 'Contract and temporary roles with hourly pay',
    patch: {
      employmentType: '',
      employmentTypes: ['contract', 'temporary'],
      payUnit: 'hour',
      payPeriod: 'hour',
      salaryMin: null,
      salaryMax: null,
      sort: 'fresh',
    },
  },
  {
    id: 'part-time-gig',
    label: 'Part-time',
    hint: 'Find roles with part-time hours',
    patch: {
      employmentType: 'part_time',
      employmentTypes: undefined,
      contractTypes: [],
      sort: 'fresh',
    },
  },
  {
    id: 'full-time-remote',
    label: 'Remote full-time',
    hint: 'Remote full-time roles',
    patch: {
      employmentType: 'full_time',
      employmentTypes: undefined,
      workMode: 'remote',
      remoteOnly: false,
      sort: 'fresh',
    },
  },
  {
    id: 'direct-email',
    label: 'Apply by email',
    hint: 'Find roles that accept email applications',
    patch: { applicationChannel: 'email', sort: 'fresh' },
  },
];

export const APPLICATION_CHANNEL_LABELS: Record<Exclude<JobApplicationChannel, ''>, string> = {
  internal: 'Apply in Jobs',
  email: 'Apply by email',
  external: 'External ATS',
};

export function formatCompanySize(value: string): string {
  const range = value.match(/^(\d+)-(\d+)$/);
  if (range) {
    return `${Number(range[1]).toLocaleString()}–${Number(range[2]).toLocaleString()} employees`;
  }
  const minimum = value.match(/^(\d+)\+$/);
  return minimum ? `${Number(minimum[1]).toLocaleString()}+ employees` : value;
}

/**
 * Ghost risk buckets over the credibility score (staleness plus risk-flag and
 * member-report weights). The values keep their old names for saved searches.
 */
export const GHOST_OPTIONS: { value: JobGhostRisk; label: string }[] = [
  { value: 'any', label: 'Any risk' },
  { value: 'fresh', label: 'Low · <30' },
  { value: 'aging', label: 'Some · 30–59' },
  { value: 'stale', label: 'High · 60+' },
];

export const MATCH_FLOOR_OPTIONS: { value: JobMatchFloor; label: string }[] = [
  { value: 'any', label: 'Any' },
  { value: '40', label: '40%+' },
  { value: '60', label: '60%+' },
  { value: '80', label: '80%+' },
];

export const FRESHNESS_LABELS: Record<JobFreshness, string> = {
  any: 'Any age',
  '1': 'Changed today',
  '3': 'Changed ≤3 days',
  '7': 'Changed this week',
  '30': 'Changed this month',
};

export const GHOST_LABELS: Record<JobGhostRisk, string> = {
  any: 'Any ghost risk',
  fresh: 'Low ghost',
  aging: 'Some ghost',
  stale: 'High ghost',
};

/** The server stores pay as int32 and rejects anything else. */
const SALARY_LIMIT = 2_147_483_647;

/** A whole, non-negative pay bound the API accepts, or null. */
export function normalizeSalaryBound(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value) || value < 0) return null;
  return Math.min(Math.floor(value), SALARY_LIMIT);
}

/** Active filters, the vault's "eligible roles only" (when on) included. */
export function countActiveFilters(
  filter: JobsFilterState,
  eligibility?: BoardEligibility | null,
): number {
  return (
    (eligibleOnlyActive(filter, eligibility) ? 1 : 0) +
    (filter.query ? 1 : 0) +
    (filter.roles.length ? 1 : 0) +
    (filter.company ? 1 : 0) +
    (filter.country ? 1 : 0) +
    (filter.remoteOnly ? 1 : 0) +
    (filter.source ? 1 : 0) +
    (filter.location || (filter.nearLat != null && filter.nearLng != null) ? 1 : 0) +
    (filter.department ? 1 : 0) +
    (filter.workMode ? 1 : 0) +
    (selectedEmploymentTypes(filter).length > 0 ? 1 : 0) +
    ((filter.contractTypes?.length ?? 0) > 0 ? 1 : 0) +
    (filter.payUnit ? 1 : 0) +
    (filter.seniority ? 1 : 0) +
    (filter.salaryMin != null || filter.salaryMax != null || filter.salaryCurrency ? 1 : 0) +
    (filter.sponsorship && filter.sponsorship !== 'any' ? 1 : 0) +
    (filter.excludeClearance ? 1 : 0) +
    (filter.payTransparency ? 1 : 0) +
    (filter.benefits.length ? 1 : 0) +
    (filter.industry ? 1 : 0) +
    (filter.companySize ? 1 : 0) +
    (filter.applicationChannel ? 1 : 0) +
    (filter.postedWithinDays !== 'any' ? 1 : 0) +
    (filter.skills.length ? 1 : 0) +
    (filter.excludedCompanies.length ? 1 : 0) +
    (filter.excludedSkills.length ? 1 : 0) +
    (filter.freshness !== 'any' ? 1 : 0) +
    (filter.ghostRisk !== 'any' ? 1 : 0) +
    (filter.matchFloor !== 'any' ? 1 : 0)
  );
}
