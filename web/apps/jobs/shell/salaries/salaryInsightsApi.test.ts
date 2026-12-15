import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockFetchResult } = vi.hoisted(() => ({ mockFetchResult: vi.fn() }));

vi.mock('@jobs/platform/api/platformClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/platform/api/platformClient')>()),
  platformFetchResult: mockFetchResult,
}));

import {
  defaultSalaryCurrency,
  getSalaryInsights,
  SALARY_CURRENCIES,
  SALARY_PREPARING_RETRY_MS,
  titleMatchesSearch,
  titleSearchKey,
  type SalaryInsightsResponse,
} from './salaryInsightsApi';

const RESPONSE: SalaryInsightsResponse = {
  generatedAt: '2026-07-28T12:00:00Z',
  country: 'United States',
  currency: 'USD',
  windowDays: 90,
  total: 100,
  disclosed: 60,
  coverage: 60,
  p10: 60_000,
  p25: 90_000,
  median: 130_000,
  p75: 170_000,
  p90: 220_000,
  changePercent90d: 4,
  titles: [],
  distribution: [],
  history: [],
  workModes: [],
  seniority: [],
};

const ok = (data: SalaryInsightsResponse) => ({ ok: true, status: 200, data });
const failed = (status: number) => ({ ok: false, status, error: 'Something went wrong' });
const requestedPath = (call = 0) => mockFetchResult.mock.calls[call]?.[0] as string;

