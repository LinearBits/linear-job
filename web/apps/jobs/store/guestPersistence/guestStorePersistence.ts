import { readStorageJson, type StorageKey } from '@/shell/jobsGuestPersistenceSeam';
import { tryWriteGuestJson } from './guestSaveFailure';

/** Bump when persisted guest-store item shapes change. */
export const GUEST_STORE_SCHEMA_VERSION = 1;

export interface GuestStoreBlob<T> {
  schemaVersion: number;
  items: T[];
}

export type GuestStoreItemValidator<T> = (value: unknown) => value is T;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Valid rows, first copy of each `id` kept: two tabs saving at once can write a
 * row twice, which would list it twice and migrate it twice on sign-in.
 */
function validUniqueItems<T>(rows: unknown[], validateItem: GuestStoreItemValidator<T>): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const row of rows) {
    if (!validateItem(row)) continue;
    const id = isRecord(row) && typeof row.id === 'string' ? row.id : null;
    if (id !== null) {
      if (seen.has(id)) continue;
      seen.add(id);
    }
    out.push(row);
  }
  return out;
}

/**
 * Parse a versioned guest-store blob from localStorage; invalid and repeated
 * rows are dropped.
 */
export function parseGuestStoreItems<T>(
  raw: unknown,
  validateItem: GuestStoreItemValidator<T>,
): T[] {
  if (!isRecord(raw)) return [];

  const items = raw.items;
  if (!Array.isArray(items)) return [];
  return validUniqueItems(items, validateItem);
}

export function toGuestStoreBlob<T>(items: T[]): GuestStoreBlob<T> {
  return { schemaVersion: GUEST_STORE_SCHEMA_VERSION, items };
}

export function loadGuestStoreItems<T>(
  key: StorageKey,
  validateItem: GuestStoreItemValidator<T>,
): T[] {
  const raw = readStorageJson<unknown>(key, null);
  if (raw == null) return [];
  return parseGuestStoreItems(raw, validateItem);
}

export function createGuestStoreLoadSave<T>(
  key: StorageKey,
  validateItem: GuestStoreItemValidator<T>,
): { load: () => T[]; save: (items: T[]) => void } {
  return {
    load: () => loadGuestStoreItems(key, validateItem),
    // A refused write (storage full or blocked) is published by guestSaveFailure.
    save: (items) => {
      tryWriteGuestJson(key, toGuestStoreBlob(items));
    },
  };
}
