import { platformFetchResult } from '@jobs/platform/api/platformClient';
import type { RoleCategory } from '@jobs/shell/jobs/data/roleTaxonomy';

/**
 * Budget for one salary-insights request. The server answers from a stored
 * snapshot, or within about 12 seconds says the market is still being prepared.
 */
const SALARY_INSIGHTS_TIMEOUT_MS = 20_000;
/** A market being prepared for the first time: wait this long, then ask again. */
export const SALARY_PREPARING_RETRY_MS = 4_000;
const SALARY_PREPARING_ATTEMPTS = 6;

export type SalaryConfidence = 'high' | 'medium' | 'low' | 'insufficient';

export interface SalaryComparisonRow {
  key: string;
  label: string;
  sampleSize: number;
  companyCount?: number;
  excludedCount?: number;
  p10?: number | null;
  p25: number | null;
  median: number | null;
  p75: number | null;
  p90?: number | null;
  confidence: SalaryConfidence;
  changePercent90d?: number | null;
  openJobs?: number;
  newJobs30d?: number;
  /** The server's role category for the title, when it sends one. */
  roleCategory?: RoleCategory;
}

export interface SalaryDistributionBin {
  key?: string;
  min?: number;
  max?: number;
  lower?: number;
  upper?: number;
  count: number;
  label?: string;
  percentage?: number;
}

export interface SalaryHistoryPoint {
  date: string;
  sampleSize: number;
  companyCount?: number;
  p25: number | null;
  median: number | null;
  p75: number | null;
  confidence?: SalaryConfidence;
}

interface SalaryInsightsMethodology {
  basis: string;
  statistic: string;
  source: string;
  includesEstimates: boolean;
  minimumSampleSize: number;
  minimumCompanyCount: number;
  minimumOutlierCohort?: number;
  titleGrouping: string;
  outlierPolicy?: string;
  dimensionDerivation?: string;
  oneSidedRanges: string;
  history: string;
  note: string;
}

export interface SalaryInsightsResponse {
  generatedAt: string;
  country: string;
  currency: string;
  windowDays: number;
  total: number;
  disclosed: number;
  excludedCount?: number;
  /** Complete ranges behind the percentiles (one-sided ranges and outliers left out). */
  sampleSize?: number;
  companyCount?: number;
  /** Currencies with disclosed pay in this market, busiest first. */
  currencies?: { code: string; count: number }[];
  coverage: number;
  p10: number | null;
  p25: number | null;
  median: number | null;
  p75: number | null;
  p90: number | null;
  changePercent90d?: number | null;
  titles: SalaryComparisonRow[];
  distribution: SalaryDistributionBin[];
  history: SalaryHistoryPoint[];
  workModes: SalaryComparisonRow[];
  seniority: SalaryComparisonRow[];
  methodology?: SalaryInsightsMethodology;
  preview?: boolean;
  /** The title search these titles answer ('' or absent: the top titles). */
  titleQuery?: string;
  /** Every title matching `titleQuery`; `titles` holds the best-supported of them. */
  titleMatches?: number;
  /** Older figures served while newer ones are computed; `generatedAt` says when. */
  stale?: boolean;
}

export interface SalaryInsightsQuery {
  country: string;
  currency?: string;
  windowDays: number;
  /** Server-side role filter; families come from each posting's `roleCategory`. */
  role?: RoleCategory | null;
  /** Searches every title in the market, not just the ones on screen. */
  titleQuery?: string;
  /** Called when the market's figures are still being prepared and the read will retry. */
  onPreparing?: () => void;
  signal?: AbortSignal;
}

/**
 * A title search the way the server keys titles: lower case, every run of
 * characters other than letters, digits and "+#./" as one space. "front-end"
 * finds "Front End Engineer".
 */
export function titleSearchKey(query: string): string {
  return query
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}+#./]+/gu, ' ')
    .trim();
}

/** Whether a title row answers a search (keyed with {@link titleSearchKey}). */
export function titleMatchesSearch(row: SalaryComparisonRow, key: string): boolean {
  if (!key) return true;
  return titleSearchKey(row.key).includes(key) || titleSearchKey(row.label).includes(key);
}