describe('salaryInsightsApi', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('loads anonymous salary analytics with the selected market window', async () => {
    mockFetchResult.mockResolvedValue(ok(RESPONSE));

    await expect(
      getSalaryInsights({ country: 'United States', currency: 'USD', windowDays: 30 }),
    ).resolves.toBe(RESPONSE);
    expect(mockFetchResult).toHaveBeenCalledWith(
      '/api/jobs/salary-insights?country=United+States&currency=USD&windowDays=30',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it('sends the role filter so every figure follows the server roleCategory', async () => {
    mockFetchResult.mockResolvedValue(ok(RESPONSE));

    await getSalaryInsights({
      country: 'United States',
      currency: 'USD',
      windowDays: 180,
      role: 'data',
    });

    expect(requestedPath()).toBe(
      '/api/jobs/salary-insights?country=United+States&currency=USD&windowDays=180&role=data',
    );
  });

  it('sends a trimmed title search and leaves a blank one off', async () => {
    mockFetchResult.mockResolvedValue(ok(RESPONSE));

    await getSalaryInsights({ country: '', windowDays: 180, titleQuery: '  rust engineer ' });
    await getSalaryInsights({ country: '', windowDays: 180, titleQuery: '   ' });

    expect(new URLSearchParams(requestedPath(0).split('?')[1]).get('titleQuery')).toBe(
      'rust engineer',
    );
    expect(requestedPath(1)).not.toContain('titleQuery');
  });

  it('waits and asks again while a market is still being prepared', async () => {
    vi.useFakeTimers();
    mockFetchResult
      .mockResolvedValueOnce(failed(503))
      .mockResolvedValueOnce(failed(503))
      .mockResolvedValueOnce(ok(RESPONSE));
    const onPreparing = vi.fn();

    const pending = getSalaryInsights({ country: 'Canada', windowDays: 180, onPreparing });
    await vi.advanceTimersByTimeAsync(SALARY_PREPARING_RETRY_MS * 2);

    await expect(pending).resolves.toBe(RESPONSE);
    expect(mockFetchResult).toHaveBeenCalledTimes(3);
    expect(onPreparing).toHaveBeenCalledTimes(2);
  });

  it('stops waiting for a prepared market when the reader leaves', async () => {
    vi.useFakeTimers();
    mockFetchResult.mockResolvedValue(failed(503));
    const controller = new AbortController();

    const pending = getSalaryInsights({
      country: 'Canada',
      windowDays: 180,
      signal: controller.signal,
    });
    const settled = expect(pending).rejects.toBeDefined();
    await vi.advanceTimersByTimeAsync(10);
    controller.abort();
    await settled;
    expect(mockFetchResult).toHaveBeenCalledTimes(1);
  });

  it('does not retry other failures', async () => {
    mockFetchResult.mockResolvedValue(failed(500));
    const onPreparing = vi.fn();

    await getSalaryInsights({ country: '', windowDays: 180, onPreparing });

    expect(mockFetchResult).toHaveBeenCalledTimes(1);
    expect(onPreparing).not.toHaveBeenCalled();
  });

  it('keys title searches the way the server keys titles', () => {
    expect(titleSearchKey('  Front-End  Engineer ')).toBe('front end engineer');
    expect(titleSearchKey('C++ / Go')).toBe('c++ / go');
    expect(titleSearchKey(' -- ')).toBe('');
    const row = {
      key: 'sr. front end engineer',
      label: 'Sr. Front-End Engineer',
      sampleSize: 3,
      p25: null,
      median: null,
      p75: null,
      confidence: 'insufficient' as const,
    };
    expect(titleMatchesSearch(row, titleSearchKey('front-end'))).toBe(true);
    expect(titleMatchesSearch(row, titleSearchKey('backend'))).toBe(false);
    expect(titleMatchesSearch(row, '')).toBe(true);
  });

  it('chooses a sensible salary currency for common global markets', () => {
    expect(defaultSalaryCurrency('United States')).toBe('USD');
    expect(defaultSalaryCurrency('Canada')).toBe('CAD');
    expect(defaultSalaryCurrency('United Kingdom')).toBe('GBP');
    expect(defaultSalaryCurrency('Germany')).toBe('EUR');
    expect(defaultSalaryCurrency('Japan')).toBe('JPY');
    expect(defaultSalaryCurrency('Argentina')).toBe('ARS');
    expect(defaultSalaryCurrency('Nigeria')).toBe('NGN');
    expect(defaultSalaryCurrency('Pakistan')).toBe('PKR');
    expect(defaultSalaryCurrency('Remote')).toBe('USD');
  });

  it('offers every preserved structured currency in salary analytics', () => {
    expect(SALARY_CURRENCIES).toEqual(expect.arrayContaining(['NGN', 'PKR', 'CNY', 'KRW', 'SAR']));
  });

  it('uses an explicitly labeled local preview when the dev API is unavailable', async () => {
    mockFetchResult.mockResolvedValue(failed(0));

    const result = await getSalaryInsights({
      country: 'United States',
      currency: 'USD',
      windowDays: 90,
    });

    expect(result).toMatchObject({
      preview: true,
      country: 'United States',
      currency: 'USD',
      windowDays: 90,
    });
    expect(result?.titles.length).toBeGreaterThan(5);
    expect(result?.history.length).toBeGreaterThan(2);
  });

  it('previews tech titles only', async () => {
    mockFetchResult.mockResolvedValue(failed(0));

    const result = await getSalaryInsights({
      country: 'United States',
      currency: 'USD',
      windowDays: 90,
    });

    const labels = result?.titles.map((row) => row.label).join(' | ') ?? '';
    expect(labels).not.toMatch(/product manager|designer|sales|customer success|program manager/i);
    expect(result?.titles.every((row) => row.roleCategory)).toBe(true);
  });

  it('narrows the preview to one role and rebuilds its headline figures', async () => {
    mockFetchResult.mockResolvedValue(failed(0));

    const all = await getSalaryInsights({ country: 'United States', windowDays: 90 });
    const data = await getSalaryInsights({ country: 'United States', windowDays: 90, role: 'ai' });

    expect(data?.titles.map((row) => row.label)).toEqual(['Machine Learning Engineer']);
    expect(data?.disclosed).toBe(data?.titles[0]?.sampleSize);
    expect(data?.median).toBe(data?.titles[0]?.median);
    expect(data?.disclosed).toBeLessThan(all?.disclosed ?? 0);
  });

  it('answers a title search in the preview too', async () => {
    mockFetchResult.mockResolvedValue(failed(0));

    const data = await getSalaryInsights({
      country: 'United States',
      windowDays: 90,
      titleQuery: 'full-stack',
    });

    expect(data?.titles.map((row) => row.label)).toEqual(['Full-stack Engineer']);
    expect(data).toMatchObject({ titleQuery: 'full-stack', titleMatches: 1 });
  });
});
