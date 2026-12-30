import { platformFetchResult } from '@jobs/platform/api/platformClient';
import type { AIApplyRun, ReviewedAnswer } from './aiApplyApi';

/** The needs-you reason of a run held at Submit until its AI-written answers are approved. */
export const REVIEW_BEFORE_SUBMIT = 'review-before-submit';

export function awaitingAnswerApproval(run: Pick<AIApplyRun, 'status' | 'reason'>): boolean {
  return run.status === 'needs_user' && run.reason === REVIEW_BEFORE_SUBMIT;
}

export type ApproveRunResult =
  | { ok: true; run: AIApplyRun }
  | {
      ok: false;
      error: string;
      /** Questions the approval left out (the server wants every one). */
      missing?: string[];
      /** The run is no longer waiting for approval; reload it. */
      stale?: boolean;
    };

interface ErrorBody {
  code?: unknown;
  error?: unknown;
  fields?: { missing?: unknown };
}

/**
 * Approves the answers of a run held for review (edited or as written) and puts
 * it back in the queue; the runner then fills them in exactly as approved.
 */
export async function approveAIApplyRun(
  runId: string,
  answers: readonly ReviewedAnswer[],
): Promise<ApproveRunResult> {
  const failure: { body: ErrorBody | null } = { body: null };
  const res = await platformFetchResult<{ run?: AIApplyRun }>(
    `/api/jobs/ai-apply/runs/${encodeURIComponent(runId)}/approve`,
    {
      method: 'POST',
      body: JSON.stringify({ answers }),
      onErrorBody: (raw) => {
        failure.body = raw && typeof raw === 'object' ? (raw as ErrorBody) : null;
      },
    },
  );
  if (res.ok) {
    return res.data?.run
      ? { ok: true, run: res.data.run }
      : { ok: false, error: 'AI Apply did not confirm the approval. Refresh and try again.' };
  }
  const code = typeof failure.body?.code === 'string' ? failure.body.code : '';
  if (res.status === 422 && code === 'answers_incomplete') {
    const missingRaw = failure.body?.fields?.missing;
    const missing = Array.isArray(missingRaw)
      ? missingRaw.filter((item): item is string => typeof item === 'string')
      : [];
    return { ok: false, error: 'Approve every answer AI Apply wrote.', missing };
  }
  if (res.status === 409 && code === 'not_awaiting_review') {
    return {
      ok: false,
      stale: true,
      error: 'This run is no longer waiting for your approval. Refresh to see where it is.',
    };
  }
  if (res.status === 402 || res.status === 403) {
    return {
      ok: false,
      error: res.error || 'Approving answers needs AI Apply on your plan.',
    };
  }
  return { ok: false, error: res.error || 'Could not approve the answers. Try again.' };
}

/**
 * Keeps the typed answer to the question a run stopped on with that run, as
 * approved, and puts the run back in the queue. Null when this server cannot do it yet.
 */
export async function answerAIApplyRun(
  runId: string,
  input: { question: string; answer: string; saveToLibrary: boolean; category?: string },
): Promise<AIApplyRun | null> {
  const res = await platformFetchResult<{ run?: AIApplyRun }>(
    `/api/jobs/ai-apply/runs/${encodeURIComponent(runId)}/answer`,
    { method: 'POST', body: JSON.stringify(input) },
  );
  if (res.ok && res.data?.run) return res.data.run;
  if (res.status === 404 || res.status === 405) return null;
  throw new Error((!res.ok && res.error) || 'Could not save the answer. Try again.');
}
