import { getApplicantProfile } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { listAllApplicationsStrict, type Application } from '@jobs/shell/jobs/data/jobsApi';
import { listGuestApplicationsAsApi } from '@jobs/store/guestPersistence/applicationsStore';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';
import { isStateCode, type StateCode } from './stateRegistry';

/** Impure edges of the export: complete-history fetch and claimant-name prefill. */

export type ApplicationsForExport =
  | { ok: true; applications: Application[] }
  | { ok: false; error: string };

/**
 * Load the FULL history the export will be built from. Guests read the
 * complete localStorage mirror; signed-in users walk the API to exhaustion via
 * the fail-closed strict fetch — a partial list must never silently become a
 * work-search record.
 */
export async function fetchAllApplicationsForExport(opts: {
  signedIn: boolean;
  onProgress?: (loaded: number, total: number) => void;
}): Promise<ApplicationsForExport> {
  if (!opts.signedIn) {
    return { ok: true, applications: listGuestApplicationsAsApi() };
  }
  const res = await listAllApplicationsStrict(opts.onProgress);
  return res.ok ? { ok: true, applications: res.applications } : res;
}

/** Profile display name for the claimant inputs; '' for guests or on any failure. */
export async function loadClaimantName(signedIn: boolean): Promise<string> {
  if (!signedIn) return '';
  try {
    const profile = await getApplicantProfile();
    return profile?.fullName?.trim() ?? '';
  } catch {
    return '';
  }
}

/** The claimant's remembered state, shared by the page and the export dialog. */
export function readSavedWorkSearchState(): StateCode {
  try {
    const saved = localStorage.getItem(STORAGE_KEYS.HUB_WORK_SEARCH_STATE);
    if (saved && isStateCode(saved)) return saved;
  } catch {
    // Storage unavailable — fall through to the default.
  }
  return 'IL';
}

export function saveWorkSearchState(code: StateCode): void {
  try {
    localStorage.setItem(STORAGE_KEYS.HUB_WORK_SEARCH_STATE, code);
  } catch {
    // Persisting the choice is best-effort.
  }
}
