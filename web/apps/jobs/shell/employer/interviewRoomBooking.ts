import { EmployerApiError, type EmployerInterview } from '@jobs/platform/api/employerApi';

/**
 * What became of the Interview Room made for an interview that then failed to
 * save: the interview was saved after all (the response was lost), the room
 * was removed, or it is kept so the next attempt reuses it instead of making
 * another.
 */
export type RoomSettlement =
  | { kind: 'scheduled'; interview: EmployerInterview }
  | { kind: 'removed' }
  | { kind: 'kept' };

/** A 4xx (other than a proxy timeout) is the server refusing: nothing was saved. */
function interviewWasRefused(error: unknown): boolean {
  return (
    error instanceof EmployerApiError &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 408
  );
}

/**
 * Settle the room made for a failed save, so a failed schedule never leaves
 * a board behind. A refused save removes it. A save that may have landed (no
 * response, a 5xx) is checked against the applicant's interviews first:
 * deleting a room an interview already links to would send the candidate a
 * dead link.
 */
export async function settleRoomAfterFailedSchedule({
  error,
  roomId,
  link,
  listInterviews,
  deleteRoom,
}: {
  error: unknown;
  roomId: string;
  link: string;
  listInterviews: () => Promise<EmployerInterview[]>;
  deleteRoom: (id: string) => Promise<{ ok: boolean }>;
}): Promise<RoomSettlement> {
  if (!interviewWasRefused(error)) {
    let interviews: EmployerInterview[];
    try {
      interviews = await listInterviews();
    } catch {
      return { kind: 'kept' };
    }
    const saved = interviews.find((interview) => interview.meetingUrl === link);
    if (saved) return { kind: 'scheduled', interview: saved };
  }
  try {
    const removed = await deleteRoom(roomId);
    return removed.ok ? { kind: 'removed' } : { kind: 'kept' };
  } catch {
    return { kind: 'kept' };
  }
}
