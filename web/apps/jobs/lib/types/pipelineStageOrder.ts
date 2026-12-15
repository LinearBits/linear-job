import type { ApplicationStatus } from './jobTypes';

/** Pipeline order; closed outcomes share the last rank. */
const STAGE_RANK: Record<ApplicationStatus, number> = {
  tentative: -1,
  no_response: 4,
  saved: 0,
  applied: 1,
  interviewing: 2,
  offer: 3,
  accepted: 4,
  rejected: 4,
  withdrawn: 4,
};

/**
 * True when moving a tracked application from `current` to `next` goes
 * forward. Imports and re-saves use it so they never move a role back (an
 * Offer to Applied) or reopen a closed one into the active pipeline.
 */
export function isStagePromotion(current: ApplicationStatus, next: ApplicationStatus): boolean {
  return current !== 'tentative' && next !== 'tentative' && STAGE_RANK[next] > STAGE_RANK[current];
}
