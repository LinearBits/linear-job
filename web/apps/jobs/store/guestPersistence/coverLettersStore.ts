import { createSyncStore } from '@/shell/jobsGuestPersistenceSeam';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';
import { createGuestStoreLoadSave } from './guestStorePersistence';
import { stampOwner, visibleToViewer } from './guestOwner';
import type { LocalCoverLetter } from './types';
import { isValidCoverLetter } from './validators';

type LettersData = LocalCoverLetter[];

const { load, save } = createGuestStoreLoadSave(
  STORAGE_KEYS.GUEST_COVER_LETTERS,
  isValidCoverLetter,
);

const store = createSyncStore<LettersData>(STORAGE_KEYS.GUEST_COVER_LETTERS, load, save);

export function listGuestCoverLetters(viewer?: string | null): LocalCoverLetter[] {
  return visibleToViewer(store.get(), viewer);
}

export function claimGuestCoverLetters(userId: string, ids?: ReadonlySet<string>): void {
  store.update((prev) => stampOwner(prev, userId, ids));
}

export function deleteGuestCoverLetter(id: string): void {
  store.update((prev) => prev.filter((l) => l.id !== id));
}

export function clearGuestCoverLetters(): void {
  store.set([]);
}
