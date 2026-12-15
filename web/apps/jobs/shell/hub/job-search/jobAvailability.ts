import type { JobSummary } from '@jobs/lib/types/jobTypes';

/** Only an active posting can be applied to; gone and unverified ones show as closed. */
export function jobIsClosed(status: JobSummary['status'] | undefined): boolean {
  return status === 'gone' || status === 'unverified';
}

/** The note an unverified posting carries; a gone one is already styled closed. */
export function jobAvailabilityNote(status: JobSummary['status'] | undefined): string | null {
  return status === 'unverified' ? "Unverified · can't apply" : null;
}
