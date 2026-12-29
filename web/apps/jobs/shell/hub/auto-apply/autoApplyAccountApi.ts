import { apiRequestOrThrow } from '@jobs/platform/api/platformClient';
import type { CreditLedgerEntry } from '@jobs/lib/types/jobTypes';

async function request<T>(path: string, init: RequestInit = {}): Promise<T | null> {
  return apiRequestOrThrow<T | null>(path, init);
}

export { getJobsFeatureState, type JobsFeatureState } from '@jobs/platform/api/jobsFeatureAccess';

// --- Credits ---

/** `GET /api/jobs/credits` — the only source of the application-credit balance. */
export interface JobsCredits {
  aiApplyTrial?: { limit: number; balance: number; reserved: number; availableBalance: number };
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
    aiApplyTrial?: JobsCredits['aiApplyTrial'];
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
    ...(res.aiApplyTrial ? { aiApplyTrial: res.aiApplyTrial } : {}),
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
