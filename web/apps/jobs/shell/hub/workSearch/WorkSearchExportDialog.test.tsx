/**
 * @vitest-environment happy-dom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import './forms/templateAssets.testSupport';
import { hasFormTemplate } from './forms/templateAssets';

vi.mock('./workSearchData', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./workSearchData')>();
  return { ...actual, fetchAllApplicationsForExport: vi.fn(), loadClaimantName: vi.fn() };
});

vi.mock(
  './workSearchApi',
  async () => (await import('./workSearchServer.testSupport')).fakeWorkSearchApi,
);

vi.mock('./workSearchExport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./workSearchExport')>();
  return { ...actual, exportWorkSearchRecords: vi.fn() };
});

import { fetchAllApplicationsForExport, loadClaimantName } from './workSearchData';
import { exportWorkSearchRecords } from './workSearchExport';
import { WorkSearchExportDialog } from './WorkSearchExportDialog';
import { GUEST_OWNER, manualActivitiesKey, saveManualActivity } from './manualActivities';
import { fakeWorkSearchApi, fakeWorkSearchServer } from './workSearchServer.testSupport';
import { resetWorkSearchStoreForTests } from './workSearchStore';
import { AuthContext, type AuthApi } from '@/platform/session/authContext';
import { toIsoDate } from './workSearchEntries';

const mockFetch = vi.mocked(fetchAllApplicationsForExport);
const mockName = vi.mocked(loadClaimantName);
const mockExport = vi.mocked(exportWorkSearchRecords);

function app(id: string, overrides: Partial<Application> = {}): Application {
  return {
    id,
    jobId: `job-${id}`,
    status: 'applied',
    notes: '',
    resumeId: null,
    resumeVariantId: null,
    jobTitle: 'Engineer',
    jobCompany: 'Acme',
    job: null,
    appliedAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('WorkSearchExportDialog', () => {
  beforeEach(() => {
    localStorage.clear();
    fakeWorkSearchServer.reset();
    resetWorkSearchStoreForTests();
    mockFetch.mockResolvedValue({ ok: true, applications: [app('a'), app('b')] });
    mockName.mockResolvedValue('Ada B Lovelace');
    mockExport.mockResolvedValue(undefined);
  });

  it('loads history, prefills the claimant name, and previews weeks', async () => {
    render(<WorkSearchExportDialog signedIn onClose={() => {}} />);
    await waitFor(() => {
      expect(screen.getByDisplayValue('Ada')).toBeTruthy();
    });
    expect(screen.getByDisplayValue('Lovelace')).toBeTruthy();
    expect(screen.getByText(/2 activities across/)).toBeTruthy();
    if (hasFormTemplate('IL_ADJ034F')) {
      expect(screen.getByText(/Official state form/)).toBeTruthy();
      expect(screen.getByText(/ID and SSN fields are always left blank/)).toBeTruthy();
    } else {
      expect(screen.queryByText(/Official state form/)).toBeNull();
      expect(screen.getByRole('link', { name: 'download it here' })).toBeTruthy();
    }
  });

  it('flags weeks below the state minimum', async () => {
    // Georgia requires 3/week; two activities in the current week is deficient.
    render(<WorkSearchExportDialog signedIn onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText(/2 activities across/)).toBeTruthy());
    fireEvent.change(screen.getByLabelText('State'), { target: { value: 'GA' } });
    await waitFor(() => {
      expect(screen.getAllByText(/below 3\/week/).length).toBeGreaterThan(0);
    });
  });

  it('exports this account’s own logged activities, never another account’s', async () => {
    const now = new Date();
    const today = toIsoDate(now.getFullYear(), now.getMonth(), now.getDate());
    const base = {
      date: today,
      category: 'job_fair' as const,
      roleOrTopic: 'Hiring expo',
      method: 'In-person' as const,
      result: 'Attended',
    };
    // Logged on this device before the log moved to the server.
    saveManualActivity('account-a', { ...base, organization: 'Expo A' });
    saveManualActivity('account-b', { ...base, organization: 'Expo B' });
    render(<WorkSearchExportDialog signedIn owner="account-a" onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText(/3 activities across/)).toBeTruthy());
    // Only account A's own device log went to A's record.
    const uploaded = fakeWorkSearchApi.importWorkSearchActivities.mock.calls.flatMap((call) =>
      call[0].map((a) => a.organization),
    );
    expect(uploaded).toEqual(['Expo A']);
    expect(localStorage.getItem(manualActivitiesKey('account-b'))).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
    await waitFor(() => expect(mockExport).toHaveBeenCalledTimes(1));
    const employers = mockExport.mock.calls[0]![0].weeks.flatMap((week) =>
      week.entries.map((entry) => entry.employerName),
    );
    expect(employers).toContain('Expo A');
    expect(employers).not.toContain('Expo B');
  });

  it('exports the signed-in account’s log when the caller passes no owner', async () => {
    const now = new Date();
    const today = toIsoDate(now.getFullYear(), now.getMonth(), now.getDate());
    saveManualActivity('account-a', {
      date: today,
      category: 'networking',
      organization: 'Meetup A',
      roleOrTopic: 'Go roles',
      method: 'In-person',
      result: 'Connected',
    });
    const auth = { configured: true, loading: false, userId: 'account-a', isAnonymous: false };
    // Applications → Export renders the dialog like this, without an owner.
    render(
      <AuthContext.Provider value={auth as AuthApi}>
        <WorkSearchExportDialog signedIn onClose={() => {}} />
      </AuthContext.Provider>,
    );
    await waitFor(() => expect(screen.getByText(/3 activities across/)).toBeTruthy());
    expect(localStorage.getItem(manualActivitiesKey(GUEST_OWNER))).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
    await waitFor(() => expect(mockExport).toHaveBeenCalledTimes(1));
    const employers = mockExport.mock.calls[0]![0].weeks.flatMap((week) =>
      week.entries.map((entry) => entry.employerName),
    );
    expect(employers).toContain('Meetup A');
  });

  it('exports the account’s server record, unsent changes included', async () => {
    const now = new Date();
    const today = toIsoDate(now.getFullYear(), now.getMonth(), now.getDate());
    fakeWorkSearchServer.rows.set('wsa_laptop', {
      id: 'wsa_laptop',
      date: today,
      category: 'workshop',
      organization: 'Logged on a laptop',
      roleOrTopic: 'Résumé clinic',
      method: 'Video',
      result: 'Completed',
      createdAt: now.toISOString(),
    });
    render(<WorkSearchExportDialog signedIn owner="account-a" onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText(/3 activities across/)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
    await waitFor(() => expect(mockExport).toHaveBeenCalledTimes(1));
    const employers = mockExport.mock.calls[0]![0].weeks.flatMap((week) =>
      week.entries.map((entry) => entry.employerName),
    );
    expect(employers).toContain('Logged on a laptop');
  });

  it('blocks download and offers retry when the logged activities fail to load', async () => {
    fakeWorkSearchServer.failNext(500, 'Something went wrong on our side. Try again in a moment.');
    render(<WorkSearchExportDialog signedIn owner="account-a" onClose={() => {}} />);
    await waitFor(() =>
      expect(screen.getByText(/activities you logged by hand — exporting now/)).toBeTruthy(),
    );
    expect(
      (screen.getByRole('button', { name: /Download PDF/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getByText(/2 activities across/)).toBeTruthy());
  });

  it('waits for the session before reading anyone’s log', () => {
    const auth = { configured: true, loading: true, userId: null, isAnonymous: true };
    render(
      <AuthContext.Provider value={auth as AuthApi}>
        <WorkSearchExportDialog signedIn onClose={() => {}} />
      </AuthContext.Provider>,
    );
    expect(screen.getByText(/Loading applications/)).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: /Download PDF/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect((screen.getByRole('button', { name: /Print/ }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('downloads via the export orchestrator', async () => {
    render(<WorkSearchExportDialog signedIn onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText(/2 activities across/)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
    await waitFor(() => expect(mockExport).toHaveBeenCalledTimes(1));
    const req = mockExport.mock.calls[0]![0];
    expect(req.spec.code).toBe('IL');
    const hasOfficial = hasFormTemplate('IL_ADJ034F');
    expect(req.format).toBe(hasOfficial ? 'official' : 'generic');
    expect(req.claimant).toEqual({ firstName: 'Ada', middleInitial: 'B', lastName: 'Lovelace' });
    await waitFor(() => {
      expect(
        screen.getByText(hasOfficial ? /Downloaded\. Add your claimant ID/ : /^Downloaded\.$/),
      ).toBeTruthy();
    });
  });

  it('blocks download and offers retry when history fails to load', async () => {
    mockFetch.mockResolvedValueOnce({ ok: false, error: 'boom' });
    render(<WorkSearchExportDialog signedIn onClose={() => {}} />);
    await waitFor(() => {
      expect(screen.getByText(/exporting now would produce an incomplete record/)).toBeTruthy();
    });
    expect(
      (screen.getByRole('button', { name: /Download PDF/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getByText(/2 activities across/)).toBeTruthy());
  });

  it('surfaces excluded saved jobs and the missing-date opt-in', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      applications: [
        app('a'),
        app('saved', { status: 'saved' }),
        app('nodate', { appliedAt: null }),
      ],
    });
    render(<WorkSearchExportDialog signedIn onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText(/1 activity across/)).toBeTruthy());
    expect(screen.getByText(/saving a job is not an employer contact/)).toBeTruthy();
    const optIn = screen.getByLabelText(/no recorded application date/);
    fireEvent.click(optIn);
    await waitFor(() => expect(screen.getByText(/2 activities across/)).toBeTruthy());

    // The opt-in must survive its own effect — it is the only way to undo it.
    const stillThere = screen.getByLabelText(/no recorded application date/) as HTMLInputElement;
    expect(stillThere.checked).toBe(true);
    fireEvent.click(stillThere);
    await waitFor(() => expect(screen.getByText(/1 activity across/)).toBeTruthy());
  });

  it('clamps a decade-long custom range instead of blowing up the dialog', async () => {
    render(<WorkSearchExportDialog signedIn onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText(/2 activities across/)).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Period'), { target: { value: 'custom' } });
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2016-01-01' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-08-01' } });
    await waitFor(() =>
      expect(screen.getByText(/clamped to the most recent 60 weeks/)).toBeTruthy(),
    );
    expect(screen.getByText(/across 60 weeks/)).toBeTruthy();
  });

  it('starts on the state picked from the page and closes on Escape', async () => {
    const onClose = vi.fn();
    render(<WorkSearchExportDialog signedIn initialState="TX" onClose={onClose} />);
    await waitFor(() => expect(screen.getByText(/2 activities across/)).toBeTruthy());
    expect((screen.getByLabelText('State') as HTMLSelectElement).value).toBe('TX');
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('disables download and alerts on missing or inverted custom dates and syncs state changes', async () => {
    const onStateChange = vi.fn();
    render(
      <WorkSearchExportDialog
        signedIn
        initialState="TX"
        onStateChange={onStateChange}
        onClose={() => {}}
      />,
    );
    await waitFor(() => expect(screen.getByText(/2 activities across/)).toBeTruthy());

    fireEvent.change(screen.getByLabelText('State'), { target: { value: 'WA' } });
    expect(onStateChange).toHaveBeenCalledWith('WA');

    fireEvent.change(screen.getByLabelText('Period'), { target: { value: 'custom' } });
    expect(screen.getByRole('alert').textContent).toContain('Choose both start and end dates');
    expect(
      (screen.getByRole('button', { name: /Download PDF/i }) as HTMLButtonElement).disabled,
    ).toBe(true);

    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-08-10' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-08-01' } });
    expect(screen.getByRole('alert').textContent).toContain('on or before');
    expect(
      (screen.getByRole('button', { name: /Download PDF/i }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});
