import { beforeEach, expect, it, vi } from 'vitest';

const request = vi.hoisted(() => vi.fn());
const confirm = vi.hoisted(() => vi.fn());
vi.mock('@/lib/chrome/confirmDialogStore', () => ({ requestConfirm: confirm }));
vi.mock('@jobs/platform/api/platformClient', () => ({ apiRequestOrThrow: request }));

import {
  getAIApplyActive,
  queueAIApply,
  getEmailApplyReviews,
  resolveEmailApplyReview,
  getAIApplyOpenApplications,
  searchAIApplyRuns,
  retryAIApplyRun,
  updateSiteAccountPassword,
} from './aiApplyApi';

beforeEach(() => request.mockReset());

it('requires approval of the selected destination, file and credits before queuing', async () => {
  const preview = {
    targetSummary: {
      targets: [{ title: 'Engineer', company: 'Acme', destination: 'jobs.lever.co' }],
    },
    checks: [
      { id: 'profile-resume', detail: 'Selected résumé · engineer.pdf' },
      { id: 'answer-library', detail: '3 saved answers' },
    ],
    creditsBalance: 4,
    creditsReserved: 1,
  };
  request.mockResolvedValueOnce(preview);
  confirm.mockResolvedValueOnce(false);
  const selection = { applicationIds: ['app-1'] };
  expect(await queueAIApply(selection)).toMatchObject({ canceled: true, queued: [] });
  expect(request).toHaveBeenCalledTimes(1);
  expect(confirm).toHaveBeenCalledWith(
    expect.objectContaining({
      body: expect.stringMatching(
        /jobs\.lever\.co[\s\S]+engineer\.pdf[\s\S]+3 saved answers[\s\S]+4 credits available · 1 held/,
      ),
    }),
  );
  confirm.mockResolvedValueOnce(true);
  request.mockResolvedValueOnce(preview).mockResolvedValueOnce({ queued: [], skipped: [] });
  await queueAIApply(selection);
  expect(request).toHaveBeenLastCalledWith(
    '/api/jobs/ai-apply/runs',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ jobIds: [], applicationIds: ['app-1'] }),
    }),
  );
});

it('updates only the selected employer-site account password', async () => {
  request.mockResolvedValue({ account: { id: 'site-1', siteKey: 'workday:acme' } });
  await expect(updateSiteAccountPassword('site-1', 'new-secret')).resolves.toMatchObject({
    id: 'site-1',
  });
  expect(request).toHaveBeenCalledWith('/api/jobs/ai-apply/accounts/site-1', {
    method: 'PATCH',
    body: JSON.stringify({ password: 'new-secret' }),
  });
});

it('loads a bounded active queue independently of the live activity window', async () => {
  request.mockResolvedValue({ runs: [] });
  await expect(getAIApplyActive(150)).resolves.toEqual({ runs: [] });
  expect(request).toHaveBeenCalledWith('/api/jobs/ai-apply/active?limit=150');
});

it('asks only for open-queue changes since a server cursor', async () => {
  request.mockResolvedValue({ runs: [], cursor: '2026-11-12T09:00:45Z', incremental: true });
  await getAIApplyActive(150, '2026-11-12T09:00:00.123Z');
  expect(request).toHaveBeenCalledWith(
    '/api/jobs/ai-apply/active?limit=150&updatedSince=2026-11-12T09%3A00%3A00.123Z',
  );
});

it('loads lightweight active application IDs for the saved-job picker', async () => {
  request.mockResolvedValue({ applications: [{ applicationId: 'app-1', runId: 'run-1' }] });
  await expect(getAIApplyOpenApplications()).resolves.toEqual([
    { applicationId: 'app-1', runId: 'run-1' },
  ]);
  expect(request).toHaveBeenCalledWith('/api/jobs/ai-apply/active-applications');
});

it('requests a bounded loaded window when refreshing filtered activity', async () => {
  request.mockResolvedValue({ runs: [], hasMore: true });
  await searchAIApplyRuns({ query: 'engineer', limit: 100, oldestFirst: true });
  expect(request).toHaveBeenCalledWith(
    '/api/jobs/ai-apply/search?q=engineer&limit=100&order=oldest',
    {},
  );
});

it('sends the candidate outcome check when retrying a possible submission', async () => {
  request.mockResolvedValue({ run: { id: 'run-1', status: 'queued' } });
  await retryAIApplyRun('run-1', true);
  expect(request).toHaveBeenCalledWith('/api/jobs/ai-apply/runs/run-1/retry', {
    method: 'POST',
    body: JSON.stringify({ confirmNotSubmitted: true }),
  });
});

it('loads private email reviews and submits an explicit owner resolution', async () => {
  request.mockResolvedValueOnce({ reviews: [{ id: 'email-1', kind: 'content' }], hasMore: true });
  await expect(getEmailApplyReviews()).resolves.toEqual({
    reviews: [{ id: 'email-1', kind: 'content' }],
    hasMore: true,
  });
  expect(request).toHaveBeenCalledWith('/api/jobs/email-apply-operations/review');

  request.mockResolvedValueOnce({ reviews: [], hasMore: false });
  await getEmailApplyReviews({ at: '2026-11-11T12:00:00Z', id: 'email-1' });
  expect(request).toHaveBeenCalledWith(
    '/api/jobs/email-apply-operations/review?beforeAt=2026-11-11T12%3A00%3A00Z&beforeId=email-1',
  );

  request.mockResolvedValueOnce({ reviews: [], hasMore: true });
  await getEmailApplyReviews(undefined, 120);
  expect(request).toHaveBeenCalledWith('/api/jobs/email-apply-operations/review?limit=120');

  request.mockResolvedValueOnce({ operationId: 'email-1' });
  await resolveEmailApplyReview('email-1', 'confirmed_not_sent', 'I checked the employer inbox.');
  expect(request).toHaveBeenCalledWith('/api/jobs/email-apply-operations/email-1/resolve', {
    method: 'POST',
    body: JSON.stringify({
      resolution: 'confirmed_not_sent',
      note: 'I checked the employer inbox.',
    }),
  });
});
