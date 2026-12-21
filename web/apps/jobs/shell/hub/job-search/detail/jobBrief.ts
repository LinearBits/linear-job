import { departmentLabel } from '@jobs/shell/jobs/data/jobLabels';
import {
  formatJobLocation,
  jobWorkMode,
  WORK_MODE_LABELS,
} from '@jobs/shell/jobs/data/jobLocation';
import type { JobDetail, JobMatch } from '@jobs/shell/jobs/data/jobsApi';

/** The role in a few lines of plain text, for the clipboard. */
export function jobBriefText(job: JobDetail, match: JobMatch | null): string {
  const location = formatJobLocation(job.location);
  const workMode = jobWorkMode(job);
  const lines = [
    `${job.title} at ${job.companyName}`,
    [
      job.department ? departmentLabel(job.department) : '',
      location.places.join('; ') || job.location,
      workMode ? WORK_MODE_LABELS[workMode] : '',
    ]
      .filter(Boolean)
      .join(' · '),
    match
      ? `${match.score}% resume match · ${match.matchedSkills.length} strengths · ${match.missingSkills.length} gaps`
      : '',
    job.applyUrl,
  ].filter(Boolean);
  return lines.join('\n');
}
