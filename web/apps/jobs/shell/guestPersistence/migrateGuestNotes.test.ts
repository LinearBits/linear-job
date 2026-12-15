/**
 * @vitest-environment happy-dom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InterviewPrepPadState } from '@jobs/shell/deviceNotes/interviewPad';

vi.mock('@jobs/shell/hub/shared/savedSearchesSync', () => ({
  migrateSavedSearchesToAccount: vi.fn().mockResolvedValue(0),
}));

const api = vi.hoisted(() => ({
  fetchRoleNote: vi.fn(),
  saveRoleNote: vi.fn(),
  fetchInterviewPad: vi.fn(),
  saveInterviewPad: vi.fn(),
}));
vi.mock('@jobs/shell/deviceNotes/deviceNotesApi', () => api);

import { DEFAULT_PAD } from '@jobs/shell/deviceNotes/interviewPad';
import { buildMigrationMessage, migrateGuestData } from './migrateGuestData';

const JOB = 'f4000000-0000-4000-8000-0000000000a1';
const AT = '2026-12-15T10:00:00Z';

describe('migrateGuestData — role notes and the interview pad', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    api.fetchRoleNote.mockResolvedValue({
      ok: true,
      note: { value: 'Written on the laptop', updatedAt: AT },
    });
    api.saveRoleNote.mockImplementation(async (_job: string, text: string) => ({
      ok: true,
      note: { value: text, updatedAt: AT },
    }));
    api.fetchInterviewPad.mockResolvedValue({ ok: true, note: null });
    api.saveInterviewPad.mockImplementation(async (pad: InterviewPrepPadState) => ({
      ok: true,
      note: { value: pad, updatedAt: AT },
    }));
    localStorage.setItem(`jobs.roleNote.v2.guest.${JOB}`, 'Guest thoughts');
    localStorage.setItem('jobs.roleNote.v2.guest.j-demo', 'Demo job note');
    localStorage.setItem(
      'jobs.interviewPrepPad.v1',
      JSON.stringify({ ...DEFAULT_PAD, pitchNotes: 'Guest pitch' }),
    );
  });

  it("claims the visitor's notes for the account before the first await", () => {
    const pass = migrateGuestData({ canResumes: false, userId: 'profile-a' });

    expect(localStorage.getItem(`jobs.roleNote.v2.guest.${JOB}`)).toBeNull();
    expect(localStorage.getItem(`jobs.roleNote.v2.profile-a.${JOB}`)).toBe('Guest thoughts');
    expect(localStorage.getItem('jobs.interviewPrepPad.v1')).toBeNull();
    expect(localStorage.getItem('jobs.interviewPrepPad.v1:account:profile-a')).toContain(
      'Guest pitch',
    );
    expect(localStorage.getItem('jobs.roleNote.v2.guest.j-demo')).toBe('Demo job note');
    return pass;
  });

  it("joins them with the account's copies and saves them", async () => {
    const result = await migrateGuestData({ canResumes: false, userId: 'profile-a' });

    expect(api.saveRoleNote).toHaveBeenCalledWith(JOB, 'Written on the laptop\n\nGuest thoughts');
    expect(api.saveInterviewPad).toHaveBeenCalledWith({
      ...DEFAULT_PAD,
      pitchNotes: 'Guest pitch',
    });
    expect(result).toMatchObject({ notes: 2, failedNotes: 0 });
    expect(buildMigrationMessage(result)).toBe('Saved 2 notes to your account.');
  });

  it('keeps a note whose save failed on this device, as the account’s, for a retry', async () => {
    api.saveRoleNote.mockResolvedValue({ ok: false, error: 'Network error' });

    const result = await migrateGuestData({ canResumes: false, userId: 'profile-a' });

    expect(result).toMatchObject({ notes: 1, failedNotes: 1 });
    expect(localStorage.getItem(`jobs.roleNote.v2.profile-a.${JOB}`)).toBe(
      'Written on the laptop\n\nGuest thoughts',
    );
    expect(buildMigrationMessage(result)).toContain(
      '1 note couldn’t be saved yet and stays on this device.',
    );

    api.saveRoleNote.mockImplementation(async (_job: string, text: string) => ({
      ok: true,
      note: { value: text, updatedAt: AT },
    }));
    api.fetchRoleNote.mockResolvedValue({
      ok: true,
      note: { value: 'Written on the laptop', updatedAt: AT },
    });
    const retry = await migrateGuestData({ canResumes: false, userId: 'profile-a' });

    expect(retry).toMatchObject({ notes: 1, failedNotes: 0 });
    expect(api.saveRoleNote).toHaveBeenLastCalledWith(
      JOB,
      'Written on the laptop\n\nGuest thoughts',
    );
  });

  it('does not retry a merged note the server refuses, and says what to do about it', async () => {
    api.saveRoleNote.mockResolvedValue({
      ok: false,
      status: 400,
      error: 'Keep the role note to 4,000 characters.',
    });

    const result = await migrateGuestData({ canResumes: false, userId: 'profile-a' });

    expect(result).toMatchObject({ notes: 1, failedNotes: 0, refusedNotes: 1 });
    expect(buildMigrationMessage(result)).toContain(
      '1 note is too long or over your account’s note limit, so it stays on this device; open it to see what to trim.',
    );
    expect(localStorage.getItem(`jobs.roleNote.v2.profile-a.${JOB}`)).toBe(
      'Written on the laptop\n\nGuest thoughts',
    );

    api.saveRoleNote.mockClear();
    const again = await migrateGuestData({ canResumes: false, userId: 'profile-a' });
    expect(again).toMatchObject({ notes: 0, failedNotes: 0, refusedNotes: 0 });
    expect(api.saveRoleNote).not.toHaveBeenCalled();
  });
});