export const SALARY_CURRENCIES = [
  'USD',
  'CAD',
  'GBP',
  'EUR',
  'AUD',
  'NZD',
  'JPY',
  'INR',
  'SGD',
  'CHF',
  'SEK',
  'NOK',
  'DKK',
  'PLN',
  'BRL',
  'MXN',
  'CNY',
  'HKD',
  'KRW',
  'ZAR',
  'AED',
  'SAR',
  'ILS',
  'ARS',
  'COP',
  'CLP',
  'RON',
  'UAH',
  'TRY',
  'PHP',
  'IDR',
  'VND',
  'THB',
  'CZK',
  'HUF',
  'EGP',
  'NGN',
  'KES',
  'PKR',
  'BDT',
] as const;

const EURO_COUNTRIES = new Set([
  'Austria',
  'Belgium',
  'Bulgaria',
  'Croatia',
  'Cyprus',
  'Estonia',
  'Finland',
  'France',
  'Germany',
  'Greece',
  'Ireland',
  'Italy',
  'Latvia',
  'Lithuania',
  'Luxembourg',
  'Malta',
  'Netherlands',
  'Portugal',
  'Slovakia',
  'Slovenia',
  'Spain',
]);

const COUNTRY_CURRENCY: Readonly<Record<string, string>> = {
  'United States': 'USD',
  Canada: 'CAD',
  'United Kingdom': 'GBP',
  Australia: 'AUD',
  'New Zealand': 'NZD',
  Japan: 'JPY',
  India: 'INR',
  Singapore: 'SGD',
  Switzerland: 'CHF',
  Sweden: 'SEK',
  Norway: 'NOK',
  Denmark: 'DKK',
  Poland: 'PLN',
  Brazil: 'BRL',
  Mexico: 'MXN',
  China: 'CNY',
  'Hong Kong': 'HKD',
  'South Korea': 'KRW',
  'South Africa': 'ZAR',
  'United Arab Emirates': 'AED',
  'Saudi Arabia': 'SAR',
  Israel: 'ILS',
  Argentina: 'ARS',
  Colombia: 'COP',
  Chile: 'CLP',
  Romania: 'RON',
  Ukraine: 'UAH',
  Turkey: 'TRY',
  Philippines: 'PHP',
  Indonesia: 'IDR',
  Vietnam: 'VND',
  Thailand: 'THB',
  Czechia: 'CZK',
  Hungary: 'HUF',
  Egypt: 'EGP',
  Nigeria: 'NGN',
  Kenya: 'KES',
  Pakistan: 'PKR',
  Bangladesh: 'BDT',
};

export function defaultSalaryCurrency(country: string): string {
  if (EURO_COUNTRIES.has(country)) return 'EUR';
  return COUNTRY_CURRENCY[country] ?? 'USD';
}

const LOCAL_HISTORY: SalaryHistoryPoint[] = [
  { date: '2025-08-04', sampleSize: 5_612, p25: 82_000, median: 124_000, p75: 166_000 },
  { date: '2025-09-01', sampleSize: 5_780, p25: 83_000, median: 125_000, p75: 168_000 },
  { date: '2025-10-06', sampleSize: 5_934, p25: 84_000, median: 126_000, p75: 169_000 },
  { date: '2025-11-03', sampleSize: 6_012, p25: 84_000, median: 126_500, p75: 170_000 },
  { date: '2025-12-01', sampleSize: 5_886, p25: 85_000, median: 127_000, p75: 171_000 },
  { date: '2026-01-05', sampleSize: 6_240, p25: 85_000, median: 128_000, p75: 172_000 },
  { date: '2026-02-02', sampleSize: 6_430, p25: 86_000, median: 129_000, p75: 173_000 },
  { date: '2026-03-02', sampleSize: 6_618, p25: 86_500, median: 129_500, p75: 173_500 },
  { date: '2026-04-06', sampleSize: 6_784, p25: 87_000, median: 130_000, p75: 174_000 },
  { date: '2026-05-04', sampleSize: 6_955, p25: 87_000, median: 130_500, p75: 174_500 },
  { date: '2026-06-01', sampleSize: 7_108, p25: 87_500, median: 131_000, p75: 175_000 },
  { date: '2026-07-06', sampleSize: 7_308, p25: 88_000, median: 131_500, p75: 175_500 },
  { date: '2026-07-27', sampleSize: 7_462, p25: 88_000, median: 132_000, p75: 176_000 },
];

