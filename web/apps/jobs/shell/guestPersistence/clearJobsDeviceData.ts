import { safeLocalStorage } from '@/lib/persistence/safeStorage';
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

const SKILL_PREP_PREFIX = 'jobs.resume.skillprep.practised.v1.';

/**
 * Removes every Jobs record kept in this browser outside an account: guest
 * tracked jobs, résumés (with their files, drafts and history), letters,
 * answers and device saved searches, whichever account's leftovers they are.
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

  return { filesCleared: await deleteGuestResumeDatabase() };
}
