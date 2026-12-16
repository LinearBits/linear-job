import type { JobSearchQuery } from '@jobs/shell/jobs/data/jobsApi';
import { parseRoleCategories } from '@jobs/shell/jobs/data/roleTaxonomy';
import { SAVED_SEARCH_ROUTE_KEYS, SEARCH_FILTER_KEYS } from '@jobs/lib/routing/searchQueryKeys';
import {
  ALL_CONTRACT_TYPES,
  EMPTY_JOBS_FILTER,
  normalizeSalaryBound,
  patchEmploymentTypes,
  RADIUS_MI_OPTIONS,
  selectedEmploymentTypes,
  type JobContractType,
  type JobEmploymentType,
  type JobsFilterState,
} from './jobsFilterConstants';

export { SAVED_SEARCH_ROUTE_KEYS };

/** The results page a URL asks for (`?page=3`), or 1. */
export function resultsPageFromSearch(search: string | URLSearchParams): number {
  const params = typeof search === 'string' ? new URLSearchParams(search) : search;
  const raw = params.get('page');
  if (!raw || !/^\d{1,6}$/.test(raw)) return 1;
  return Math.max(1, Number(raw));
}

/** The URL params with `page` set (dropped for page 1). */
export function withResultsPage(previous: URLSearchParams, page: number): URLSearchParams {
  const next = new URLSearchParams(previous);
  if (page > 1) next.set('page', String(Math.floor(page)));
  else next.delete('page');
  return next;
}

const KM_PER_MILE = 1.60934;

function radiusInMiles(radiusKm: number): number {
  return (
    RADIUS_MI_OPTIONS.find((miles) => radiusKm === Math.round(miles * KM_PER_MILE)) ??
    radiusKm / KM_PER_MILE
  );
}

export function savedFilterToBoardFilter(filter: JobSearchQuery): Partial<JobsFilterState> {
  // Stored searches predate today's option lists; drop values the board
  // cannot show instead of rendering a chip that vanishes on reload.
  const postedWithinDays =
    filter.postedWithinHours === 1
      ? 'hour'
      : parseEnum(
          filter.postedWithinDays == null ? null : String(filter.postedWithinDays),
          POSTED_WITHIN,
        );
  const freshness = parseEnum(
    filter.changedWithinDays == null ? null : String(filter.changedWithinDays),
    CHANGED_WITHIN,
  );
  const matchFloor = parseEnum(
    filter.matchFloor == null ? null : String(filter.matchFloor),
    MATCH_FLOORS,
  );
  const sort = parseEnum(filter.sort ?? null, SORTS);
  const salaryMin = normalizeSalaryBound(filter.salaryMin);
  const salaryMax = normalizeSalaryBound(filter.salaryMax);
  const savedEmps = [
    ...(filter.employmentType ? filter.employmentType.split(',') : []),
    ...(filter.employmentTypes ?? []),
  ]
    .map((v) => v.trim())
    .filter((v): v is Exclude<JobEmploymentType, ''> =>
      (EMPLOYMENT_TYPES as readonly string[]).includes(v),
    );
  const empPatch = savedEmps.length > 0 ? patchEmploymentTypes(savedEmps) : {};
  const savedContractTypes = (filter.contractTypes ?? []).filter((v): v is JobContractType =>
    (ALL_CONTRACT_TYPES as readonly string[]).includes(v),
  );
  const payPeriod = parseEnum(filter.payPeriod ?? null, PAY_PERIODS);
  const payUnit = parseEnum(filter.payUnit ?? null, PAY_UNITS);
  return {
    ...(filter.q ? { query: filter.q } : {}),
    ...(filter.roles?.length ? { roles: parseRoleCategories(filter.roles.join(',')) } : {}),
    ...(filter.company ? { company: filter.company } : {}),
    ...(filter.country ? { country: filter.country } : {}),
    ...(filter.remote ? { remoteOnly: filter.remote === 'true' } : {}),
    ...(filter.source ? { source: filter.source } : {}),
    ...(filter.location ? { location: filter.location } : {}),
    ...(filter.department ? { department: filter.department } : {}),
    ...(filter.workMode ? { workMode: filter.workMode } : {}),
    ...empPatch,
    ...(savedContractTypes.length > 0 ? { contractTypes: savedContractTypes } : {}),
    ...(payPeriod ? { payPeriod } : {}),
    ...(payUnit ? { payUnit } : {}),
    ...(filter.seniority ? { seniority: filter.seniority } : {}),
    ...(salaryMin != null ? { salaryMin } : {}),
    ...(salaryMax != null ? { salaryMax } : {}),
    ...(filter.salaryCurrency ? { salaryCurrency: filter.salaryCurrency } : {}),
    ...(filter.sponsorship ? { sponsorship: filter.sponsorship } : {}),
    ...(filter.eligibleOnly !== undefined ? { eligibleOnly: filter.eligibleOnly } : {}),
    ...(filter.excludeClearance !== undefined ? { excludeClearance: filter.excludeClearance } : {}),
    ...(filter.payTransparency ? { payTransparency: filter.payTransparency } : {}),
    ...(filter.benefits?.length ? { benefits: [...filter.benefits] } : {}),
    ...(filter.industry ? { industry: filter.industry } : {}),
    ...(filter.companySize ? { companySize: filter.companySize } : {}),
    ...(filter.applicationChannel ? { applicationChannel: filter.applicationChannel } : {}),
    ...(postedWithinDays ? { postedWithinDays } : {}),
    ...(filter.skills?.length ? { skills: [...filter.skills] } : {}),
    ...(filter.excludedCompanies?.length
      ? { excludedCompanies: [...filter.excludedCompanies] }
      : {}),
    ...(filter.excludedSkills?.length ? { excludedSkills: [...filter.excludedSkills] } : {}),
    ...(freshness ? { freshness } : {}),
    ...(filter.ghostRisk ? { ghostRisk: filter.ghostRisk } : {}),
    ...(matchFloor ? { matchFloor } : {}),
    ...(sort ? { sort } : {}),
    ...(filter.lat !== undefined ? { nearLat: filter.lat } : {}),
    ...(filter.lng !== undefined ? { nearLng: filter.lng } : {}),
    ...(filter.radiusKm ? { radiusMi: radiusInMiles(filter.radiusKm) } : {}),
    ...(filter.includeRemote === false ? { includeRemote: false } : {}),
  };
}

