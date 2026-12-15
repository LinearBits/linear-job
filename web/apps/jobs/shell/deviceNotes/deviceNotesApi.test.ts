import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PAD } from './interviewPad';

const platformFetchResult = vi.hoisted(() => vi.fn());
vi.mock('@jobs/platform/api/platformClient', () => ({ platformFetchResult }));

import { fetchInterviewPad, fetchRoleNote, saveInterviewPad, saveRoleNote } from './deviceNotesApi';

const JOB = 'f4000000-0000-4000-8000-0000000000a1';
const AT = '2026-12-15T10:00:00Z';

beforeEach(() => {
  platformFetchResult.mockReset();
});

describe('device notes API', () => {
  it("reads and saves a role note on the job's route", async () => {
    platformFetchResult.mockResolvedValueOnce({
      ok: true,
      status: 200,
      data: { note: { jobId: JOB, text: 'Saved', updatedAt: AT } },
    });
    await expect(fetchRoleNote(JOB)).resolves.toEqual({
      ok: true,
      note: { value: 'Saved', updatedAt: AT },
    });
    expect(platformFetchResult).toHaveBeenLastCalledWith(`/api/jobs/role-notes/${JOB}`, {
      cache: 'no-store',
    });

    platformFetchResult.mockResolvedValueOnce({ ok: true, status: 200, data: { note: null } });
    await expect(saveRoleNote(JOB, '')).resolves.toEqual({ ok: true, note: null });
    expect(platformFetchResult).toHaveBeenLastCalledWith(`/api/jobs/role-notes/${JOB}`, {
      method: 'PUT',
      body: JSON.stringify({ text: '' }),
    });
  });

  it('reads and saves the pad, defaulting fields the server leaves out', async () => {
    platformFetchResult.mockResolvedValueOnce({
      ok: true,
      status: 200,
      data: { pad: { mode: 'debrief', confidence: 3, updatedAt: AT } },
    });
    await expect(fetchInterviewPad()).resolves.toEqual({
      ok: true,
      note: { value: { ...DEFAULT_PAD, mode: 'debrief', confidence: 3 }, updatedAt: AT },
    });

    platformFetchResult.mockResolvedValueOnce({
      ok: true,
      status: 200,
      data: { pad: DEFAULT_PAD },
    });
    await saveInterviewPad(DEFAULT_PAD);
    expect(platformFetchResult).toHaveBeenLastCalledWith('/api/jobs/interview-pad', {
      method: 'PUT',
      body: JSON.stringify(DEFAULT_PAD),
    });
  });

  it('passes on the server’s refusal', async () => {
    platformFetchResult.mockResolvedValueOnce({
      ok: false,
      status: 409,
      error: 'You have 2,000 role notes.',
    });

    await expect(saveRoleNote(JOB, 'One more')).resolves.toEqual({
      ok: false,
      status: 409,
      error: 'You have 2,000 role notes.',
    });
  });
});