const LOCAL_SALARY_INSIGHTS: SalaryInsightsResponse = {
  generatedAt: '2026-07-28T12:00:00Z',
  country: 'United States',
  currency: 'USD',
  windowDays: 180,
  total: 12_846,
  disclosed: 7_462,
  coverage: 58.1,
  p10: 62_000,
  p25: 88_000,
  median: 132_000,
  p75: 176_000,
  p90: 228_000,
  changePercent90d: 3.8,
  titles: [
    {
      key: 'engineering-manager',
      label: 'Engineering Manager',
      roleCategory: 'leadership',
      sampleSize: 214,
      companyCount: 71,
      p25: 175_000,
      median: 205_000,
      p75: 240_000,
      confidence: 'high',
      changePercent90d: 3.9,
    },
    {
      key: 'machine-learning-engineer',
      label: 'Machine Learning Engineer',
      roleCategory: 'ai',
      sampleSize: 318,
      companyCount: 74,
      p25: 145_000,
      median: 180_000,
      p75: 225_000,
      confidence: 'high',
      changePercent90d: 6.7,
    },
    {
      key: 'senior-software-engineer',
      label: 'Senior Software Engineer',
      roleCategory: 'software',
      sampleSize: 812,
      companyCount: 126,
      p25: 150_000,
      median: 178_000,
      p75: 210_000,
      confidence: 'high',
      changePercent90d: 4.8,
    },
    {
      key: 'cloud-architect',
      label: 'Cloud Architect',
      roleCategory: 'architect',
      sampleSize: 142,
      companyCount: 51,
      p25: 148_000,
      median: 175_000,
      p75: 205_000,
      confidence: 'high',
      changePercent90d: 3.1,
    },
    {
      key: 'security-engineer',
      label: 'Security Engineer',
      roleCategory: 'security',
      sampleSize: 196,
      companyCount: 64,
      p25: 132_000,
      median: 162_000,
      p75: 195_000,
      confidence: 'high',
      changePercent90d: 4.2,
    },
    {
      key: 'site-reliability-engineer',
      label: 'Site Reliability Engineer',
      roleCategory: 'devops',
      sampleSize: 285,
      companyCount: 82,
      p25: 128_000,
      median: 158_000,
      p75: 190_000,
      confidence: 'high',
      changePercent90d: 4.4,
    },
    {
      key: 'data-engineer',
      label: 'Data Engineer',
      roleCategory: 'data',
      sampleSize: 402,
      companyCount: 98,
      p25: 120_000,
      median: 150_000,
      p75: 182_000,
      confidence: 'high',
      changePercent90d: 3.6,
    },
    {
      key: 'backend-engineer',
      label: 'Backend Engineer',
      roleCategory: 'backend',
      sampleSize: 534,
      companyCount: 133,
      p25: 118_000,
      median: 148_000,
      p75: 180_000,
      confidence: 'high',
      changePercent90d: 3.4,
    },
    {
      key: 'ios-engineer',
      label: 'iOS Engineer',
      roleCategory: 'mobile',
      sampleSize: 121,
      companyCount: 47,
      p25: 115_000,
      median: 145_000,
      p75: 176_000,
      confidence: 'high',
      changePercent90d: 2.7,
    },
    {
      key: 'full-stack-engineer',
      label: 'Full-stack Engineer',
      roleCategory: 'fullstack',
      sampleSize: 466,
      companyCount: 141,
      p25: 108_000,
      median: 138_000,
      p75: 168_000,
      confidence: 'high',
      changePercent90d: 2.9,
    },
    {
      key: 'frontend-engineer',
      label: 'Frontend Engineer',
      roleCategory: 'frontend',
      sampleSize: 388,
      companyCount: 117,
      p25: 105_000,
      median: 135_000,
      p75: 165_000,
      confidence: 'high',
      changePercent90d: 2.2,
    },
    {
      key: 'qa-automation-engineer',
      label: 'QA Automation Engineer',
      roleCategory: 'qa',
      sampleSize: 163,
      companyCount: 58,
      p25: 88_000,
      median: 112_000,
      p75: 138_000,
      confidence: 'high',
      changePercent90d: 1.6,
    },
    {
      key: 'it-support-specialist',
      label: 'IT Support Specialist',
      roleCategory: 'it_ops',
      sampleSize: 137,
      companyCount: 66,
      p25: 52_000,
      median: 64_000,
      p75: 78_000,
      confidence: 'high',
      changePercent90d: 0.8,
    },
  ],
  distribution: [
    { min: 0, max: 60_000, count: 560, label: '<$60K' },
    { min: 60_000, max: 80_000, count: 900 },
    { min: 80_000, max: 100_000, count: 1_110 },
    { min: 100_000, max: 125_000, count: 1_340 },
    { min: 125_000, max: 150_000, count: 1_270 },
    { min: 150_000, max: 175_000, count: 980 },
    { min: 175_000, max: 200_000, count: 620 },
    { min: 200_000, max: 250_000, count: 480 },
    { min: 250_000, max: 300_000, count: 202, label: '$250K+' },
  ],
  history: LOCAL_HISTORY,
  workModes: [
    {
      key: 'remote',
      label: 'Remote',
      sampleSize: 3_250,
      companyCount: 410,
      p25: 110_000,
      median: 148_000,
      p75: 190_000,
      confidence: 'high',
      changePercent90d: 4.7,
    },
    {
      key: 'hybrid',
      label: 'Hybrid',
      sampleSize: 2_550,
      companyCount: 366,
      p25: 100_000,
      median: 136_000,
      p75: 175_000,
      confidence: 'high',
      changePercent90d: 3.2,
    },
    {
      key: 'on-site',
      label: 'On-site',
      sampleSize: 1_662,
      companyCount: 290,
      p25: 72_000,
      median: 105_000,
      p75: 148_000,
      confidence: 'high',
      changePercent90d: 1.4,
    },
  ],
  seniority: [
    {
      key: 'entry',
      label: 'Entry level',
      sampleSize: 968,
      companyCount: 186,
      p25: 58_000,
      median: 76_000,
      p75: 98_000,
      confidence: 'high',
      changePercent90d: 1.1,
    },
    {
      key: 'mid',
      label: 'Mid level',
      sampleSize: 2_846,
      companyCount: 395,
      p25: 88_000,
      median: 118_000,
      p75: 150_000,
      confidence: 'high',
      changePercent90d: 3,
    },
    {
      key: 'senior',
      label: 'Senior',
      sampleSize: 2_512,
      companyCount: 342,
      p25: 128_000,
      median: 164_000,
      p75: 202_000,
      confidence: 'high',
      changePercent90d: 4.3,
    },
    {
      key: 'lead',
      label: 'Lead',
      sampleSize: 824,
      companyCount: 156,
      p25: 155_000,
      median: 196_000,
      p75: 240_000,
      confidence: 'high',
      changePercent90d: 5.2,
    },
    {
      key: 'executive',
      label: 'Executive',
      sampleSize: 122,
      companyCount: 44,
      p25: 190_000,
      median: 242_000,
      p75: 295_000,
      confidence: 'medium',
      changePercent90d: 2.4,
    },
  ],
  methodology: {
    basis: 'annualized',
    statistic: 'percentiles of complete posted-range midpoints',
    source: 'employer-disclosed job posts',
    includesEstimates: false,
    minimumSampleSize: 5,
    minimumCompanyCount: 2,
    titleGrouping: 'normalized posted title; machine-learned role labels are descriptive only',
    oneSidedRanges: 'included in disclosure coverage, excluded from midpoint percentiles',
    history: 'point-in-time salary states captured from database writes',
    note: 'Currencies are never mixed or converted. Posted ranges are not realized compensation.',
  },
};

