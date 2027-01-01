export interface RadarCompany {
  /** Display name. */
  n: string;
  /** URL-safe slug. */
  s: string;
  /** ATS provider key (ashby, greenhouse, workday, lever, rippling, ...). */
  p: string;
  /** Provider board token or career URL. */
  t: string;
  /** Optional explicit careers URL override. */
  u?: string;
  /** Optional canonical company domain. */
  d?: string;
  /** What kind of employer; absent when it hires for itself. */
  k?: RadarKind[];
  /** Business field / industry (medical, financial, staffing, business, technology, ...). */
  i?: RadarIndustry;
}

export type RadarIndustry =
  | 'technology'
  | 'financial'
  | 'medical'
  | 'staffing'
  | 'business'
  | 'government'
  | 'commerce'
  | 'industrial'
  | 'media'
  | 'education'
  | 'real_estate';

export const RADAR_INDUSTRIES: readonly { id: RadarIndustry; label: string }[] = [
  { id: 'technology', label: 'Technology' },
  { id: 'financial', label: 'Financial' },
  { id: 'medical', label: 'Medical' },
  { id: 'business', label: 'Business' },
  { id: 'staffing', label: 'Staffing' },
  { id: 'government', label: 'Government & Defense' },
  { id: 'industrial', label: 'Industrial & Energy' },
  { id: 'commerce', label: 'Retail & Commerce' },
  { id: 'media', label: 'Media & Gaming' },
  { id: 'education', label: 'Education' },
  { id: 'real_estate', label: 'Real Estate' },
];

const RADAR_INDUSTRY_LABELS: Readonly<Record<string, string>> = Object.fromEntries(
  RADAR_INDUSTRIES.map((item) => [item.id, item.label]),
);

export function radarIndustry(company: RadarCompany): RadarIndustry {
  if (company.i && company.i in RADAR_INDUSTRY_LABELS) return company.i;
  if (company.k?.includes('staffing')) return 'staffing';
  if (company.k?.includes('government')) return 'government';
  if (company.k?.includes('consulting')) return 'business';
  return 'technology';
}

export function radarIndustryLabel(industry: string | undefined): string {
  if (!industry) return 'Technology';
  return RADAR_INDUSTRY_LABELS[industry.trim().toLowerCase()] ?? 'Technology';
}

export type RadarKind = 'consulting' | 'government' | 'staffing';

/** The company type filter; `direct` is every employer that hires for itself. */
export type RadarTypeFilter = RadarKind | 'direct';

export const RADAR_TYPES: readonly { id: RadarTypeFilter; label: string }[] = [
  { id: 'consulting', label: 'Consulting' },
  { id: 'government', label: 'Government services' },
  { id: 'staffing', label: 'Staffing' },
  { id: 'direct', label: 'Direct employers' },
];

export interface RadarDataset {
  version: number;
  count: number;
  providers: Record<string, number>;
  companies: RadarCompany[];
}

export const RADAR_WATCHLIST_KEY = 'linearbits:jobs:radar-watchlist:v1';
export const RADAR_WATCHLIST_LIMIT = 30;

export const RADAR_PROVIDER_LABELS: Readonly<Record<string, string>> = {
  ashby: 'Ashby',
  greenhouse: 'Greenhouse',
  workday: 'Workday',
  lever: 'Lever',
  workable: 'Workable',
  rippling: 'Rippling',
  smartrecruiters: 'SmartRecruiters',
  successfactors: 'SAP SuccessFactors',
  oraclehcm: 'Oracle HCM',
  eightfold: 'Eightfold',
  career_jsonld: 'Careers Page',
  breezy: 'Breezy HR',
  gem: 'Gem',
  amazon: 'Amazon Jobs',
  atlassian: 'Atlassian Careers',
  recruitee: 'Recruitee',
  oorwin: 'Oorwin',
  bullhorn: 'Bullhorn',
};

