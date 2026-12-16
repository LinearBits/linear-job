/**
 * Every localStorage key the Jobs module writes.
 *
 * All of them live under `linear-pad:jobs:` so none can collide with Learn's own
 * `linear-pad:` keys (Learn has a guest prep-plan store and a sync-reminder flag
 * of its own). Changing a value silently drops what visitors saved under it, so
 * treat the strings as an on-disk contract.
 */

const NS = 'linear-pad:jobs';
const keyPart = (part: string | number): string => {
  if (typeof part === 'number') return Number.isFinite(part) ? String(Math.round(part)) : '0';
  return part.trim().replace(/\s+/g, '-');
};
const k = (...parts: (string | number)[]): string => [NS, ...parts.map(keyPart)].join(':');

export const STORAGE_KEYS = {
  /** Only an encrypted envelope. The archive id is random and contains no filename. */
  PRIVATE_TRACKER_DRAFT: (fileId: string) => k('private-tracker-v1', fileId),
  // hub
  HUB_ACTIVE_RESUME: k('hub-active-resume'),
  HUB_SAVED_SEARCHES: k('hub-saved-searches'),
  HUB_JOBS_DENSITY: k('hub-jobs-density'),
  HUB_JOB_DISCOVERY_PREFERENCES: k('hub-job-discovery-preferences'),
  /** Last Near me place (label + coarse city filter string). No GPS until user clicks again. */
  HUB_NEARBY_LOCATION: k('hub-nearby-location'),
  /** Last state chosen in the Work Search Record export dialog. */
  HUB_WORK_SEARCH_STATE: k('hub-work-search-state'),
  /** Last selected Python resume parser. */
  RESUME_PARSER: k('resume-parser'),
  /** Resume editor form column width % (xl+); preview gets the remainder. */
  /** Character limit the answer editors measure against (255 / 500 / 1,000 / 2,000). */
  ANSWER_CHAR_LIMIT: k('answer-char-limit'),
  EMPLOYER_CANDIDATE_VIEWS: (organizationId: string) =>
    k('employer-candidate-views', organizationId),
  EMPLOYER_JOB_DRAFT: (organizationId: string) => k('employer-job-draft', organizationId),
  EMPLOYER_SETTINGS_DRAFT: (organizationId: string) => k('employer-settings-draft', organizationId),

  // guest persistence (local-only until sign-in migration)
  GUEST_APPLICATIONS: k('guest-applications'),
  GUEST_RESUMES: k('guest-resumes'),
  /** Guest résumé id → the account copy already uploaded, so a migration retry never uploads twice. */
  GUEST_RESUME_UPLOADS: k('guest-resume-uploads'),
  GUEST_COVER_LETTERS: k('guest-cover-letters'),
  GUEST_ANSWERS: k('guest-answers'),
  GUEST_SYNC_REMINDER_DISMISSED: k('guest-sync-reminder-dismissed'),
} as const;