function localHistoryForWindow(windowDays: number): SalaryHistoryPoint[] {
  if (windowDays <= 30) return LOCAL_HISTORY.slice(-3);
  if (windowDays <= 180) return LOCAL_HISTORY.slice(-7);
  return LOCAL_HISTORY;
}

/**
 * Old Safari (<16.4) and other legacy engines lack `AbortSignal.timeout`. Calling
 * it there throws synchronously and takes down the whole surface, so fall back to a
 * `setTimeout`-driven `AbortController` that aborts with the same `TimeoutError`.
 */
function createTimeoutSignal(ms: number): AbortSignal {
  if (typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(ms);
  }
  const controller = new AbortController();
  setTimeout(() => {
    controller.abort(
      typeof DOMException === 'function'
        ? new DOMException('The operation timed out.', 'TimeoutError')
        : undefined,
    );
  }, ms);
  return controller.signal;
}

/** Sample-weighted mean of one percentile across preview rows. */
function weighted(
  rows: readonly SalaryComparisonRow[],
  pick: (row: SalaryComparisonRow) => number | null,
) {
  const total = rows.reduce((sum, row) => sum + row.sampleSize, 0);
  if (total === 0) return null;
  return Math.round(rows.reduce((sum, row) => sum + (pick(row) ?? 0) * row.sampleSize, 0) / total);
}

