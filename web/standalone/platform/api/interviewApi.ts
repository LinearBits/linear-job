import { platformFetchResult, type PlatformResult } from './platformClient';

export interface InterviewSession {
  id: string;
  title: string;
  purpose?: string;
  roomCode?: string;
  guestToken?: string;
  createdAt?: string;
}

export function createInterviewSession(
  title: string,
  purpose: 'interview' | 'prep' | 'practice' = 'interview',
): Promise<PlatformResult<InterviewSession>> {
  return platformFetchResult<InterviewSession>('/api/interviews', {
    method: 'POST',
    body: JSON.stringify({ title, purpose }),
  });
}

export function deleteInterviewSession(
  id: string,
): Promise<PlatformResult<{ id: string; deleted: boolean }>> {
  return platformFetchResult<{ id: string; deleted: boolean }>(
    `/api/interviews/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  );
}
