/** @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render as rtlRender,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';

vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => false }));
vi.mock('./workSearchData', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./workSearchData')>();
  return {
    ...actual,
    fetchAllApplicationsForExport: vi.fn(async () => ({
      ok: true,
      applications: [
        {
          id: 'app-1',
          status: 'applied',
          appliedAt: new Date().toISOString(),
          createdAt: new Date().toISOString(),
          jobTitle: 'Engineer',
          jobCompany: 'Acme',
        },
      ],
    })),
  };
});
vi.mock(
  './workSearchApi',
  async () => (await import('./workSearchServer.testSupport')).fakeWorkSearchApi,
);
vi.mock('./WorkSearchExportDialog', () => ({
  WorkSearchExportDialog: ({ initialState }: { initialState?: string }) => (
    <div role="dialog" aria-label="Export">
      state:{initialState ?? 'saved'}
    </div>
  ),
}));

import { WorkSearchPage } from './WorkSearchPage';
import { todayIso } from './LogActivityModal';
import { GUEST_OWNER, readManualActivities, saveManualActivity } from './manualActivities';
import { WORK_SEARCH_STATE_LIST } from './stateRegistry';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';
import { AuthContext, type AuthApi } from '@/platform/session/authContext';
import { ToastProvider } from '@/shell/ToastProvider';
import { fakeWorkSearchServer } from './workSearchServer.testSupport';
import { resetWorkSearchStoreForTests } from './workSearchStore';

let runtime = createTestRuntime();

// The section bar reads the route for its icon.
const render = (ui: ReactElement) =>
  rtlRender(
    <RuntimeProvider runtime={runtime}>
      <MemoryRouter>{ui}</MemoryRouter>
    </RuntimeProvider>,
  );

const ACCOUNT = 'aaaaaaaa-0000-0000-0000-000000000001';
/** Signed in: the log lives on the (fake) server. */
const renderSignedIn = () =>
  rtlRender(
    <RuntimeProvider runtime={runtime}>
      <MemoryRouter>
        <AuthContext.Provider
          value={
            { configured: true, loading: false, userId: ACCOUNT, isAnonymous: false } as AuthApi
          }
        >
          <ToastProvider>
            <WorkSearchPage />
          </ToastProvider>
        </AuthContext.Provider>
      </MemoryRouter>
    </RuntimeProvider>,
  );

async function openThisWeek() {
  const strip = await screen.findByRole('list', { name: 'Activities logged per benefit week' });
  await waitFor(() => expect(strip.getAttribute('aria-busy')).toBe('false'));
  fireEvent.click(within(strip).getByRole('button', { name: /^This week, ends/ }));
  return strip;
}

