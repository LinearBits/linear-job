/**
 * @vitest-environment happy-dom
 */
import { act, renderHook as rtlRenderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';
import { resetJobsAccountScopeForTests, setJobsAccountScope } from '@jobs/store/jobsAccountScope';
import { DEFAULT_PAD, type InterviewPrepPadState } from './interviewPad';

const auth = vi.hoisted(() => ({
  configured: true,
  loading: false,
  userId: 'profile-a' as string | null,
  isAnonymous: false,
  impersonating: false,
}));
vi.mock('@/platform/session/authContext', () => ({ useAuthOptional: () => auth }));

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
  readLocalRoleNote,
  roleNoteKey,
  writeLocalRoleNote,
} from './deviceNotesLocal';
import {
  NOTE_SAVE_DELAY_MS,
  useSyncedInterviewPad,
  useSyncedRoleNote,
  useUploadDeviceNotes,
} from './useSyncedNotes';

const JOB = 'f4000000-0000-4000-8000-0000000000a1';
const AT = '2026-12-15T10:00:00Z';
const failed = { ok: false, error: 'Network error' };

let runtime = createTestRuntime();
const wrapper = ({ children }: { children: ReactNode }) => (
  <RuntimeProvider runtime={runtime}>{children}</RuntimeProvider>
);
const renderHook = <T,>(callback: () => T) => rtlRenderHook(callback, { wrapper });

function signIn(userId: string | null, extra: Partial<typeof auth> = {}) {
  Object.assign(auth, { userId, isAnonymous: false, impersonating: false, ...extra });
  setJobsAccountScope(auth, runtime);
}

