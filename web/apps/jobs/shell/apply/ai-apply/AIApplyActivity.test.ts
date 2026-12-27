/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { createElement } from 'react';
import {
  ActivityWorkbench,
  activityCsv,
  RunsCard,
  sameRunView,
  submittedProofCsv,
} from './AIApplyActivity';
import type { AIApplyRun, AIApplySearchFilter } from './aiApplyApi';
import { activeWindowIsExact, mergeActiveChanges } from './aiApplyQueueOrder';

const virtualWindow = vi.hoisted(() => ({ start: 0 }));
const searchApi = vi.hoisted(() => ({ searchAIApplyRuns: vi.fn() }));

const toast = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('@linearbits/shared/ui/toast', () => ({ useToast: () => toast }));

vi.mock('./aiApplyApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./aiApplyApi')>()),
  ...searchApi,
}));

vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({
    count,
    getItemKey,
  }: {
    count: number;
    getItemKey: (index: number) => string | number;
  }) => ({
    getTotalSize: () => count * 104,
    getVirtualItems: () =>
      Array.from({ length: Math.min(count - virtualWindow.start, 12) }, (_, offset) => {
        const index = virtualWindow.start + offset;
        return { index, key: getItemKey(index), start: index * 104 };
      }),
    measureElement: () => {},
  }),
}));

afterEach(() => {
  virtualWindow.start = 0;
  cleanup();
  vi.restoreAllMocks();
  searchApi.searchAIApplyRuns.mockReset();
  vi.useRealTimers();
});

/** Opens a run row's ⋯ menu and picks one of its actions. */
function chooseRunAction(title: string, action: string | RegExp) {
  const named = (name: string) => name.startsWith(`Actions for ${title}`);
  fireEvent.click(screen.getByRole('button', { name: named }));
  fireEvent.click(
    within(screen.getByRole('dialog', { name: named })).getByRole('button', { name: action }),
  );
}

describe('AI Apply activity export', () => {
  it('includes handoff, provider, and credit details without executing spreadsheet formulas', () => {
    const run: AIApplyRun = {
      id: 'run-1',
      applicationId: 'app-1',
      origin: 'manual',
      channel: 'browser',
      status: 'needs_user',
      applyUrl: 'https://jobs.example.test/apply',
      atsProvider: 'generic',
      siteKey: 'generic:jobs.example.test',
      attempts: 2,
      totalAttempts: 2,
      reason: 'signature',
      steps: [
        {
          at: '2026-11-11T11:59:30Z',
          step: 'answers',
          detail: 'Answered screening questions',
          providers: ['platform', 'anthropic'],
        },
        { at: '2026-11-11T12:00:00Z', step: 'fill', detail: '+fill detail' },
      ],
      creditCharged: false,
      jobTitle: '=HYPERLINK("https://unsafe.example", "role")',
      jobCompany: 'Example',
      queuedAt: '2026-11-11T11:59:00Z',
      updatedAt: '2026-11-11T12:00:00Z',
    };

    const csv = activityCsv([run]);
    expect(csv).toContain('"Outcome detail","AI providers","Total attempts","Credit charged"');
    expect(csv).toContain('"\'=HYPERLINK(');
    expect(csv).toContain('"\'+fill detail"');
    expect(csv).toContain('"The employer form needs your signature."');
    expect(csv).toContain('"LinearBits AI, Claude (Anthropic)"');
    expect(csv).toContain('"2","No"');

    render(
      createElement(
        MemoryRouter,
        null,
        createElement(RunsCard, { runs: [run], busy: null, onAction: () => {} }),
      ),
    );
    chooseRunAction(run.jobTitle, /^Steps/);
    expect(screen.getByText(/AI: LinearBits AI, Claude \(Anthropic\)/)).toBeTruthy();

    const proof = submittedProofCsv([
      {
        ...run,
        id: 'run-sub',
        status: 'submitted',
        confirmation: '=CMD("calc")',
        jobCompany: ' =SUM(A1:A2)',
        finishedAt: '2026-01-02T03:04:05Z',
        updatedAt: '2026-02-02T03:04:05Z',
      },
    ]);
    expect(proof).toContain('2026-01-02T03:04:05Z');
    expect(proof).not.toContain('2026-02-02T03:04:05Z');
    expect(proof).toContain('Run ID,Title,Company,ATS Provider,Channel,Confirmation Proof');
    expect(proof).toContain('"\'=CMD(""calc"")"');
    expect(proof).toContain("' =SUM(A1:A2)");
  });
});

