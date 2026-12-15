/**
 * @vitest-environment happy-dom
 */
import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TabImportDialog, useTabImportFlow, type TabImportBridge } from './TabImportDialog';

const notifyApplicationsChanged = vi.fn();
vi.mock('@jobs/lib/events/applicationsChanged', () => ({
  notifyApplicationsChanged: () => notifyApplicationsChanged(),
}));

const TABS = {
  ok: true,
  bridgeId: 'ext',
  tabs: [
    { id: 11, title: 'Engineering jobs at Acme', host: 'boards.greenhouse.io' },
    { id: 12, title: 'Jobs | LinkedIn', host: 'linkedin.com' },
  ],
};

const SCAN = {
  ok: true,
  tab: { id: 11, host: 'boards.greenhouse.io' },
  jobs: [
    {
      key: 'a',
      canonicalUrl: 'https://boards.greenhouse.io/acme/jobs/1',
      title: 'Backend Engineer',
      company: 'Acme',
      location: 'Remote',
    },
    {
      key: 'b',
      canonicalUrl: 'https://boards.greenhouse.io/acme/jobs/2',
      title: 'Data Engineer',
      company: 'Acme',
    },
    {
      key: 'c',
      canonicalUrl: 'https://boards.greenhouse.io/acme/jobs/3',
      title: 'Designer',
      company: 'Acme',
    },
  ],
  matches: [
    { key: 'a', matched: true, confidence: 'high', catalogJobId: 'cat-a', status: 'untracked' },
    { key: 'b', matched: false, confidence: 'none', status: 'applied' },
    {
      key: 'c',
      matched: true,
      confidence: 'medium',
      postingStatus: 'closed',
      status: 'untracked',
    },
  ],
};

function makeBridge(overrides: Partial<TabImportBridge> = {}) {
  return {
    listJobTabs: vi.fn().mockResolvedValue(TABS),
    scanTabJobs: vi.fn().mockResolvedValue(SCAN),
    importJobs: vi.fn().mockResolvedValue({ ok: true, savedCount: 2, skipped: 0, remaining: 0 }),
    ...overrides,
  } satisfies TabImportBridge;
}

afterEach(() => {
  cleanup();
  notifyApplicationsChanged.mockReset();
});