/** The preview narrowed to one role: its titles, with headline figures rebuilt from them. */
function previewForRole(role: RoleCategory): Partial<SalaryInsightsResponse> {
  const base = LOCAL_SALARY_INSIGHTS;
  const titles = base.titles.filter((row) => row.roleCategory === role);
  const disclosed = titles.reduce((sum, row) => sum + row.sampleSize, 0);
  const p25 = weighted(titles, (row) => row.p25);
  const p75 = weighted(titles, (row) => row.p75);
  const scale = disclosed / base.disclosed;
  return {
    titles,
    disclosed,
    total: Math.round(disclosed / (base.coverage / 100)),
    p10: p25 === null || !base.p10 || !base.p25 ? null : Math.round((p25 * base.p10) / base.p25),
    p25,
    median: weighted(titles, (row) => row.median),
    p75,
    p90: p75 === null || !base.p90 || !base.p75 ? null : Math.round((p75 * base.p90) / base.p75),
    distribution: base.distribution.map((bin) => ({
      ...bin,
      count: Math.round(bin.count * scale),
    })),
  };
}

function localSalaryInsights(query: SalaryInsightsQuery): SalaryInsightsResponse {
  const base: SalaryInsightsResponse = {
    ...LOCAL_SALARY_INSIGHTS,
    country: query.country,
    // The preview figures are USD fixtures with no FX conversion, so keep them
    // denominated in the currency they are actually expressed in rather than
    // relabeling them with the requested currency. The page locks the selector
    // while `preview` is set so the two never disagree.
    currency: LOCAL_SALARY_INSIGHTS.currency,
    windowDays: query.windowDays,
    history: localHistoryForWindow(query.windowDays),
    ...(query.role ? previewForRole(query.role) : {}),
    preview: true,
  };
  const titleQuery = query.titleQuery?.trim() ?? '';
  const key = titleSearchKey(titleQuery);
  if (!key) return base;
  const titles = base.titles.filter((row) => titleMatchesSearch(row, key));
  return { ...base, titles, titleQuery, titleMatches: titles.length };
}

/** Waits `ms`, or rejects as soon as `signal` aborts. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Reads one market's salary figures. A market nobody has opened yet is
 * computed on first request; the server then answers 503 within seconds and
 * this retries (calling `onPreparing`) instead of failing the page.
 */
export async function getSalaryInsights(
  query: SalaryInsightsQuery,
): Promise<SalaryInsightsResponse | null> {
  const params = new URLSearchParams({
    country: query.country,
    currency: query.currency ?? 'USD',
    windowDays: String(query.windowDays),
  });
  if (query.role) params.set('role', query.role);
  const titleQuery = query.titleQuery?.trim();
  if (titleQuery) params.set('titleQuery', titleQuery);
  const caller = query.signal ?? new AbortController().signal;
  try {
    for (let attempt = 1; ; attempt += 1) {
      const timeout = createTimeoutSignal(SALARY_INSIGHTS_TIMEOUT_MS);
      const signal =
        query.signal && typeof AbortSignal.any === 'function'
          ? AbortSignal.any([query.signal, timeout])
          : (query.signal ?? timeout);
      const outcome = await platformFetchResult<SalaryInsightsResponse>(
        `/api/jobs/salary-insights?${params}`,
        // `timeoutMs` must match the local signal, or platformFetch composes its
        // own default cap on top.
        { signal, timeoutMs: SALARY_INSIGHTS_TIMEOUT_MS },
      );
      if (outcome.ok && outcome.data) return outcome.data;
      if (outcome.ok || outcome.status !== 503 || attempt >= SALARY_PREPARING_ATTEMPTS) break;
      query.onPreparing?.();
      await pause(SALARY_PREPARING_RETRY_MS, caller);
    }
    return import.meta.env.DEV ? localSalaryInsights(query) : null;
  } catch (err) {
    // A caller abort or a request that ran out of time is not "the API is
    // missing": never answer it with preview data.
    if (caller.aborted || (err as { name?: unknown } | null)?.name === 'TimeoutError') throw err;
    return import.meta.env.DEV ? localSalaryInsights(query) : null;
  }
}
