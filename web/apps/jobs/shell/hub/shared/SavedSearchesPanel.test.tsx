/**
 * @vitest-environment happy-dom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mockList = vi.fn();
const mockCreate = vi.fn();
const mockUpdate = vi.fn();
const mockDelete = vi.fn();
const mockUpdateFeed = vi.fn();
const mockPreview = vi.fn();
const mockRemovePresets = vi.fn();
let priorityAlertsAvailable = false;
const auth = vi.hoisted(() => ({ userId: null as string | null }));

vi.mock('@/platform/session/authContext', () => ({
  useAuth: () => auth,
  useAuthOptional: () => auth,
}));

vi.mock('@jobs/shell/jobs/data/jobsApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@jobs/shell/jobs/data/jobsApi')>();
  return {
    ...actual,
    listSavedSearchSettings: async (...a: unknown[]) => ({
      savedSearches: await mockList(...a),
      priorityAlertsAvailable,
    }),
    createSavedSearch: (...a: unknown[]) => mockCreate(...a),
    updateSavedSearch: (...a: unknown[]) => mockUpdate(...a),
    deleteSavedSearch: (...a: unknown[]) => mockDelete(...a),
    previewSavedSearch: (...a: unknown[]) => mockPreview(...a),
  };
});

vi.mock('@jobs/shell/jobs/data/featuresApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@jobs/shell/jobs/data/featuresApi')>();
  return {
    ...actual,
    updateSavedSearchFeed: (...a: unknown[]) => mockUpdateFeed(...a),
  };
});

vi.mock('@jobs/platform/api/jobsSettingsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/platform/api/jobsSettingsApi')>()),
  removeJobsSavedSearches: (...a: unknown[]) => mockRemovePresets(...a),
}));

import {
  describeSavedFilter,
  JOBS_SAVE_SEARCH_EVENT,
  SavedSearchesPanel,
} from './SavedSearchesPanel';
import {
  claimLocalSavedSearches,
  loadLocalSavedSearches,
  persistLocalSavedSearches,
} from '@jobs/store/guestPersistence/savedSearchesLocal';

const savedRow = {
  id: 's1',
  name: 'Staff Go',
  filter: { q: 'staff go', remote: 'true' as const },
  matchFloor: 60,
  channels: ['inbox'],
  cadence: 'hourly' as const,
  timezone: 'UTC',
  dailyCap: 20,
  cursorAt: '2026-07-24T00:00:00Z',
  active: true,
  hitCount: 3,
  createdAt: '2026-07-24T00:00:00Z',
  updatedAt: '2026-07-24T00:00:00Z',
};

describe('describeSavedFilter', () => {
  it('summarizes filters into chips and never blanks', () => {
    expect(describeSavedFilter({})).toEqual(['All tech roles']);
    const chips = describeSavedFilter({
      q: 'go',
      roles: ['backend', 'devops'],
      remote: 'true',
      location: 'Berlin',
      country: 'Germany',
    });
    expect(chips).toContain('Backend');
    expect(chips).toContain('DevOps & cloud');
    expect(chips).toContain('"go"');
    expect(chips).toContain('Remote');
    expect(chips).toContain('Berlin');
    expect(chips).toContain('Germany');
  });
});

describe('SavedSearchesPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    priorityAlertsAvailable = false;
    auth.userId = null;
    mockList.mockResolvedValue([savedRow]);
    mockCreate.mockResolvedValue({ ok: true, data: { ...savedRow, id: 's2', name: 'new' } });
  });

  it('saves searches locally for signed-out users', async () => {
    const { container } = render(
      <SavedSearchesPanel currentFilter={{}} activeResumeId={null} signedIn={false} />,
    );
    // Nothing saved yet: the panel stays out of the way until the board's
    // "Save search" button asks for the form.
    expect(container.firstChild).toBeNull();
    act(() => {
      window.dispatchEvent(new CustomEvent(JOBS_SAVE_SEARCH_EVENT));
    });
    expect(screen.getByText('Saved on this device; they sync when you sign in.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Saved search name'), {
      target: { value: 'Guest search' },
    });
    fireEvent.submit(screen.getByRole('form', { name: 'Save the current search' }));
    await waitFor(() => expect(loadLocalSavedSearches()).toHaveLength(1));
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('lists existing saved searches with their alert count', async () => {
    render(<SavedSearchesPanel currentFilter={{}} activeResumeId={null} signedIn />);
    // Collapsed: one chip per search, carrying its alert count.
    const chip = await screen.findByRole('link', { name: /Staff Go/ });
    expect(chip.textContent).toContain('3');
    // Manage opens the full rows.
    fireEvent.click(screen.getByRole('button', { name: 'Manage' }));
    expect(screen.getAllByText('3 alerted').length).toBeGreaterThan(0);
  });

  it('migrates a legacy guest search into the durable account model', async () => {
    mockList.mockResolvedValue([]);
    persistLocalSavedSearches([
      {
        id: 'guest-1',
        name: 'Legacy remote',
        filter: { query: 'platform', remoteOnly: true, freshness: '7' },
      },
    ]);

    render(<SavedSearchesPanel currentFilter={{}} activeResumeId={null} signedIn />);

    await waitFor(() =>
      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Legacy remote',
          filter: expect.objectContaining({
            q: 'platform',
            remote: 'true',
            changedWithinDays: 7,
          }),
        }),
      ),
    );
    expect(loadLocalSavedSearches()).toEqual([]);
    // The settings presets it came from go too, so a later sign-in cannot re-create it.
    await waitFor(() => expect(mockRemovePresets).toHaveBeenCalledWith(new Set(['guest-1'])));
  });

  it('saves the current filter with a name and cadence', async () => {
    render(
      <SavedSearchesPanel
        currentFilter={{ q: 'rust', remote: 'true' }}
        activeResumeId={null}
        signedIn
      />,
    );
    await screen.findByText('Staff Go');

    fireEvent.click(screen.getByText('Save this search'));
    fireEvent.change(screen.getByLabelText('Saved search name'), {
      target: { value: 'Remote Rust' },
    });
    fireEvent.click(screen.getByText('Save search'));

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
    const arg = mockCreate.mock.calls[0]![0];
    expect(arg.name).toBe('Remote Rust');
    expect(arg.filter.q).toBe('rust');
    // limit/offset/status/resumeId/matchFloor are stripped from the stored filter.
    expect(arg.filter.limit).toBeUndefined();
    expect(arg.filter.status).toBeUndefined();
    expect(arg.priorityAlerts).toBeUndefined();
  });

  it('lets an eligible account explicitly opt into priority for an Instant in-app search', async () => {
    priorityAlertsAvailable = true;
    render(<SavedSearchesPanel currentFilter={{}} activeResumeId={null} signedIn />);
    await screen.findByText('Staff Go');
    fireEvent.click(screen.getByText('Save this search'));
    fireEvent.change(screen.getByLabelText('Saved search name'), {
      target: { value: 'Instant search' },
    });
    const priority = screen.getByRole('checkbox', {
      name: /Priority in-app alerts/,
    }) as HTMLInputElement;
    expect(priority.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Alert cadence'), { target: { value: 'instant' } });
    expect(priority.disabled).toBe(false);
    expect(priority.checked).toBe(false);

    fireEvent.click(priority);
    const digest = screen.getByRole('checkbox', { name: 'Also email me a digest' });
    fireEvent.click(digest);
    expect(priority.disabled).toBe(true);
    expect(priority.checked).toBe(false);
    fireEvent.click(digest);
    expect(priority.checked).toBe(false);
    fireEvent.click(priority);
    fireEvent.click(screen.getByText('Save search'));

    await waitFor(() =>
      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Instant search',
          cadence: 'instant',
          channels: ['inbox'],
          priorityAlerts: true,
        }),
      ),
    );
  });

  it('hides the pilot control when availability is off, even on an opted-in row', async () => {
    mockList.mockResolvedValue([{ ...savedRow, cadence: 'instant', priorityAlerts: true }]);
    render(<SavedSearchesPanel currentFilter={{}} activeResumeId={null} signedIn />);
    await screen.findByText('Staff Go');
    fireEvent.click(screen.getByRole('button', { name: 'Manage' }));
    expect(screen.queryByRole('checkbox', { name: /Priority in-app alerts/ })).toBeNull();
    expect((screen.getByLabelText('Cadence for Staff Go') as HTMLSelectElement).value).toBe(
      'instant',
    );
  });

  it('supports opting out on an existing eligible search without altering its cadence', async () => {
    priorityAlertsAvailable = true;
    const optedInRow = { ...savedRow, cadence: 'instant', priorityAlerts: true };
    mockList.mockResolvedValue([optedInRow]);
    mockUpdate.mockResolvedValue({ ok: true, data: { ...optedInRow, priorityAlerts: false } });
    render(<SavedSearchesPanel currentFilter={{}} activeResumeId={null} signedIn />);
    await screen.findByText('Staff Go');
    fireEvent.click(screen.getByRole('button', { name: 'Manage' }));
    const priority = screen.getByRole('checkbox', {
      name: 'Priority in-app alerts for Staff Go',
    }) as HTMLInputElement;
    expect(priority.checked).toBe(true);
    fireEvent.click(priority);
    await waitFor(() => expect(priority.checked).toBe(false));
    expect(mockUpdate).toHaveBeenCalledWith('s1', { priorityAlerts: false });
    expect((screen.getByLabelText('Cadence for Staff Go') as HTMLSelectElement).value).toBe(
      'instant',
    );
  });

  it('hides the pilot controls after the server revokes eligibility', async () => {
    priorityAlertsAvailable = true;
    mockList.mockResolvedValue([{ ...savedRow, cadence: 'instant', priorityAlerts: false }]);
    mockUpdate.mockResolvedValue({
      ok: false,
      status: 403,
      error: 'Priority in-app alerts are unavailable for this account.',
    });
    render(<SavedSearchesPanel currentFilter={{}} activeResumeId={null} signedIn />);
    await screen.findByText('Staff Go');
    fireEvent.click(screen.getByRole('button', { name: 'Manage' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Priority in-app alerts for Staff Go' }));
    await screen.findByText('Priority in-app alerts are unavailable for this account.');
    expect(screen.queryByRole('checkbox', { name: /Priority in-app alerts/ })).toBeNull();
    expect((screen.getByLabelText('Cadence for Staff Go') as HTMLSelectElement).value).toBe(
      'instant',
    );
  });

  it('does not create a search without a name', async () => {
    render(<SavedSearchesPanel currentFilter={{}} activeResumeId={null} signedIn />);
    await screen.findByText('Staff Go');
    fireEvent.click(screen.getByText('Save this search'));
    fireEvent.click(screen.getByText('Save search'));
    await waitFor(() => expect(screen.getByText('Give this search a name')).toBeTruthy());
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("moves a guest's device searches into this account, never one another account left here", async () => {
    auth.userId = 'profile-b';
    mockList.mockResolvedValue([]);
    persistLocalSavedSearches([{ id: 'a-1', name: 'A search', filter: { q: 'a' } }]);
    claimLocalSavedSearches('profile-a');
    persistLocalSavedSearches([{ id: 'guest-1', name: 'Guest search', filter: { q: 'go' } }]);

    render(<SavedSearchesPanel currentFilter={{}} activeResumeId={null} signedIn />);

    await waitFor(() =>
      expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ name: 'Guest search' })),
    );
    await waitFor(() => expect(loadLocalSavedSearches('profile-b')).toEqual([]));
    expect(mockCreate).toHaveBeenCalledOnce();
    expect(loadLocalSavedSearches('profile-a').map((search) => search.id)).toEqual(['a-1']);
    expect(loadLocalSavedSearches()).toEqual([]);
  });

  it('stamps the device searches for this account before it waits on the server', async () => {
    auth.userId = 'profile-b';
    mockList.mockReturnValue(new Promise(() => {}));
    persistLocalSavedSearches([{ id: 'guest-1', name: 'Guest search', filter: { q: 'go' } }]);

    render(<SavedSearchesPanel currentFilter={{}} activeResumeId={null} signedIn />);

    // Another account signing in on this device meanwhile does not see it.
    expect(loadLocalSavedSearches('profile-c')).toEqual([]);
    expect(loadLocalSavedSearches('profile-b').map((search) => search.id)).toEqual(['guest-1']);
  });

  it('dedupes guest searches against the server by name, ignoring filter shape', async () => {
    // The server row's filter is normalized/reordered, so a filter-based key
    // would never match and the guest copy would re-sync (and 409) forever.
    persistLocalSavedSearches([
      {
        id: 'guest-1',
        name: '  staff go ',
        filter: { query: 'totally different', remoteOnly: true },
      },
    ]);

    render(<SavedSearchesPanel currentFilter={{}} activeResumeId={null} signedIn />);

    await screen.findByText('Staff Go');
    await waitFor(() => expect(loadLocalSavedSearches()).toEqual([]));
    expect(mockCreate).not.toHaveBeenCalled();
    expect(screen.queryByText(/could not sync/i)).toBeNull();
  });

  it('treats a 409 name conflict as already synced instead of a permanent banner', async () => {
    mockCreate.mockResolvedValue({
      ok: false,
      status: 409,
      error: 'a saved search with this name already exists',
    });
    persistLocalSavedSearches([{ id: 'guest-1', name: 'Berlin Go', filter: { query: 'go' } }]);

    render(<SavedSearchesPanel currentFilter={{}} activeResumeId={null} signedIn />);

    await screen.findByText('Staff Go');
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
    // The local copy is dropped, not retained for an endless retry loop.
    await waitFor(() => expect(loadLocalSavedSearches()).toEqual([]));
    expect(screen.queryByText(/could not sync/i)).toBeNull();
  });

  it('keeps the sync banner for non-conflict failures and retains the local copy', async () => {
    mockCreate.mockResolvedValue({ ok: false, status: 500, error: 'boom' });
    persistLocalSavedSearches([{ id: 'guest-1', name: 'Berlin Go', filter: { query: 'go' } }]);

    render(<SavedSearchesPanel currentFilter={{}} activeResumeId={null} signedIn />);

    await screen.findByText('Staff Go');
    await waitFor(() =>
      expect(
        screen.getByText(
          'Some device searches could not sync yet. They remain saved on this device.',
        ),
      ).toBeTruthy(),
    );
    expect(loadLocalSavedSearches()).toHaveLength(1);
    expect(mockRemovePresets).not.toHaveBeenCalled();
  });

  it('reports a failed pause instead of leaving the row untouched', async () => {
    mockUpdate.mockResolvedValue({ ok: false, status: 500, error: 'Could not pause this alert' });

    render(<SavedSearchesPanel currentFilter={{}} activeResumeId={null} signedIn />);
    await screen.findByText('Staff Go');
    fireEvent.click(screen.getByRole('button', { name: 'Manage' }));

    fireEvent.click(screen.getByLabelText('Pause Staff Go'));

    expect(await screen.findByText('Could not pause this alert')).toBeTruthy();
  });

  it('shows paused alerts explicitly without making the results inaccessible', async () => {
    mockList.mockResolvedValue([{ ...savedRow, active: false }]);
    render(<SavedSearchesPanel currentFilter={{}} activeResumeId={null} signedIn />);
    await screen.findByText('Paused');
    fireEvent.click(screen.getByRole('button', { name: 'Manage' }));
    expect(screen.getByText('Alerts paused')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'View results for Staff Go' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Resume Staff Go' })).toBeTruthy();
  });

  it('reports a failed cadence change and snaps the select back to the stored value', async () => {
    mockUpdate.mockResolvedValue({ ok: false, status: 500, error: 'Could not update this alert' });

    render(<SavedSearchesPanel currentFilter={{}} activeResumeId={null} signedIn />);
    await screen.findByText('Staff Go');
    fireEvent.click(screen.getByRole('button', { name: 'Manage' }));

    const select = screen.getByLabelText('Cadence for Staff Go') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'off' } });

    expect(await screen.findByText('Could not update this alert')).toBeTruthy();
    await waitFor(() => expect(select.value).toBe('hourly'));
  });

  it('reports a failed delete instead of silently keeping the row', async () => {
    mockDelete.mockResolvedValue(false);

    render(<SavedSearchesPanel currentFilter={{}} activeResumeId={null} signedIn />);
    await screen.findByText('Staff Go');
    fireEvent.click(screen.getByRole('button', { name: 'Manage' }));

    fireEvent.click(screen.getByLabelText('Delete Staff Go'));

    expect(await screen.findByText('Could not delete this saved search. Try again.')).toBeTruthy();
    expect(screen.getByText('Staff Go')).toBeTruthy();
  });

  it('refuses a thirteenth device search instead of trimming it away on sign-in', async () => {
    persistLocalSavedSearches(
      Array.from({ length: 12 }, (_, i) => ({
        id: `guest-${i}`,
        name: `Guest ${i}`,
        filter: { query: 'go' },
      })),
    );

    render(<SavedSearchesPanel currentFilter={{}} activeResumeId={null} signedIn={false} />);
    fireEvent.click(screen.getByText('Save this search'));
    fireEvent.change(screen.getByLabelText('Saved search name'), {
      target: { value: 'One too many' },
    });
    fireEvent.click(screen.getByText('Save search'));

    expect(
      await screen.findByText('You can save up to 12 searches on this device. Delete one first.'),
    ).toBeTruthy();
    expect(loadLocalSavedSearches()).toHaveLength(12);
  });

  it('stops migrating once unmounted so a remount cannot double-create rows', async () => {
    let resolveList!: (rows: (typeof savedRow)[]) => void;
    mockList.mockReturnValue(
      new Promise((resolve) => {
        resolveList = resolve;
      }),
    );
    persistLocalSavedSearches([
      { id: 'guest-1', name: 'Pending search', filter: { query: 'pending' } },
    ]);

    const { unmount } = render(
      <SavedSearchesPanel currentFilter={{}} activeResumeId={null} signedIn />,
    );
    unmount();
    resolveList([]);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mockCreate).not.toHaveBeenCalled();
    // Nothing persisted outside the cancelled guard — the guest copy survives
    // for the mounted instance to migrate.
    expect(loadLocalSavedSearches()).toHaveLength(1);
  });

  const feedRow = {
    ...savedRow,
    feedToken: 'tok-old-1234567890abcdef',
    webhookUrl: 'https://hooks.example.com/jobs',
    jsonFeedUrl: '/api/jobs/feeds/tok-old-1234567890abcdef.json',
    rssFeedUrl: '/api/jobs/feeds/tok-old-1234567890abcdef.rss',
  };

  it('keeps an existing feed link and webhook when saving after a reload', async () => {
    mockList.mockResolvedValue([feedRow]);
    mockUpdateFeed.mockResolvedValue({ ok: true, data: { feed: { ...feedRow, id: 's1' } } });
    render(<SavedSearchesPanel currentFilter={{}} activeResumeId={null} signedIn />);

    await screen.findByText('Staff Go');
    fireEvent.click(screen.getByRole('button', { name: 'Manage' }));
    fireEvent.click(screen.getByRole('button', { name: 'RSS and webhook settings for Staff Go' }));
    expect(screen.getByDisplayValue('https://hooks.example.com/jobs')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open RSS feed' }).getAttribute('href')).toBe(
      feedRow.rssFeedUrl,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockUpdateFeed).toHaveBeenCalledTimes(1));
    // No rotateToken (the server keeps the token) and no webhookUrl (keep).
    expect(mockUpdateFeed).toHaveBeenCalledWith('s1', { enableFeed: true });
  });

  it('rotates the feed link only from the explicit Rotate link action', async () => {
    mockList.mockResolvedValue([feedRow]);
    mockUpdateFeed.mockResolvedValue({
      ok: true,
      data: { feed: { ...feedRow, id: 's1', feedToken: 'tok-new-1234567890abcdef' } },
    });
    render(<SavedSearchesPanel currentFilter={{}} activeResumeId={null} signedIn />);

    await screen.findByText('Staff Go');
    fireEvent.click(screen.getByRole('button', { name: 'Manage' }));
    fireEvent.click(screen.getByRole('button', { name: 'RSS and webhook settings for Staff Go' }));
    fireEvent.click(screen.getByRole('button', { name: 'Rotate link' }));
    await waitFor(() =>
      expect(mockUpdateFeed).toHaveBeenCalledWith('s1', { enableFeed: true, rotateToken: true }),
    );
  });

  it('sends the webhook only when the draft changes, and enables a new feed without rotating', async () => {
    mockUpdateFeed.mockResolvedValue({
      ok: true,
      data: { feed: { id: 's1', feedToken: 'tok-1234567890abcdef', rssFeedUrl: '/x.rss' } },
    });
    render(<SavedSearchesPanel currentFilter={{}} activeResumeId={null} signedIn />);

    await screen.findByText('Staff Go');
    fireEvent.click(screen.getByRole('button', { name: 'Manage' }));
    fireEvent.click(screen.getByRole('button', { name: 'RSS and webhook settings for Staff Go' }));
    fireEvent.change(screen.getByPlaceholderText('https://hooks.example.com/jobs (optional)'), {
      target: { value: ' https://hooks.example.com/new ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Turn on feed' }));
    await waitFor(() =>
      expect(mockUpdateFeed).toHaveBeenCalledWith('s1', {
        enableFeed: true,
        webhookUrl: 'https://hooks.example.com/new',
      }),
    );
  });

  it('clears displayed priority after adding a webhook and keeps it off when the webhook is removed', async () => {
    priorityAlertsAvailable = true;
    mockList.mockResolvedValue([{ ...savedRow, cadence: 'instant', priorityAlerts: true }]);
    mockUpdateFeed
      .mockResolvedValueOnce({ ok: true, data: { feed: { ...feedRow } } })
      .mockResolvedValueOnce({
        ok: true,
        data: { feed: { id: 's1', feedToken: feedRow.feedToken } },
      });
    render(<SavedSearchesPanel currentFilter={{}} activeResumeId={null} signedIn />);
    await screen.findByText('Staff Go');
    fireEvent.click(screen.getByRole('button', { name: 'Manage' }));
    const priority = () =>
      screen.queryByRole('checkbox', { name: 'Priority in-app alerts for Staff Go' });
    expect((priority() as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'RSS and webhook settings for Staff Go' }));
    const webhook = screen.getByPlaceholderText('https://hooks.example.com/jobs (optional)');
    fireEvent.change(webhook, { target: { value: feedRow.webhookUrl } });
    fireEvent.click(screen.getByRole('button', { name: 'Turn on feed' }));
    await waitFor(() => expect(priority()).toBeNull());
    fireEvent.change(webhook, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect((priority() as HTMLInputElement)?.checked).toBe(false));
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  describe('preview matches', () => {
    async function openPreview() {
      render(<SavedSearchesPanel currentFilter={{}} activeResumeId={null} signedIn />);
      await screen.findByRole('link', { name: /Staff Go/ });
      fireEvent.click(screen.getByRole('button', { name: 'Manage' }));
      fireEvent.click(screen.getByRole('button', { name: 'Preview matches for Staff Go' }));
      return screen.getByRole('region', { name: 'Matches for Staff Go' });
    }

    it('lists the jobs that would alert now, each linking to its posting', async () => {
      let finish: (value: unknown) => void = () => {};
      mockPreview.mockReturnValue(new Promise((resolve) => (finish = resolve)));
      const region = await openPreview();
      expect(mockPreview).toHaveBeenCalledWith('s1');
      expect(region.textContent).toContain('Finding matches…');
      await act(async () => {
        finish({
          ok: true,
          data: {
            jobs: [
              { id: 'j1', title: 'Staff Go Engineer', companyName: 'Acme' },
              { id: 'j 2', title: 'Principal Go', companyName: 'Globex' },
            ],
            total: 7,
          },
        });
      });
      const link = screen.getByRole('link', { name: 'Staff Go Engineer' });
      expect(link.getAttribute('href')).toContain('?job=j1');
      expect(screen.getByRole('link', { name: 'Principal Go' }).getAttribute('href')).toContain(
        '?job=j%202',
      );
      expect(region.textContent).toContain('· Acme');
      expect(region.textContent).toContain('Showing 2 of 7 matching roles');

      fireEvent.click(screen.getByRole('button', { name: 'Preview matches for Staff Go' }));
      expect(screen.queryByRole('region', { name: 'Matches for Staff Go' })).toBeNull();
    });

    it('says so when nothing matches right now', async () => {
      mockPreview.mockResolvedValue({ ok: true, data: { jobs: [], total: 0 } });
      const region = await openPreview();
      await waitFor(() =>
        expect(region.textContent).toContain('No open roles match this search right now.'),
      );
    });

    it('retries a failed preview without closing it', async () => {
      mockPreview
        .mockResolvedValueOnce({ ok: false, status: 500, error: 'query failed' })
        .mockResolvedValueOnce({ ok: true, data: { jobs: [], total: 0 } });
      await openPreview();
      expect((await screen.findByRole('alert')).textContent).toBe('query failed');
      fireEvent.click(screen.getByRole('button', { name: 'Retry preview' }));
      const trigger = screen.getByRole('button', { name: 'Preview matches for Staff Go' });
      expect(document.activeElement).toBe(trigger);
      expect(trigger.getAttribute('aria-expanded')).toBe('true');
      expect(await screen.findByText('No open roles match this search right now.')).toBeTruthy();
      expect(mockPreview).toHaveBeenCalledTimes(2);
    });

    it('is not offered to guests', async () => {
      persistLocalSavedSearches([{ id: 'guest-1', name: 'Local', filter: {} }]);
      render(<SavedSearchesPanel currentFilter={{}} activeResumeId={null} signedIn={false} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Manage' }));
      expect(screen.queryByRole('button', { name: /Preview matches/ })).toBeNull();
      expect(mockPreview).not.toHaveBeenCalled();
    });
  });
});
