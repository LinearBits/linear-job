import { apiRequestOrThrow } from '@jobs/platform/api/platformClient';

/** AI Apply's learning loop: unanswered form questions and rejection patterns. */

/** A question AI Apply met on a real form and could not answer. */
export interface AnswerRequest {
  key: string;
  label: string;
  fieldType: string;
  options: string[];
  seenCount: number;
  lastJobTitle: string;
  lastCompany: string;
  lastSeenAt: string;
}

export type RejectionPatternKind = 'title' | 'skill';

/** A job-title family or skill the candidate keeps declining, or ruled out by hand. */
export interface RejectionPattern {
  kind: RejectionPatternKind;
  key: string;
  label: string;
  source: 'learned' | 'manual';
  muted: boolean;
  rejected: number;
  updatedAt: string;
}

export const ANSWER_REQUESTS_CHANGED = 'jobs:answer-requests-changed';

function announceAnswerRequestsChanged() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(ANSWER_REQUESTS_CHANGED));
}

export async function listAnswerRequests(
  signal?: AbortSignal,
): Promise<{ requests: AnswerRequest[]; total: number }> {
  const out = await apiRequestOrThrow<{ requests?: AnswerRequest[]; total?: number }>(
    '/api/jobs/answers/requests',
    signal ? { signal } : {},
  );
  const requests = out.requests ?? [];
  return { requests, total: out.total ?? requests.length };
}

/** Saves the answer to the library (so later forms reuse it) and clears the question. */
export async function answerAnswerRequest(input: {
  key: string;
  question: string;
  answer: string;
}): Promise<void> {
  await apiRequestOrThrow<null>('/api/jobs/answers/requests/answer', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  announceAnswerRequestsChanged();
}

export async function dismissAnswerRequest(key: string): Promise<void> {
  await apiRequestOrThrow<null>('/api/jobs/answers/requests/dismiss', {
    method: 'POST',
    body: JSON.stringify({ key }),
  });
  announceAnswerRequestsChanged();
}

export async function listRejectionPatterns(signal?: AbortSignal): Promise<RejectionPattern[]> {
  const out = await apiRequestOrThrow<{ patterns?: RejectionPattern[] }>(
    '/api/jobs/rejection-patterns',
    signal ? { signal } : {},
  );
  return out.patterns ?? [];
}

export async function addRejectionPattern(
  kind: RejectionPatternKind,
  label: string,
): Promise<RejectionPattern> {
  const out = await apiRequestOrThrow<{ pattern: RejectionPattern }>(
    '/api/jobs/rejection-patterns',
    {
      method: 'POST',
      body: JSON.stringify({ kind, label }),
    },
  );
  return out.pattern;
}

/** Deletes a pattern you added; turns off a learned one so declines don't re-teach it. */
export async function removeRejectionPattern(
  kind: RejectionPatternKind,
  key: string,
): Promise<void> {
  await apiRequestOrThrow<null>('/api/jobs/rejection-patterns/remove', {
    method: 'POST',
    body: JSON.stringify({ kind, key }),
  });
}