/** Lazily loads the bundled company directory (~42 KiB gzipped); ESM caches the import. */
export async function loadCompanyRadar(): Promise<RadarDataset> {
  const mod = await import('./companies-radar.json');
  return (mod.default ?? mod) as RadarDataset;
}

/** Platforms whose public boards the server may read (backend/internal/careersite). */
const READABLE_PROVIDERS = new Set([
  'ashby',
  'greenhouse',
  'lever',
  'rippling',
  'workable',
  'workday',
]);

/** Whether the server can count this employer's open roles itself. */
export function radarReadable(company: RadarCompany): boolean {
  return READABLE_PROVIDERS.has(company.p);
}

export function isRadarType(company: RadarCompany, type: RadarTypeFilter): boolean {
  return type === 'direct' ? !company.k?.length : Boolean(company.k?.includes(type));
}

/** The employer a link names, by slug or by name. */
export function findRadarCompany(
  companies: readonly RadarCompany[],
  slugOrName: string,
): RadarCompany | undefined {
  const wanted = slugOrName.trim().toLowerCase();
  if (!wanted) return undefined;
  return (
    companies.find((c) => c.s === wanted) ?? companies.find((c) => c.n.toLowerCase() === wanted)
  );
}

export function radarProviderLabel(provider: string): string {
  const key = provider.trim().toLowerCase();
  return RADAR_PROVIDER_LABELS[key] ?? (key ? key.replace(/_/g, ' ') : 'Direct');
}

