import { createSyncStore } from '@/store/createSyncStore';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';
import { createGuestStoreLoadSave } from './guestStorePersistence';
import type { LocalAnswer } from './types';
import { isValidAnswer } from './validators';

type AnswersData = LocalAnswer[];

const { load, save } = createGuestStoreLoadSave(STORAGE_KEYS.GUEST_ANSWERS, isValidAnswer);

const store = createSyncStore<AnswersData>(STORAGE_KEYS.GUEST_ANSWERS, load, save);

export function listGuestAnswers(): LocalAnswer[] {
  return store.get();
}

export function deleteGuestAnswer(id: string): void {
  store.update((prev) => prev.filter((a) => a.id !== id));
}

export function clearGuestAnswers(): void {
  store.set([]);
}
