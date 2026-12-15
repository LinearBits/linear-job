import { createSyncStore } from '@/store/createSyncStore';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';
import { createGuestStoreLoadSave } from './guestStorePersistence';
import type { LocalCoverLetter } from './types';
import { isValidCoverLetter } from './validators';

type LettersData = LocalCoverLetter[];

const { load, save } = createGuestStoreLoadSave(
  STORAGE_KEYS.GUEST_COVER_LETTERS,
  isValidCoverLetter,
);

const store = createSyncStore<LettersData>(STORAGE_KEYS.GUEST_COVER_LETTERS, load, save);

export function listGuestCoverLetters(): LocalCoverLetter[] {
  return store.get();
}

export function deleteGuestCoverLetter(id: string): void {
  store.update((prev) => prev.filter((l) => l.id !== id));
}

export function clearGuestCoverLetters(): void {
  store.set([]);
}
