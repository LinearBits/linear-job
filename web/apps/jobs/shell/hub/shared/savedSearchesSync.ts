import { getJobsSettings } from '@jobs/platform/api/jobsSettingsApi';
import {
  loadLocalSavedSearches,
  type LocalSavedSearch,
} from '@jobs/store/guestPersistence/savedSearchesLocal';
import { isValidSavedSearch } from '@jobs/store/guestPersistence/validators';
import { loadAndMigrateSavedSearches, localToSavedSearch } from './savedSearchesHelpers';

/** Presets older clients kept in the account's `jobs.savedSearches` settings. */
async function legacyAccountPresets(): Promise<LocalSavedSearch[]> {
  try {
    const settings = await getJobsSettings();
    return (settings?.savedSearches ?? []).filter(isValidSavedSearch);
  } catch {
    return [];
  }
}

/**
 * Moves `owner`'s device searches in `ids`, and any presets older clients left
 * in the account's settings, into the account's saved searches: the table the
 * panel, the dashboard and alerts read. A device copy goes only once its search
 * is on the account; a failed one stays for the owner's next pass. Returns how
 * many device searches are now on the account.
 */
export async function migrateSavedSearchesToAccount(
  owner: string,
  ids: ReadonlySet<string>,
  cloudResumeId: (localId: string | undefined) => string | undefined,
): Promise<number> {
  const device = loadLocalSavedSearches(owner).filter(
    (search) => search.ownerProfileId === owner && ids.has(search.id),
  );
  const deviceIds = new Set(device.map((search) => search.id));
  const legacy = (await legacyAccountPresets()).filter((search) => !deviceIds.has(search.id));
  const candidates = [...device, ...legacy].map((search) => {
    const resumeId = cloudResumeId(search.resumeId);
    const { resumeId: _local, ownerProfileId: _owner, ...rest } = search;
    return localToSavedSearch(resumeId ? { ...rest, resumeId } : rest);
  });
  if (candidates.length === 0) return 0;
  const outcome = await loadAndMigrateSavedSearches(candidates, () => false).catch(() => null);
  if (!outcome) return 0;
  const left = new Set(outcome.remaining.map((search) => search.id));
  return device.filter((search) => !left.has(search.id)).length;
}
