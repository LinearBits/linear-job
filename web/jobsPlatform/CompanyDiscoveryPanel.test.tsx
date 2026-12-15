/** @vitest-environment happy-dom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CompanyDiscoveryPanel } from './CompanyDiscoveryPanel';
import { listCompanyDiscovery, updateCompanyDiscovery } from './jobsAdminApi';
import { TestJobsAdminHostProvider } from './testHost.testSupport';

function renderPanel() {
  return render(
    <TestJobsAdminHostProvider>
      <CompanyDiscoveryPanel />
    </TestJobsAdminHostProvider>,
  );
}
vi.mock('./jobsAdminApi', () => ({
  listCompanyDiscovery: vi.fn(),
  updateCompanyDiscovery: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const row = {
  id: 'company-1',
  company: 'Acme',
  websiteUrl: '',
  boardId: '',
  state: 'needs_website',
  detail: 'No unambiguous website',
  attempts: 1,
  applications: 2,
  nextAttemptAt: '2026-11-18T00:00:00Z',
  lastCheckedAt: null,
} as const;
describe('company discovery queue', () => {
  it('keeps unsaved careers edits when a refreshed check changes state', async () => {
    vi.mocked(listCompanyDiscovery)
      .mockResolvedValueOnce({ ok: true, status: 200, data: { items: [row], total: 1 } })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: {
          items: [{ ...row, state: 'retry', attempts: 2, detail: 'Temporary upstream failure' }],
          total: 1,
        },
      });
    renderPanel();
    const field = await screen.findByLabelText('Careers URL for Acme');
    fireEvent.change(field, { target: { value: 'https://acme.example/careers' } });
    fireEvent.click(screen.getByText('Refresh'));
    expect(await screen.findByText('Temporary upstream failure')).toBeTruthy();
    expect((screen.getByLabelText('Careers URL for Acme') as HTMLInputElement).value).toBe(
      'https://acme.example/careers',
    );
    expect(updateCompanyDiscovery).not.toHaveBeenCalled();
  });

  it('returns to the last available page when a refresh removes the current page', async () => {
    vi.mocked(listCompanyDiscovery)
      .mockResolvedValueOnce({ ok: true, status: 200, data: { items: [row], total: 101 } })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: { items: [{ ...row, company: 'Last page result' }], total: 101 },
      })
      .mockResolvedValueOnce({ ok: true, status: 200, data: { items: [], total: 100 } })
      .mockResolvedValueOnce({ ok: true, status: 200, data: { items: [row], total: 100 } });
    renderPanel();
    await screen.findByText('Acme');
    fireEvent.click(screen.getByText('Next'));
    await screen.findByText('Last page result');
    fireEvent.click(screen.getByText('Refresh'));
    expect(await screen.findByText('100 companies · Page 1')).toBeTruthy();
    expect(await screen.findByText('Acme')).toBeTruthy();
    expect(listCompanyDiscovery).toHaveBeenLastCalledWith('', 0);
  });

  it('explains missing connectors and links only public web evidence', async () => {
    vi.mocked(listCompanyDiscovery).mockResolvedValue({
      ok: true,
      status: 200,
      data: {
        items: [
          {
            ...row,
            state: 'unsupported',
            observations: [
              {
                source: 'jsearch',
                sampleUrl: 'https://www.dice.com/job-detail/123',
                lastSeenAt: row.nextAttemptAt,
              },
              { source: 'unsafe', sampleUrl: 'javascript:alert(1)', lastSeenAt: row.nextAttemptAt },
            ],
          },
        ],
      },
    });
    renderPanel();
    await screen.findByText('Needs collection connector');
    expect(screen.getByRole('link', { name: 'View jsearch posting' }).getAttribute('href')).toBe(
      'https://www.dice.com/job-detail/123',
    );
    expect(screen.queryByRole('link', { name: /unsafe/ })).toBeNull();
  });
  it('loads later publisher pages and resets pagination when searching', async () => {
    vi.mocked(listCompanyDiscovery).mockResolvedValue({
      ok: true,
      status: 200,
      data: { items: [row], total: 201 },
    });
    renderPanel();
    await screen.findByText(/201 companies/);
    fireEvent.click(screen.getByText('Next'));
    await waitFor(() => expect(listCompanyDiscovery).toHaveBeenLastCalledWith('', 100));
    await screen.findByText(/Page 2/);
    fireEvent.change(screen.getByLabelText('Search company discovery'), {
      target: { value: 'Acme' },
    });
    await waitFor(() => expect(listCompanyDiscovery).toHaveBeenLastCalledWith('Acme', 0));
  });
  it('shows feed provenance for a publisher with no saved applications', async () => {
    vi.mocked(listCompanyDiscovery).mockResolvedValue({
      ok: true,
      status: 200,
      data: { items: [{ ...row, applications: 0, sources: ['jsearch', 'serpapi'] }] },
    });
    renderPanel();
    expect((await screen.findByText(/Seen through jsearch, serpapi/)).textContent).toContain(
      '0 tracked applications',
    );
    expect(screen.getByText('Queue check')).toBeTruthy();
  });
  it('queues a supplied careers URL and preserves errors for retry', async () => {
    vi.mocked(listCompanyDiscovery).mockResolvedValue({
      ok: true,
      status: 200,
      data: { items: [row] },
    });
    vi.mocked(updateCompanyDiscovery).mockResolvedValue({
      ok: false,
      status: 409,
      error: 'Discovery is running',
    });
    renderPanel();
    const field = await screen.findByLabelText('Careers URL for Acme');
    fireEvent.change(field, { target: { value: 'https://acme.example/careers' } });
    fireEvent.click(screen.getByText('Queue check'));
    await waitFor(() =>
      expect(updateCompanyDiscovery).toHaveBeenCalledWith(
        'company-1',
        'retry',
        'https://acme.example/careers',
      ),
    );
    expect((await screen.findByRole('alert')).textContent).toContain('Discovery is running');
    expect((field as HTMLInputElement).value).toBe('https://acme.example/careers');
  });
  it('does not allow a running claim to be changed', async () => {
    vi.mocked(listCompanyDiscovery).mockResolvedValue({
      ok: true,
      status: 200,
      data: { items: [{ ...row, state: 'running' }] },
    });
    renderPanel();
    await screen.findByText('Checking');
    expect((screen.getByText('Queue check') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByText('Pause discovery') as HTMLButtonElement).disabled).toBe(true);
  });
});