describe('AI Apply activity filters in the address', () => {
  function Probe() {
    const location = useLocation();
    const navigate = useNavigate();
    return createElement(
      'div',
      null,
      createElement('output', { 'data-testid': 'location' }, location.search),
      createElement('button', { type: 'button', onClick: () => void navigate(-1) }, 'Go back'),
    );
  }

  function renderAt(entries: string[]) {
    return render(
      createElement(
        MemoryRouter,
        { initialEntries: entries, initialIndex: entries.length - 1 },
        createElement(
          Routes,
          null,
          createElement(Route, {
            path: '/elsewhere',
            element: createElement('p', null, 'Elsewhere'),
          }),
          createElement(Route, {
            path: '/apply/ai',
            element: createElement(
              'div',
              null,
              createElement(Probe),
              createElement(ActivityWorkbench, {
                runs: [queuedRun('a')],
                busy: null,
                onRefresh: vi.fn(),
                onAction: vi.fn(),
                hasMore: false,
                loadingMore: false,
                historyError: '',
                onLoadMore: vi.fn(),
              }),
            ),
          }),
        ),
      ),
    );
  }

  const searchbox = () =>
    screen.getByRole('searchbox', { name: 'Search activity' }) as HTMLInputElement;
  const statusSelect = () =>
    screen.getByRole('combobox', { name: 'Activity status' }) as HTMLSelectElement;
  const sourceSelect = () =>
    screen.getByRole('combobox', { name: 'Job selection source' }) as HTMLSelectElement;
  const address = () => new URLSearchParams(screen.getByTestId('location').textContent ?? '');

  it('restores search, status, source and order from the address on load', async () => {
    searchApi.searchAIApplyRuns.mockResolvedValue({ runs: [], hasMore: false });
    renderAt(['/apply/ai?view=activity&q=Platform&status=failed&source=auto&sort=oldest']);
    expect(searchbox().value).toBe('Platform');
    expect(statusSelect().value).toBe('failed');
    expect(sourceSelect().value).toBe('auto');
    expect(screen.getByRole('button', { name: 'Oldest first' })).toBeTruthy();
    await waitFor(() =>
      expect(searchApi.searchAIApplyRuns).toHaveBeenCalledWith(
        { query: 'Platform', status: 'failed', origin: 'auto', oldestFirst: true },
        expect.any(AbortSignal),
      ),
    );
  });

  it('ignores values it does not know and shows all activity', () => {
    renderAt(['/apply/ai?view=activity&status=toString&source=robot&sort=sideways']);
    expect(statusSelect().value).toBe('all');
    expect(sourceSelect().value).toBe('all');
    expect(screen.getByRole('button', { name: 'Newest first' })).toBeTruthy();
    expect(screen.getByText('Role a')).toBeTruthy();
    expect(searchApi.searchAIApplyRuns).not.toHaveBeenCalled();
  });

  it('replaces the entry while typing and adds one per choice, so Back steps through choices', async () => {
    searchApi.searchAIApplyRuns.mockResolvedValue({ runs: [], hasMore: false });
    renderAt(['/elsewhere', '/apply/ai?view=activity']);
    fireEvent.change(searchbox(), { target: { value: 'Pla' } });
    fireEvent.change(searchbox(), { target: { value: 'Platform ' } });
    // Typed text is kept as typed, so a trailing space survives the next keystroke.
    expect(address().get('q')).toBe('Platform ');
    fireEvent.change(statusSelect(), { target: { value: 'needs_user' } });
    fireEvent.change(sourceSelect(), { target: { value: 'hybrid' } });
    fireEvent.click(screen.getByRole('button', { name: 'Newest first' }));
    expect(Object.fromEntries(address())).toEqual({
      view: 'activity',
      q: 'Platform ',
      status: 'needs_user',
      source: 'hybrid',
      sort: 'oldest',
    });

    fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
    expect(screen.getByRole('button', { name: 'Newest first' })).toBeTruthy();
    expect(sourceSelect().value).toBe('hybrid');
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
    expect(sourceSelect().value).toBe('all');
    expect(statusSelect().value).toBe('needs_user');
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
    expect(statusSelect().value).toBe('all');
    expect(searchbox().value).toBe('Platform ');
    // Typing never added entries: one more Back leaves the page.
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
    expect(screen.getByText('Elsewhere')).toBeTruthy();
  });

  it('drops a filter from the address when it goes back to all', () => {
    renderAt(['/apply/ai?view=activity&q=Platform&status=failed']);
    fireEvent.change(statusSelect(), { target: { value: 'all' } });
    fireEvent.change(searchbox(), { target: { value: '   ' } });
    expect(Object.fromEntries(address())).toEqual({ view: 'activity' });
  });
});

describe('AI Apply activity failures', () => {
  function renderWorkbench(entry: string) {
    render(
      createElement(
        MemoryRouter,
        { initialEntries: [entry] },
        createElement(ActivityWorkbench, {
          runs: [queuedRun('a', { status: 'submitted' })],
          busy: null,
          onRefresh: vi.fn(),
          onAction: vi.fn(),
          hasMore: false,
          loadingMore: false,
          historyError: '',
          onLoadMore: vi.fn(),
        }),
      ),
    );
  }

  it.each([/^Export CSV/, /^Export proof CSV/])('says so when %s fails', (item) => {
    toast.push.mockClear();
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      throw new Error('blocked');
    });
    renderWorkbench('/apply/ai');
    fireEvent.click(screen.getByRole('button', { name: 'Export activity' }));
    fireEvent.click(screen.getByRole('button', { name: item }));
    expect(toast.push).toHaveBeenCalledWith('Could not export your activity. Try again.', 'bad');
  });

  it('offers another try instead of "no matches" when a search fails', async () => {
    searchApi.searchAIApplyRuns.mockRejectedValueOnce(new Error('offline'));
    renderWorkbench('/apply/ai?status=submitted');
    expect(await screen.findByText('Could not search your activity.')).toBeTruthy();
    expect(screen.queryByText('No matching applications')).toBeNull();
    expect(screen.queryByText(/matching applications/)).toBeNull();

    searchApi.searchAIApplyRuns.mockResolvedValue({
      runs: [queuedRun('found', { status: 'submitted' })],
      hasMore: false,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Role found')).toBeTruthy();
    expect(screen.queryByText('Could not search your activity.')).toBeNull();
  });
});

