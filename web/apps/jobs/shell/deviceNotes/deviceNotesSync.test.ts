/**
 * @vitest-environment happy-dom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { DEFAULT_PAD, type InterviewPrepPadState } from './interviewPad';

const api = vi.hoisted(() => ({
  fetchRoleNote: vi.fn(),
  saveRoleNote: vi.fn(),
  fetchInterviewPad: vi.fn(),
  saveInterviewPad: vi.fn(),
}));
vi.mock('./deviceNotesApi', () => api);

import {
  markNote,
  noteMark,
  noteRefusal,
  notesAwaitingUpload,
  readLocalPad,
  readLocalRoleNote,
  roleNoteKey,
  writeLocalPad,
  writeLocalRoleNote,
} from './deviceNotesLocal';
import { markEdited, syncInterviewPad, syncRoleNote, uploadAwaitingNotes } from './deviceNotesSync';

const JOB = 'f4000000-0000-4000-8000-0000000000a1';
const OWNER = 'profile-a';
const AT = '2026-12-15T10:00:00Z';

const serverNote = (value: string) => ({ ok: true, note: value ? { value, updatedAt: AT } : null });
const saved = (value: string) => ({
  ok: true,
  note: value.trim() ? { value, updatedAt: AT } : null,
});
const failed = { ok: false, error: 'Network error' };

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  api.saveRoleNote.mockImplementation(async (_job: string, text: string) => saved(text));
  api.saveInterviewPad.mockImplementation(async (pad: InterviewPrepPadState) => ({
    ok: true,
    note: { value: pad, updatedAt: AT },
  }));
});

describe('syncing a role note', () => {
  it('saves a note changed on this device over the account copy', async () => {
    writeLocalRoleNote(JOB, OWNER, 'Edited here');
    markNote(OWNER, roleNoteKey(JOB), 'pending');

    await expect(syncRoleNote(OWNER, JOB)).resolves.toEqual({ ok: true, value: 'Edited here' });

    expect(api.fetchRoleNote).not.toHaveBeenCalled();
    expect(api.saveRoleNote).toHaveBeenCalledWith(JOB, 'Edited here');
    expect(noteMark(OWNER, roleNoteKey(JOB))).toBe('synced');
  });

  it('keeps the draft and its mark when the save fails', async () => {
    writeLocalRoleNote(JOB, OWNER, 'Do not lose me');
    markNote(OWNER, roleNoteKey(JOB), 'pending');
    api.saveRoleNote.mockResolvedValueOnce(failed);

    await expect(syncRoleNote(OWNER, JOB)).resolves.toEqual({ ok: false, value: 'Do not lose me' });

    expect(readLocalRoleNote(JOB, OWNER)).toBe('Do not lose me');
    expect(noteMark(OWNER, roleNoteKey(JOB))).toBe('pending');
  });

  it('replaces a synced copy with the account copy, and clears it once deleted elsewhere', async () => {
    writeLocalRoleNote(JOB, OWNER, 'Old');
    markNote(OWNER, roleNoteKey(JOB), 'synced');
    api.fetchRoleNote.mockResolvedValueOnce(serverNote('Written on the laptop'));

    await expect(syncRoleNote(OWNER, JOB)).resolves.toEqual({
      ok: true,
      value: 'Written on the laptop',
    });
    expect(readLocalRoleNote(JOB, OWNER)).toBe('Written on the laptop');
    expect(api.saveRoleNote).not.toHaveBeenCalled();

    api.fetchRoleNote.mockResolvedValueOnce(serverNote(''));
    await syncRoleNote(OWNER, JOB);

    expect(readLocalRoleNote(JOB, OWNER)).toBe('');
    expect(noteMark(OWNER, roleNoteKey(JOB))).toBeUndefined();
  });

  it('joins a note from before sync with the account copy and saves both', async () => {
    writeLocalRoleNote(JOB, OWNER, 'Device-only note');
    api.fetchRoleNote.mockResolvedValueOnce(serverNote('Account note'));

    await syncRoleNote(OWNER, JOB);

    expect(api.saveRoleNote).toHaveBeenCalledWith(JOB, 'Account note\n\nDevice-only note');
    expect(readLocalRoleNote(JOB, OWNER)).toBe('Account note\n\nDevice-only note');
    expect(noteMark(OWNER, roleNoteKey(JOB))).toBe('synced');
  });

  it('keeps the device copy when the account cannot be read', async () => {
    writeLocalRoleNote(JOB, OWNER, 'Offline copy');
    markNote(OWNER, roleNoteKey(JOB), 'synced');
    api.fetchRoleNote.mockResolvedValueOnce(failed);

    await expect(syncRoleNote(OWNER, JOB)).resolves.toEqual({ ok: false, value: 'Offline copy' });
    expect(readLocalRoleNote(JOB, OWNER)).toBe('Offline copy');
  });

  it('does not replace a copy edited while the account was being read', async () => {
    writeLocalRoleNote(JOB, OWNER, 'Before');
    markNote(OWNER, roleNoteKey(JOB), 'synced');
    api.fetchRoleNote.mockImplementationOnce(async () => {
      writeLocalRoleNote(JOB, OWNER, 'Typed meanwhile');
      markEdited(OWNER, roleNoteKey(JOB));
      return serverNote('Server');
    });

    await expect(syncRoleNote(OWNER, JOB)).resolves.toEqual({ ok: true, value: 'Typed meanwhile' });
    expect(noteMark(OWNER, roleNoteKey(JOB))).toBe('pending');
  });

  it('reads but never saves for an operator, and leaves an unsaved copy alone', async () => {
    writeLocalRoleNote(JOB, OWNER, 'Legacy');
    api.fetchRoleNote.mockResolvedValueOnce(serverNote('Account'));

    await syncRoleNote(OWNER, JOB, { upload: false });
    expect(readLocalRoleNote(JOB, OWNER)).toBe('Account');

    writeLocalRoleNote(JOB, OWNER, 'Unsaved');
    markNote(OWNER, roleNoteKey(JOB), 'pending');
    await expect(syncRoleNote(OWNER, JOB, { upload: false })).resolves.toEqual({
      ok: true,
      value: 'Unsaved',
    });
    expect(api.saveRoleNote).not.toHaveBeenCalled();
    expect(api.fetchRoleNote).toHaveBeenCalledTimes(1);
  });

  it('saves one at a time, so an older save never lands after a newer one', async () => {
    const order: string[] = [];
    let release: () => void = () => undefined;
    api.saveRoleNote.mockImplementationOnce(async (_job: string, text: string) => {
      await new Promise<void>((resolve) => {
        release = () => resolve();
      });
      order.push(text);
      return saved(text);
    });
    api.saveRoleNote.mockImplementationOnce(async (_job: string, text: string) => {
      order.push(text);
      return saved(text);
    });

    const runtime = createTestRuntime();
    writeLocalRoleNote(JOB, OWNER, 'First');
    markNote(OWNER, roleNoteKey(JOB), 'pending');
    const first = syncRoleNote(OWNER, JOB, { runtime });
    await vi.waitFor(() => expect(api.saveRoleNote).toHaveBeenCalledTimes(1));
    writeLocalRoleNote(JOB, OWNER, 'Second');
    markEdited(OWNER, roleNoteKey(JOB));
    const second = syncRoleNote(OWNER, JOB, { runtime });
    release();
    await Promise.all([first, second]);

    expect(order).toEqual(['First', 'Second']);
    expect(noteMark(OWNER, roleNoteKey(JOB))).toBe('synced');
  });
});

describe('syncing the interview pad', () => {
  it('joins a guest pad with the account pad and keeps the account rating', async () => {
    writeLocalPad(OWNER, { ...DEFAULT_PAD, pitchNotes: 'Guest pitch', confidence: 5 });
    markNote(OWNER, 'pad', 'merge');
    api.fetchInterviewPad.mockResolvedValueOnce({
      ok: true,
      note: {
        value: { ...DEFAULT_PAD, pitchNotes: 'Account pitch', confidence: 2 },
        updatedAt: AT,
      },
    });

    await syncInterviewPad(OWNER);

    expect(api.saveInterviewPad).toHaveBeenCalledWith({
      ...DEFAULT_PAD,
      pitchNotes: 'Account pitch\n\nGuest pitch',
      confidence: 2,
    });
    expect(readLocalPad(OWNER)?.pitchNotes).toBe('Account pitch\n\nGuest pitch');
    expect(noteMark(OWNER, 'pad')).toBe('synced');
  });

  it('takes the account pad over a synced copy and keeps a pending one when its save fails', async () => {
    writeLocalPad(OWNER, DEFAULT_PAD);
    markNote(OWNER, 'pad', 'synced');
    api.fetchInterviewPad.mockResolvedValueOnce({
      ok: true,
      note: {
        value: { ...DEFAULT_PAD, mode: 'debrief', debriefTakeaways: 'Went well' },
        updatedAt: AT,
      },
    });

    await expect(syncInterviewPad(OWNER)).resolves.toMatchObject({
      ok: true,
      value: { mode: 'debrief', debriefTakeaways: 'Went well' },
    });

    writeLocalPad(OWNER, { ...DEFAULT_PAD, pitchNotes: 'Edited offline' });
    markEdited(OWNER, 'pad');
    api.saveInterviewPad.mockResolvedValueOnce(failed);
    await expect(syncInterviewPad(OWNER)).resolves.toMatchObject({ ok: false });
    expect(readLocalPad(OWNER)?.pitchNotes).toBe('Edited offline');
    expect(noteMark(OWNER, 'pad')).toBe('pending');
  });

  it('drops an untouched pad from before sync without saving it when the account has none', async () => {
    writeLocalPad(OWNER, DEFAULT_PAD);
    api.fetchInterviewPad.mockResolvedValueOnce({ ok: true, note: null });

    await syncInterviewPad(OWNER);

    expect(api.saveInterviewPad).not.toHaveBeenCalled();
    expect(readLocalPad(OWNER)).toBeNull();
    expect(noteMark(OWNER, 'pad')).toBeUndefined();
  });
});

describe('uploading what waits', () => {
  it('saves every note not yet on the account and counts the failures', async () => {
    const other = 'f4000000-0000-4000-8000-0000000000b2';
    writeLocalRoleNote(JOB, OWNER, 'One');
    writeLocalRoleNote(other, OWNER, 'Two');
    writeLocalPad(OWNER, { ...DEFAULT_PAD, pitchNotes: 'Pad' });
    markNote(OWNER, roleNoteKey(JOB), 'pending');
    markNote(OWNER, roleNoteKey(other), 'merge');
    markNote(OWNER, 'pad', 'pending');
    api.fetchRoleNote.mockResolvedValueOnce(serverNote(''));
    api.saveInterviewPad.mockResolvedValueOnce(failed);

    await expect(uploadAwaitingNotes(OWNER)).resolves.toEqual({
      uploaded: 2,
      failed: 1,
      refused: 0,
    });

    expect(api.saveRoleNote).toHaveBeenCalledWith(JOB, 'One');
    expect(api.saveRoleNote).toHaveBeenCalledWith(other, 'Two');
    expect(noteMark(OWNER, 'pad')).toBe('pending');
  });
});

describe('a note the server refuses', () => {
  const tooLong = { ok: false, status: 400, error: 'Keep the role note to 4,000 characters.' };
  const full = {
    ok: false,
    status: 409,
    error: 'You have 2,000 role notes. Delete some before adding more.',
  };

  it('keeps the copy, says why, and stops retrying it until it is edited', async () => {
    writeLocalRoleNote(JOB, OWNER, 'Guest text joined with the account text');
    markNote(OWNER, roleNoteKey(JOB), 'merge');
    api.fetchRoleNote.mockResolvedValue(serverNote('Account text'));
    api.saveRoleNote.mockResolvedValueOnce(tooLong);

    const first = await syncRoleNote(OWNER, JOB);
    expect(first).toMatchObject({ ok: false, refused: tooLong.error });
    expect(noteMark(OWNER, roleNoteKey(JOB))).toBe('refused');
    expect(noteRefusal(OWNER, roleNoteKey(JOB))).toBe(tooLong.error);
    expect(notesAwaitingUpload(OWNER)).toEqual([]);

    // Neither the next open nor the next upload sends it again, or replaces it with the account copy.
    api.saveRoleNote.mockClear();
    await expect(syncRoleNote(OWNER, JOB)).resolves.toMatchObject({ refused: tooLong.error });
    await expect(uploadAwaitingNotes(OWNER)).resolves.toEqual({
      uploaded: 0,
      failed: 0,
      refused: 0,
    });
    expect(api.saveRoleNote).not.toHaveBeenCalled();
    expect(readLocalRoleNote(JOB, OWNER)).toContain('Guest text');

    // An edit clears the refusal and saves the edited copy over the account's.
    writeLocalRoleNote(JOB, OWNER, 'Trimmed');
    markEdited(OWNER, roleNoteKey(JOB));
    expect(noteRefusal(OWNER, roleNoteKey(JOB))).toBeNull();
    await expect(syncRoleNote(OWNER, JOB)).resolves.toEqual({ ok: true, value: 'Trimmed' });
    expect(api.saveRoleNote).toHaveBeenCalledWith(JOB, 'Trimmed');
  });

  it('counts a note refused for the account’s note limit apart from failures to retry', async () => {
    writeLocalRoleNote(JOB, OWNER, 'One more');
    markNote(OWNER, roleNoteKey(JOB), 'pending');
    writeLocalPad(OWNER, { ...DEFAULT_PAD, pitchNotes: 'Pad' });
    markNote(OWNER, 'pad', 'pending');
    api.saveRoleNote.mockResolvedValueOnce(full);
    api.saveInterviewPad.mockResolvedValueOnce({ ok: false, status: 400, error: 'Pad too long.' });

    await expect(uploadAwaitingNotes(OWNER)).resolves.toEqual({
      uploaded: 0,
      failed: 0,
      refused: 2,
    });
    expect(noteRefusal(OWNER, roleNoteKey(JOB))).toBe(full.error);
    expect(noteRefusal(OWNER, 'pad')).toBe('Pad too long.');
  });

  it('still retries a save that failed for another reason', async () => {
    writeLocalRoleNote(JOB, OWNER, 'Offline edit');
    markNote(OWNER, roleNoteKey(JOB), 'pending');
    api.saveRoleNote.mockResolvedValueOnce({ ok: false, status: 503, error: 'Unavailable' });

    await expect(syncRoleNote(OWNER, JOB)).resolves.toEqual({ ok: false, value: 'Offline edit' });
    expect(noteMark(OWNER, roleNoteKey(JOB))).toBe('pending');
  });
});
