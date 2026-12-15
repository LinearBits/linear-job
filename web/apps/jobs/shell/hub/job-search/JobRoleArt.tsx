import { ROLE_VISUALS } from '@jobs/design/roleVisuals';
import { hueForName } from '@jobs/design/jobsHue';
import type { JobSummary } from '@jobs/shell/jobs/data/jobsApi';

export function jobAccent(job: Pick<JobSummary, 'roleCategory' | 'companyName'>) {
  return (
    ROLE_VISUALS[job.roleCategory as keyof typeof ROLE_VISUALS]?.hue ?? hueForName(job.companyName)
  );
}