describe('AI Apply activity search', () => {
  it('orders equal-time live runs consistently and searches older history on demand', async () => {
    searchApi.searchAIApplyRuns.mockResolvedValue({ runs: [], hasMore: false });
    render(
      createElement(
        MemoryRouter,
        null,
        createElement(ActivityWorkbench, {
          runs: [queuedRun('a'), queuedRun('b')],
          busy: null,
          onRefresh: vi.fn(),
          onAction: vi.fn(),
          hasMore: false,
          loadingMore: false,
          historyError: '',
          onLoadMore: vi.fn(),
        }),
      ),
    );
    const a = screen.getByText('Role a');
    const b = screen.getByText('Role b');
    expect(b.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Newest first' }));
    await waitFor(() =>
      expect(searchApi.searchAIApplyRuns).toHaveBeenCalledWith(
        { query: '', oldestFirst: true },
        expect.any(AbortSignal),
      ),
    );
  });

  it('finds runs by employer site and accepted AI provider across history', async () => {
    const run: AIApplyRun = {
      id: 'run-search',
      applicationId: 'app-search',
      origin: 'manual',
      channel: 'browser',
      status: 'submitted',
      applyUrl: 'https://jobs.example.test/apply',
      atsProvider: 'generic',
      siteKey: 'generic:jobs.example.test',
      attempts: 1,
      totalAttempts: 1,
      steps: [
        {
          at: '2026-11-11T12:00:00Z',
          step: 'answers',
          detail: 'Answered 1 of 1 question · 1 AI via Anthropic',
        },
      ],
      creditCharged: true,
      jobTitle: 'Platform Engineer',
      jobCompany: 'Example',
      queuedAt: '2026-11-11T11:59:00Z',
      updatedAt: '2026-11-11T12:01:00Z',
    };
    searchApi.searchAIApplyRuns.mockImplementation(async ({ query }: { query: string }) => ({
      runs: query === 'Unknown provider' ? [] : [run],
      hasMore: false,
    }));
    render(
      createElement(
        MemoryRouter,
        null,
        createElement(ActivityWorkbench, {
          runs: [run],
          busy: null,
          onRefresh: vi.fn(),
          onAction: vi.fn(),
          hasMore: false,
          loadingMore: false,
          historyError: '',
          onLoadMore: vi.fn(),
        }),
      ),
    );
    const search = screen.getByRole('searchbox', { name: 'Search activity' });
    fireEvent.change(search, { target: { value: 'jobs.example.test' } });
    expect(await screen.findByText('Platform Engineer')).toBeTruthy();
    fireEvent.change(search, { target: { value: 'Anthropic' } });
    expect(await screen.findByText('Platform Engineer')).toBeTruthy();
    await waitFor(() =>
      expect(searchApi.searchAIApplyRuns).toHaveBeenCalledWith(
        { query: 'Anthropic', oldestFirst: false },
        expect.any(AbortSignal),
      ),
    );
    let finishRefresh: (page: { runs: AIApplyRun[]; hasMore: boolean }) => void = () => {};
    searchApi.searchAIApplyRuns.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRefresh = resolve;
        }),
    );
    const beforeRefresh = searchApi.searchAIApplyRuns.mock.calls.length;
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() =>
      expect(searchApi.searchAIApplyRuns).toHaveBeenCalledTimes(beforeRefresh + 1),
    );
    expect(screen.getByText('Platform Engineer')).toBeTruthy();
    await act(async () => finishRefresh({ runs: [run], hasMore: false }));
    searchApi.searchAIApplyRuns.mockRejectedValueOnce(new Error('temporary outage'));
    fireEvent(document, new Event('visibilitychange'));
    expect(await screen.findByText('Activity search could not load. Try again.')).toBeTruthy();
    expect(screen.getByText('Platform Engineer')).toBeTruthy();
    fireEvent.change(search, { target: { value: 'Unknown provider' } });
    expect(await screen.findByText('No matching applications')).toBeTruthy();
    expect(searchApi.searchAIApplyRuns).toHaveBeenCalledWith(
      { query: 'Anthropic', oldestFirst: false },
      expect.any(AbortSignal),
    );
    const requestCount = searchApi.searchAIApplyRuns.mock.calls.length;
    fireEvent.change(search, { target: { value: 'AI' } });
    expect(screen.getByText('Enter at least 3 characters to search all activity.')).toBeTruthy();
    await new Promise((resolve) => window.setTimeout(resolve, 300));
    expect(searchApi.searchAIApplyRuns).toHaveBeenCalledTimes(requestCount);
    searchApi.searchAIApplyRuns.mockImplementation(
      async ({ oldestFirst }: AIApplySearchFilter) => ({
        runs: oldestFirst
          ? [
              { ...run, id: 'older', jobTitle: 'Older role' },
              { ...run, id: 'newer', jobTitle: 'Newer role', status: 'needs_user' },
            ]
          : [run],
        hasMore: false,
      }),
    );
    fireEvent.change(search, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Newest first' }));
    await waitFor(() =>
      expect(searchApi.searchAIApplyRuns).toHaveBeenCalledWith(
        { query: '', oldestFirst: true },
        expect.any(AbortSignal),
      ),
    );
    const older = await screen.findByText('Older role');
    const newer = screen.getByText('Newer role');
    expect(older.compareDocumentPosition(newer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('pages matching history and ignores a late page after the filter changes', async () => {
    const cloud: AIApplyRun = {
      id: 'run-cloud',
      applicationId: 'app-cloud',
      origin: 'manual',
      channel: 'browser',
      status: 'submitted',
      applyUrl: 'https://jobs.example.test/cloud',
      atsProvider: 'generic',
      siteKey: 'generic:jobs.example.test',
      attempts: 1,
      totalAttempts: 1,
      steps: [],
      creditCharged: true,
      jobTitle: 'Cloud Engineer',
      jobCompany: 'Example',
      queuedAt: '2026-11-11T11:00:00Z',
      updatedAt: '2026-11-11T12:00:00Z',
    };
    const older = { ...cloud, id: 'run-older', jobTitle: 'Older Cloud Engineer' };
    const data = { ...cloud, id: 'run-data', jobTitle: 'Data Engineer' };
    let finishOlder!: (page: { runs: AIApplyRun[]; hasMore: boolean }) => void;
    const pendingOlder = new Promise<{ runs: AIApplyRun[]; hasMore: boolean }>((resolve) => {
      finishOlder = resolve;
    });
    searchApi.searchAIApplyRuns.mockImplementation((filter: AIApplySearchFilter) => {
      if (filter.query === 'Cloud' && filter.cursor) return pendingOlder;
      return Promise.resolve({
        runs: filter.query === 'Cloud' ? [cloud] : [data],
        hasMore: filter.query === 'Cloud',
      });
    });
    render(
      createElement(
        MemoryRouter,
        null,
        createElement(ActivityWorkbench, {
          runs: [],
          busy: null,
          onRefresh: vi.fn(),
          onAction: vi.fn(),
          hasMore: false,
          loadingMore: false,
          historyError: '',
          onLoadMore: vi.fn(),
        }),
      ),
    );
    const search = screen.getByRole('searchbox', { name: 'Search activity' });
    fireEvent.change(search, { target: { value: 'Cloud' } });
    expect(await screen.findByText('Cloud Engineer')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Load more matches' }));
    await waitFor(() =>
      expect(searchApi.searchAIApplyRuns).toHaveBeenCalledWith(
        { query: 'Cloud', oldestFirst: false, cursor: { at: cloud.updatedAt, id: cloud.id } },
        expect.any(AbortSignal),
      ),
    );
    fireEvent.change(search, { target: { value: 'Data' } });
    expect(await screen.findByText('Data Engineer')).toBeTruthy();
    await act(async () => finishOlder({ runs: [older], hasMore: false }));
    expect(screen.queryByText('Older Cloud Engineer')).toBeNull();
    fireEvent.change(screen.getByRole('combobox', { name: 'Activity status' }), {
      target: { value: 'failed' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: 'Job selection source' }), {
      target: { value: 'auto' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Newest first' }));
    await waitFor(() =>
      expect(searchApi.searchAIApplyRuns).toHaveBeenCalledWith(
        { query: 'Data', status: 'failed', origin: 'auto', oldestFirst: true },
        expect.any(AbortSignal),
      ),
    );
  });

  it('keeps a loaded second page current when activity becomes visible', async () => {
    const first = Array.from({ length: 50 }, (_, index) => queuedRun(String(index)));
    const older = queuedRun('older');
    const updated = queuedRun('updated');
    searchApi.searchAIApplyRuns.mockImplementation(({ cursor, limit }: AIApplySearchFilter) => {
      if (cursor) return Promise.resolve({ runs: [older], hasMore: false });
      if (limit === 51)
        return Promise.resolve({ runs: [updated, ...first.slice(0, 49), older], hasMore: false });
      return Promise.resolve({ runs: first, hasMore: true });
    });
    render(
      createElement(
        MemoryRouter,
        null,
        createElement(ActivityWorkbench, {
          runs: [],
          busy: null,
          onRefresh: vi.fn(),
          onAction: vi.fn(),
          hasMore: false,
          loadingMore: false,
          historyError: '',
          onLoadMore: vi.fn(),
        }),
      ),
    );
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search activity' }), {
      target: { value: 'Role' },
    });
    expect(await screen.findByText('Role 0')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Load more matches' }));
    expect(await screen.findByText('Role older')).toBeTruthy();
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() =>
      expect(searchApi.searchAIApplyRuns).toHaveBeenCalledWith(
        { query: 'Role', oldestFirst: false, limit: 51 },
        expect.any(AbortSignal),
      ),
    );
    expect(await screen.findByText('Role updated')).toBeTruthy();
    expect(screen.getByText('Role older')).toBeTruthy();
  });

  it('shows one current card when a run moves into a later oldest-first page', async () => {
    const first = queuedRun('first', { updatedAt: '2026-11-11T11:00:00Z' });
    const second = queuedRun('second', { updatedAt: '2026-11-11T11:01:00Z' });
    const moved = {
      ...first,
      jobTitle: 'Role first updated',
      updatedAt: '2026-11-11T11:03:00Z',
    };
    const third = queuedRun('third', { updatedAt: '2026-11-11T11:04:00Z' });
    searchApi.searchAIApplyRuns.mockImplementation(({ cursor }: AIApplySearchFilter) =>
      Promise.resolve(
        cursor
          ? { runs: [moved, third], hasMore: false }
          : { runs: [first, second], hasMore: true },
      ),
    );
    render(
      createElement(
        MemoryRouter,
        null,
        createElement(ActivityWorkbench, {
          runs: [],
          busy: null,
          onRefresh: vi.fn(),
          onAction: vi.fn(),
          hasMore: false,
          loadingMore: false,
          historyError: '',
          onLoadMore: vi.fn(),
        }),
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Newest first' }));
    expect(await screen.findByText('Role first')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Load more matches' }));
    expect(await screen.findByText('Role first updated')).toBeTruthy();
    expect(screen.queryByText('Role first')).toBeNull();
    expect(screen.getByText(/3 matching applications/)).toBeTruthy();
  });
});

describe('AI Apply run cards', () => {
  it('bounds rendered cards in a large activity history', () => {
    const base: AIApplyRun = {
      id: 'run-0',
      applicationId: 'app-0',
      origin: 'manual',
      channel: 'browser',
      status: 'needs_user',
      applyUrl: 'https://jobs.example.test/apply',
      atsProvider: 'generic',
      siteKey: 'generic:jobs.example.test',
      attempts: 0,
      totalAttempts: 0,
      reason: 'uncertain-submit',
      steps: [{ at: '2026-11-11T12:00:00Z', step: 'submit' }],
      creditCharged: false,
      jobTitle: 'Role 0',
      jobCompany: 'Example',
      queuedAt: '2026-11-11T12:00:00Z',
      updatedAt: '2026-11-11T12:00:00Z',
    };
    let runs: AIApplyRun[] = Array.from({ length: 300 }, (_, index) => {
      const row: AIApplyRun = {
        ...base,
        id: `run-${index}`,
        applicationId: `app-${index}`,
        jobTitle: `Role ${index}`,
      };
      if (index > 0) {
        row.status = 'queued';
        row.steps = [];
        delete row.reason;
      }
      return row;
    });
    const card = () =>
      createElement(
        MemoryRouter,
        null,
        createElement(RunsCard, { runs, busy: null, onAction: () => {} }),
      );
    const view = render(card());
    const viewport = screen.getByRole('region', { name: 'Scrollable applications' });
    expect(viewport.style.height).toBe('38rem');
    expect(viewport.style.maxHeight).toBe('60vh');
    expect(screen.getByRole('heading', { name: 'Needs you 1' })).toBeTruthy();
    expect(screen.getByText('Role 0')).toBeTruthy();
    expect(screen.queryByText('Role 299')).toBeNull();
    expect(view.container.querySelectorAll('li').length).toBeLessThan(50);
    chooseRunAction('Role 0', /^Steps/);
    fireEvent.click(screen.getByRole('button', { name: /Review outcome for Role 0/ }));
    fireEvent.click(
      screen.getByRole('checkbox', { name: /I checked and this application was not submitted/ }),
    );

    virtualWindow.start = 100;
    view.rerender(card());
    expect(screen.queryByText('Role 0')).toBeNull();
    virtualWindow.start = 0;
    view.rerender(card());
    expect(screen.getByText('Clicked Submit')).toBeTruthy();
    expect(
      (
        screen.getByRole('checkbox', {
          name: /I checked and this application was not submitted/,
        }) as HTMLInputElement
      ).checked,
    ).toBe(true);

    runs = [{ ...runs[0]!, totalAttempts: 1, updatedAt: '2026-11-11T12:05:00Z' }, ...runs.slice(1)];
    view.rerender(card());
    expect(screen.getByText('Clicked Submit')).toBeTruthy();
    expect(
      screen.queryByRole('checkbox', { name: /I checked and this application was not submitted/ }),
    ).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Review outcome for Role 0/ }));
    expect(
      (
        screen.getByRole('checkbox', {
          name: /I checked and this application was not submitted/,
        }) as HTMLInputElement
      ).checked,
    ).toBe(false);
  });

  it('requires a new outcome check when a later attempt repeats the short try count', () => {
    const run: AIApplyRun = {
      id: 'run-review',
      applicationId: 'app-review',
      origin: 'manual',
      channel: 'browser',
      status: 'needs_user',
      applyUrl: 'https://jobs.example.test/apply',
      atsProvider: 'generic',
      siteKey: 'generic:jobs.example.test',
      attempts: 1,
      totalAttempts: 1,
      reason: 'uncertain-submit',
      steps: [{ at: '2026-11-11T12:00:00Z', step: 'submit' }],
      creditCharged: false,
      jobTitle: 'Platform Engineer',
      jobCompany: 'Example',
      queuedAt: '2026-11-11T11:59:00Z',
      updatedAt: '2026-11-11T12:00:00Z',
    };
    const card = (current: AIApplyRun) =>
      createElement(
        MemoryRouter,
        null,
        createElement(RunsCard, { runs: [current], busy: null, onAction: () => {} }),
      );
    const view = render(card(run));
    fireEvent.click(screen.getByRole('button', { name: /Review outcome for Platform Engineer/ }));
    fireEvent.click(
      screen.getByRole('checkbox', { name: /I checked and this application was not submitted/ }),
    );
    view.rerender(card({ ...run, totalAttempts: 2, updatedAt: '2026-11-11T12:05:00Z' }));
    expect(
      screen.queryByRole('checkbox', { name: /I checked and this application was not submitted/ }),
    ).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Review outcome for Platform Engineer/ }));
    expect(
      (
        screen.getByRole('checkbox', {
          name: /I checked and this application was not submitted/,
        }) as HTMLInputElement
      ).checked,
    ).toBe(false);
  });

  it('skips unchanged live cards while showing a new lifetime attempt count', () => {
    const run: AIApplyRun = {
      id: 'run-live',
      applicationId: 'app-1',
      origin: 'manual',
      channel: 'browser',
      status: 'running',
      applyUrl: 'https://jobs.example.test/apply',
      atsProvider: 'generic',
      siteKey: 'generic:jobs.example.test',
      attempts: 1,
      totalAttempts: 1,
      steps: [{ at: '2026-11-11T12:00:00Z', step: 'open' }],
      creditCharged: false,
      jobTitle: 'Platform Engineer',
      jobCompany: 'Example',
      queuedAt: '2026-11-11T11:59:00Z',
      updatedAt: '2026-11-11T12:00:00Z',
    };
    const onAction = vi.fn();
    const card = (current: AIApplyRun) =>
      createElement(
        MemoryRouter,
        null,
        createElement(RunsCard, {
          runs: [current],
          busy: null,
          onAction,
        }),
      );
    const view = render(card(run));
    chooseRunAction('Platform Engineer', /^Steps/);
    const formatTime = vi.spyOn(Date.prototype, 'toLocaleTimeString');
    view.rerender(card({ ...run, steps: run.steps.map((step) => ({ ...step })) }));
    expect(formatTime).not.toHaveBeenCalled();
    view.rerender(card({ ...run, totalAttempts: 2 }));
    expect(screen.getByText(/2 tries/)).toBeTruthy();
    expect(formatTime).toHaveBeenCalled();
  });

  it('uses the latest queue time and updates it on an unchanged retried run', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-11T12:00:00Z'));
    const run: AIApplyRun = {
      id: 'run-1',
      applicationId: 'app-1',
      origin: 'manual',
      channel: 'browser',
      status: 'queued',
      applyUrl: 'https://jobs.example.test/apply',
      atsProvider: 'generic',
      siteKey: 'generic:jobs.example.test',
      attempts: 0,
      totalAttempts: 2,
      steps: [
        { at: '2026-11-11T10:00:00Z', step: 'submit' },
        { at: '2026-11-11T11:59:00Z', step: 'retry' },
      ],
      creditCharged: false,
      jobTitle: 'Platform Engineer',
      jobCompany: 'Example',
      queuedAt: '2026-11-11T11:59:00Z',
      startedAt: '2026-11-11T10:00:00Z',
      updatedAt: '2026-11-11T11:59:00Z',
    };
    render(
      createElement(
        MemoryRouter,
        null,
        createElement(RunsCard, {
          runs: [run],
          busy: null,
          onAction: () => {},
        }),
      ),
    );
    expect(screen.getByText('Waiting for the extension.')).toBeTruthy();
    expect(screen.getByText(/2 tries/)).toBeTruthy();
    expect(screen.getByText(/1 min ago/)).toBeTruthy();
    act(() => vi.advanceTimersByTime(60_000));
    expect(screen.getByText(/2 min ago/)).toBeTruthy();
  });

  it('shows the latest reported step age while an application is running', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-11T12:00:00Z'));
    const run: AIApplyRun = {
      id: 'run-live-age',
      applicationId: 'app-live-age',
      origin: 'manual',
      channel: 'browser',
      status: 'running',
      applyUrl: 'https://jobs.example.test/apply',
      atsProvider: 'generic',
      siteKey: 'generic:jobs.example.test',
      attempts: 1,
      totalAttempts: 1,
      steps: [{ at: '2026-11-11T11:59:00Z', step: 'fill', detail: 'Filling the application form' }],
      creditCharged: false,
      jobTitle: 'Live Engineer',
      jobCompany: 'Example',
      queuedAt: '2026-11-11T09:59:00Z',
      startedAt: '2026-11-11T10:00:00Z',
      updatedAt: '2026-11-11T11:59:00Z',
    };
    render(
      createElement(
        MemoryRouter,
        null,
        createElement(RunsCard, { runs: [run], busy: null, onAction: () => {} }),
      ),
    );
    expect(screen.getByText(/last step 1 min ago/)).toBeTruthy();
    expect(screen.queryByText(/2 h ago/)).toBeNull();
    const onAction = vi.fn();
    cleanup();
    render(
      createElement(
        MemoryRouter,
        null,
        createElement(RunsCard, { runs: [run], busy: null, onAction }),
      ),
    );
    chooseRunAction('Live Engineer', 'Cancel');
    expect(onAction).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'run-live-age' }),
      'cancel',
    );
  });

  it('keeps earlier steps while measuring progress and retry safety from the current attempt', () => {
    const run: AIApplyRun = {
      id: 'run-retried',
      applicationId: 'app-1',
      origin: 'manual',
      channel: 'browser',
      status: 'failed',
      applyUrl: 'https://jobs.example.test/apply',
      atsProvider: 'generic',
      siteKey: 'generic:jobs.example.test',
      attempts: 1,
      totalAttempts: 3,
      reason: 'timeout',
      steps: [
        { at: '2026-11-11T12:00:00Z', step: 'submit' },
        {
          at: '2026-11-11T12:01:00Z',
          step: 'retry',
          detail: 'Candidate requested another attempt',
        },
        { at: '2026-11-11T12:02:00Z', step: 'open' },
      ],
      creditCharged: false,
      jobTitle: 'Platform Engineer',
      jobCompany: 'Example',
      queuedAt: '2026-11-11T12:01:00Z',
      updatedAt: '2026-11-11T12:02:00Z',
    };
    render(
      createElement(
        MemoryRouter,
        null,
        createElement(RunsCard, { runs: [run], busy: null, onAction: () => {} }),
      ),
    );
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('1');
    expect(screen.queryByRole('button', { name: /Review outcome/ })).toBeNull();
    fireEvent.click(
      screen.getByRole('button', { name: 'Actions for Platform Engineer at Example' }),
    );
    const menu = screen.getByRole('dialog', { name: 'Actions for Platform Engineer at Example' });
    expect(within(menu).getByRole('button', { name: 'Retry' })).toBeTruthy();
    expect(within(menu).queryByRole('button', { name: /Review outcome/ })).toBeNull();
    fireEvent.click(within(menu).getByRole('button', { name: 'Steps (3)' }));
    expect(screen.getByText('Candidate requested another attempt')).toBeTruthy();
    expect(screen.getByText('Clicked Submit')).toBeTruthy();
  });

  it('does not show an unresolved confirmation as completed progress', () => {
    const run = queuedRun('uncertain-confirmation', {
      status: 'needs_user',
      reason: 'uncertain-submit',
      attempts: 1,
      steps: [{ at: '2026-11-11T12:00:00Z', step: 'confirm' }],
    });
    const { rerender } = render(
      createElement(
        MemoryRouter,
        null,
        createElement(RunsCard, { runs: [run], busy: null, onAction: () => {} }),
      ),
    );
    expect(screen.getByRole('progressbar').getAttribute('aria-valuetext')).toBe('Finishing');
    rerender(
      createElement(
        MemoryRouter,
        null,
        createElement(RunsCard, {
          runs: [{ ...run, status: 'running' }],
          busy: null,
          onAction: () => {},
        }),
      ),
    );
    expect(screen.getByRole('progressbar').getAttribute('aria-valuetext')).toBe('Confirmed');
  });
});

