import { apiRequestOrThrow } from '@jobs/platform/api/platformClient';
import type { CreditLedgerEntry } from '@jobs/lib/types/jobTypes';

async function request<T>(path: string, init: RequestInit = {}): Promise<T | null> {
  return apiRequestOrThrow<T | null>(path, init);
}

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
  const res = await request<{ features?: Record<string, { state?: unknown }> }>(
    '/api/jobs/access',
  ).catch(() => null);
  const state = res?.features?.[feature]?.state;
  return typeof state === 'string' && FEATURE_STATES.has(state)
    ? (state as JobsFeatureState)
    : null;
}

// --- Credits ---

/** `GET /api/jobs/credits` — the only source of the application-credit balance. */
export interface JobsCredits {
  /** Total credits, including credits held by open runs. */
  balance: number;
  availableBalance: number;
  reserved: number;
  /** Staff and unlimited plans: no balance applies. */
  unlimited: boolean;
  /** Credits granted each month on the current plan; null when the server omits it. */
  monthlyAllowance: number | null;
  ledger: CreditLedgerEntry[];
  ledgerUnavailable: boolean;
}

export async function getCredits(applicationId?: string): Promise<JobsCredits> {
  const path = applicationId
    ? `/api/jobs/credits?applicationId=${encodeURIComponent(applicationId)}`
    : '/api/jobs/credits';
  const res = await request<{
    balance?: unknown;
    availableBalance?: unknown;
    reserved?: unknown;
    unlimited?: unknown;
    monthlyAllowance?: unknown;
    ledger?: unknown;
    ledgerUnavailable?: unknown;
  }>(path);
  if (!res) throw new Error('Credits unavailable');
  const raw = typeof res.balance === 'number' && Number.isFinite(res.balance) ? res.balance : 0;
  const unlimited = res.unlimited === true;
  return {
    // Infinity, not 0, so a caller that only checks `balance === 0` never blocks staff.
    balance: unlimited ? Number.POSITIVE_INFINITY : raw,
    availableBalance: unlimited
      ? Number.POSITIVE_INFINITY
      : typeof res.availableBalance === 'number' && Number.isFinite(res.availableBalance)
        ? res.availableBalance
        : raw,
    reserved: typeof res.reserved === 'number' && Number.isFinite(res.reserved) ? res.reserved : 0,
    unlimited,
    monthlyAllowance:
      typeof res.monthlyAllowance === 'number' && Number.isFinite(res.monthlyAllowance)
        ? res.monthlyAllowance
        : null,
    ledger: Array.isArray(res.ledger) ? (res.ledger as CreditLedgerEntry[]) : [],
    ledgerUnavailable: res.ledgerUnavailable === true,
  };
}
