import { listGuestApplications } from './applicationsStore';
import { listGuestResumes } from './resumesStore';
import { listGuestCoverLetters } from './coverLettersStore';
import { listGuestAnswers } from './answersStore';
import { loadLocalSavedSearches } from './savedSearchesLocal';
import type { GuestPendingCounts } from './types';
import {
  readStorageJson,
  removeStorageValue,
  writeStorageJson,
} from '@/shell/jobsGuestPersistenceSeam';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';

export function getPendingGuestCounts(): GuestPendingCounts {
  return {
    applications: listGuestApplications().length,
    resumes: listGuestResumes().length,
    coverLetters: listGuestCoverLetters().length,
    answers: listGuestAnswers().length,
    savedSearches: loadLocalSavedSearches().length,
  };
}

export function formatPendingSummary(counts: GuestPendingCounts): string {
  const parts: string[] = [];
  if (counts.applications > 0) {
    parts.push(`${counts.applications} tracked job${counts.applications === 1 ? '' : 's'}`);
  }
  if (counts.resumes > 0) {
    parts.push(`${counts.resumes} resume${counts.resumes === 1 ? '' : 's'}`);
  }
  if (counts.coverLetters > 0) {
    parts.push(`${counts.coverLetters} cover letter${counts.coverLetters === 1 ? '' : 's'}`);
  }
  if (counts.answers > 0) {
    parts.push(`${counts.answers} answer${counts.answers === 1 ? '' : 's'}`);
  }
  if (counts.savedSearches > 0) {
    parts.push(`${counts.savedSearches} saved search${counts.savedSearches === 1 ? '' : 'es'}`);
  }
  if (parts.length === 0) return '';
  if (parts.length === 1) return parts[0]!;
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(', ')}, and ${parts[parts.length - 1]}`;
}

function pendingNoticeKey(counts: GuestPendingCounts): string {
  return [
    counts.applications,
    counts.resumes,
    counts.coverLetters,
    counts.answers,
    counts.savedSearches,
  ].join(':');
}

export function isGuestSaveNoticeDismissed(): boolean {
  const counts = getPendingGuestCounts();
  const stored = readStorageJson(
    STORAGE_KEYS.GUEST_SYNC_REMINDER_DISMISSED,
    '',
    (v): v is string => typeof v === 'string',
  );
  return stored === pendingNoticeKey(counts);
}

export function dismissGuestSaveNotice(): void {
  writeStorageJson(
    STORAGE_KEYS.GUEST_SYNC_REMINDER_DISMISSED,
    pendingNoticeKey(getPendingGuestCounts()),
  );
}

export function clearGuestSaveNotice(): void {
  removeStorageValue(STORAGE_KEYS.GUEST_SYNC_REMINDER_DISMISSED);
}
