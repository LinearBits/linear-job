import { platformFetchResult } from '@jobs/platform/api/platformClient';
import type { CompanyProfile, JobsResult } from '@jobs/lib/types/jobTypes';

/** Public company profile for a job-board id (logo, size, funding, enrichment state). */
export async function getCompanyProfile(boardId: string): Promise<JobsResult<CompanyProfile>> {
  const res = await platformFetchResult<CompanyProfile>(
    `/api/jobs/companies/${encodeURIComponent(boardId)}/profile`,
  );
  if (!res.ok) return res;
  if (!res.data) return { ok: false, status: res.status, error: 'Company profile was empty' };
  return { ok: true, data: res.data };
}