export function jobsFilterToSearchParams(
  previous: URLSearchParams,
  filter: JobsFilterState,
): URLSearchParams {
  const next = new URLSearchParams(previous);
  for (const key of SEARCH_FILTER_KEYS) next.delete(key);
  if (filter.query) next.set('q', filter.query);
  if (filter.roles.length) next.set('role', filter.roles.join(','));
  if (filter.company) next.set('company', filter.company);
  if (filter.country) next.set('country', filter.country);
  if (filter.remoteOnly) next.set('remote', 'true');
  if (filter.source) next.set('source', filter.source);
  if (filter.location) next.set('location', filter.location);
  if (filter.department) next.set('department', filter.department);
  if (filter.workMode) next.set('workMode', filter.workMode);
  // A seeker who picks "Any mode" over a saved default keeps it on reload.
  else if (previous.has('workMode')) next.set('workMode', 'any');
  const selectedEmps = selectedEmploymentTypes(filter);
  if (selectedEmps.length > 0) next.set('employmentType', selectedEmps.join(','));
  if (filter.contractTypes?.length) next.set('contractTypes', filter.contractTypes.join(','));
  if (filter.payPeriod === 'hour') next.set('payPeriod', 'hour');
  if (filter.payUnit) next.set('payUnit', filter.payUnit);
  if (filter.seniority) next.set('seniority', filter.seniority);
  if (filter.salaryMin != null) next.set('salaryMin', String(filter.salaryMin));
  if (filter.salaryMax != null) next.set('salaryMax', String(filter.salaryMax));
  if (filter.salaryCurrency) next.set('salaryCurrency', filter.salaryCurrency);
  if (filter.sponsorship) next.set('sponsorship', filter.sponsorship);
  // Explicit values only: unset follows the applicant vault.
  if (filter.eligibleOnly !== undefined) next.set('eligibleOnly', String(filter.eligibleOnly));
  if (filter.excludeClearance !== undefined) {
    next.set('excludeClearance', String(filter.excludeClearance));
  }
  if (filter.payTransparency) next.set('payTransparency', filter.payTransparency);
  if (filter.benefits.length) next.set('benefits', filter.benefits.join(','));
  if (filter.industry) next.set('industry', filter.industry);
  if (filter.companySize) next.set('companySize', filter.companySize);
  if (filter.applicationChannel) next.set('applicationChannel', filter.applicationChannel);
  if (filter.postedWithinDays !== 'any') next.set('postedWithinDays', filter.postedWithinDays);
  if (filter.skills.length) next.set('skills', filter.skills.join(','));
  if (filter.excludedCompanies.length) {
    next.set('excludeCompanies', filter.excludedCompanies.join(','));
  }
  if (filter.excludedSkills.length) next.set('excludeSkills', filter.excludedSkills.join(','));
  if (filter.freshness !== 'any') next.set('changedWithinDays', filter.freshness);
  if (filter.ghostRisk !== 'any') next.set('ghostRisk', filter.ghostRisk);
  if (filter.matchFloor !== 'any') next.set('matchFloor', filter.matchFloor);
  // "Freshest" is the empty default, but once the URL carried a sort an
  // explicit return to it must survive a reload over a saved default sort.
  // Leaving the automatic "relevance" of a cleared name search is not one.
  const previousSort = previous.get('sort');
  if (
    filter.sort !== 'fresh' ||
    filter.query.trim() ||
    (previousSort != null && previousSort !== 'relevance')
  ) {
    next.set('sort', filter.sort);
  }
  if (filter.nearLat !== null && filter.nearLng !== null) {
    next.set('lat', String(filter.nearLat));
    next.set('lng', String(filter.nearLng));
    next.set('radiusKm', String(Math.round(filter.radiusMi * KM_PER_MILE)));
  }
  if (
    filter.includeRemote === false &&
    (filter.location || (filter.nearLat !== null && filter.nearLng !== null))
  ) {
    next.set('includeRemote', 'false');
  }
  return next;
}