function queuedRun(id: string, over: Partial<AIApplyRun> = {}): AIApplyRun {
  return {
    id,
    applicationId: `app-${id}`,
    origin: 'auto',
    channel: 'browser',
    status: 'queued',
    applyUrl: 'https://jobs.example.test/apply',
    atsProvider: 'generic',
    siteKey: 'generic:jobs.example.test',
    attempts: 0,
    totalAttempts: 0,
    steps: [],
    creditCharged: false,
    jobTitle: `Role ${id}`,
    jobCompany: 'Example',
    queuedAt: '2026-11-11T11:59:00Z',
    updatedAt: '2026-11-11T11:59:00Z',
    ...over,
  };
}

describe('AI Apply run polling', () => {
  it('keeps watched steps open when a running application moves to finished', () => {
    const run = queuedRun('watch', {
      status: 'running',
      steps: [{ at: '2026-11-11T12:00:00Z', step: 'open' }],
    });
    const card = (current: AIApplyRun) =>
      createElement(
        MemoryRouter,
        null,
        createElement(RunsCard, {
          runs: [current],
          busy: null,
          onAction: vi.fn(),
        }),
      );
    const view = render(card(run));
    chooseRunAction('Role watch', /^Steps/);
    expect(screen.getByText('Opened the apply page')).toBeTruthy();
    view.rerender(
      card({
        ...run,
        status: 'submitted',
        updatedAt: '2026-11-11T12:05:00Z',
        finishedAt: '2026-11-11T12:05:00Z',
        steps: [...run.steps, { at: '2026-11-11T12:05:00Z', step: 'confirm' }],
      }),
    );
    expect(screen.getByText('Opened the apply page')).toBeTruthy();
    expect(screen.getByText('Saw the confirmation')).toBeTruthy();
  });

  it('treats a fresh copy of a run as unchanged but not an edit its updatedAt misses', () => {
    const run = queuedRun('a', {
      status: 'running',
      steps: [{ at: '2026-11-11T12:00:00Z', step: 'open', detail: 'Opened the form' }],
    });
    expect(sameRunView(run, { ...run, steps: run.steps.map((step) => ({ ...step })) })).toBe(true);
    // The title and company come from the application, whose edits leave updatedAt alone.
    expect(sameRunView(run, { ...run, jobTitle: 'Staff engineer' })).toBe(false);
    expect(sameRunView(run, { ...run, jobCompany: 'Other' })).toBe(false);
    expect(sameRunView(run, { ...run, applyUrl: 'https://jobs.example.test/other' })).toBe(false);
    expect(sameRunView(run, { ...run, totalAttempts: 2 })).toBe(false);
    expect(sameRunView(run, { ...run, origin: 'manual' })).toBe(false);
    expect(sameRunView(run, { ...run, channel: 'email' })).toBe(false);
    expect(sameRunView(run, { ...run, jobId: 'job-new' })).toBe(false);
    expect(
      sameRunView(run, {
        ...run,
        steps: [{ at: '2026-11-11T12:00:00Z', step: 'open', detail: 'Filled the form' }],
      }),
    ).toBe(false);
  });

  it('refreshes an expanded card when an earlier step gains a provider', () => {
    const answerStep = {
      at: '2026-11-11T12:00:00Z',
      step: 'answers',
      detail: 'Answered screening questions',
      providers: ['platform'],
    };
    const fillStep = {
      at: '2026-11-11T12:01:00Z',
      step: 'fill',
      detail: 'Filled the form',
    };
    const run = queuedRun('provider', {
      status: 'running',
      steps: [answerStep, fillStep],
    });
    const onAction = vi.fn();
    const card = (current: AIApplyRun) =>
      createElement(
        MemoryRouter,
        null,
        createElement(RunsCard, {
          runs: [current],
          busy: null,
          onAction,
        }),
      );
    const view = render(card(run));
    chooseRunAction('Role provider', /^Steps/);
    expect(screen.getByText(/AI: LinearBits AI/)).toBeTruthy();
    const changed = {
      ...run,
      steps: [{ ...answerStep, providers: ['anthropic'] }, { ...fillStep }],
    };
    expect(sameRunView(run, changed)).toBe(false);
    view.rerender(card(changed));
    expect(screen.getByText(/AI: Claude \(Anthropic\)/)).toBeTruthy();
    expect(screen.queryByText(/AI: LinearBits AI/)).toBeNull();
    expect(
      sameRunView(run, {
        ...run,
        steps: [{ ...answerStep, detail: 'Updated answer' }, { ...fillStep }],
      }),
    ).toBe(false);
  });

  it('re-renders a card when its application is renamed', () => {
    const run = queuedRun('a');
    const card = (current: AIApplyRun) =>
      createElement(
        MemoryRouter,
        null,
        createElement(RunsCard, { runs: [current], busy: null, onAction: () => {} }),
      );
    const view = render(card(run));
    expect(screen.getByText('Role a')).toBeTruthy();
    view.rerender(card({ ...run, jobTitle: 'Staff engineer' }));
    expect(screen.getByText('Staff engineer')).toBeTruthy();
  });

  it('accepts a merged window only when no unloaded run could belong in it', () => {
    const shown = [
      queuedRun('running', { status: 'running', queuedAt: '2026-11-11T07:00:00Z' }),
      queuedRun('q-old', { queuedAt: '2026-11-11T10:00:00Z' }),
      queuedRun('q-new', { queuedAt: '2026-11-11T12:00:00Z' }),
    ];
    // A run moved to the top joins and one leaves: still the server's top three of five.
    const arrived = mergeActiveChanges(
      shown,
      [
        queuedRun('q-old', { status: 'submitted' }),
        queuedRun('q-first', { queuedAt: '2026-11-11T09:00:00Z' }),
      ],
      3,
    );
    expect(arrived.map((run) => run.id)).toEqual(['running', 'q-first', 'q-new']);
    expect(activeWindowIsExact(shown, arrived, 3, 5)).toBe(true);

    // A run that moves back behind the window's last row (here: requeued with a
    // later queue time) may sort behind runs it never loaded: the merge reloads.
    const requeued = mergeActiveChanges(
      shown,
      [queuedRun('running', { queuedAt: '2026-11-11T14:00:00Z' })],
      3,
    );
    expect(requeued.map((run) => run.id)).toEqual(['q-old', 'q-new', 'running']);
    expect(activeWindowIsExact(shown, requeued, 3, 5)).toBe(false);

    // With every open run already in the window, nothing unloaded can belong ahead.
    expect(activeWindowIsExact(shown, requeued, 3, 3)).toBe(true);
    // A window that came up short (a run left, an unloaded one moves up) reloads.
    const left = mergeActiveChanges(shown, [queuedRun('q-old', { status: 'canceled' })], 3);
    expect(activeWindowIsExact(shown, left, 3, 4)).toBe(false);
  });

  it('merges incremental open-queue changes in server order and drops finished runs', () => {
    const kept = [
      queuedRun('q-oldest', { queuedAt: '2026-11-11T09:00:00Z' }),
      queuedRun('q-old', { queuedAt: '2026-11-11T10:00:00Z' }),
      queuedRun('q-new', { queuedAt: '2026-11-11T12:00:00Z' }),
    ];
    const merged = mergeActiveChanges(
      kept,
      [
        queuedRun('q-old', { status: 'submitted' }),
        queuedRun('needs', { status: 'needs_user', queuedAt: '2026-11-11T08:00:00Z' }),
        queuedRun('q-latest', { queuedAt: '2026-11-11T13:00:00Z' }),
      ],
      3,
    );
    // Needs-you leads, then queued in the order they run; the window keeps three.
    expect(merged.map((run) => run.id)).toEqual(['needs', 'q-oldest', 'q-new']);
  });
});