describe('TabImportDialog', () => {
  it('lists tabs, scans the one picked, previews matches, and imports the picked jobs', async () => {
    const bridge = makeBridge();
    const onDone = vi.fn();
    render(
      <TabImportDialog
        bridge={bridge}
        listing={bridge.listJobTabs()}
        onClose={() => {}}
        onDone={onDone}
      />,
    );
    const dialog = screen.getByRole('dialog', { name: 'Import from an open tab' });

    expect(await within(dialog).findByText('Engineering jobs at Acme')).toBeTruthy();
    expect(within(dialog).getByText('linkedin.com')).toBeTruthy();
    expect(bridge.listJobTabs).toHaveBeenCalledOnce();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Scan Engineering jobs at Acme' }));
    expect(bridge.scanTabJobs).toHaveBeenCalledWith(11);
    expect(
      await within(dialog).findByText('3 jobs on boards.greenhouse.io · 2 picked'),
    ).toBeTruthy();
    expect(within(dialog).getByText('In catalog')).toBeTruthy();
    expect(within(dialog).getByText('Not in catalog')).toBeTruthy();
    expect(within(dialog).getByText('Tracked · Applied')).toBeTruthy();
    expect(within(dialog).getByText('In catalog · medium')).toBeTruthy();
    expect(within(dialog).getByText('Posting closed')).toBeTruthy();

    const tracked = within(dialog).getByRole('checkbox', {
      name: 'Import Data Engineer at Acme',
    }) as HTMLInputElement;
    expect(tracked.checked).toBe(false);
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Import Designer at Acme' }));
    expect(within(dialog).getByText('3 jobs on boards.greenhouse.io · 1 picked')).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Import 1 job' }));
    expect(bridge.importJobs).toHaveBeenCalledWith([
      expect.objectContaining({
        key: 'a',
        canonicalUrl: 'https://boards.greenhouse.io/acme/jobs/1',
        catalogJobId: 'cat-a',
      }),
    ]);
    expect(await within(dialog).findByText('Saved 2 jobs.')).toBeTruthy();
    expect(notifyApplicationsChanged).toHaveBeenCalledOnce();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(onDone).toHaveBeenCalledWith({ savedCount: 2, skipped: 0, remaining: 0, error: null });
  });

  it('shows why a scan failed and lets the member pick another tab', async () => {
    const bridge = makeBridge({
      scanTabJobs: vi
        .fn()
        .mockRejectedValue(
          new Error(
            'Job Companion cannot read linkedin.com yet. Open that tab and click the Job Companion icon once, then scan again.',
          ),
        ),
    });
    render(
      <TabImportDialog
        bridge={bridge}
        listing={bridge.listJobTabs()}
        onClose={() => {}}
        onDone={() => {}}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Scan Jobs | LinkedIn' }));
    expect(await screen.findByText(/cannot read linkedin\.com yet/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Scan Engineering jobs at Acme' })).toBeTruthy();
  });

  it('reports a full queue, leaves counts alone when nothing was saved, and surfaces refusals', async () => {
    const bridge = makeBridge({
      importJobs: vi.fn().mockResolvedValue({
        savedCount: 0,
        skipped: 0,
        remaining: 2,
        error: 'The offline queue is full. Let it sync, then import the rest.',
      }),
    });
    render(
      <TabImportDialog
        bridge={bridge}
        listing={bridge.listJobTabs()}
        onClose={() => {}}
        onDone={() => {}}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Scan Engineering jobs at Acme' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Import 2 jobs' }));
    expect(await screen.findByText('Saved 0 jobs, 2 not saved yet.')).toBeTruthy();
    expect(screen.getByText(/2 jobs were not saved/)).toBeTruthy();
    expect(screen.getByText(/offline queue is full/)).toBeTruthy();
    expect(notifyApplicationsChanged).not.toHaveBeenCalled();
    cleanup();

    const refusing = makeBridge({
      listJobTabs: vi
        .fn()
        .mockRejectedValue(new Error('Chrome is paired with another Linear Jobs account.')),
    });
    render(
      <TabImportDialog
        bridge={refusing}
        listing={refusing.listJobTabs()}
        onClose={() => {}}
        onDone={() => {}}
      />,
    );
    expect(
      await screen.findByText('Chrome is paired with another Linear Jobs account.'),
    ).toBeTruthy();
  });

  it('says when no job tabs are open, and lists again on refresh', async () => {
    const bridge = makeBridge({
      listJobTabs: vi.fn().mockResolvedValueOnce({ tabs: [] }).mockResolvedValue(TABS),
    });
    render(
      <TabImportDialog
        bridge={bridge}
        listing={bridge.listJobTabs()}
        onClose={() => {}}
        onDone={() => {}}
      />,
    );
    expect(await screen.findByText(/No job tabs are open/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh open tabs' }));
    expect(await screen.findByText('Engineering jobs at Acme')).toBeTruthy();
    expect(bridge.listJobTabs).toHaveBeenCalledTimes(2);
  });
});

describe('useTabImportFlow', () => {
  const state = (capabilities: string[], connected = true) => ({
    installed: true,
    connected,
    capabilities,
  });
  const caps = ['listJobTabs', 'scanTabJobs', 'importJobs'];

  it('offers the menu item only to a connected Companion that can import, when enabled', () => {
    const make = (bridgeState: ReturnType<typeof state>, enabled = true) =>
      renderHook(() =>
        useTabImportFlow(
          { ...makeBridge(), state: bridgeState as never },
          enabled,
          () => undefined,
        ),
      ).result.current.menuItem(() => undefined);
    expect(make(state(caps))).not.toBeNull();
    expect(make(state(caps), false)).toBeNull();
    expect(make(state(caps, false))).toBeNull();
    expect(make(state(['listJobTabs']))).toBeNull();
  });

  it('opens the dialog from the menu item and hands the summary back when done', async () => {
    const onImported = vi.fn();
    const bridge = { ...makeBridge(), state: state(caps) as never };
    const { result } = renderHook(() => useTabImportFlow(bridge, true, onImported));
    expect(result.current.dialog).toBeNull();
    const item = result.current.menuItem(() => undefined);
    render(<>{item}</>);
    fireEvent.click(screen.getByText('Import from an open tab…'));
    await waitFor(() => expect(result.current.dialog).not.toBeNull());
    // The click itself asked for the tabs: the Companion lists them only on a real click.
    expect(bridge.listJobTabs).toHaveBeenCalledOnce();

    cleanup();
    render(<>{result.current.dialog}</>);
    fireEvent.click(await screen.findByRole('button', { name: 'Scan Engineering jobs at Acme' }));
    expect(bridge.listJobTabs).toHaveBeenCalledOnce();
    fireEvent.click(await screen.findByRole('button', { name: 'Import 2 jobs' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Done' }));
    expect(onImported).toHaveBeenCalledWith(
      { message: 'Saved 2 jobs.', tone: 'good' },
      { savedCount: 2, skipped: 0, remaining: 0, error: null },
    );
  });
});
