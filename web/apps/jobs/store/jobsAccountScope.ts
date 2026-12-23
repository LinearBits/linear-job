/**
 * Which account this device's Jobs conveniences belong to: hidden companies,
 * recent searches, recently viewed roles, the Near me place, and the other
 * per-viewer preferences. Each lives under its own key per account, so on a
 * shared browser the next person to sign in (or a signed-out visitor) never
 * sees, or searches with, the last person's choices.
 *
 * The scope is module state, like the scratch pad's: the Jobs layout sets it
 * during render, before any page under it reads a preference, and the readers
 * re-read when it changes. Until auth settles it is the last verified account
 * on this browser (AuthProvider's owner hint); with no hint nothing is written,
 * so a signed-in member's cold load never files a viewed role or a hidden
 * company under the signed-out visitor's key.
 */

import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import { readSignedInOwner } from '@/shell/jobsGuestPersistenceSeam';
import { setNotificationAccountScopeResolver } from '@jobs/platform/api/notificationApi';

const GUEST = 'guest';

/** The Jobs UI preferences' base key (hidden companies, recents, pay target…). */
export const JOBS_UI_PREFS_KEY = 'linearbits:jobs:ui-prefs:v1';

/** Offer Comparison's typed offers. */
export const OFFER_COMPARE_KEY = 'linearbits:jobs:offer-compare:v1';
/** The interview prep pad: pitch notes, questions to ask, debrief. */
export const INTERVIEW_PAD_KEY = 'jobs.interviewPrepPad.v1';

interface JobsAccountScopeState {
  scope: string;
  writable: boolean;
  verified: boolean;
  impersonating: boolean;
}

const DEFAULT_SCOPE: JobsAccountScopeState = {
  scope: GUEST,
  writable: true,
  verified: false,
  impersonating: false,
};

const JOBS_ACCOUNT_SCOPE_TOKEN = createRuntimeToken<JobsAccountScopeState>('jobs/account-scope');

function getScopeState(runtime: AppRuntime): JobsAccountScopeState {
  return runtime.get(JOBS_ACCOUNT_SCOPE_TOKEN, (rt) => {
    const state: JobsAccountScopeState = { ...DEFAULT_SCOPE };
    setNotificationAccountScopeResolver(() => state.scope, rt);
    rt.onAccountReset(() => {
      Object.assign(state, DEFAULT_SCOPE);
    });
    return state;
  });
}

export function jobsPreferenceAccess(runtime: AppRuntime = currentAppRuntime()) {
  const state = getScopeState(runtime);
  if (state.impersonating || !state.writable) return 'readonly';
  return state.verified ? 'account' : 'local';
}

/** `userId` for a signed-in account, 'guest' otherwise. */
export function jobsAccountScope(runtime: AppRuntime = currentAppRuntime()): string {
  return getScopeState(runtime).scope;
}

/** False while the account is still unknown: callers keep changes in memory only. */
export function jobsAccountScopeWritable(runtime: AppRuntime = currentAppRuntime()): boolean {
  return getScopeState(runtime).writable;
}

/**
 * The storage key for `base` in the current account. A signed-out visitor
 * keeps the base key itself, so guest data (and every test) reads where it
 * always has; an account gets its own key.
 */
export function scopedJobsKey(base: string, account: string = GUEST): string {
  return account === GUEST ? base : `${base}:account:${account}`;
}

/** The auth answer the scope is resolved from (a subset of `useAuth()`). */
export interface JobsAuthState {
  configured: boolean;
  loading: boolean;
  authUnavailable?: boolean | undefined;
  userId: string | null;
  isAnonymous: boolean;
  impersonating: boolean;
}

/**
 * Points the Jobs conveniences at the account auth reports. Until auth gives a
 * definite answer (still loading, or `/api/auth/me` failed, which reads as an
 * anonymous visitor) the scope is the last verified account on this browser,
 * and with none known nothing is written.
 */
export function setJobsAccountScope(
  auth: JobsAuthState,
  runtime: AppRuntime = currentAppRuntime(),
): string {
  const state = getScopeState(runtime);
  const impersonating = Boolean(auth.impersonating);
  let scope = GUEST;
  let writable = true;
  let verified = false;
  if (auth.configured && (auth.loading || auth.authUnavailable)) {
    const hint = readSignedInOwner()?.trim() || null;
    scope = hint ?? GUEST;
    writable = hint !== null;
  } else {
    const account = auth.configured && !auth.isAnonymous && auth.userId ? auth.userId : null;
    verified = Boolean(account);
    scope = account ?? GUEST;
  }
  if (state) {
    state.scope = scope;
    state.writable = writable;
    state.verified = verified;
    state.impersonating = impersonating;
  }
  return scope;
}

/** Test helper: back to the signed-out scope on the given runtime. */
export function resetJobsAccountScopeForTests(runtime: AppRuntime = currentAppRuntime()): void {
  Object.assign(getScopeState(runtime), DEFAULT_SCOPE);
}
