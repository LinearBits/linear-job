import { eachStorageKey, safeLocalStorage } from '@/lib/persistence/safeStorage';
import { clearGuestAnswers } from '@jobs/store/guestPersistence/answersStore';
import { clearGuestApplications } from '@jobs/store/guestPersistence/applicationsStore';
import { clearGuestCoverLetters } from '@jobs/store/guestPersistence/coverLettersStore';
import { clearGuestSaveNotice } from '@jobs/store/guestPersistence/pendingSummary';
import { deleteGuestResumeDatabase } from '@jobs/store/guestPersistence/resumeFiles';
import {
  clearGuestResumes,
  listGuestResumeIdsOnDevice,
} from '@jobs/store/guestPersistence/resumesStore';
import { clearLocalSavedSearches } from '@jobs/store/guestPersistence/savedSearchesLocal';
import { isLocalId } from '@jobs/lib/persistence/localId';
import { forgetResumeHistory } from '@jobs/shell/resumes/history/resumeHistory';
import { forgetTargetJob } from '@jobs/shell/resumes/studio/targetJob';
import {
  getHubActiveResume,
  setHubActiveResume,
} from '@jobs/shell/hub/resume-lab/hubActiveResumeStore';
import {
  INTERVIEW_PAD_KEY,
  JOBS_UI_PREFS_KEY,
  OFFER_COMPARE_KEY,
} from '@jobs/store/jobsAccountScope';
import { clearSyncedNoteCopies } from '@jobs/shell/deviceNotes/deviceNotesLocal';

const SKILL_PREP_PREFIX = 'jobs.resume.skillprep.practised.v1.';

/** Per-résumé records of guest résumés, including ones whose résumé is already gone. */
const GUEST_RESUME_RECORD_PREFIXES = [
  'jobs.resume.history.v1.local-',
  'jobs.resume.draft.v1.local-',
  'jobs.resume.target.v1.local-',
  `${SKILL_PREP_PREFIX}local-`,
];

/**
 * The signed-out visitor's copies: an account keeps its own under
 * `${base}:account:${id}` (see scopedJobsKey) and role notes under its user id.
 */
const GUEST_SCOPE_KEYS = [OFFER_COMPARE_KEY, INTERVIEW_PAD_KEY, JOBS_UI_PREFS_KEY];
const GUEST_ROLE_NOTE_PREFIX = 'jobs.roleNote.v2.guest.';

function removeGuestScopeRecords(): void {
  eachStorageKey([...GUEST_RESUME_RECORD_PREFIXES, GUEST_ROLE_NOTE_PREFIX], (key, storage) => {
    try {
      storage.removeItem(key);
    } catch {
      // Storage that refuses the removal holds nothing to clear.
    }
  });
  const storage = safeLocalStorage();
  for (const key of GUEST_SCOPE_KEYS) {
    try {
      storage?.removeItem(key);
    } catch {
      // As above.
    }
  }
}

/**
 * Removes every Jobs record kept in this browser outside an account: guest
 * tracked jobs, résumés (with their files, drafts and history), letters,
 * answers and device saved searches, whichever account's leftovers they are,
 * and the signed-out visitor's offers, interview pad, role notes and UI prefs.
 * Accounts' role notes and interview pads already saved to the account are
 * cleared too; one not saved yet stays for that account's next visit.
 * `filesCleared` is false when the résumé file database could not be deleted yet.
 */
export async function clearJobsDeviceData(): Promise<{ filesCleared: boolean }> {
  for (const id of listGuestResumeIdsOnDevice()) {
    forgetResumeHistory(id);
    forgetTargetJob(id);
    try {
      safeLocalStorage()?.removeItem(`${SKILL_PREP_PREFIX}${id}`);
    } catch {
      // Storage that refuses the removal holds nothing to clear.
    }
  }
  const active = getHubActiveResume();
  if (active && isLocalId(active)) setHubActiveResume(null);

  clearGuestApplications();
  clearGuestResumes();
  clearGuestCoverLetters();
  clearGuestAnswers();
  clearLocalSavedSearches();
  clearGuestSaveNotice();
  removeGuestScopeRecords();
  clearSyncedNoteCopies();

  return { filesCleared: await deleteGuestResumeDatabase() };
}
