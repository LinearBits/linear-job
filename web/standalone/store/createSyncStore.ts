import {
  createSyncStore as createSyncStoreCore,
  type StoreSaver,
  type SyncStore,
} from '@linearbits/shared/store/createSyncStore';
import { writeStorageJson } from './persistence/storage';

export type { StoreSaver, SyncStore };

export function createSyncStore<T>(
  key: string,
  load: () => T,
  save: StoreSaver<T> = (value) => {
    writeStorageJson(key, value);
  },
): SyncStore<T> {
  return createSyncStoreCore(load, save, { storageKey: key, reload: load });
}

export function createMemoryStore<T>(initial: T): SyncStore<T> {
  return createSyncStoreCore(
    () => initial,
    () => {},
  );
}
