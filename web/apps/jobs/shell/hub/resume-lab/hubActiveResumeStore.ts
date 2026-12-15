import { createSyncStore } from '@/store/createSyncStore';
import { readStorageJson } from '@/store/persistence/storage';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';

const KEY = STORAGE_KEYS.HUB_ACTIVE_RESUME;

/** `undefined` is "never picked one" (a default may be filled in); `null` is "cleared by hand". */
type ActiveResume = string | null | undefined;

function load(): ActiveResume {
  return readStorageJson<ActiveResume>(
    KEY,
    undefined,
    (value): value is ActiveResume => value === null || typeof value === 'string',
  );
}

const store = createSyncStore<ActiveResume>(KEY, load);

/** Resume id the hub matches jobs against; persisted across sessions. */
export function useHubActiveResume(): string | null {
  return store.use() ?? null;
}

export function getHubActiveResume(): string | null {
  return store.get() ?? null;
}

export function setHubActiveResume(id: string | null): void {
  store.set(id);
}
