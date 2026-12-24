/**
 * @vitest-environment happy-dom
 */
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { JobSummary } from '@jobs/lib/types/jobTypes';
import { RADAR_WATCHLIST_KEY } from '@jobs/lib/radar/radarIndex';
import { useHomeDiscover, distinctRoles } from './useHomeDiscover';

let excluded: ReadonlySet<string> = new Set();
vi.mock('@jobs/hooks/useExcludedCompanies', () => ({ useExcludedCompanies: () => excluded }));

const role = (id: string, title = `Role ${id}`, companyName = 'Acme') =>
  ({ id, title, companyName }) as JobSummary;

beforeEach(() => {
  localStorage.clear();
  excluded = new Set();
});

describe('useHomeDiscover (bundled company directory)', () => {
  it('loads the static 2,414-employer radar with zero crawled catalog fetches', async () => {
    const { result } = renderHook(() => useHomeDiscover());
    await waitFor(() => expect(result.current.total).toBe(2414));
    expect(result.current.featured).toHaveLength(8);
    expect(result.current.watching).toEqual([]);
  });

  it('prioritizes pinned watchlist companies and excludes hidden companies', async () => {
    localStorage.setItem(RADAR_WATCHLIST_KEY, JSON.stringify(['anthropic', 'cursor']));
    localStorage.setItem(
      'linearbits:jobs:ui-prefs:v1',
      JSON.stringify({ hiddenCompanies: ['10a labs'] }),
    );
    const { result } = renderHook(() => useHomeDiscover());
    await waitFor(() => expect(result.current.total).toBe(2414));
    const names = result.current.featured.map((c) => c.n);
    expect(result.current.watching.map((c) => c.s)).toEqual(['anthropic', 'cursor']);
    expect(names.slice(0, 2)).toEqual(['Anthropic', 'Cursor']);
    expect(names).not.toContain('10a Labs');
    expect(names).toHaveLength(8);
  });

  it('leaves out the companies on the member’s excluded list, watched or not', async () => {
    localStorage.setItem(RADAR_WATCHLIST_KEY, JSON.stringify(['anthropic', 'cursor']));
    excluded = new Set(['cursor', '10a-labs']);
    const { result } = renderHook(() => useHomeDiscover());
    await waitFor(() => expect(result.current.total).toBe(2414));
    expect(result.current.watching.map((c) => c.s)).toEqual(['anthropic']);
    expect(result.current.companies).toHaveLength(2412);
    expect(result.current.featured.map((c) => c.s)).not.toContain('10a-labs');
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