async function settle() {
  await act(async () => {
    await vi.runOnlyPendingTimersAsync();
    for (let tick = 0; tick < 20; tick += 1) await Promise.resolve();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  runtime = createTestRuntime();
  localStorage.clear();
  vi.clearAllMocks();
  resetJobsAccountScopeForTests(runtime);
  signIn('profile-a');
  api.fetchRoleNote.mockResolvedValue({ ok: true, note: null });
  api.saveRoleNote.mockImplementation(async (_job: string, text: string) => ({
    ok: true,
    note: text.trim() ? { value: text, updatedAt: AT } : null,
  }));
  api.fetchInterviewPad.mockResolvedValue({ ok: true, note: null });
  api.saveInterviewPad.mockImplementation(async (pad: InterviewPrepPadState) => ({
    ok: true,
    note: { value: pad, updatedAt: AT },
  }));
});

afterEach(() => {
  vi.useRealTimers();
  resetJobsAccountScopeForTests(runtime);
});

describe('useSyncedRoleNote', () => {
  it("shows the account's note and saves typing once it pauses", async () => {
    api.fetchRoleNote.mockResolvedValueOnce({
      ok: true,
      note: { value: 'From laptop', updatedAt: AT },
    });
    const { result } = renderHook(() => useSyncedRoleNote(JOB));
    await settle();
    expect(result.current[0]).toBe('From laptop');

    act(() => result.current[1]('From laptop, a'));
    act(() => result.current[1]('From laptop, and phone'));
    expect(readLocalRoleNote(JOB, 'profile-a')).toBe('From laptop, and phone');
    expect(api.saveRoleNote).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS - 1);
    });
    expect(api.saveRoleNote).not.toHaveBeenCalled();
    await settle();

    expect(api.saveRoleNote).toHaveBeenCalledTimes(1);
    expect(api.saveRoleNote).toHaveBeenCalledWith(JOB, 'From laptop, and phone');
    expect(noteMark('profile-a', roleNoteKey(JOB))).toBe('synced');
  });

  it('keeps the text when the save fails and saves it once back online', async () => {
    const { result } = renderHook(() => useSyncedRoleNote(JOB));
    await settle();
    api.saveRoleNote.mockResolvedValueOnce(failed);

    act(() => result.current[1]('Typed on the train'));
    await settle();

    expect(result.current[0]).toBe('Typed on the train');
    expect(readLocalRoleNote(JOB, 'profile-a')).toBe('Typed on the train');
    expect(noteMark('profile-a', roleNoteKey(JOB))).toBe('merge');

    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await settle();

    expect(api.saveRoleNote).toHaveBeenLastCalledWith(JOB, 'Typed on the train');
    expect(noteMark('profile-a', roleNoteKey(JOB))).toBe('synced');
  });

  it('saves at once when the drawer closes before the pause', async () => {
    const { result, unmount } = renderHook(() => useSyncedRoleNote(JOB));
    await settle();

    act(() => result.current[1]('Quick note'));
    unmount();
    for (let tick = 0; tick < 20; tick += 1) await Promise.resolve();

    expect(api.saveRoleNote).toHaveBeenCalledWith(JOB, 'Quick note');
  });

  it('keeps a signed-out visitor’s note on this device only', async () => {
    signIn(null);
    const { result } = renderHook(() => useSyncedRoleNote(JOB));

    act(() => result.current[1]('Guest idea'));
    await settle();

    expect(readLocalRoleNote(JOB, 'guest')).toBe('Guest idea');
    expect(api.fetchRoleNote).not.toHaveBeenCalled();
    expect(api.saveRoleNote).not.toHaveBeenCalled();
  });

  it('keeps an anonymous session’s note as the visitor’s, on this device only', async () => {
    signIn('anon-1', { isAnonymous: true });
    writeLocalRoleNote(JOB, 'anon-1', 'Older anonymous note');

    const { result } = renderHook(() => useSyncedRoleNote(JOB));
    await settle();

    expect(result.current[0]).toBe('Older anonymous note');
    expect(readLocalRoleNote(JOB, 'guest')).toBe('Older anonymous note');
    expect(api.fetchRoleNote).not.toHaveBeenCalled();
  });

  it('keeps notes on demo jobs on this device', async () => {
    const { result } = renderHook(() => useSyncedRoleNote('j1'));

    act(() => result.current[1]('Demo note'));
    await settle();

    expect(readLocalRoleNote('j1', 'profile-a')).toBe('Demo note');
    expect(api.fetchRoleNote).not.toHaveBeenCalled();
    expect(api.saveRoleNote).not.toHaveBeenCalled();
  });

  it("shows the member's note to an operator and never saves", async () => {
    signIn('profile-a', { impersonating: true });
    api.fetchRoleNote.mockResolvedValueOnce({
      ok: true,
      note: { value: 'Member note', updatedAt: AT },
    });
    const { result } = renderHook(() => useSyncedRoleNote(JOB));
    await settle();
    expect(result.current[0]).toBe('Member note');

    act(() => result.current[1]('Operator edit'));
    await settle();

    expect(api.saveRoleNote).not.toHaveBeenCalled();
  });
});

describe('useSyncedInterviewPad', () => {
  it("loads the account's pad and saves a change once typing pauses", async () => {
    api.fetchInterviewPad.mockResolvedValueOnce({
      ok: true,
      note: { value: { ...DEFAULT_PAD, pitchNotes: 'Account pitch' }, updatedAt: AT },
    });
    const { result } = renderHook(() => useSyncedInterviewPad());
    await settle();
    expect(result.current.pad.pitchNotes).toBe('Account pitch');
    expect(result.current.status).toBe('synced');

    act(() => result.current.update({ confidence: 2 }));
    act(() => result.current.update({ pitchNotes: 'Account pitch, sharper' }));
    await settle();

    expect(api.saveInterviewPad).toHaveBeenCalledTimes(1);
    expect(api.saveInterviewPad).toHaveBeenCalledWith({
      ...DEFAULT_PAD,
      pitchNotes: 'Account pitch, sharper',
      confidence: 2,
    });
    expect(localStorage.getItem('jobs.interviewPrepPad.v1:account:profile-a')).toContain('sharper');
  });

  it('says so when a change could not be saved, and keeps it', async () => {
    const { result } = renderHook(() => useSyncedInterviewPad());
    await settle();
    api.saveInterviewPad.mockResolvedValueOnce(failed);

    act(() => result.current.update({ debriefTakeaways: 'Ask about the team' }));
    await settle();

    expect(result.current.status).toBe('unsynced');
    expect(result.current.pad.debriefTakeaways).toBe('Ask about the team');
    expect(localStorage.getItem('jobs.interviewPrepPad.v1:account:profile-a')).toContain(
      'Ask about the team',
    );
  });

  it('keeps a signed-out visitor’s pad on this device', async () => {
    signIn(null);
    const { result } = renderHook(() => useSyncedInterviewPad());

    act(() => result.current.update({ pitchNotes: 'Guest pitch' }));
    await settle();

    expect(result.current.status).toBe('device');
    expect(localStorage.getItem('jobs.interviewPrepPad.v1')).toContain('Guest pitch');
    expect(api.fetchInterviewPad).not.toHaveBeenCalled();
    expect(api.saveInterviewPad).not.toHaveBeenCalled();
  });
});

