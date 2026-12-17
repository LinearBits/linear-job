/**
 * @vitest-environment happy-dom
 */
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { JobSummary } from '@jobs/lib/types/jobTypes';
import { RADAR_WATCHLIST_KEY } from '@jobs/lib/radar/radarIndex';
import { useHomeDiscover, distinctRoles } from './useHomeDiscover';

const role = (id: string, title = `Role ${id}`, companyName = 'Acme') =>
  ({ id, title, companyName }) as JobSummary;

beforeEach(() => {
  localStorage.clear();
});

describe('useHomeDiscover (Zero-Crawl Company Radar)', () => {
  it('loads the static 2,325-employer radar with zero crawled catalog fetches', async () => {
    const { result } = renderHook(() => useHomeDiscover());
    await waitFor(() => expect(result.current.companies.status).toBe('ready'));
    if (result.current.companies.status !== 'ready') throw new Error('not ready');
    expect(result.current.companies.data.total).toBe(2325);
    expect(result.current.companies.data.items).toHaveLength(8);
    expect(result.current.newest).toEqual({ status: 'ready', data: [] });
    expect(result.current.stats?.activeTotal).toBe(2325);
  });

  it('prioritizes pinned watchlist companies and excludes hidden companies', async () => {
    localStorage.setItem(RADAR_WATCHLIST_KEY, JSON.stringify(['anthropic', 'cursor']));
    localStorage.setItem(
      'linearbits:jobs:ui-prefs:v1',
      JSON.stringify({ hiddenCompanies: ['10a labs'] }),
    );
    const { result } = renderHook(() => useHomeDiscover());
    await waitFor(() => expect(result.current.companies.status).toBe('ready'));
    if (result.current.companies.status !== 'ready') throw new Error('not ready');
    const names = result.current.companies.data.items.map((c) => c.name);
    expect(names.slice(0, 2)).toEqual(['Anthropic', 'Cursor']);
    expect(names).not.toContain('10a Labs');
    expect(names).toHaveLength(8);
  });

  it('folds duplicate company+title roles in distinctRoles', () => {
    const deduped = distinctRoles(
      [
        role('1', 'Backend Engineer', 'Acme'),
        role('2', 'backend   engineer', 'Acme'),
        role('3', 'Staff Engineer', 'Beta'),
      ],
      6,
    );
    expect(deduped.map((r) => r.id)).toEqual(['1', '3']);
  });
});
