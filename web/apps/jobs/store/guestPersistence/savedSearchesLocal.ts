/**
 * Device-local saved job searches (store layer — no shell imports).
 * Server sync lives in `shell/hub/savedSearchesSync.ts`.
 */
import { createSyncStore } from '@/store/createSyncStore';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';
import { createGuestStoreLoadSave } from './guestStorePersistence';
import type { LocalSavedSearch } from './types';
import { isValidSavedSearch } from './validators';

export type { LocalSavedSearch };

type SavedSearchesData = LocalSavedSearch[];

const { load, save } = createGuestStoreLoadSave(
  STORAGE_KEYS.HUB_SAVED_SEARCHES,
  isValidSavedSearch,
);

const store = createSyncStore<SavedSearchesData>(STORAGE_KEYS.HUB_SAVED_SEARCHES, load, save);

export function loadLocalSavedSearches(): LocalSavedSearch[] {
  return store.get();
}

export function persistLocalSavedSearches(list: LocalSavedSearch[]): void {
  store.set(list);
}

export function clearLocalSavedSearches(): void {
  store.set([]);
}
