export const SOURCE_LABELS: Record<string, string> = {
  local: 'Local preview',
  greenhouse: 'Greenhouse',
  lever: 'Lever',
  ashby: 'Ashby',
  workable: 'Workable',
  recruitee: 'Recruitee',
  smartrecruiters: 'SmartRecruiters',
  workday: 'Workday',
  rippling: 'Rippling',
  gem: 'Gem',
  breezy: 'Breezy HR',
  personio: 'Personio',
  bamboohr: 'BambooHR',
  eightfold: 'Eightfold',
  oraclehcm: 'Oracle Cloud HCM',
  amazon: 'Amazon Jobs',
  atlassian: 'Atlassian Careers',
  successfactors: 'SAP SuccessFactors',
  pinpoint: 'Pinpoint',
  teamtailor: 'Teamtailor',
  dover: 'Dover',
  jazzhr: 'JazzHR',
  jobvite: 'Jobvite',
  comeet: 'Comeet',
  icims: 'iCIMS',
  phenom: 'Phenom',
  taleo: 'Oracle Taleo',
  career_jsonld: 'Company Careers (JSON-LD)',
  oorwin: 'Oorwin',
  bullhorn: 'Bullhorn',
  manual: 'Manual',
  arbeitnow: 'Arbeitnow',
  jobicy: 'Jobicy',
  remoteok: 'RemoteOK',
  himalayas: 'Himalayas',
  weworkremotely: 'We Work Remotely',
  remotely: 'Remotely',
  usajobs: 'USAJOBS',
  remotive: 'Remotive',
  workingnomads: 'Working Nomads',
  hn_whoishiring: 'HN Who’s hiring',
  hn_jobs: 'YC jobs',
  simplify_newgrad: 'Simplify new grad',
  simplify_internships: 'Simplify internships',
  landingjobs: 'Landing.jobs',
  jobspresso: 'Jobspresso',
  adzuna: 'Adzuna',
  jooble: 'Jooble',
  reed: 'Reed',
  findwork: 'Findwork',
  themuse: 'The Muse',
  builtin: 'Built In',
  golangcafe: 'Golang Cafe',
  pythonjobs: 'Python.org Jobs',
  devitjobs: 'DevITjobs',
  yc_jobs: 'Work at a Startup (YC)',
  fourdayweek: '4 Day Week',
  serpapi: 'Google Jobs (SerpAPI)',
  jsearch: 'JSearch',
  extension: 'Browser clip',
  linkedin: 'LinkedIn',
  indeed: 'Indeed',
  glassdoor: 'Glassdoor',
  wellfound: 'Wellfound',
};

export function sourceLabel(source: string): string {
  return SOURCE_LABELS[source] ?? source;
}

/**
 * Per-company board providers, in the Go order of `ATSProviders`
 * (backend/jobs/ingest/ats_more.go). jobLabels.test.ts pins
 * the copy, so a provider added there fails the test until it is added here.
 */
export const ATS_SOURCE_KEYS = [
  'greenhouse',
  'lever',
  'ashby',
  'workable',
  'recruitee',
  'smartrecruiters',
  'workday',
  'rippling',
  'gem',
  'breezy',
  'personio',
  'bamboohr',
  'eightfold',
  'oraclehcm',
  'amazon',
  'atlassian',
  'successfactors',
  'pinpoint',
  'teamtailor',
  'dover',
  'jazzhr',
  'jobvite',
  'comeet',
  'icims',
  'phenom',
  'taleo',
  'career_jsonld',
  'oorwin',
  'bullhorn',
] as const;

/**
 * Job feeds, in the Go order of `aggregatorSources`
 * (backend/jobs/ingest/aggregators_feeds.go); pinned the same way.
 */
export const FEED_SOURCE_KEYS = [
  'usajobs',
  'arbeitnow',
  'jobicy',
  'remoteok',
  'himalayas',
  'weworkremotely',
  'remotely',
  'remotive',
  'workingnomads',
  'hn_whoishiring',
  'hn_jobs',
  'simplify_newgrad',
  'simplify_internships',
  'landingjobs',
  'jobspresso',
  'adzuna',
  'jooble',
  'reed',
  'findwork',
  'themuse',
  'builtin',
  'golangcafe',
  'pythonjobs',
  'devitjobs',
  'yc_jobs',
  'fourdayweek',
  'serpapi',
  'jsearch',
] as const;

