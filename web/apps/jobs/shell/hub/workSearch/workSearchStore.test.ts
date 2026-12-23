/** @vitest-environment happy-dom */
import { createElement, type ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';

vi.mock(
  './workSearchApi',
  async () => (await import('./workSearchServer.testSupport')).fakeWorkSearchApi,
);

import { announceAccountStateCleared } from '@/lib/session/accountStateCleared';
import { fakeWorkSearchApi, fakeWorkSearchServer } from './workSearchServer.testSupport';
import {
  GUEST_OWNER,
  manualActivitiesKey,
  readManualActivities,
  saveManualActivity,
  type ManualWorkSearchActivity,
} from './manualActivities';
import {
  removeActivity,
  resetWorkSearchStoreForTests,
  restoreActivity,
  saveActivity,
  useManualActivities,
} from './workSearchStore';

const ALICE = 'aaaaaaaa-0000-0000-0000-000000000001';
const BOB = 'bbbbbbbb-0000-0000-0000-000000000002';
const OUTBOX_KEY = `linear-pad:jobs:work-search-outbox:${ALICE}`;

const fair = {
  date: '2026-11-10',
  category: 'job_fair' as const,
  organization: 'Tech Expo 2026',
  roleOrTopic: 'Full Stack Engineer',
  method: 'In-person' as const,
  result: 'Attended',
};

function deviceEntry(
  id: string,
  organization: string,
  date = '2026-11-09',
): ManualWorkSearchActivity {
  return { ...fair, id, organization, date, createdAt: '2026-11-09T10:00:00.000Z' };
}

function seed(key: string, entries: ManualWorkSearchActivity[]) {
  localStorage.setItem(key, JSON.stringify(entries));
}

let runtime = createTestRuntime();
const wrapper = ({ children }: { children: ReactNode }) =>
  createElement(RuntimeProvider, { runtime, children });

/** Mounts the log the way the page does: a fresh tab after a reload. */
async function openLog(owner: string) {
  const hook = renderHook(() => useManualActivities(owner), { wrapper });
  await waitFor(() => expect(hook.result.current.status).not.toBe('loading'));
  return hook;
}

function organizations(list: ManualWorkSearchActivity[]): string[] {
  return list.map((a) => a.organization).sort();
}

describe('workSearchStore', () => {
  beforeEach(() => {
    localStorage.clear();
    fakeWorkSearchServer.reset();
    runtime = createTestRuntime();
    resetWorkSearchStoreForTests(runtime);
  });
  afterEach(() => resetWorkSearchStoreForTests(runtime));

  it('keeps a guest’s log in this browser and never calls the server', async () => {
    saveManualActivity(GUEST_OWNER, fair);
    const { result } = renderHook(() => useManualActivities(GUEST_OWNER), { wrapper });
    expect(result.current.status).toBe('ready');
    expect(organizations(result.current.activities)).toEqual(['Tech Expo 2026']);
    act(() => {
      saveActivity(runtime, GUEST_OWNER, { ...fair, organization: 'Rust meetup' });
    });
    await waitFor(() => expect(result.current.activities).toHaveLength(2));
    expect(readManualActivities(GUEST_OWNER)).toHaveLength(2);
    expect(fakeWorkSearchApi.listWorkSearchActivities).not.toHaveBeenCalled();
  });

  it('shows nothing until the session is known', () => {
    const { result } = renderHook(() => useManualActivities(null), { wrapper });
    expect(result.current.status).toBe('loading');
    expect(result.current.activities).toEqual([]);
  });

  it('uploads this account’s device log and a guest log once, then reads the server', async () => {
    seed(manualActivitiesKey(ALICE), [deviceEntry('wsa_dev1', 'Old fair')]);
    seed(manualActivitiesKey(GUEST_OWNER), [deviceEntry('wsa_guest1', 'Guest workshop')]);
    fakeWorkSearchServer.rows.set('wsa_server', {
      ...deviceEntry('wsa_server', 'Logged on a laptop', '2026-11-12'),
    });

    const { result, unmount } = await openLog(ALICE);
    expect(result.current.status).toBe('ready');
    expect(organizations(result.current.activities)).toEqual([
      'Guest workshop',
      'Logged on a laptop',
      'Old fair',
    ]);
    expect(result.current.unsynced.size).toBe(0);
    expect(fakeWorkSearchApi.importWorkSearchActivities).toHaveBeenCalledTimes(1);
    const uploaded = fakeWorkSearchApi.importWorkSearchActivities.mock.calls[0]![0];
    expect(uploaded.map((a) => a.id).sort()).toEqual(['wsa_dev1', 'wsa_guest1']);
    // Off the device only once the account has them.
    expect(localStorage.getItem(manualActivitiesKey(ALICE))).toBeNull();
    expect(localStorage.getItem(manualActivitiesKey(GUEST_OWNER))).toBeNull();
    expect(localStorage.getItem(OUTBOX_KEY)).toBeNull();
    unmount();

    // The next visit has nothing left to upload.
    resetWorkSearchStoreForTests(runtime);
    const again = await openLog(ALICE);
    expect(again.result.current.activities).toHaveLength(3);
    expect(fakeWorkSearchApi.importWorkSearchActivities).toHaveBeenCalledTimes(1);
  });

  it('never duplicates an upload that runs twice, as from two tabs at once', async () => {
    seed(manualActivitiesKey(ALICE), [
      deviceEntry('wsa_a', 'Workshop A'),
      deviceEntry('wsa_b', 'Workshop B'),
    ]);
    // Tab A's upload is cut off before it can clear the device copy…
    fakeWorkSearchServer.failNext(0);
    const tabA = await openLog(ALICE);
    expect(tabA.result.current.syncProblem).toMatch(/offline/);
    tabA.unmount();
    // …but the server did take part of it in an earlier attempt.
    fakeWorkSearchServer.rows.set('wsa_a', deviceEntry('wsa_a', 'Workshop A'));

    // Tab B starts from the same device copy and the queued upload.
    resetWorkSearchStoreForTests(runtime);
    const tabB = await openLog(ALICE);
    expect(fakeWorkSearchApi.importWorkSearchActivities).toHaveBeenCalledTimes(2);
    const [first, second] = fakeWorkSearchApi.importWorkSearchActivities.mock.calls.map((call) =>
      call[0].map((a) => a.id).sort(),
    );
    expect(second).toEqual(first);
    expect(fakeWorkSearchServer.rows.size).toBe(2);
    expect(organizations(tabB.result.current.activities)).toEqual(['Workshop A', 'Workshop B']);
    expect(tabB.result.current.syncProblem).toBe('');
    expect(localStorage.getItem(manualActivitiesKey(ALICE))).toBeNull();
  });

  it('keeps a failed upload on the device, visible, and sends it when back online', async () => {
    seed(manualActivitiesKey(ALICE), [deviceEntry('wsa_dev1', 'Old fair')]);
    fakeWorkSearchServer.failNext(0, 'Network error', 2);
    const { result } = await openLog(ALICE);
    // The read failed too, so the page says it could not load…
    expect(result.current.status).toBe('error');
    expect(localStorage.getItem(manualActivitiesKey(ALICE))).not.toBeNull();

    act(() => window.dispatchEvent(new Event('online')));
    await waitFor(() => expect(fakeWorkSearchServer.rows.has('wsa_dev1')).toBe(true));
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(organizations(result.current.activities)).toEqual(['Old fair']);
    expect(localStorage.getItem(manualActivitiesKey(ALICE))).toBeNull();
  });

  it('never sends a signed-out account’s queued change under the next session', async () => {
    const { result, unmount } = await openLog(ALICE);
    fakeWorkSearchServer.failNext(401, 'unauthorized');
    act(() => {
      saveActivity(runtime, ALICE, { ...fair, organization: 'Alice private fair' });
    });
    await waitFor(() => expect(result.current.syncProblem).toMatch(/session ended/));
    unmount();

    // Alice signs out; Bob signs in on this tab and the network comes back.
    act(() => announceAccountStateCleared());
    act(() => window.dispatchEvent(new Event('online')));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fakeWorkSearchServer.rows.size).toBe(0);
    // Alice's change is still queued on the device for her next sign-in.
    expect(localStorage.getItem(OUTBOX_KEY)).toContain('Alice private fair');
  });

  it('shows an offline save at once, keeps it through a reload, and sends it on Retry', async () => {
    const { result, unmount } = await openLog(ALICE);
    fakeWorkSearchServer.failNext(0);
    let saved: ManualWorkSearchActivity | null = null;
    act(() => {
      saved = saveActivity(runtime, ALICE, { ...fair, organization: 'Offline expo' });
    });
    expect(saved).not.toBeNull();
    await waitFor(() => expect(result.current.syncProblem).toMatch(/offline/));
    expect(organizations(result.current.activities)).toEqual(['Offline expo']);
    expect(result.current.unsynced.has(saved!.id)).toBe(true);
    expect(fakeWorkSearchServer.rows.size).toBe(0);
    unmount();

    // A reload: the queued save is still on the device.
    resetWorkSearchStoreForTests(runtime);
    fakeWorkSearchServer.failNext(0, 'Network error', 2);
    const reloaded = await openLog(ALICE);
    expect(reloaded.result.current.status).toBe('error');
    act(() => reloaded.result.current.retry());
    await waitFor(() => expect(reloaded.result.current.status).toBe('ready'));
    expect(fakeWorkSearchServer.rows.get(saved!.id)?.organization).toBe('Offline expo');
    expect(reloaded.result.current.unsynced.size).toBe(0);
    expect(reloaded.result.current.syncProblem).toBe('');
    expect(localStorage.getItem(OUTBOX_KEY)).toBeNull();
  });

  it('says why the server refused a change and lets an edit replace it', async () => {
    const { result } = await openLog(ALICE);
    fakeWorkSearchServer.failNext(409, 'Your work-search record holds up to 2,000 activities.');
    let saved: ManualWorkSearchActivity | null = null;
    act(() => {
      saved = saveActivity(runtime, ALICE, { ...fair, organization: 'One too many' });
    });
    await waitFor(() =>
      expect(result.current.syncProblem).toBe(
        'One change was not saved to your account. Your work-search record holds up to 2,000 activities.',
      ),
    );
    expect(result.current.unsynced.has(saved!.id)).toBe(true);

    act(() => {
      saveActivity(runtime, ALICE, { ...fair, id: saved!.id, organization: 'Fixed it' });
    });
    await waitFor(() => expect(result.current.syncProblem).toBe(''));
    expect(fakeWorkSearchServer.rows.get(saved!.id)?.organization).toBe('Fixed it');
    expect(fakeWorkSearchApi.putWorkSearchActivity).toHaveBeenCalledTimes(2);
  });

  it('deletes with Undo, bringing back the time it was first logged', async () => {
    fakeWorkSearchServer.rows.set('wsa_1', {
      ...deviceEntry('wsa_1', 'Rust meetup'),
      createdAt: '2026-11-01T09:00:00.000Z',
    });
    const { result } = await openLog(ALICE);
    let removed: ManualWorkSearchActivity | null = null;
    act(() => {
      removed = removeActivity(runtime, ALICE, 'wsa_1');
    });
    expect(result.current.activities).toEqual([]);
    await waitFor(() => expect(fakeWorkSearchServer.rows.size).toBe(0));

    act(() => restoreActivity(runtime, ALICE, removed!));
    await waitFor(() => expect(fakeWorkSearchServer.rows.has('wsa_1')).toBe(true));
    expect(fakeWorkSearchServer.rows.get('wsa_1')?.createdAt).toBe('2026-11-01T09:00:00.000Z');
    expect(organizations(result.current.activities)).toEqual(['Rust meetup']);
  });

  it('reports a failed read and recovers on retry', async () => {
    fakeWorkSearchServer.failNext(500, 'Something went wrong on our side. Try again in a moment.');
    const { result } = await openLog(ALICE);
    expect(result.current.status).toBe('error');
    expect(result.current.error).toBe('Something went wrong on our side. Try again in a moment.');
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.status).toBe('ready'));
  });

  it('keeps an entry the account refused on the device, with the reason', async () => {
    seed(manualActivitiesKey(ALICE), [
      deviceEntry('wsa_ok', 'Good fair'),
      deviceEntry('wsa_bad', 'Bad date', '2026-13-45'),
    ]);
    const { result } = await openLog(ALICE);
    expect(fakeWorkSearchServer.rows.has('wsa_ok')).toBe(true);
    expect(result.current.syncProblem).toBe(
      'One change was not saved to your account. Pick the date you did this.',
    );
    expect(result.current.unsynced.has('wsa_bad')).toBe(true);
    expect(localStorage.getItem(OUTBOX_KEY)).toContain('wsa_bad');

    // Deleting it settles it for good.
    act(() => {
      removeActivity(runtime, ALICE, 'wsa_bad');
    });
    await waitFor(() => expect(result.current.syncProblem).toBe(''));
    expect(organizations(result.current.activities)).toEqual(['Good fair']);
  });
});
