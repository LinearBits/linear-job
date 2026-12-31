import {
  platformFetchStatus,
  requireDocument,
  type FetchResult,
} from '@linearbits/shared/api/client';

/**
 * Jobs platform overview KPIs shared by the Admin Dashboard summary and the
 * sibling `../linear-job/web/jobsPlatform` operator console.
 */
export type JobsKpis = {
  generatedAt: string;
  candidates: {
    applications: number;
    applications7d: number;
    resumes: number;
    activeExtensionTokens: number;
  };
  employers: {
    organizations: number;
    verified: number;
    manualPending: number;
    publishedPostings: number;
    submissions7d: number;
  };
  credits: { spent30d: number; granted30d: number };
  outbox: {
    notificationPending: number;
    notificationDead: number;
    forwardPending: number;
    forwardStuck: number;
    emailApplyNeedsReview: number;
  };
  aiApply?: {
    queued: number;
    running: number;
    needsUser: number;
    failed24h: number;
    submitted24h: number;
    activeCooldowns: number;
  };
};

const INVALID = 'The Jobs API returned an unexpected response.';

export async function fetchJobsKpis(): Promise<FetchResult<JobsKpis>> {
  const res = await platformFetchStatus<JobsKpis>('/api/jobs/admin/kpis');
  return requireDocument(res, ['candidates', 'employers', 'credits', 'outbox'], INVALID);
}