/**
 * Sources autopilot can be scoped to. A job's source is its company's
 * `ats_provider`, so only values that column accepts can ever match: the board
 * providers, the feeds and browser clips (employer postings stay out).
 */
export const AUTOPILOT_SOURCE_KEYS: readonly string[] = [
  ...ATS_SOURCE_KEYS,
  ...FEED_SOURCE_KEYS,
  'extension',
];

/**
 * A department as a reader sees it: ATS cost-centre prefixes ("10102
 * Engineering - Cash App", "ENG-4401 Platform") are dropped, the raw value stays
 * the filter key.
 */
export function departmentLabel(department: string): string {
  const cleaned = department
    .replace(/^\s*(?:[A-Z]{0,4}[-_ ]?)?(?!(?:19|20)\d\d\b)\d{3,}[\s:._-]+(?=\p{L})/u, '')
    .trim();
  return cleaned || department;
}

function humanizeSlug(value: string): string {
  const spaced = value.trim().replace(/[_-]+/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** Server seniority values, junior to senior; facets list them in this order. */
const SENIORITY_ORDER = [
  'intern',
  'entry',
  'junior',
  'mid',
  'senior',
  'lead',
  'manager',
  'staff',
  'principal',
  'director',
  'executive',
] as const;

const SENIORITY_LABELS: Record<string, string> = {
  intern: 'Intern',
  entry: 'Entry level',
  junior: 'Junior',
  mid: 'Mid-level',
  senior: 'Senior',
  lead: 'Lead',
  manager: 'Manager',
  staff: 'Staff',
  principal: 'Principal',
  director: 'Director',
  executive: 'Executive',
};

export function seniorityLabel(value: string): string {
  return SENIORITY_LABELS[value.trim().toLowerCase()] ?? humanizeSlug(value);
}

/** Sort seniority values by level; unknown values go last, alphabetically. */
export function compareSeniority(a: string, b: string): number {
  const rank = (v: string) => {
    const i = (SENIORITY_ORDER as readonly string[]).indexOf(v.toLowerCase());
    return i < 0 ? SENIORITY_ORDER.length : i;
  };
  return rank(a) - rank(b) || a.localeCompare(b);
}

const EMPLOYMENT_LABELS: Record<string, string> = {
  full_time: 'Full-time',
  part_time: 'Part-time',
  contract: 'Contract',
  temporary: 'Temporary',
  internship: 'Internship',
  freelance: 'Freelance',
  apprenticeship: 'Apprenticeship',
};

export function employmentTypeLabel(value: string): string {
  return EMPLOYMENT_LABELS[value.trim().toLowerCase()] ?? humanizeSlug(value);
}

export const CONTRACT_TYPE_LABELS: Record<string, string> = {
  w2: 'W2 Contract',
  c2c: 'C2C',
  '1099': '1099',
  contract_to_hire: 'Contract-to-Hire',
  freelance: 'Freelance',
  fractional: 'Fractional',
};

export function contractTypeLabel(value: string): string {
  const key = value.trim().toLowerCase();
  if (!key) return '';
  return CONTRACT_TYPE_LABELS[key] ?? humanizeSlug(key);
}

export const LEAD_SOURCE_LABELS: Record<string, string> = {
  job_board: 'Job board',
  company_site: 'Company site',
  referral: 'Warm referral',
  recruiter_inbound: 'Recruiter inbound',
  hiring_post: 'Hiring post',
  staffing_agency: 'Staffing agency',
  cold_outreach: 'Direct outreach',
  extension: 'Job Companion',
  ai_apply: 'AI Apply',
  email_forward: 'Email forward',
  other: 'Other',
};

export function leadSourceLabel(value: string): string {
  const key = value.trim().toLowerCase();
  if (!key) return '';
  return LEAD_SOURCE_LABELS[key] ?? humanizeSlug(key);
}

export const PRIORITY_LABELS: Record<string, string> = {
  high: 'P1 · High',
  medium: 'P2 · Normal',
  low: 'P3 · Low',
};

export const LEAD_STATUS_LABELS: Record<string, string> = {
  new: 'New',
  reached_out: 'Reached out',
  replied: 'Replied',
  referred: 'Referred',
  active: 'Active',
  cold: 'Cold',
};