describe('WorkSearchPage', () => {
  afterEach(() => {
    cleanup();
    resetWorkSearchStoreForTests(runtime);
  });
  beforeEach(() => {
    runtime = createTestRuntime();
    fakeWorkSearchServer.reset();
    resetWorkSearchStoreForTests(runtime);
  });

  it('says which states get their official form filled in, and the counts add up', async () => {
    render(<WorkSearchPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Form' }));
    const panel = await screen.findByRole('dialog', { name: 'Form' });
    const filters = within(panel).getByRole('group', { name: 'Filter by form' });
    const filled = WORK_SEARCH_STATE_LIST.filter((state) => state.officialForm).length;
    const counts = within(filters)
      .getAllByRole('button')
      .map((option) => Number(/(\d+) [a-z]+$/.exec(option.textContent ?? '')?.[1] ?? NaN));
    expect(counts[0]).toBe(WORK_SEARCH_STATE_LIST.length);
    expect(counts.slice(1).reduce((sum, n) => sum + n, 0)).toBe(WORK_SEARCH_STATE_LIST.length);
    const option = within(filters).getByRole('button', {
      name: new RegExp(`^Official form filled in.* ${filled} states$`),
    });

    fireEvent.click(option);
    const rows = screen.queryAllByRole('button', { name: /^Export a work search record for/ });
    expect(rows).toHaveLength(filled);
    expect(screen.getByRole('button', { name: 'Form: Official form filled in' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear form filter' }));
    // Unfiltered, the table folds to your own state until you ask for the rest.
    expect(
      screen.getAllByRole('button', { name: /^Export a work search record for/ }),
    ).toHaveLength(1);
    fireEvent.click(
      screen.getByRole('button', { name: `Show all ${WORK_SEARCH_STATE_LIST.length} states` }),
    );
    expect(
      screen.getAllByRole('button', { name: /^Export a work search record for/ }),
    ).toHaveLength(WORK_SEARCH_STATE_LIST.length);
  });

  it('opens the export on the state chosen from its row', async () => {
    render(<WorkSearchPage />);
    fireEvent.change(screen.getByPlaceholderText('Find your state'), {
      target: { value: 'texas' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Export a work search record for Texas' }));
    expect(await screen.findByText('state:TX')).toBeTruthy();
  });

  it('keeps one primary export action at the top', async () => {
    render(<WorkSearchPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Export record' }));
    expect(await screen.findByText('state:saved')).toBeTruthy();
  });

  it('leads with the claimant’s own benefit weeks against the state minimum', async () => {
    localStorage.clear();
    render(<WorkSearchPage />);
    const strip = await screen.findByRole('list', {
      name: 'Activities logged per benefit week',
    });
    await waitFor(() => expect(strip.getAttribute('aria-busy')).toBe('false'));
    expect(within(strip).getAllByRole('listitem')).toHaveLength(6);
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(await screen.findByRole('list', { name: 'How the export works' })).toBeTruthy();
    // The popover portals to <body>; its first link must take focus or Tab never reaches it.
    const logLink = screen.getByRole('link', { name: /^Log an application in Tracker/ });
    await waitFor(() => expect(document.activeElement).toBe(logLink));
    fireEvent.click(screen.getByRole('button', { name: 'More' }));

    fireEvent.change(screen.getByRole('combobox', { name: 'Your state' }), {
      target: { value: 'TX' },
    });
    expect(localStorage.getItem(STORAGE_KEYS.HUB_WORK_SEARCH_STATE)).toBe('TX');
    // Texas's minimum varies by county: no pass/fail.
    expect(
      within(strip).queryAllByRole('button', { name: /below the weekly minimum/ }),
    ).toHaveLength(0);
    expect(
      within(strip).queryAllByRole('button', { name: /meets the weekly minimum/ }),
    ).toHaveLength(0);

    fireEvent.change(screen.getByRole('combobox', { name: 'Your state' }), {
      target: { value: 'AZ' },
    });
    // Arizona sets 4 a week, so finished weeks below it are flagged…
    const flagged = within(strip).queryAllByRole('button', { name: /below the weekly minimum/ });
    expect(flagged.length).toBeGreaterThan(0);
    // …but the week still in progress never is.
    const current = within(strip).getByRole('button', { name: /^This week, ends/ });
    expect(current.getAttribute('aria-label')).not.toMatch(/minimum/);

    // California has no fixed weekly number: no pass/fail at all.
    fireEvent.change(screen.getByRole('combobox', { name: 'Your state' }), {
      target: { value: 'CA' },
    });
    expect(within(strip).queryAllByRole('button', { name: /minimum/ })).toHaveLength(0);
  });

  it('opens a benefit week to show the activities that count toward it', async () => {
    render(<WorkSearchPage />);
    const strip = await screen.findByRole('list', {
      name: 'Activities logged per benefit week',
    });
    await waitFor(() => expect(strip.getAttribute('aria-busy')).toBe('false'));

    const current = within(strip).getByRole('button', { name: /^This week, ends/ });
    expect(current.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(current);
    expect(current.getAttribute('aria-expanded')).toBe('true');
    const details = screen.getByRole('region', { name: /^This week .* · 1 activity$/ });
    expect(current.getAttribute('aria-controls')).toBe(details.id);
    const row = within(details).getByRole('rowheader', { name: 'Acme' }).closest('tr')!;
    expect(within(row).getByText('Engineer')).toBeTruthy();
    expect(within(row).getByText('Applied')).toBeTruthy();

    const earlier = within(strip).getAllByRole('button')[0]!;
    fireEvent.click(earlier);
    expect(current.getAttribute('aria-expanded')).toBe('false');
    const empty = screen.getByRole('region', { name: /^Week ending .* · 0 activities$/ });
    expect(within(empty).getByText(/No applications sent this week/)).toBeTruthy();

    fireEvent.click(within(empty).getByRole('button', { name: 'Close week details' }));
    expect(screen.queryByRole('region', { name: /activit/ })).toBeNull();
    expect(earlier.getAttribute('aria-expanded')).toBe('false');
  });

  it('renders state compliance card and opens state rules drawer from table', async () => {
    localStorage.clear();
    render(<WorkSearchPage />);
    expect(await screen.findByText('Illinois work search record')).toBeTruthy();

    fireEvent.click(
      screen.getByRole('button', { name: `Show all ${WORK_SEARCH_STATE_LIST.length} states` }),
    );
    const rulesBtn = screen.getByRole('button', { name: 'View Texas rules' });
    fireEvent.click(rulesBtn);

    expect(await screen.findByRole('dialog', { name: /Texas/ })).toBeTruthy();
    expect(screen.getAllByText('Texas Workforce Commission (TWC)').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'Close drawer' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /Texas/ })).toBeNull();
    });
  });

  it('opens log activity modal and saves an off-platform activity', async () => {
    render(<WorkSearchPage />);

    const logBtn = await screen.findByRole('button', { name: 'Log activity' });
    fireEvent.click(logBtn);

    expect(screen.getByRole('dialog', { name: 'Log a work-search activity' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Employer or organization/), {
      target: { value: 'Google Cloud Summit' },
    });
    fireEvent.change(screen.getByLabelText(/Job title or event/), {
      target: { value: 'Architecture Expo' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Save activity' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Log a work-search activity' })).toBeNull();
    });
  });

  it('edits a logged activity and deletes it with Undo', async () => {
    localStorage.clear();
    saveManualActivity(GUEST_OWNER, {
      date: todayIso(),
      category: 'networking',
      organization: 'Rust meetup',
      roleOrTopic: 'Systems roles',
      method: 'In-person',
      result: 'Connected',
    });
    render(<WorkSearchPage />);
    const strip = await screen.findByRole('list', { name: 'Activities logged per benefit week' });
    await waitFor(() => expect(strip.getAttribute('aria-busy')).toBe('false'));
    fireEvent.click(within(strip).getByRole('button', { name: /^This week, ends/ }));

    fireEvent.click(screen.getByRole('button', { name: 'Edit Rust meetup' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit activity' });
    fireEvent.click(within(dialog).getByRole('button', { name: /Next: Outcome & Notes/ }));
    fireEvent.change(within(dialog).getByLabelText('Result'), {
      target: { value: 'Got a referral' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(screen.getByText('Got a referral')).toBeTruthy());

    // Applications tracked in Tracker are not editable here.
    expect(screen.queryByRole('button', { name: 'Delete Acme' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Delete Rust meetup' }));
    await waitFor(() => expect(screen.queryByText('Got a referral')).toBeNull());
    expect(readManualActivities(GUEST_OWNER)).toEqual([]);
  });

  it('shows a signed-in account’s server log and edits and deletes it there, with Undo', async () => {
    localStorage.clear();
    fakeWorkSearchServer.rows.set('wsa_srv', {
      id: 'wsa_srv',
      date: todayIso(),
      category: 'networking',
      organization: 'Rust meetup',
      roleOrTopic: 'Systems roles',
      method: 'In-person',
      result: 'Connected',
      createdAt: '2026-11-01T09:00:00.000Z',
    });
    renderSignedIn();
    await openThisWeek();
    expect(screen.getByRole('rowheader', { name: 'Rust meetup' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Edit Rust meetup' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit activity' });
    fireEvent.click(within(dialog).getByRole('button', { name: /Next: Outcome & Notes/ }));
    fireEvent.change(within(dialog).getByLabelText('Result'), {
      target: { value: 'Got a referral' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(screen.getByText('Got a referral')).toBeTruthy());
    await waitFor(() =>
      expect(fakeWorkSearchServer.rows.get('wsa_srv')?.result).toBe('Got a referral'),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Delete Rust meetup' }));
    await waitFor(() => expect(fakeWorkSearchServer.rows.size).toBe(0));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(fakeWorkSearchServer.rows.has('wsa_srv')).toBe(true));
    expect(fakeWorkSearchServer.rows.get('wsa_srv')?.createdAt).toBe('2026-11-01T09:00:00.000Z');
    // Nothing of an account's log is written to the browser's own copy.
    expect(readManualActivities(ACCOUNT)).toEqual([]);
  });

  it('marks a save the server has not taken and sends it on Retry saving', async () => {
    localStorage.clear();
    renderSignedIn();
    const strip = await screen.findByRole('list', { name: 'Activities logged per benefit week' });
    await waitFor(() => expect(strip.getAttribute('aria-busy')).toBe('false'));

    fakeWorkSearchServer.failNext(0);
    fireEvent.click(screen.getByRole('button', { name: 'Log activity' }));
    fireEvent.change(screen.getByLabelText(/Employer or organization/), {
      target: { value: 'Offline expo' },
    });
    fireEvent.change(screen.getByLabelText(/Job title or event/), {
      target: { value: 'Hiring fair' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save activity' }));
    expect(await screen.findByText(/you seem to be offline/)).toBeTruthy();
    fireEvent.click(within(strip).getByRole('button', { name: /^This week, ends/ }));
    const row = screen.getByRole('rowheader', { name: 'Offline expo' }).closest('tr')!;
    expect(within(row).getByText('Not saved yet')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Retry saving' }));
    await waitFor(() => expect(screen.queryByText(/you seem to be offline/)).toBeNull());
    expect(within(row).queryByText('Not saved yet')).toBeNull();
    expect([...fakeWorkSearchServer.rows.values()].map((a) => a.organization)).toEqual([
      'Offline expo',
    ]);
  });

  it('renders the weekly deficit alert bar with quick-log and 6-week CSV copy actions', async () => {
    localStorage.clear();
    localStorage.setItem(STORAGE_KEYS.HUB_WORK_SEARCH_STATE, 'FL');
    renderSignedIn();
    const strip = await screen.findByRole('list', { name: 'Activities logged per benefit week' });
    await waitFor(() => expect(strip.getAttribute('aria-busy')).toBe('false'));

    const deficitBar = screen.getByTestId('work-search-deficit-bar');
    expect(deficitBar).toBeTruthy();
    expect(within(deficitBar).getByRole('button', { name: 'Copy 6-wk CSV' })).toBeTruthy();
    fireEvent.click(within(deficitBar).getByRole('button', { name: 'Quick-log activity' }));
    expect(await screen.findByRole('dialog', { name: 'Log a work-search activity' })).toBeTruthy();
  });
});
