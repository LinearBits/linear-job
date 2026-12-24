/** @vitest-environment happy-dom */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';
import { NotificationBell } from '../pipeline/NotificationBell';
import { FollowUpQueueDialog } from '../pipeline/applications/FollowUpQueueDialog';
import { PrivateRemindersProvider, PrivateReminderLink } from './PrivateReminders';
import { Tracker } from './Tracker';
import { DraftConflict } from './TrackerDraft';
import { todayISO } from './TrackerBook';
import { loadPrivateState, loadSyncedTracker, saveSyncedTracker } from './privateTrackerSync';
import type { PrivateState } from './privateFollowUps';

const auth = vi.hoisted(() => ({
  configured: true,
  identityEpoch: 1,
  userId: 'owner',
  impersonating: false,
  isAnonymous: false,
  profile: { id: 'owner', email_verified_at: '2025-01-01', admin_role: 'owner' },
}));
const shared = vi.hoisted(() => ({
  actOnFollowUp: vi.fn(),
  listFollowUpQueue: vi.fn(async () => []),
}));
vi.mock('@/platform/session/authContext', () => ({
  useAuthOptional: () => auth,
  useAuth: () => auth,
}));
vi.mock('@jobs/shell/pipeline', () => ({ useInboxUnread: () => 0 }));
vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', () => ({
  listInbox: async () => ({ notifications: [] }),
}));
vi.mock('@jobs/shell/jobs/data/featuresApi', () => shared);
vi.mock('@linearbits/shared/ui/toast', () => ({ useToast: () => ({ push: vi.fn() }) }));

const file = {
  id: 'a'.repeat(32),
  sha256: 'b'.repeat(64),
  role: 'tracker',
  path: 'Example.xlsx',
  size: 0,
  modified: '',
};
const key = STORAGE_KEYS.PRIVATE_TRACKER_DRAFT(file.id);
const api = vi.fn<typeof fetch>();
let revision: number;
let state: PrivateState | null;
let denied: boolean;
let writes: number;
let conflict: boolean;

async function fixture() {
  const zip = new JSZip();
  zip.file(
    'xl/workbook.xml',
    '<workbook xmlns:r="urn:r"><sheets><sheet name="Applications" r:id="r1"/></sheets></workbook>',
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>',
  );
  const row = (n: number, fields: string[]) =>
    fields
      .map((v, i) => `<c t="str" r="${String.fromCharCode(65 + i)}${n}"><v>${v}</v></c>`)
      .join('');
  zip.file(
    'xl/worksheets/sheet1.xml',
    '<worksheet><sheetData>' +
      row(5, ['Organization', 'Role', 'Type', 'Stage', 'Review date', 'Contact', 'Next step']) +
      row(6, [
        'Test team',
        'Private role',
        'Contract',
        'Verify',
        '',
        'Person',
        'Check invitation',
      ]) +
      row(7, ['Another', 'Hidden closed role', 'Contract', 'Closed', '2023-01-01']) +
      '</sheetData></worksheet>',
  );
  return zip.generateAsync({ type: 'arraybuffer' });
}

