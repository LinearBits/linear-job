import { apiRequestOrThrow } from './platformClient';

// --- Feature access ---

/** Why a Jobs feature is or is not open to this viewer (`GET /api/jobs/access`). */
export type JobsFeatureState = 'granted' | 'upgrade' | 'unavailable' | 'signin';

const FEATURE_STATES: ReadonlySet<string> = new Set([
  'granted',
  'upgrade',
  'unavailable',
  'signin',
]);

/** The server's verdict for one feature; null when it could not be read. */
export async function getJobsFeatureState(
  feature: 'ai_resume' | 'auto_apply' | 'resumes' | 'jobtrace',
): Promise<JobsFeatureState | null> {
  const res = await apiRequestOrThrow<{ features?: Record<string, { state?: unknown }> }>(
    '/api/jobs/access',
  ).catch(() => null);
  const state = res?.features?.[feature]?.state;
  return typeof state === 'string' && FEATURE_STATES.has(state)
    ? (state as JobsFeatureState)
    : null;
}
