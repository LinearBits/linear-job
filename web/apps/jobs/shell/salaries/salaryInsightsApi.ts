import { platformFetchResult } from '@jobs/platform/api/platformClient';
import { localSalaryInsights } from './salaryInsightsFixtures';
import type {
  SalaryComparisonRow,
  SalaryInsightsQuery,
  SalaryInsightsResponse,
} from './salaryInsightsTypes';

export type {
  SalaryComparisonRow,
  SalaryConfidence,
  SalaryDistributionBin,
  SalaryHistoryPoint,
  SalaryInsightsQuery,
  SalaryInsightsResponse,
} from './salaryInsightsTypes';

/**
 * Budget for one salary-insights request. The server answers from a stored
 * snapshot, or within about 12 seconds says the market is still being prepared.
 */
const SALARY_INSIGHTS_TIMEOUT_MS = 20_000;
/** A market being prepared for the first time: wait this long, then ask again. */
export const SALARY_PREPARING_RETRY_MS = 4_000;
const SALARY_PREPARING_ATTEMPTS = 6;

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
        { signal, timeoutMs: SALARY_INSIGHTS_TIMEOUT_MS },
      );
      if (outcome.ok && outcome.data) return outcome.data;
      if (outcome.ok || outcome.status !== 503 || attempt >= SALARY_PREPARING_ATTEMPTS) break;
      query.onPreparing?.();
      await pause(SALARY_PREPARING_RETRY_MS, caller);
    }
    return import.meta.env.DEV
      ? localSalaryInsights(query, titleSearchKey, titleMatchesSearch)
      : null;
  } catch (err) {
    // A caller abort or a request that ran out of time is not "the API is
    // missing": never answer it with preview data.
    if (caller.aborted || (err as { name?: unknown } | null)?.name === 'TimeoutError') throw err;
    return import.meta.env.DEV
      ? localSalaryInsights(query, titleSearchKey, titleMatchesSearch)
      : null;
  }
}
