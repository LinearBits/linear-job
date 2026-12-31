import { apiRequestOrThrow } from '@jobs/platform/api/platformClient';
import type { FollowUpQueueItem } from './followUpApi';

export interface FollowUpHistoryItem {
  id: string;
  targetType: 'application' | 'contact';
  applicationId?: string;
  contactId?: string;
  jobTitle: string;
  company: string;
  status?: string;
  kind: 'reminder' | 'outreach' | 'email' | 'call' | 'note' | 'touch' | string;
  channel?: string;
  direction?: 'outbound' | 'inbound' | string;
  recipientName?: string;
  recipientEmail?: string;
  linkedinUrl?: string;
  applyUrl?: string;
  note: string;
  dueAt?: string;
  occurredAt: string;
  followUpAt?: string;
}

export interface FollowUpHistoryCounts {
  due: number;
  upcoming: number;
  history: number;
}

export interface FollowUpHistoryResponse {
  due: FollowUpQueueItem[];
  upcoming: FollowUpQueueItem[];
  history: FollowUpHistoryItem[];
  counts: FollowUpHistoryCounts;
}

export function getFollowUpHistory(
  limit = 120,
  signal?: AbortSignal,
): Promise<FollowUpHistoryResponse> {
  return readFollowUps({ limit: String(limit) }, signal);
}

/** What is due and coming up, without the record of past follow-ups. */
export function getOpenFollowUps(limit: number): Promise<FollowUpHistoryResponse> {
  return readFollowUps({ limit: String(limit), history: '0' });
}

async function readFollowUps(
  query: Record<string, string>,
  signal?: AbortSignal,
): Promise<FollowUpHistoryResponse> {
  const res = await apiRequestOrThrow<FollowUpHistoryResponse>(
    `/api/jobs/pipeline/follow-ups/history?${new URLSearchParams(query)}`,
    signal ? { signal } : {},
  );
  if (
    !res ||
    !Array.isArray(res.due) ||
    !Array.isArray(res.upcoming) ||
    !Array.isArray(res.history)
  ) {
    throw new Error('Could not load follow-up history.');
  }
  return res;
}
