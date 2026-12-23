import {
  INTERVIEW_PREP_STORAGE_KEY,
  interviewPrepDraftForBoard,
} from '@/lib/interview/interviewLaunch';
import { pagePath } from '@/lib/navigation/appRoute';
import { writeStorageJson } from '@/shell/jobsGuestPersistenceSeam';

/** Whether a stored meeting link is a LinearBits Interview Room invite. */
export function isInterviewRoomLink(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url, window.location.origin);
    return (
      parsed.origin === window.location.origin &&
      parsed.pathname.endsWith(pagePath('interview')) &&
      parsed.hash.includes('guestToken=')
    );
  } catch {
    return false;
  }
}

/**
 * Seed the interviewer's prep for a freshly created board, the way Learn's own
 * interview list opens a draft, so the console that {@link INTERVIEW_ROOM_PREP_PATH}
 * opens launches that board for this candidate.
 */
export function seedInterviewRoomPrep(
  sessionId: string,
  board: { role: string; company: string; candidate: string },
): void {
  writeStorageJson(INTERVIEW_PREP_STORAGE_KEY, interviewPrepDraftForBoard(sessionId, board));
}

export const INTERVIEW_ROOM_PREP_PATH = `${pagePath('interview')}?view=prep`;
