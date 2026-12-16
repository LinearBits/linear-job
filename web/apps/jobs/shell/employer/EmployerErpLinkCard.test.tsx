/** @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  remove: vi.fn(),
  sync: vi.fn(),
}));

vi.mock('@jobs/platform/api/employerErpLinkApi', () => ({
  getEmployerErpLink: api.get,
  putEmployerErpLink: api.put,
  deleteEmployerErpLink: api.remove,
  syncEmployerErpLink: api.sync,
}));

import type { EmployerErpLinkState } from '@jobs/platform/api/employerErpLinkApi';
import type { EmployerOrganization } from '@jobs/platform/api/employerApi';
import { EmployerErpLinkCard } from './EmployerErpLinkCard';

const organization: EmployerOrganization = {
  id: 'org-1',
  name: 'Acme',
  verificationStatus: 'verified',
  currentUserRole: 'owner',
};

const state = (over: Partial<EmployerErpLinkState> = {}): EmployerErpLinkState => ({
  available: true,
  link: null,
  canManage: true,
  emailVerified: true,
  companies: [
    {
      tenantId: 't-1',
      tenantName: 'Acme Ops',
      companyId: 'c-1',
      companyName: 'Acme Inc',
      role: 'admin',
      recruitmentEnabled: true,
    },
    {
      tenantId: 't-2',
      tenantName: 'Side Co',
      companyId: 'c-2',
      companyName: 'Side Inc',
      role: 'admin',
      recruitmentEnabled: false,
    },
  ],
  ...over,
});

const linked = {
  organizationId: 'org-1',
  tenantId: 't-1',
  tenantName: 'Acme Ops',
  companyId: 'c-1',
  companyName: 'Acme Inc',
  lastSyncedAt: '',
  createdAt: '2026-11-30T09:00:00Z',
};

describe('EmployerErpLinkCard', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('is not drawn when the ERP is unavailable', async () => {
    api.get.mockResolvedValue({ ok: true, data: state({ available: false }) });
    const { container } = render(<EmployerErpLinkCard organization={organization} />);
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('org-1'));
    await waitFor(() => expect(container.innerHTML).toBe(''));
  });

  it('offers retry for a failed connection lookup and avoids raw transport errors on link', async () => {
    api.get
      .mockResolvedValueOnce({ ok: false, status: 502, error: 'Request failed (502)' })
      .mockResolvedValue({ ok: true, data: state() });
    api.put.mockResolvedValue({ ok: false, status: 0, error: 'Failed to fetch' });
    render(<EmployerErpLinkCard organization={organization} />);
    expect(await screen.findByText('Couldn’t load the ERP connection.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Link' }));
    expect(await screen.findByText('Check your internet connection and try again.')).toBeTruthy();
    expect(screen.queryByText(/Request failed|502|Failed to fetch/)).toBeNull();
  });

  it('auto-selects the first Applicant Tracking company and links in one click, greying out disabled ones', async () => {
    api.get.mockResolvedValue({ ok: true, data: state() });
    api.put.mockResolvedValue({ ok: true, data: linked });
    render(<EmployerErpLinkCard organization={organization} />);

    const select = (await screen.findByLabelText('ERP company')) as HTMLSelectElement;
    expect(select.value).toBe('t-1\u0000c-1');
    const off = Array.from(select.options).find((o) => o.value.startsWith('t-2'));
    expect(off?.disabled).toBe(true);
    expect(screen.getByText(/Turn on Applicant Tracking in that workspace/)).toBeTruthy();

    const link = screen.getByRole('button', { name: 'Link' });
    expect((link as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(link);

    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith('org-1', { tenantId: 't-1', companyId: 'c-1' }),
    );
    expect((await screen.findByTestId('erp-link-status')).textContent).toContain(
      'Linked to Acme Ops · Acme Inc',
    );
    expect(screen.getByText('Not synced yet')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Change' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Unlink' })).toBeTruthy();
  });

  it('keeps Link disabled with Choose a company when no company has Applicant Tracking enabled', async () => {
    api.get.mockResolvedValue({
      ok: true,
      data: state({ companies: [state().companies[1]!] }),
    });
    render(<EmployerErpLinkCard organization={organization} />);
    const select = (await screen.findByLabelText('ERP company')) as HTMLSelectElement;
    expect(select.value).toBe('');
    expect((screen.getByRole('button', { name: 'Link' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('explains a 409 and a 403 from the server', async () => {
    api.get.mockResolvedValue({ ok: true, data: state() });
    api.put
      .mockResolvedValueOnce({ ok: false, status: 409, error: 'turn on applicant tracking' })
      .mockResolvedValueOnce({
        ok: false,
        status: 403,
        error: 'you must be an administrator of that ERP company to link it',
      });
    render(<EmployerErpLinkCard organization={organization} />);
    fireEvent.change(await screen.findByLabelText('ERP company'), {
      target: { value: 't-1\u0000c-1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Link' }));
    expect(
      await screen.findByText('Turn on Applicant Tracking in that ERP workspace first.'),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Link' }));
    expect(
      await screen.findByText('You must be an administrator of that ERP company to link it.'),
    ).toBeTruthy();
  });

  it('reports a partial sync without changing the last synced date, and unlinks', async () => {
    api.get.mockResolvedValue({
      ok: true,
      data: state({ link: { ...linked, lastSyncedAt: '2026-11-29T09:00:00Z' } }),
    });
    api.sync.mockResolvedValue({
      ok: true,
      data: { postings: 2, applications: 5, hired: 1, failed: 1 },
    });
    api.remove.mockResolvedValue({ ok: true, data: true });
    render(<EmployerErpLinkCard organization={organization} />);

    const previousSync = (await screen.findByText(/^Last synced /)).textContent;
    fireEvent.click(await screen.findByRole('button', { name: 'Sync now' }));
    const report = await screen.findByTestId('erp-sync-report');
    expect(report.textContent).toContain('Synced 2 roles, 5 applicants, 1 hire brought back.');
    expect(report.textContent).toContain('1 record did not sync');
    expect(screen.getByText(/^Last synced /).textContent).toBe(previousSync);

    fireEvent.click(screen.getByRole('button', { name: 'Unlink' }));
    expect(api.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Unlink workspace' }));
    expect(
      await screen.findByText(/Unlinked\. Records already in the ERP stay there\./),
    ).toBeTruthy();
    expect(api.remove).toHaveBeenCalledWith('org-1');
    expect(screen.queryByRole('button', { name: 'Sync now' })).toBeNull();
  });

  it('asks before moving a live link to another company', async () => {
    const other = { ...state().companies[1]!, tenantId: 't-3', companyId: 'c-3' };
    api.get.mockResolvedValue({
      ok: true,
      data: state({
        link: linked,
        companies: [state().companies[0]!, { ...other, recruitmentEnabled: true }],
      }),
    });
    api.put.mockResolvedValue({ ok: true, data: { ...linked, tenantId: 't-3', companyId: 'c-3' } });
    render(<EmployerErpLinkCard organization={organization} />);

    fireEvent.change(await screen.findByLabelText('ERP company'), {
      target: { value: 't-3\u0000c-3' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    const confirm = screen.getByRole('alertdialog');
    expect(confirm.textContent).toContain('Link Side Co · Side Inc instead?');
    expect(api.put).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    fireEvent.click(screen.getByRole('button', { name: 'Change link' }));
    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith('org-1', { tenantId: 't-3', companyId: 'c-3' }),
    );
  });

  it('says the ERP is unavailable on a 503 sync', async () => {
    api.get.mockResolvedValue({ ok: true, data: state({ link: linked }) });
    api.sync.mockResolvedValue({ ok: false, status: 503, error: 'server error' });
    render(<EmployerErpLinkCard organization={organization} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sync now' }));
    expect(await screen.findByText(/The ERP is unavailable right now/)).toBeTruthy();
  });

  it('shows a recruiter the link and Sync now, without the picker', async () => {
    api.get.mockResolvedValue({
      ok: true,
      data: state({ link: linked, canManage: false, companies: [] }),
    });
    render(
      <EmployerErpLinkCard organization={{ ...organization, currentUserRole: 'recruiter' }} />,
    );
    expect(await screen.findByRole('button', { name: 'Sync now' })).toBeTruthy();
    expect(screen.queryByLabelText('ERP company')).toBeNull();
  });

  it('asks a manager with an unverified email to verify it first', async () => {
    api.get.mockResolvedValue({ ok: true, data: state({ emailVerified: false, companies: [] }) });
    render(<EmployerErpLinkCard organization={organization} />);
    expect(await screen.findByText(/Verify your email address to link/)).toBeTruthy();
  });

  it('opens the linked ERP workspace, independent of an unsaved selection', async () => {
    const company = { ...state().companies[0]!, tenantId: 'one & two', companyId: 'c/1' };
    api.get.mockResolvedValue({
      ok: true,
      data: state({
        link: { ...linked, tenantId: company.tenantId, companyId: company.companyId },
        companies: [company, { ...state().companies[1]!, recruitmentEnabled: true }],
      }),
    });
    render(<EmployerErpLinkCard organization={organization} />);
    fireEvent.change(await screen.findByLabelText('ERP company'), {
      target: { value: 't-2\u0000c-2' },
    });
    const target = screen.getByRole('link', { name: 'Open ERP workspace' });
    expect(target.getAttribute('href')).toBe('/erp?tenant=one+%26+two&company=c%2F1');
    expect(target.getAttribute('target')).toBe('_blank');
  });

  it('keeps the selector empty when the linked company is missing from the list', async () => {
    api.get.mockResolvedValue({ ok: true, data: state({ link: { ...linked, tenantId: 'gone' } }) });
    render(<EmployerErpLinkCard organization={organization} />);
    const select = (await screen.findByLabelText('ERP company')) as HTMLSelectElement;
    expect(select.value).toBe('');
    expect(screen.queryByRole('link', { name: 'Open ERP workspace' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Change' }).hasAttribute('disabled')).toBe(true);
  });

  it.each([true, false])(
    'keeps unlink available to admins with no ERP choices (verified = %s)',
    async (emailVerified) => {
      api.get.mockResolvedValue({
        ok: true,
        data: state({ emailVerified, companies: [], link: linked }),
      });
      render(<EmployerErpLinkCard organization={organization} />);
      const trigger = await screen.findByRole('button', { name: 'Unlink' });
      trigger.focus();
      fireEvent.click(trigger);
      const dialog = screen.getByRole('alertdialog', { name: 'Unlink this ERP workspace?' });
      expect(dialog.getAttribute('aria-modal')).toBe('true');
      fireEvent.keyDown(dialog, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(document.activeElement).toBe(trigger);
      expect(api.remove).not.toHaveBeenCalled();
    },
  );

  it('keeps a late response from the previous team out of the current connection', async () => {
    let finish!: (value: unknown) => void;
    const first = new Promise((resolve) => {
      finish = resolve;
    });
    api.get.mockReturnValueOnce(first).mockResolvedValue({ ok: true, data: state() });
    const { rerender } = render(<EmployerErpLinkCard organization={organization} />);
    rerender(<EmployerErpLinkCard organization={{ ...organization, id: 'org-2' }} />);
    await screen.findByText('Not linked');
    await act(async () => finish({ ok: true, data: state({ link: linked }) }));
    expect(screen.queryByRole('button', { name: 'Unlink' })).toBeNull();
    expect(screen.getByText('Not linked')).toBeTruthy();
  });

  it('explains a busy sync without suggesting a second link', async () => {
    api.get.mockResolvedValue({ ok: true, data: state({ link: linked }) });
    api.sync.mockResolvedValue({
      ok: false,
      status: 409,
      error: 'ERP sync is already in progress for this organization',
    });
    render(<EmployerErpLinkCard organization={organization} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sync now' }));
    expect(await screen.findByText(/A sync is already in progress/)).toBeTruthy();
  });

  it('checks for restored Applicant Tracking when a linked company has it switched off', async () => {
    api.get
      .mockResolvedValueOnce({
        ok: true,
        data: state({
          link: linked,
          companies: [{ ...state().companies[0]!, recruitmentEnabled: false }],
        }),
      })
      .mockResolvedValue({ ok: true, data: state({ link: linked }) });
    render(<EmployerErpLinkCard organization={organization} />);
    expect(await screen.findByText('Needs attention')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh companies' }));
    expect(await screen.findByText('Linked')).toBeTruthy();
    expect(screen.queryByText('Needs attention')).toBeNull();
    expect(api.sync).not.toHaveBeenCalled();
  });

  it('uses the server’s last successful sync time and clears a previous report on failure', async () => {
    api.get.mockResolvedValueOnce({ ok: true, data: state({ link: linked }) }).mockResolvedValue({
      ok: true,
      data: state({ link: { ...linked, lastSyncedAt: '2026-11-29T09:00:00Z' } }),
    });
    api.sync
      .mockResolvedValueOnce({
        ok: true,
        data: { postings: 1, applications: 2, hired: 0, failed: 0 },
      })
      .mockResolvedValue({ ok: false, status: 429, error: 'retry' });
    render(<EmployerErpLinkCard organization={organization} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sync now' }));
    expect(await screen.findByText(/^Last synced /)).toBeTruthy();
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('erp-sync-report')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));
    expect(await screen.findByText(/Wait 15 seconds/)).toBeTruthy();
    expect(screen.queryByTestId('erp-sync-report')).toBeNull();
  });

  it('surfaces skipped closed hires, error summary, and morePending guidance in sync reports', async () => {
    api.get.mockResolvedValue({ ok: true, data: state({ link: linked }) });
    api.sync.mockResolvedValueOnce({
      ok: true,
      data: {
        postings: 3,
        applications: 5,
        hired: 1,
        failed: 2,
        skippedClosedHires: 1,
        lastErrorSummary: 'erp timeout while upserting applicant',
        morePending: true,
      },
    });
    render(<EmployerErpLinkCard organization={organization} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sync now' }));
    const report = await screen.findByTestId('erp-sync-report');
    expect(report.textContent).toContain('1 closed hire kept as closed');
    expect(report.textContent).toContain('More records remain for the next batch.');
    expect(report.textContent).toContain('2 records did not sync');
    expect(report.textContent).toContain('erp timeout while upserting applicant');
  });
});