describe('notes the server refuses', () => {
  const tooLong = { ok: false, status: 400, error: 'Keep the role note to 4,000 characters.' };

  it('tells the role-note editor why the note did not sync, until it is edited', async () => {
    const { result } = renderHook(() => useSyncedRoleNote(JOB));
    await settle();
    api.saveRoleNote.mockResolvedValueOnce(tooLong);
    act(() => result.current[1]('x'.repeat(4001)));
    await settle();
    expect(result.current[2]).toBe(tooLong.error);

    act(() => result.current[1]('Short'));
    expect(result.current[2]).toBeNull();
    await settle();
    expect(result.current[2]).toBeNull();
    expect(api.saveRoleNote).toHaveBeenLastCalledWith(JOB, 'Short');
  });

  it('shows a refusal from an earlier visit when the role opens', async () => {
    writeLocalRoleNote(JOB, 'profile-a', 'Too long');
    markNote('profile-a', roleNoteKey(JOB), 'pending');
    api.saveRoleNote.mockResolvedValueOnce(tooLong);
    renderHook(() => useSyncedRoleNote(JOB)).unmount();
    await settle();

    const { result } = renderHook(() => useSyncedRoleNote(JOB));
    expect(result.current[2]).toBe(tooLong.error);
    await settle();
    expect(result.current[2]).toBe(tooLong.error);
    expect(api.saveRoleNote).toHaveBeenCalledTimes(1);
  });

  it('says why the pad did not sync', async () => {
    const { result } = renderHook(() => useSyncedInterviewPad());
    await settle();
    api.saveInterviewPad.mockResolvedValueOnce({ ok: false, status: 400, error: 'Pad too long.' });
    act(() => result.current.update({ pitchNotes: 'x' }));
    await settle();
    expect(result.current.problem).toBe('Pad too long.');
  });
});

describe('useUploadDeviceNotes', () => {
  it('uploads role notes kept before sync without waiting for their role to open', async () => {
    writeLocalRoleNote(JOB, 'profile-a', 'Kept before sync');
    api.fetchRoleNote.mockResolvedValue({
      ok: true,
      note: { value: 'Account copy', updatedAt: AT },
    });
    renderHook(() => useUploadDeviceNotes());
    await settle();

    expect(api.saveRoleNote).toHaveBeenCalledWith(JOB, 'Account copy\n\nKept before sync');
    expect(noteMark('profile-a', roleNoteKey(JOB))).toBe('synced');
  });

  it('uploads nothing for an operator or a signed-out visitor', async () => {
    writeLocalRoleNote(JOB, 'profile-a', 'Kept before sync');
    signIn('profile-a', { impersonating: true });
    renderHook(() => useUploadDeviceNotes());
    await settle();
    signIn(null);
    renderHook(() => useUploadDeviceNotes());
    await settle();
    expect(api.saveRoleNote).not.toHaveBeenCalled();
  });
});
