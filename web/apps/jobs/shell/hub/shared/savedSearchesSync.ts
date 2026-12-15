import { getJobsSettings, mergeJobsSettings } from '@jobs/platform/api/jobsSettingsApi';
import {
  loadLocalSavedSearches,
  persistLocalSavedSearches,
  type LocalSavedSearch,
} from '@jobs/store/guestPersistence/savedSearchesLocal';
import type { JobsFilterState } from '../job-search/JobsBoard';

export type SavedSearch = Omit<LocalSavedSearch, 'filter'> & { filter: JobsFilterState };

export { loadLocalSavedSearches };

function isSavedSearch(v: unknown): v is SavedSearch {
  if (!v || typeof v !== 'object') return false;
  const row = v as Record<string, unknown>;
  return typeof row.id === 'string' && typeof row.name === 'string' && !!row.filter;
}

function mergeById(a: SavedSearch[], b: SavedSearch[]): SavedSearch[] {
  const map = new Map<string, SavedSearch>();
  for (const item of [...b, ...a]) map.set(item.id, item);
  // Newest first, never trimmed: this list is written straight back over the
  // device store, so dropping a row here loses it for good.
  return Array.from(map.values()).sort((x, y) =>
    (y.createdAt ?? '').localeCompare(x.createdAt ?? ''),
  );
}

/** Pull `savedSearches` from the Jobs settings namespace (signed-in). */
async function pullSavedSearchesFromServer(): Promise<SavedSearch[] | null> {
  const settings = await getJobsSettings();
  if (!settings) return null;
  const raw = settings.savedSearches;
  if (!Array.isArray(raw)) return [];
  return raw.filter(isSavedSearch);
}

/** Push saved searches into the Jobs settings namespace without wiping other prefs. */
async function pushSavedSearchesToServer(list: SavedSearch[]): Promise<boolean> {
  const result = await mergeJobsSettings({ savedSearches: list });
  return result !== null;
}

/**
 * Merge local + server presets, write both sides, and return the merged list.
 * Guests / failed network: local-only.
 */
export async function syncSavedSearchesWithServer(local: SavedSearch[]): Promise<SavedSearch[]> {
  const server = await pullSavedSearchesFromServer();
  if (server === null) {
    persistLocalSavedSearches(local);
    return local;
  }
  const merged = mergeById(local, server);
  persistLocalSavedSearches(merged);
  await pushSavedSearchesToServer(merged);
  return merged;
}
