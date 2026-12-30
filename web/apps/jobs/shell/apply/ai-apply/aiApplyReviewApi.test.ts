import { beforeEach, describe, expect, it, vi } from 'vitest';

type Init = { method?: string; body?: string; onErrorBody?: (body: unknown) => void };
const fetchResult = vi.hoisted(() => vi.fn());
vi.mock('@jobs/platform/api/platformClient', () => ({ platformFetchResult: fetchResult }));

import { answerAIApplyRun, approveAIApplyRun, awaitingAnswerApproval } from './aiApplyReviewApi';

/** Answers like the server: an error status with a JSON body handed to `onErrorBody`. */
function failWith(status: number, body: Record<string, unknown>) {
  fetchResult.mockImplementation(async (_path: string, init?: Init) => {
    init?.onErrorBody?.(body);
    return { ok: false, status, error: typeof body.error === 'string' ? body.error : '' };
  });
}

const answers = [{ question: 'Why Acme?', answer: 'I like the mission.' }];

describe('approveAIApplyRun', () => {
  beforeEach(() => fetchResult.mockReset());

  it('posts the approved answers and returns the requeued run', async () => {
    fetchResult.mockResolvedValue({
      ok: true,
      status: 200,
      data: { run: { id: 'run-1', status: 'queued', approved: true } },
    });

    await expect(approveAIApplyRun('run 1', answers)).resolves.toEqual({
      ok: true,
      run: { id: 'run-1', status: 'queued', approved: true },
    });
    const [path, init] = fetchResult.mock.calls[0] as [string, Init];
    expect(path).toBe('/api/jobs/ai-apply/runs/run%201/approve');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body ?? '')).toEqual({ answers });
  });

  it('names the questions an approval left out', async () => {
    failWith(422, {
      code: 'answers_incomplete',
      error: 'Approve every answer AI Apply wrote.',
      fields: { missing: ['Why Acme?', 7] },
    });

    await expect(approveAIApplyRun('run-1', [])).resolves.toEqual({
      ok: false,
      error: 'Approve every answer AI Apply wrote.',
      missing: ['Why Acme?'],
    });
  });

  it('marks a run that is no longer held for review as stale', async () => {
    failWith(409, { code: 'not_awaiting_review', error: 'This run is not waiting.' });

    const result = await approveAIApplyRun('run-1', answers);
    expect(result).toMatchObject({ ok: false, stale: true });
    expect(result.ok ? '' : result.error).toMatch(/no longer waiting for your approval/);
  });

  it('passes other refusals through in the server’s words', async () => {
    failWith(400, { error: 'fill in the placeholders before approving' });
    await expect(approveAIApplyRun('run-1', answers)).resolves.toEqual({
      ok: false,
      error: 'fill in the placeholders before approving',
    });

    failWith(409, { error: 'No application credits left.' });
    await expect(approveAIApplyRun('run-1', answers)).resolves.toEqual({
      ok: false,
      error: 'No application credits left.',
    });
  });

  it('explains an entitlement refusal even without a server message', async () => {
    failWith(402, {});
    await expect(approveAIApplyRun('run-1', answers)).resolves.toEqual({
      ok: false,
      error: 'Approving answers needs AI Apply on your plan.',
    });
  });
});

describe('awaitingAnswerApproval', () => {
  it('is true only for a needs-you run held for review before Submit', () => {
    expect(awaitingAnswerApproval({ status: 'needs_user', reason: 'review-before-submit' })).toBe(
      true,
    );
    expect(awaitingAnswerApproval({ status: 'needs_user', reason: 'captcha' })).toBe(false);
    expect(awaitingAnswerApproval({ status: 'queued', reason: 'review-before-submit' })).toBe(
      false,
    );
  });
});

describe('answerAIApplyRun', () => {
  const input = { question: 'Why Acme?', answer: 'The mission.', saveToLibrary: false };
  beforeEach(() => fetchResult.mockReset());

  it('returns the requeued run, and null from a server without the endpoint', async () => {
    fetchResult.mockResolvedValueOnce({
      ok: true,
      status: 200,
      data: { run: { id: 'run-1', status: 'queued' } },
    });
    await expect(answerAIApplyRun('run-1', input)).resolves.toMatchObject({ status: 'queued' });
    const [path, init] = fetchResult.mock.calls[0] as [string, Init];
    expect(path).toBe('/api/jobs/ai-apply/runs/run-1/answer');
    expect(JSON.parse(init.body ?? '')).toEqual(input);

    failWith(404, {});
    await expect(answerAIApplyRun('run-1', input)).resolves.toBeNull();
    failWith(409, { error: 'This run is already applying.' });
    await expect(answerAIApplyRun('run-1', input)).rejects.toThrow('This run is already applying.');
  });
});
