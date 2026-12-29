import { platformFetchResult } from '@jobs/platform/api/platformClient';
import type { Application } from '@jobs/lib/types/jobTypes';

/**
 * Pipeline-wide status breakdown, independent of the requested page. Absent for
 * guests, whose applications only ever exist client-side.
 */
export interface ApplicationCounts {
  history?: Partial<Record<Application['status'], number>>;
  tentative?: number;
  no_response?: number;
  total: number;
  saved: number;
  in_progress?: number;
  applied: number;
  interviewing: number;
  offer: number;
  accepted?: number;
  rejected: number;
  withdrawn: number;
  appliedLast7: number;
  appliedLast30: number;
}

export interface ApplicationsPage {
  applications: Application[];
  total: number;
  limit: number;
  offset: number;
  counts?: ApplicationCounts | undefined;
}

/** Lists leave the posting's text and the saved answers to `getApplication`. */
export const APPLICATION_ROWS = { view: 'summary' } as const;

/** The pipeline's counts without any of its rows, or null when they could not be read. */
export async function fetchApplicationCounts(): Promise<ApplicationCounts | null> {
  const result = await platformFetchResult<ApplicationsPage>('/api/jobs/applications?view=counts');
  return result.ok ? (result.data?.counts ?? null) : null;
}

/**
 * When each application was sent, from `since` on. Instants, so the caller
 * groups them in the reader's own time zone.
 */
export async function listSentDates(since: Date): Promise<string[]> {
  const qs = new URLSearchParams({ since: since.toISOString() });
  const result = await platformFetchResult<{ sentDates: string[] }>(
    `/api/jobs/applications/sent-dates?${qs}`,
  );
  if (!result.ok) throw new Error(result.error);
  return result.data?.sentDates ?? [];
}
