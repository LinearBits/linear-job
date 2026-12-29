import { fetchJob, getApplication } from '@jobs/shell/jobs/data/jobsApi';
import type { Application } from '@jobs/lib/types/jobTypes';
import { MAX_JOB_DESCRIPTION, type TargetJob } from './targetJob';

export async function trackedTarget(row: Application): Promise<Omit<TargetJob, 'updatedAt'>> {
  const app = row.detailOmitted ? await getApplication(row.id) : row;
  if (!app) throw new Error('This saved job is no longer available.');
  let description = app.capturedDescription?.trim() ?? '';
  if (!description && app.jobId) {
    const result = await fetchJob(app.jobId);
    if (!result.ok && result.reason !== 'not_found') {
      throw new Error('Could not load job description. Check your connection and try again.');
    }
    if (result.ok) description = result.job.description.trim();
  }
  return {
    role: app.jobTitle,
    company: app.jobCompany,
    description: description.slice(0, MAX_JOB_DESCRIPTION),
    focus: '',
    jobId: app.jobId || undefined,
  };
}
