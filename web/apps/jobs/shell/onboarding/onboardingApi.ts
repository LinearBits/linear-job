import { apiRequestOrThrow } from '@jobs/platform/api/platformClient';

/** Applicant-profile answers nearly every application form asks for (`vaultMissing`). */
export type VaultEssential = 'workAuthorized' | 'needsSponsorship' | 'phone' | 'location';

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
  /** Work authorization, sponsorship, phone and location are all answered. */
  vault?: boolean;
  /** The essentials still unanswered, in form order. */
  vaultMissing?: VaultEssential[];
  /** A Job Companion has connected with a live key. */
  companion?: boolean;
}

/** The server's step order (`steps` in the setup status). */
export const SETUP_STEPS = [
  'resume',
  'preferences',
  'vault',
  'matching',
  'companion',
  'kit',
] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

/**
 * How the Companion step counts: `required` where the Job Companion runs,
 * `optional` where it may not (it never holds up "all set" there), `hidden`
 * when the extension is switched off for this site.
 */
export type CompanionStepMode = 'required' | 'optional' | 'hidden';

export async function getSetupStatus(): Promise<SetupStatus> {
  const res = await apiRequestOrThrow<{ status: SetupStatus }>('/api/jobs/setup-status');
  return res.status;
}

/** The steps that count toward "N of M done" for this browser. */
export function countedSetupSteps(companion: CompanionStepMode = 'required'): SetupStep[] {
  return SETUP_STEPS.filter((step) => step !== 'companion' || companion === 'required');
}

export function isSetupStepDone(status: SetupStatus, step: SetupStep): boolean {
  return status[step] === true;
}

export function setupDoneCount(
  status: SetupStatus,
  companion: CompanionStepMode = 'required',
): number {
  return countedSetupSteps(companion).filter((step) => isSetupStepDone(status, step)).length;
}
