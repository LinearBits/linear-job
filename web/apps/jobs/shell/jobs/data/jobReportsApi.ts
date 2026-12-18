import { platformFetchResult } from '@jobs/platform/api/platformClient';

export type JobReportReason = 'closed' | 'ghost' | 'scam' | 'misleading' | 'duplicate' | 'other';

export const JOB_REPORT_REASONS: Array<{ value: JobReportReason; label: string }> = [
  { value: 'closed', label: 'The role is closed or filled' },
  { value: 'ghost', label: 'Nobody is hiring for it (ghost job)' },
  { value: 'scam', label: 'It looks like a scam' },
  { value: 'misleading', label: 'Pay, location or details are wrong' },
  { value: 'duplicate', label: 'It duplicates another posting' },
  { value: 'other', label: 'Something else' },
];

export interface JobReportResult {
  jobId: string;
  reason: JobReportReason;
  ghostScore: number;
}

/** Reports a catalog posting. One report per member and posting; sending again replaces the reason. */
export function reportJobPosting(jobId: string, reason: JobReportReason, details: string) {
  return platformFetchResult<JobReportResult>(
    `/api/jobs/jobs/${encodeURIComponent(jobId)}/report`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason, details: details.trim() }),
    },
  );
}