describe('AI Apply words and dates', () => {
  it('never shows raw codes, NaN or Invalid Date', async () => {
    const helpers = await import('./aiApplyHelpers');
    const api = await import('./aiApplyApi');
    expect(helpers.timeAgo('not-a-date')).toBe('');
    expect(helpers.timeAgo(undefined)).toBe('');
    const now = Date.parse('2026-11-18T12:00:00Z');
    expect(helpers.timeAgo('2026-11-10T12:00:00Z', now)).not.toMatch(/\d+\/\d+\/\d{4}/);
    expect(helpers.stepTime('garbage')).toBe('');
    expect(api.needsUserReason('failed')).toBe('The application did not finish.');
    expect(api.needsUserReason('canceled by you')).toBe('Canceled by you.');
    expect(api.canceledReason('application already submitted')).toBe(
      'Application already submitted.',
    );
    expect(api.canceledReason('')).toBe('Canceled before it was sent.');
    expect(helpers.siteAccountStatusLabel({ status: 'created', createdBy: 'ai' })).toBe(
      'Created by AI Apply',
    );
    expect(helpers.siteAccountStatusLabel({ status: 'failed', createdBy: 'ai' })).toBe(
      'Sign-up failed',
    );
    expect(helpers.canRetryRun({ status: 'failed', channel: 'browser' })).toBe(true);
    expect(
      helpers.canRetryRun({ status: 'failed', channel: 'browser', applicationStatus: 'applied' }),
    ).toBe(false);
    expect(helpers.canRetryRun({ status: 'submitted', channel: 'browser' })).toBe(false);
  });

  it('exports statuses, sources and times as words in the CSV', async () => {
    const { activityCsv } = await import('./aiApplyHelpers');
    const csv = activityCsv([
      {
        id: 'r1',
        applicationId: 'a1',
        origin: 'auto',
        channel: 'email',
        status: 'needs_user',
        applyUrl: '',
        atsProvider: '',
        siteKey: '',
        attempts: 1,
        totalAttempts: 1,
        reason: 'captcha',
        steps: [],
        creditCharged: false,
        jobTitle: 'Role',
        jobCompany: 'Co',
        queuedAt: '2026-11-11T11:59:00Z',
        updatedAt: 'nonsense',
      },
    ]);
    expect(csv).toContain('"Needs you","Picked for me","Email"');
    expect(csv).not.toContain('needs_user');
    expect(csv).not.toMatch(/T11:59:00Z/);
    expect(csv).toMatch(/"2026-11-1\d \d\d:\d\d",""$/);
  });
});