/**
 * Radius-search origin from URL params. Both coordinates must be present and
 * in range, otherwise the search falls back to the free-text location alone.
 */
function parseOrigin(
  rawLat: string | null,
  rawLng: string | null,
): { lat: number; lng: number } | null {
  if (rawLat == null || rawLng == null) return null;
  const lat = Number(rawLat);
  const lng = Number(rawLng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

function parseList(value: string | null): string[] | undefined {
  if (!value) return undefined;
  const values = Array.from(
    new Set(
      value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  );
  return values.length > 0 ? values : undefined;
}

function parseNumber(value: string | null): number | undefined {
  if (value == null || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function parseSalary(value: string | null): number | undefined {
  return normalizeSalaryBound(parseNumber(value)) ?? undefined;
}

function parseEnum<T extends string>(value: string | null, allowed: readonly T[]): T | undefined {
  return value != null && (allowed as readonly string[]).includes(value) ? (value as T) : undefined;
}

const WORK_MODES = ['remote', 'hybrid', 'on_site'] as const;
const EMPLOYMENT_TYPES = ['full_time', 'part_time', 'contract', 'temporary', 'internship'] as const;
const PAY_PERIODS = ['year', 'hour'] as const;
const PAY_UNITS = ['hour', 'day', 'week', 'month', 'year'] as const;
const CHANNELS = ['internal', 'email', 'external'] as const;
const POSTED_WITHIN = ['hour', '1', '3', '7', '14', '30'] as const;
const CHANGED_WITHIN = ['1', '3', '7', '30'] as const;
const GHOST_RISKS = ['fresh', 'aging', 'stale'] as const;
const MATCH_FLOORS = ['40', '60', '80'] as const;
const SORTS = [
  'relevance',
  'fresh',
  'posted',
  'salary',
  'match',
  'ghost',
  'company',
  'distance',
] as const;
const SPONSORSHIPS = ['true', 'false', 'not_false', 'any'] as const;
const PAY_TRANSPARENCIES = ['disclosed'] as const;

function parseFlag(value: string | null): boolean | undefined {
  return value === 'true' ? true : value === 'false' ? false : undefined;
}

/** The search filter a URL describes, layered over `initialFilter` (e.g. a saved search). */
export function resolveInitialJobsFilter(
  search: string,
  initialFilter: Partial<JobsFilterState> = {},
): JobsFilterState {
  const params = new URLSearchParams(search);
  const origin = parseOrigin(params.get('lat'), params.get('lng'));
  const radiusKm = parseNumber(params.get('radiusKm'));
  const radiusMi = radiusKm != null && radiusKm > 0 ? radiusInMiles(radiusKm) : undefined;
  const text = (key: string) => (params.has(key) ? (params.get(key) ?? '') : undefined);
  const resolved: JobsFilterState = { ...EMPTY_JOBS_FILTER, ...initialFilter };
  const assign = <K extends keyof JobsFilterState>(
    key: K,
    value: JobsFilterState[K] | undefined,
  ) => {
    if (value !== undefined) resolved[key] = value;
  };
  assign('query', text('q'));
  if (params.has('role')) resolved.roles = parseRoleCategories(params.get('role'));
  assign('location', text('location'));
  if (params.has('remote')) resolved.remoteOnly = params.get('remote') === 'true';
  assign('source', text('source'));
  assign('company', text('company'));
  assign('country', text('country'));
  assign('department', text('department'));
  // "any" is the seeker's explicit Any mode over a saved default (see above).
  const workMode = params.get('workMode');
  assign('workMode', workMode === 'any' ? '' : parseEnum(workMode, WORK_MODES));
  const rawEmps = parseList(params.get('employmentType'));
  if (rawEmps) {
    const validEmps = rawEmps.filter((v): v is Exclude<JobEmploymentType, ''> =>
      (EMPLOYMENT_TYPES as readonly string[]).includes(v),
    );
    if (validEmps.length > 0) {
      const patched = patchEmploymentTypes(validEmps);
      resolved.employmentType = patched.employmentType;
      if (patched.employmentTypes) resolved.employmentTypes = patched.employmentTypes;
      else delete resolved.employmentTypes;
    }
  }
  const rawContracts = parseList(params.get('contractTypes') ?? params.get('contractType'));
  if (rawContracts) {
    const validContracts = rawContracts.filter((v): v is JobContractType =>
      (ALL_CONTRACT_TYPES as readonly string[]).includes(v),
    );
    if (validContracts.length > 0) resolved.contractTypes = validContracts;
  }
  assign('payPeriod', parseEnum(params.get('payPeriod'), PAY_PERIODS));
  assign('payUnit', parseEnum(params.get('payUnit'), PAY_UNITS));
  assign('seniority', text('seniority'));
  assign('salaryMin', parseSalary(params.get('salaryMin')));
  assign('salaryMax', parseSalary(params.get('salaryMax')));
  assign('salaryCurrency', text('salaryCurrency'));
  assign('sponsorship', parseEnum(params.get('sponsorship'), SPONSORSHIPS));
  assign('eligibleOnly', parseFlag(params.get('eligibleOnly')));
  assign('excludeClearance', parseFlag(params.get('excludeClearance')));
  assign('payTransparency', parseEnum(params.get('payTransparency'), PAY_TRANSPARENCIES));
  assign('benefits', parseList(params.get('benefits')));
  assign('industry', text('industry'));
  assign('companySize', text('companySize'));
  assign('applicationChannel', parseEnum(params.get('applicationChannel'), CHANNELS));
  assign('postedWithinDays', parseEnum(params.get('postedWithinDays'), POSTED_WITHIN));
  assign('skills', parseList(params.get('skills')));
  assign('excludedCompanies', parseList(params.get('excludeCompanies')));
  assign('excludedSkills', parseList(params.get('excludeSkills')));
  assign('freshness', parseEnum(params.get('changedWithinDays'), CHANGED_WITHIN));
  assign('ghostRisk', parseEnum(params.get('ghostRisk'), GHOST_RISKS));
  assign('matchFloor', parseEnum(params.get('matchFloor'), MATCH_FLOORS));
  assign('sort', parseEnum(params.get('sort'), SORTS));
  // A search link with words and no explicit order ("/jobs/search?q=Stripe")
  // ranks by relevance, the same as typing the words on the board.
  if (resolved.query.trim() && !params.has('sort') && resolved.sort === 'fresh') {
    resolved.sort = 'relevance';
  }
  if (origin) {
    resolved.nearLat = origin.lat;
    resolved.nearLng = origin.lng;
  }
  assign('radiusMi', radiusMi);
  if (params.get('includeRemote') === 'false') resolved.includeRemote = false;
  if (resolved.workMode) resolved.remoteOnly = false;
  return resolved;
}
