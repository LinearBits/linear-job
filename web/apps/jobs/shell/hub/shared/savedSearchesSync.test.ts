/**
 * @vitest-environment happy-dom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetJobsSettings = vi.hoisted(() => vi.fn());
const mockMergeJobsSettings = vi.hoisted(() => vi.fn());

vi.mock('@jobs/platform/api/jobsSettingsApi', () => ({
  getJobsSettings: mockGetJobsSettings,
  mergeJobsSettings: mockMergeJobsSettings,
}));

import { syncSavedSearchesWithServer, type SavedSearch } from './savedSearchesSync';
import { EMPTY_JOBS_FILTER } from '../job-search/jobsFilterConstants';
import { loadLocalSavedSearches } from '@jobs/store/guestPersistence/savedSearchesLocal';

function row(index: number): SavedSearch {
  return {
    id: `s${index}`,
    name: `Search ${index}`,
    filter: EMPTY_JOBS_FILTER,
    createdAt: `2026-07-${String(index).padStart(2, '0')}T00:00:00Z`,
  };
}

describe('syncSavedSearchesWithServer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockMergeJobsSettings.mockResolvedValue({});
  });

  it('keeps every device search when the account already holds a full set', async () => {
    const server = Array.from({ length: 12 }, (_, i) => row(i + 1));
    const local = [row(20), row(21)];
    mockGetJobsSettings.mockResolvedValue({ savedSearches: server });

    const merged = await syncSavedSearchesWithServer(local);

    expect(merged).toHaveLength(14);
    expect(merged.map((s) => s.id)).toEqual(expect.arrayContaining(['s20', 's21']));
    expect(loadLocalSavedSearches().map((s) => s.id)).toEqual(
      expect.arrayContaining(['s20', 's21']),
    );
    expect(mockMergeJobsSettings).toHaveBeenCalledWith({ savedSearches: merged });
  });

  it('orders the merged list newest first', async () => {
    mockGetJobsSettings.mockResolvedValue({ savedSearches: [row(3)] });

    const merged = await syncSavedSearchesWithServer([row(9), row(1)]);

    expect(merged.map((s) => s.id)).toEqual(['s9', 's3', 's1']);
  });
});