describe('AI Apply run card ways out', () => {
  // The extension marked the application applied while the run waited, so a
  // retry is off; the server now finishes such a run as submitted instead of
  // refusing it, which keeps "I finished it" a real way out.
  it('offers I finished it when the application was already marked applied elsewhere', () => {
    const onAction = vi.fn();
    const blocked: AIApplyRun = {
      id: 'run-x',
      applicationId: 'app-x',
      applicationStatus: 'applied',
      origin: 'manual',
      channel: 'browser',
      status: 'needs_user',
      applyUrl: 'https://jobs.example.test/apply',
      atsProvider: 'generic',
      siteKey: '',
      attempts: 1,
      totalAttempts: 1,
      reason: 'uncertain-submit',
      steps: [],
      creditCharged: false,
      jobTitle: 'Maybe sent',
      jobCompany: 'Example',
      queuedAt: '2026-11-11T11:59:00Z',
      updatedAt: '2026-11-11T12:00:00Z',
    };
    render(
      createElement(
        MemoryRouter,
        null,
        createElement(RunsCard, { runs: [blocked], busy: null, onAction }),
      ),
    );
    expect(screen.queryByRole('button', { name: /Review outcome/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'I finished it' }));
    expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ id: 'run-x' }), 'complete');
  });
});
