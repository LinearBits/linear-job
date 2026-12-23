/**
 * Device-local saved job searches (store layer — no shell imports).
 * Server sync lives in `shell/hub/shared/savedSearchesSync.ts`.
 */
import { createSyncStore } from '@/shell/jobsGuestPersistenceSeam';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';
import { createGuestStoreLoadSave } from './guestStorePersistence';
import { stampOwner, visibleToViewer } from './guestOwner';
import type { LocalSavedSearch } from './types';
import { isValidSavedSearch } from './validators';

export type { LocalSavedSearch };

type SavedSearchesData = LocalSavedSearch[];

const { load, save } = createGuestStoreLoadSave(
  STORAGE_KEYS.HUB_SAVED_SEARCHES,
  isValidSavedSearch,
);

const store = createSyncStore<SavedSearchesData>(STORAGE_KEYS.HUB_SAVED_SEARCHES, load, save);

/** The searches `viewer` may see: the guest's own, plus that account's leftovers. */
export function loadLocalSavedSearches(viewer?: string | null): LocalSavedSearch[] {
  return visibleToViewer(store.get(), viewer);
}

/** Replaces the signed-out guest's searches; ones a sign-in left for an account stay. */
export function persistLocalSavedSearches(list: LocalSavedSearch[]): void {
  const ids = new Set(list.map((search) => search.id));
  store.update((prev) => [
    ...list,
    ...prev.filter((search) => search.ownerProfileId && !ids.has(search.id)),
  ]);
}

export function claimLocalSavedSearches(userId: string, ids?: ReadonlySet<string>): void {
  store.update((prev) => stampOwner(prev, userId, ids));
}

export function removeLocalSavedSearches(ids: ReadonlySet<string>): void {
  if (ids.size === 0) return;
  store.update((prev) => prev.filter((search) => !ids.has(search.id)));
}

export function clearLocalSavedSearches(): void {
  store.set([]);
}