/** Builds the live, direct employer ATS board URL without hitting a central crawler. */
export function radarBoardUrl(company: RadarCompany): string {
  if (company.u && /^https?:\/\//i.test(company.u)) return company.u;
  const provider = company.p.trim().toLowerCase();
  const token = company.t.trim();
  if (!token) return company.d ? `https://${company.d}` : '';
  if (/^https?:\/\//i.test(token)) return token;

  switch (provider) {
    case 'ashby':
      return `https://jobs.ashbyhq.com/${encodeURIComponent(token)}`;
    case 'greenhouse':
      return `https://job-boards.greenhouse.io/${encodeURIComponent(token)}`;
    case 'lever':
      return `https://jobs.lever.co/${encodeURIComponent(token)}`;
    case 'workable':
      return `https://apply.workable.com/${encodeURIComponent(token)}/`;
    case 'rippling':
      return `https://ats.rippling.com/${encodeURIComponent(token)}/jobs`;
    case 'smartrecruiters':
      return `https://jobs.smartrecruiters.com/${encodeURIComponent(token)}`;
    case 'gem':
      return `https://jobs.gem.com/${encodeURIComponent(token)}`;
    case 'breezy':
      return `https://${encodeURIComponent(token)}.breezy.hr/`;
    case 'recruitee':
      return `https://${encodeURIComponent(token)}.recruitee.com/`;
    case 'amazon':
      return 'https://www.amazon.jobs/';
    case 'atlassian':
      return 'https://www.atlassian.com/company/careers/all-jobs';
    case 'workday': {
      const slash = token.indexOf('/');
      if (slash > 0) {
        const host = token.slice(0, slash);
        const site = token.slice(slash + 1);
        const wdHost = host.includes('.')
          ? `${host}.myworkdayjobs.com`
          : `${host}.wd1.myworkdayjobs.com`;
        return `https://${wdHost}/${site}`;
      }
      return `https://${token}.myworkdayjobs.com/`;
    }
    case 'eightfold': {
      const host = token.split('/')[0] ?? token;
      return `https://${host}/careers`;
    }
    case 'oraclehcm': {
      const [hostPart, sitePart] = token.split('/');
      if (hostPart && sitePart) {
        const fullHost = hostPart.includes('oraclecloud.com')
          ? hostPart
          : `${hostPart}.oraclecloud.com`;
        return `https://${fullHost}/hcmUI/CandidateExperience/en/sites/${sitePart}/requisitions`;
      }
      return `https://${token}`;
    }
    case 'successfactors':
      return token.includes('.') ? `https://${token}` : `https://jobs.sap.com/`;
    default:
      return company.d ? `https://${company.d}` : '';
  }
}

export interface RadarFilter {
  query?: string;
  type?: RadarTypeFilter | undefined;
  /** Business field / industry ids; empty means every field. */
  industries?: readonly string[];
  /** Hiring platform ids; empty means every platform. */
  providers?: readonly string[];
  watchlistOnly?: boolean;
  watchlist?: ReadonlySet<string>;
  /** Optional precomputed lowercase haystacks aligned by index with `companies`. */
  searchHaystacks?: readonly string[] | undefined;
}

/** Precomputes lowercase search haystacks for repeated filtering without per-keystroke allocations. */
export function buildRadarSearchHaystacks(companies: readonly RadarCompany[]): readonly string[] {
  return companies.map((c) => {
    const field = radarIndustry(c);
    return `${c.n}\0${c.s}\0${c.p}\0${field}\0${radarIndustryLabel(field)}\0${c.d ?? ''}`.toLowerCase();
  });
}

/** Pure client-side search and filter over the bundled directory. */
export function filterRadarCompanies(
  companies: readonly RadarCompany[],
  filter: RadarFilter,
): RadarCompany[] {
  const q = (filter.query ?? '').trim().toLowerCase();
  const industries = new Set(
    filter.industries?.map((id) => id.trim().toLowerCase()).filter(Boolean),
  );
  const providers = new Set(filter.providers?.map((id) => id.trim().toLowerCase()).filter(Boolean));
  const watchlistOnly = Boolean(filter.watchlistOnly);
  const watchlist = filter.watchlist;
  const haystacks =
    q && filter.searchHaystacks && filter.searchHaystacks.length === companies.length
      ? filter.searchHaystacks
      : null;

  return companies.filter((c, index) => {
    if (watchlistOnly && (!watchlist || !watchlist.has(c.s))) return false;
    if (filter.type && !isRadarType(c, filter.type)) return false;
    const field = radarIndustry(c);
    if (industries.size > 0 && !industries.has(field)) return false;
    if (providers.size > 0 && !providers.has(c.p.toLowerCase())) return false;
    if (!q) return true;
    if (haystacks) return haystacks[index]!.includes(q);
    return (
      c.n.toLowerCase().includes(q) ||
      c.s.toLowerCase().includes(q) ||
      c.p.toLowerCase().includes(q) ||
      field.includes(q) ||
      radarIndustryLabel(field).toLowerCase().includes(q) ||
      (c.d ? c.d.toLowerCase().includes(q) : false)
    );
  });
}

export function normalizeRadarWatchlist(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const keys = value
    .filter((s): s is string => typeof s === 'string')
    .map((s) => s.trim())
    .filter(Boolean);
  return Array.from(new Set(keys)).slice(0, RADAR_WATCHLIST_LIMIT);
}

export function loadRadarWatchlist(key = RADAR_WATCHLIST_KEY): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    return normalizeRadarWatchlist(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveRadarWatchlist(slugs: readonly string[], key = RADAR_WATCHLIST_KEY): string[] {
  const clean = normalizeRadarWatchlist(slugs);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(key, JSON.stringify(clean));
    } catch {
      // Ignore storage quota errors in private browsing.
    }
  }
  return clean;
}

export function toggleRadarWatchlist(
  current: readonly string[],
  slug: string,
  key = RADAR_WATCHLIST_KEY,
): { next: string[]; capped: boolean } {
  const trimmed = slug.trim();
  if (!trimmed) return { next: [...current], capped: false };
  if (current.includes(trimmed)) {
    return {
      next: saveRadarWatchlist(
        current.filter((s) => s !== trimmed),
        key,
      ),
      capped: false,
    };
  }
  if (current.length >= RADAR_WATCHLIST_LIMIT) {
    return { next: [...current], capped: true };
  }
  return {
    next: saveRadarWatchlist([...current, trimmed], key),
    capped: false,
  };
}
