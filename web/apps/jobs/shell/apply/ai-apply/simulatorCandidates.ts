import type { AIApplyRun } from './aiApplyApi';

export interface SimulatorCandidate {
  jobId?: string | undefined;
  applicationId?: string | undefined;
  title: string;
  company: string;
}

/** One entry per role in the activity list, for the simulator's picker. */
export function simulatorCandidatesFrom(runs: readonly AIApplyRun[]): SimulatorCandidate[] {
  const out: SimulatorCandidate[] = [];
  const seen = new Set<string>();
  for (const run of runs) {
    const key = `${run.jobId || ''}:${run.applicationId}`;
    if ((!run.jobId && !run.applicationId) || seen.has(key)) continue;
    seen.add(key);
    out.push({
      jobId: run.jobId || undefined,
      applicationId: run.applicationId,
      title: run.jobTitle || 'Role Application',
      company: run.jobCompany || 'Employer',
    });
  }
  return out;
}
