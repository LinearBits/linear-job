import { apiRequestOrThrow } from '@jobs/platform/api/platformClient';

/** How far the candidate is through the guided setup (`GET /api/jobs/setup-status`). */
export interface SetupStatus {
  resume: boolean;
  preferences: boolean;
  applyInbox: boolean;
  aiApply: boolean;
  aiApplyMode: string;
  aiApplyEntitled?: boolean;
  /** The matching pass is on: AI Apply is on in manual mode by default, so this is the real choice. */
  matching: boolean;
  kit: boolean;
}

export const SETUP_STEPS = ['resume', 'preferences', 'matching', 'kit'] as const;

export async function getSetupStatus(): Promise<SetupStatus> {
  const res = await apiRequestOrThrow<{ status: SetupStatus }>('/api/jobs/setup-status');
  return res.status;
}

export function setupDoneCount(status: SetupStatus): number {
  return SETUP_STEPS.filter((step) => status[step]).length;
}
