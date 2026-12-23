import { createSyncStore } from '@/shell/jobsGuestPersistenceSeam';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';
import { createGuestStoreLoadSave } from './guestStorePersistence';
import { stampOwner, visibleToViewer } from './guestOwner';
import type { LocalAnswer } from './types';
import { isValidAnswer } from './validators';

type AnswersData = LocalAnswer[];

const { load, save } = createGuestStoreLoadSave(STORAGE_KEYS.GUEST_ANSWERS, isValidAnswer);

const store = createSyncStore<AnswersData>(STORAGE_KEYS.GUEST_ANSWERS, load, save);

export function listGuestAnswers(viewer?: string | null): LocalAnswer[] {
  return visibleToViewer(store.get(), viewer);
}

export function claimGuestAnswers(userId: string, ids?: ReadonlySet<string>): void {
  store.update((prev) => stampOwner(prev, userId, ids));
}

export function deleteGuestAnswer(id: string): void {
  store.update((prev) => prev.filter((a) => a.id !== id));
}

export function clearGuestAnswers(): void {
  store.set([]);
}