beforeEach(async () => {
  Object.assign(auth, { userId: 'owner', impersonating: false, identityEpoch: 1 });
  Object.assign(auth.profile, { id: 'owner', admin_role: 'owner' });
  api.mockReset();
  vi.clearAllMocks();
  revision = 0;
  writes = 0;
  denied = false;
  conflict = false;
  state = null;
  const bytes = await fixture();
  file.size = bytes.byteLength;
  api.mockImplementation(async (input, init) => {
    const url = new URL(String(input), 'https://example.test');
    const path = url.pathname.replace('/api/jobs/private-workspace/', '');
    if (path === 'access') return Response.json({ available: !denied && auth.userId === 'owner' });
    if (denied) return new Response(null, { status: 404 });
    if (path === 'files/' + file.id) return new Response(bytes);
    if (path === 'tracker/' + file.id + '/open')
      return Response.json({ changes: [[0, 6, 'G', 'Check reference']] });
    if (new Headers(init?.headers).get('X-Jobs-Profile') !== 'owner')
      return new Response(null, { status: 404 });
    if (path === 'reminders') {
      const day = url.searchParams.get('today')!;
      const due =
        state?.applications.filter(
          (x) => x.cells.D !== 'Closed' && x.cells.E && x.cells.E <= day,
        ) ?? [];
      return Response.json({
        revision,
        initialized: !!state,
        due: due.length,
        overdue: due.filter((x) => x.cells.E! < day).length,
      });
    }
    if (path !== 'follow-ups') throw new Error('Unexpected request');
    if (init?.method === 'POST') {
      writes++;
      const body = JSON.parse(String(init?.body));
      if (
        conflict ||
        body.revision !== revision ||
        body.fileId !== file.id ||
        body.sha256 !== file.sha256
      )
        return new Response(null, { status: 409 });
      state = body.state;
      return Response.json({ revision: ++revision });
    }
    return Response.json({ revision, file, state });
  });
  vi.stubGlobal('fetch', api);
});
afterEach(() => {
  cleanup();
  localStorage.removeItem(key);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function Page() {
  const { search } = useLocation();
  return (
    <>
      <NotificationBell />
      {search && <FollowUpQueueDialog open onClose={vi.fn()} />}
    </>
  );
}

const page = (path = '/jobs/pipeline') => (
  <MemoryRouter initialEntries={[path]}>
    <PrivateRemindersProvider>
      <Page />
    </PrivateRemindersProvider>
  </MemoryRouter>
);
const queue = '/jobs/pipeline?followups=1';
const signal = () => new AbortController().signal;

describe('private tracker and queue integration', () => {
  it('boots from the bell, imports a sealed draft once, completes a reminder, and updates the tracker across reloads', async () => {
    localStorage.setItem(key, 'sealed');
    render(page());
    const bell = await screen.findByRole('button', {
      name: 'Jobs notifications, 1 private follow-up due',
    });
    expect(localStorage.getItem(key)).toBeNull();
    expect(writes).toBe(1);
    expect(screen.queryByText(/Check reference/)).toBeNull();
    fireEvent.click(bell);
    const link = await screen.findByRole('link', {
      name: /Private follow-ups.+0 overdue · 1 due today/,
    });
    expect(link.getAttribute('href')).toBe(queue);
    fireEvent.click(link);
    const reminder = await screen.findByText('Check reference');
    expect(reminder.closest('[data-analytics-sensitive="true"]')).toBeTruthy();
    expect(screen.queryByText(/Hidden closed role/)).toBeNull();
    expect(api.mock.calls.filter(([path]) => String(path).includes('/files/'))).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await screen.findByRole('button', { name: 'Jobs notifications' });
    expect(shared.actOnFollowUp).not.toHaveBeenCalled();
    expect(state?.applications[0]?.history).toEqual([{ kind: 'done', on: todayISO() }]);
    expect(writes).toBe(2);
    cleanup();
    render(
      <MemoryRouter>
        <Tracker file={file} files={[file]} openFile={vi.fn()} readText={vi.fn()} />
      </MemoryRouter>,
    );
    await screen.findByText('Follow-up done');
    fireEvent.click(screen.getByText('Private role'));
    expect(screen.getByText(/Follow-up history/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Next step'), {
      target: { value: 'Ask for availability' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply changes' }));
    await screen.findByText('Due today');
    expect(writes).toBe(3);
    cleanup();
    render(page(queue));
    await screen.findByText('Ask for availability');
    expect(
      screen.getByRole('button', { name: 'Jobs notifications, 1 private follow-up due' }),
    ).toBeTruthy();
    for (const [url, init] of api.mock.calls) {
      expect(String(url)).toContain('/api/jobs/private-workspace/');
      expect(String(url)).not.toMatch(/Person|Private role|reference/);
      expect(init).toMatchObject({ cache: 'no-store', credentials: 'include', redirect: 'error' });
    }
    expect(localStorage.getItem(key)).toBeNull();
  });

  it('shows only a summary on Jobs Home and clears it on a remote snooze', async () => {
    await loadPrivateState('owner', signal());
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    api.mockClear();
    render(
      <MemoryRouter>
        <PrivateRemindersProvider>
          <PrivateReminderLink />
        </PrivateRemindersProvider>
      </MemoryRouter>,
    );
    const link = await screen.findByRole('link', {
      name: /Private follow-ups.+0 overdue · 1 due today/,
    });
    expect(link.getAttribute('href')).toBe(queue);
    expect(screen.queryByText(/Private role|Test team|Check invitation/)).toBeNull();
    state!.applications[0]!.cells.E = '2099-01-01';
    revision++;
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(screen.queryByRole('link')).toBeNull();
    expect(
      api.mock.calls.every(([url]) => {
        const s = String(url);
        return s.includes('/reminders?today=') || s.endsWith('/access');
      }),
    ).toBe(true);
  });

  it('refreshes an open queue after another device snoozes the reminder and stops on revocation', async () => {
    await loadPrivateState('owner', signal());
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    render(page(queue));
    await screen.findByText('Check invitation');
    state!.applications[0]!.cells.E = '2099-01-01';
    revision++;
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    await waitFor(() => expect(screen.queryByText('Check invitation')).toBeNull());
    fireEvent.click(screen.getByRole('radio', { name: /Private/ }));
    await screen.findByText('Check invitation');
    denied = true;
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByText('Check invitation')).toBeNull());
    expect(screen.queryByRole('radio', { name: /Private/ })).toBeNull();
    expect(writes).toBe(1);
  });

  it('removes a previously authorized count immediately when opening details is denied', async () => {
    render(page());
    const bell = await screen.findByRole('button', { name: /1 private follow-up due/ });
    fireEvent.click(bell);
    denied = true;
    fireEvent.click(await screen.findByRole('link', { name: /Private follow-ups/ }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /private follow-up due/ })).toBeNull(),
    );
    expect(screen.queryByRole('radio', { name: /Private/ })).toBeNull();
    expect(screen.queryByText('Check invitation')).toBeNull();
    expect(writes).toBe(1);
  });

  it('hides records on session change, server rejection and sign-out, including a draft editor', async () => {
    await loadPrivateState('owner', signal());
    const view = render(page(queue));
    await screen.findByText('Check invitation');
    fireEvent.click(screen.getByRole('button', { name: 'Edit reminder' }));
    expect(screen.getByDisplayValue('Check invitation')).toBeTruthy();
    denied = true;
    auth.userId = auth.profile.id = 'another-admin';
    auth.identityEpoch++;
    view.rerender(page(queue));
    expect(screen.queryByDisplayValue('Check invitation')).toBeNull();
    expect(screen.queryByText(/Private role/)).toBeNull();
    expect(screen.queryByRole('button', { name: /private follow-up due/ })).toBeNull();
    await waitFor(() => expect(screen.queryByText(/Checking private/)).toBeNull());
    expect(screen.queryByRole('radio', { name: /Private/ })).toBeNull();
    api.mockClear();
    auth.impersonating = true;
    view.rerender(page(queue));
    expect(api).not.toHaveBeenCalled();
    auth.userId = '';
    view.rerender(page(queue));
    expect(api).not.toHaveBeenCalled();
  });

  it('drops the queue and bell on access revocation when returning from a hidden tab', async () => {
    await loadPrivateState('owner', signal());
    render(page(queue));
    await screen.findByText('Check invitation');
    denied = true;
    fireEvent(document, new Event('visibilitychange'));
    expect(screen.queryByText('Check invitation')).toBeNull();
    await waitFor(() => expect(screen.queryByText(/Checking private/)).toBeNull());
    expect(screen.queryByRole('button', { name: /private follow-up due/ })).toBeNull();
    expect(screen.queryByRole('radio', { name: /Private/ })).toBeNull();
  });

  it('preserves a legacy draft on failed migration and never overwrites a newer server copy', async () => {
    localStorage.setItem(key, 'sealed');
    conflict = true;
    await expect(loadPrivateState('owner', signal())).rejects.toBeInstanceOf(DraftConflict);
    expect(localStorage.getItem(key)).toBe('sealed');
    conflict = false;
    const original = await loadSyncedTracker(file, 'owner', signal());
    localStorage.setItem(key, 'later');
    const latest = await saveSyncedTracker(file, 'owner', original, original.book, signal());
    expect(latest.legacyWarning).toBe(true);
    await expect(
      saveSyncedTracker(file, 'owner', original, original.book, signal()),
    ).rejects.toBeInstanceOf(DraftConflict);
    expect(revision).toBe(2);
    expect(localStorage.getItem(key)).toBe('later');
  });

  it('recovers a competing first import and refuses a changed workbook', async () => {
    const [a, b] = await Promise.all([
      loadPrivateState('owner', signal()),
      loadPrivateState('owner', signal()),
    ]);
    expect(a.revision).toBe(1);
    expect(b.state).toEqual(a.state);
    expect(revision).toBe(1);
    await expect(
      loadSyncedTracker({ ...file, sha256: 'z' }, 'owner', signal()),
    ).rejects.toBeInstanceOf(DraftConflict);
  });

  it('changes the badge and open queue at local day rollover without new workbook reads', async () => {
    const data = await loadPrivateState('owner', signal());
    state!.applications[0]!.cells.E = '2027-01-01';
    expect(data.revision).toBe(1);
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(new Date(2026, 11, 31, 23, 59, 40));
    render(page(queue));
    const dialog = within(screen.getByRole('dialog', { name: 'Follow-up queue' }));
    await dialog.findByRole('radio', { name: /Private/ });
    expect(dialog.queryByText('Check invitation')).toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(dialog.getByText('Check invitation')).toBeTruthy();
    expect(screen.getByRole('button', { name: /1 private follow-up due/ })).toBeTruthy();
    expect(api.mock.calls.filter(([path]) => String(path).includes('/files/'))).toHaveLength(1);
  });
});
