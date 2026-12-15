/** @vitest-environment happy-dom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { DuplicatesMergePanel } from './DuplicatesMergePanel';
import {
  approveCompanySuggestion,
  getDuplicatesAdmin,
  listCompanySuggestionsAdmin,
  mergeCompaniesManual,
  mergeJobsManual,
  runDedupeSweep,
  splitDuplicateJob,
} from './jobsAdminApi';

vi.mock('./jobsAdminApi', async () => ({
  ...(await vi.importActual<typeof import('./jobsAdminApi')>('./jobsAdminApi')),
  listCompanySuggestionsAdmin: vi.fn(),
  getDuplicatesAdmin: vi.fn(),
  approveCompanySuggestion: vi.fn(),
  rejectCompanySuggestion: vi.fn(),
  runDedupeSweep: vi.fn(),
  mergeCompaniesManual: vi.fn(),
  mergeJobsManual: vi.fn(),
  splitDuplicateJob: vi.fn(),
}));

import { TestJobsAdminHostProvider } from './testHost.testSupport';

const toast = vi.fn();

function renderPanel() {
  return render(
    <TestJobsAdminHostProvider toast={toast}>
      <DuplicatesMergePanel />
    </TestJobsAdminHostProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('DuplicatesMergePanel', () => {
  it('keeps the review queue visible on a dedupe failure and pages through submitted notes', async () => {
    const first = {
      id: 'first',
      companyName: 'First company',
      careersUrl: 'https://first.example/careers',
      detectedProvider: '',
      detectedToken: '',
      status: 'pending' as const,
      notes: 'The new board opened this week.',
      createdAt: '2026-11-20T13:00:00Z',
    };
    const next = { ...first, id: 'next', companyName: 'Next company' };
    vi.mocked(listCompanySuggestionsAdmin).mockImplementation(async (offset) => ({
      total: 26,
      pending: 26,
      suggestions: offset === 0 ? [first] : [next],
    }));
    vi.mocked(getDuplicatesAdmin).mockRejectedValue(new Error('Duplicate lookup failed'));
    renderPanel();
    expect(await screen.findByText('Duplicate lookup failed')).toBeTruthy();
    expect(await screen.findByText(first.notes)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Next company')).toBeTruthy();
    expect(listCompanySuggestionsAdmin).toHaveBeenLastCalledWith(25);
  });

  it('renders suggestions, company pairs, and job clusters and runs sweep/split/merge actions', async () => {
    vi.mocked(listCompanySuggestionsAdmin).mockResolvedValue({
      total: 1,
      pending: 1,
      suggestions: [
        {
          id: 'sug-1',
          companyName: 'Allstate',
          careersUrl: 'https://www.allstate.com/careers',
          detectedProvider: 'workday',
          detectedToken: 'allstate.wd5/allstate_careers',
          status: 'pending',
          notes: '',
          liveJobCount: 25,
          discoverySummary: 'Detected workday (25 live jobs)',
          createdAt: '2026-11-12T10:00:00Z',
        },
      ],
    });
    vi.mocked(getDuplicatesAdmin).mockResolvedValue({
      companyCandidates: [
        {
          keepId: 'comp-1',
          keepName: 'Allstate',
          keepSlug: 'allstate',
          keepProvider: 'workday',
          keepToken: 'allstate.wd5/allstate_careers',
          keepJobs: 40,
          mergeId: 'comp-2',
          mergeName: 'Allstate',
          mergeSlug: 'allstate-remotive',
          mergeProvider: 'remotive',
          mergeToken: '',
          mergeJobs: 3,
          reason: 'normalized_name_match',
          score: 0.95,
        },
      ],
      jobClusters: [
        {
          canonicalId: 'job-1',
          requisitionConflict: true,
          title: 'Staff Backend Engineer',
          location: 'Chicago, IL',
          remote: false,
          applyUrl: 'https://allstate.wd5.myworkdayjobs.com/allstate_careers/job/1',
          sourcePriority: 100,
          companyId: 'comp-1',
          companyName: 'Allstate',
          primaryProvider: 'workday',
          duplicateCount: 1,
          duplicateProviders: ['remoteok'],
          members: [
            {
              id: 'job-1',
              externalId: 'req-1',
              companyId: 'comp-1',
              companyName: 'Allstate',
              provider: 'workday',
              title: 'Staff Backend Engineer',
              location: 'Chicago, IL',
              remote: false,
              applyUrl: 'https://allstate.wd5.myworkdayjobs.com/allstate_careers/job/1',
              isCanonical: true,
              sourcePriority: 100,
              lastSeenAt: '2026-11-12T10:00:00Z',
            },
            {
              id: 'job-2',
              externalId: 'req-2',
              companyId: 'comp-2',
              companyName: 'Allstate',
              provider: 'remoteok',
              title: 'Staff Backend Engineer',
              location: 'Chicago',
              remote: false,
              applyUrl: 'https://remoteok.com/remote-jobs/2',
              isCanonical: false,
              sourcePriority: 50,
              lastSeenAt: '2026-11-12T09:00:00Z',
            },
          ],
        },
      ],
    });
    vi.mocked(approveCompanySuggestion).mockResolvedValue({
      ok: true,
      status: 200,
      data: {
        suggestion: {
          id: 'sug-1',
          companyName: 'Allstate',
          careersUrl: 'https://www.allstate.com/careers',
          detectedProvider: 'workday',
          detectedToken: 'allstate.wd5/allstate_careers',
          status: 'approved',
          notes: '',
          createdAt: '2026-11-12T10:00:00Z',
        },
        company: {},
        pollRequested: true,
      },
    });
    vi.mocked(runDedupeSweep).mockResolvedValue({
      ok: true,
      status: 200,
      data: {
        report: { scannedJobs: 120, mergedExact: 4, mergedFuzzy: 2, linkedCompanies: 0 },
      },
    });
    vi.mocked(mergeCompaniesManual).mockResolvedValue({
      ok: true,
      status: 200,
      data: { result: { keepId: 'comp-1', mergeId: 'comp-2', movedJobs: 2, mergedJobs: 1 } },
    });
    vi.mocked(splitDuplicateJob).mockResolvedValue({
      ok: true,
      status: 200,
      data: { ok: true },
    });

    const onBoardChanged = vi.fn();
    render(
      <TestJobsAdminHostProvider toast={toast}>
        <DuplicatesMergePanel onBoardChanged={onBoardChanged} />
      </TestJobsAdminHostProvider>,
    );

    await waitFor(() =>
      expect(screen.getAllByText('Staff Backend Engineer').length).toBeGreaterThanOrEqual(1),
    );

    fireEvent.click(screen.getByRole('button', { name: /Approve & Poll/i }));
    await waitFor(() => expect(approveCompanySuggestion).toHaveBeenCalledWith('sug-1'));
    await waitFor(() => expect(onBoardChanged).toHaveBeenCalled());

    const sweepBtn = screen.getByRole('button', { name: /Run dedupe sweep/i }) as HTMLButtonElement;
    await waitFor(() => expect(sweepBtn.disabled).toBe(false));
    fireEvent.click(sweepBtn);
    await waitFor(() => expect(runDedupeSweep).toHaveBeenCalled());

    const mergeCompBtn = screen.getByRole('button', {
      name: /Merge companies/i,
    }) as HTMLButtonElement;
    await waitFor(() => expect(mergeCompBtn.disabled).toBe(false));
    fireEvent.click(mergeCompBtn);
    // An irreversible merge asks first.
    expect(mergeCompaniesManual).not.toHaveBeenCalled();
    const confirm = await screen.findByRole('dialog');
    const confirmBtn = Array.from(confirm.querySelectorAll('button')).find((b) =>
      /Merge companies/i.test(b.textContent ?? ''),
    );
    expect(confirmBtn).toBeTruthy();
    fireEvent.click(confirmBtn!);
    await waitFor(() => expect(mergeCompaniesManual).toHaveBeenCalledWith('comp-1', 'comp-2'));

    expect(screen.getByText(/Review required: this cluster/)).toBeTruthy();
    expect(screen.getByText('Requisition: req-2')).toBeTruthy();
    const primaryBtn = screen.getByRole('button', { name: 'Make primary' }) as HTMLButtonElement;
    await waitFor(() => expect(primaryBtn.disabled).toBe(false));
    fireEvent.click(primaryBtn);
    const primaryDialog = await screen.findByRole('dialog');
    fireEvent.click(within(primaryDialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mergeJobsManual).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Split' }));
    expect(splitDuplicateJob).not.toHaveBeenCalled();
    const splitDialog = await screen.findByRole('dialog');
    expect(splitDialog.textContent).toContain('dedupe sweeps never merge it');
    fireEvent.click(within(splitDialog).getByRole('button', { name: 'Split' }));
    await waitFor(() =>
      expect(splitDuplicateJob).toHaveBeenCalledWith('job-1', 'job-2', 'admin_manual_split'),
    );
  });
});
