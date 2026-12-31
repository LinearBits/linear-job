/**
 * Host seam for Linear Jobs settings surfaces (`../linear-job/web/apps/jobs/shell/settings/`).
 * Exposes Learn-owned job board preferences, job-search notification controls,
 * and entitlement checks through the sanctioned `@/shell/` host boundary.
 */
export { JobSearchPreferencesSection } from '../surfaces/account/profile/JobSearchPreferencesSection';
export { JobsNotificationPreferencesSection } from '../surfaces/account/profile/JobsNotificationPreferencesSection';
export { useEntitlements } from '../hooks/useEntitlements';
export {
  DEFAULT_JOB_SEARCH_PREFS,
  DEFAULT_JOB_SEARCH_SIGNALS,
  resetJobSearchPrefs,
  resolveJobSearchSort,
  resolveJobSearchView,
  updateJobSearchPrefs,
  useJobSearchPrefs,
  type JobSearchPrefs,
  type JobSearchSignals,
  type JobSearchSort,
  type JobSearchView,
  type JobSearchWorkMode,
} from '../store/user-prefs/jobSearchPrefs';
