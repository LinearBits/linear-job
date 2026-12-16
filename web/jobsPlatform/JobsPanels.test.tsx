/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import type { Profile } from '@linearbits/shared/api/types';
import { boardInputError } from './CompanyBoardDialog';
import {
  decideEmployerVerification,
  deleteCompanyBoard,
  listCompanyBoards,
  listExtensionTokens,
  listIngestSources,
  listOutbox,
  listPendingEmployers,
  resolveEmailApply,
  retryOutboxItem,
  revokeExtensionToken,
  addCompanyBoard,
  updateCompanyBoard,
  updateIngestSource,
  setCompanyPolling,
  type CompanyBoard,
  type ExtensionToken,
  type OutboxItem,
} from './jobsAdminApi';
import { JobsEmployersPanel } from './JobsEmployersPanel';
import { JobsExtensionPanel, tokenStatus } from './JobsExtensionPanel';
import { JobsOutboxPanel } from './JobsOutboxPanel';
import { filterBoards, JobsSourcesPanel } from './JobsSourcesPanel';
import { TestJobsAdminHostProvider } from './testHost.testSupport';

const authState = {
  profile: {
    id: 'owner-1',
    email: 'admin@linearbits.com',
    is_admin: true,
    admin_role: 'owner',
  } as Record<string, unknown>,
};
vi.mock('./jobsAdminApi', async () => ({
  ...(await vi.importActual<typeof import('./jobsAdminApi')>('./jobsAdminApi')),
  listCompanyBoards: vi.fn(),
  listIngestSources: vi.fn(),
  updateIngestSource: vi.fn(),
  setCompanyPolling: vi.fn(),
  deleteCompanyBoard: vi.fn(),
  addCompanyBoard: vi.fn(),
  updateCompanyBoard: vi.fn(),
  listOutbox: vi.fn(),
  retryOutboxItem: vi.fn(),
  resolveEmailApply: vi.fn(),
  listPendingEmployers: vi.fn(),
  decideEmployerVerification: vi.fn(),
  listExtensionTokens: vi.fn(),
  revokeExtensionToken: vi.fn(),
}));

const board = (over: Partial<CompanyBoard> = {}): CompanyBoard => ({
  id: 'c-1',
  name: 'Acme',
  slug: 'acme',
  atsProvider: 'greenhouse',
  boardToken: 'acme',
  pollEnabled: true,
  autoCreated: false,
  logoUrl: '',
  activeJobCount: 12,
  lastPolledAt: '2026-11-10T10:00:00Z',
  createdAt: '2026-10-01T00:00:00Z',
  ...over,
});

const outboxItem = (over: Partial<OutboxItem> = {}): OutboxItem => ({
  kind: 'notification',
  id: '42',
  profileId: 'p-1',
  toAddress: 'ada@example.com',
  subject: 'New reply from Acme',
  event: 'reply',
  state: 'dead_lettered',
  attempts: 12,
  lastError: 'mailbox full',
  createdAt: '2026-11-09T10:00:00Z',
  ...over,
});

const token = (over: Partial<ExtensionToken> = {}): ExtensionToken => ({
  id: 't-1',
  profileId: 'p-1',
  email: 'ada@example.com',
  name: 'Chrome on laptop',
  tokenPrefix: 'ljx_ab12',
  expiresAt: '2099-01-01T00:00:00Z',
  createdAt: '2026-11-01T00:00:00Z',
  ...over,
});

function renderAt(entry: string, node: ReactNode) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <TestJobsAdminHostProvider profile={authState.profile as unknown as Profile}>
        {node}
      </TestJobsAdminHostProvider>
    </MemoryRouter>,
  );
}

const page = <T,>(items: T[]) => ({
  ok: true as const,
  status: 200,
  data: { items, total: items.length, limit: 50, offset: 0 },
});

beforeEach(() => {
  vi.mocked(listCompanyBoards).mockResolvedValue({
    ok: true,
    status: 200,
    data: [
      board(),
      board({ id: 'c-2', name: 'Feedly', slug: 'feedly', autoCreated: true, pollEnabled: false }),
    ],
  });
  vi.mocked(listIngestSources).mockResolvedValue({ ok: true, status: 200, data: [] });
  vi.mocked(listOutbox).mockResolvedValue(page([outboxItem()]));
  vi.mocked(listPendingEmployers).mockResolvedValue({
    ok: true,
    status: 200,
    data: [
      {
        organizationId: 'org-1',
        name: 'Globex',
        claimedDomain: 'globex.com',
        status: 'manual_pending',
        updatedAt: '2026-11-08T00:00:00Z',
      },
    ],
  });
  vi.mocked(listExtensionTokens).mockResolvedValue(page([token()]));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Sources', () => {
  it('separates partial and unknown coverage from successful complete collections', () => {
    const rows = [
      board({ id: 'partial', lastListingComplete: false, lastPollStatus: 'ok' }),
      board({ id: 'full', lastListingComplete: true }),
      board({ id: 'unknown' }),
    ];
    const filter = { q: '', origin: 'all' as const, polling: 'all' as const };
    expect(filterBoards(rows, { ...filter, status: 'partial' }).map((r) => r.id)).toEqual([
      'partial',
    ]);
    expect(filterBoards(rows, { ...filter, status: 'unknown' }).map((r) => r.id)).toEqual([
      'unknown',
    ]);
  });
  it('filters boards by text, origin, polling and failed result', () => {
    const rows = [
      board({ atsProvider: 'rippling', lastPollStatus: 'error' }),
      board({
        id: 'c-2',
        name: 'Feedly',
        slug: 'feedly',
        autoCreated: true,
        pollEnabled: false,
      }),
    ];
    expect(
      filterBoards(rows, { q: 'FEED', origin: 'all', polling: 'all', status: 'all' }).map(
        (r) => r.id,
      ),
    ).toEqual(['c-2']);
    expect(
      filterBoards(rows, { q: '', origin: 'curated', polling: 'all', status: 'all' }).map(
        (r) => r.id,
      ),
    ).toEqual(['c-1']);
    expect(
      filterBoards(rows, { q: '', origin: 'all', polling: 'off', status: 'all' }).map((r) => r.id),
    ).toEqual(['c-2']);
    expect(
      filterBoards(rows, { q: 'RIPPLING', origin: 'all', polling: 'all', status: 'failed' }).map(
        (r) => r.id,
      ),
    ).toEqual(['c-1']);
  });

  it('supports Oorwin and Bullhorn boards without accepting unsafe portal URLs', () => {
    const base = {
      name: 'Agency',
      atsProvider: 'bullhorn' as const,
      boardToken: 'https://agency.example/wp-content/plugins/bullhorn-oscp/',
      careersUrl: '',
    };
    expect(boardInputError(base)).toBe('');
    expect(
      boardInputError({
        ...base,
        boardToken: 'https://user@agency.example/wp-content/plugins/bullhorn-oscp/',
      }),
    ).not.toBe('');
    expect(boardInputError({ ...base, atsProvider: 'oorwin', boardToken: 'eappstech' })).toBe('');
    expect(boardInputError({ ...base, atsProvider: 'oorwin', boardToken: 'api' })).not.toBe('');
  });

  it('validates a board by hand or by careers URL the way the server does', () => {
    const base = {
      name: 'Acme',
      atsProvider: 'lever' as const,
      boardToken: 'acme',
      careersUrl: '',
    };
    expect(boardInputError(base)).toBe('');
    expect(boardInputError({ ...base, boardToken: 'acme corp' })).toMatch(/board identifier/);
    expect(boardInputError({ ...base, name: ' ' })).toMatch(/company name/);
    expect(
      boardInputError({
        ...base,
        name: '',
        boardToken: '',
        careersUrl: 'https://jobs.lever.co/acme',
      }),
    ).toBe('');
    expect(boardInputError({ ...base, careersUrl: 'jobs.lever.co/acme' })).toMatch(
      /full careers page URL/,
    );
  });

  it('validates enterprise career-site tokens the way the server does', () => {
    const base = { name: 'Acme', boardToken: '', careersUrl: '' };
    const check = (
      atsProvider: 'eightfold' | 'oraclehcm' | 'amazon' | 'atlassian' | 'successfactors',
      boardToken: string,
    ) => boardInputError({ ...base, atsProvider, boardToken });
    expect(check('eightfold', 'qualcomm.eightfold.ai/qualcomm.com')).toBe('');
    expect(check('eightfold', 'apply.careers.microsoft.com/microsoft.com')).toBe('');
    expect(check('eightfold', 'evil.example.com/microsoft.com')).toMatch(/host\/domain/);
    expect(check('eightfold', 'a.b.eightfold.ai/x.com')).toMatch(/host\/domain/);
    expect(check('oraclehcm', 'eeho.fa.us2/CX_45001')).toBe('');
    expect(check('oraclehcm', 'jpmc.fa/CX_1001')).toBe('');
    expect(check('oraclehcm', 'eofe.fa.us2/BNY-Careers')).toBe('');
    expect(check('oraclehcm', 'jpmc.example/CX_1')).toMatch(/pod\.fa\.region/);
    expect(check('amazon', 'amazon')).toBe('');
    expect(check('amazon', 'aws')).toMatch(/amazon/);
    expect(check('atlassian', 'atlassian')).toBe('');
    expect(check('atlassian', 'atlassian.com')).toMatch(/atlassian/);
    expect(check('successfactors', 'jobs.teradyne.com')).toBe('');
    expect(check('successfactors', '10.0.0.1')).toMatch(/career site host/);
    expect(check('successfactors', 'jobs.acme.internal')).toMatch(/career site host/);
    expect(check('successfactors', 'https://jobs.teradyne.com')).toMatch(/career site host/);
  });

  it('switches a board’s polling in place', async () => {
    vi.mocked(setCompanyPolling).mockResolvedValue({
      ok: true,
      status: 200,
      data: board({ pollEnabled: false }),
    });
    renderAt('/jobs?tab=sources', <JobsSourcesPanel reload={0} onChanged={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: /On — polling Acme/ }));
    await waitFor(() => expect(setCompanyPolling).toHaveBeenCalledWith('c-1', false));
    expect(await screen.findByRole('button', { name: /Off — polling Acme/ })).toBeTruthy();
  });

  it('keeps a board busy until its own request finishes, whichever board answers first', async () => {
    const answers: Array<(value: Awaited<ReturnType<typeof setCompanyPolling>>) => void> = [];
    vi.mocked(setCompanyPolling).mockImplementation(
      () => new Promise((resolve) => answers.push(resolve)),
    );
    renderAt('/jobs?tab=sources', <JobsSourcesPanel reload={0} onChanged={vi.fn()} />);
    const acme = await screen.findByRole('button', { name: /On — polling Acme/ });
    fireEvent.click(acme);
    const feedly = screen.getByRole('button', { name: /Off — polling Feedly/ });
    fireEvent.click(feedly);
    await waitFor(() => expect(setCompanyPolling).toHaveBeenCalledTimes(2));
    expect((acme as HTMLButtonElement).disabled).toBe(true);
    expect((feedly as HTMLButtonElement).disabled).toBe(true);

    answers[0]!({ ok: true, status: 200, data: board({ pollEnabled: false }) });
    await screen.findByRole('button', { name: /Off — polling Acme/ });
    expect(
      (screen.getByRole('button', { name: /Off — polling Feedly/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /Off — polling Feedly/ }));
    expect(setCompanyPolling).toHaveBeenCalledTimes(2);
  });

  it('reads the board list only when the boards view is open', async () => {
    renderAt('/jobs?tab=sources&view=feeds', <JobsSourcesPanel reload={0} onChanged={vi.fn()} />);
    await waitFor(() => expect(listIngestSources).toHaveBeenCalledTimes(1));
    expect(listCompanyBoards).not.toHaveBeenCalled();
  });

  it('reads the board list again after a feed change, only once the boards view opens', async () => {
    vi.mocked(listIngestSources).mockResolvedValue({
      ok: true,
      status: 200,
      data: [
        {
          source: 'remotive',
          kind: 'aggregator',
          enabled: true,
          fetchCap: 300,
          priority: 70,
          displayName: 'Remotive',
          description: '',
          homepageUrl: '',
          lastPolledAt: null,
          lastSucceededAt: null,
          lastError: '',
          lastJobCount: 0,
        },
      ],
    });
    vi.mocked(updateIngestSource).mockResolvedValue({
      ok: true,
      status: 200,
      data: { updated: true },
    });
    renderAt('/jobs?tab=sources', <JobsSourcesPanel reload={0} onChanged={vi.fn()} />);
    await screen.findByRole('button', { name: /On — polling Acme/ });
    expect(listCompanyBoards).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('tab', { name: /Feeds & ATS/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Remotive ingest/ }));
    await waitFor(() => expect(listIngestSources).toHaveBeenCalledTimes(2));
    // Feeds never show boards, so nothing is read from here.
    expect(listCompanyBoards).toHaveBeenCalledTimes(1);

    // A feed (or its poll) can add boards and roles: the board list is read again on return.
    fireEvent.click(screen.getByRole('tab', { name: /Company boards/ }));
    await waitFor(() => expect(listCompanyBoards).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('tab', { name: /Feeds & ATS/ }));
    fireEvent.click(screen.getByRole('tab', { name: /Company boards/ }));
    await screen.findByRole('button', { name: /On — polling Acme/ });
    expect(listCompanyBoards).toHaveBeenCalledTimes(2);
  });

  it('opens the first page again when the filters are cleared', async () => {
    const many = Array.from({ length: 120 }, (_, i) =>
      board({
        id: `c-${i}`,
        name: `Company ${String(i).padStart(3, '0')}`,
        slug: `company-${i}`,
        autoCreated: i % 2 === 0,
      }),
    );
    vi.mocked(listCompanyBoards).mockResolvedValue({ ok: true, status: 200, data: many });
    renderAt('/jobs?tab=sources&origin=feed', <JobsSourcesPanel reload={0} onChanged={vi.fn()} />);
    expect(await screen.findByText('1–50 of 60 boards')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('51–60 of 60 boards')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Clear/ }));
    expect(await screen.findByText('1–50 of 120 boards')).toBeTruthy();
  });

  it('deletes a board only after its slug is typed', async () => {
    vi.mocked(deleteCompanyBoard).mockResolvedValue({ ok: true, status: 204, data: null });
    const onChanged = vi.fn();
    renderAt('/jobs?tab=sources', <JobsSourcesPanel reload={0} onChanged={onChanged} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Acme' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete Acme?' });
    expect(within(dialog).getByText(/12 live roles/)).toBeTruthy();
    const confirm = within(dialog).getByRole('button', {
      name: 'Delete board',
    }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'acme' } });
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() => expect(deleteCompanyBoard).toHaveBeenCalledWith('c-1'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Delete Acme' })).toBeNull());
    expect(onChanged).toHaveBeenCalled();
  });

  it('edits a board in place, starting from its current identifier', async () => {
    vi.mocked(updateCompanyBoard).mockResolvedValue({
      ok: true,
      status: 200,
      data: board({ name: 'Acme Inc', atsProvider: 'ashby', boardToken: 'acme-inc' }),
    });
    renderAt('/jobs?tab=sources', <JobsSourcesPanel reload={0} onChanged={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Acme' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Acme' });
    const token = within(dialog).getByPlaceholderText('acme') as HTMLInputElement;
    expect(token.value).toBe('acme');
    fireEvent.change(within(dialog).getByDisplayValue('Acme'), { target: { value: 'Acme Inc' } });
    fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'ashby' } });
    fireEvent.change(token, { target: { value: 'acme-inc' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save board' }));
    await waitFor(() =>
      expect(updateCompanyBoard).toHaveBeenCalledWith('c-1', {
        name: 'Acme Inc',
        atsProvider: 'ashby',
        boardToken: 'acme-inc',
        careersUrl: '',
      }),
    );
    expect(addCompanyBoard).not.toHaveBeenCalled();
  });
});

describe('Mail', () => {
  it('retries a dead notification only after confirming', async () => {
    vi.mocked(retryOutboxItem).mockResolvedValue({ ok: true, status: 200, data: null });
    const onChanged = vi.fn();
    renderAt(
      '/jobs?tab=outbox',
      <JobsOutboxPanel reload={0} outbox={null} onChanged={onChanged} />,
    );
    expect(await screen.findByText('mailbox full')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    const dialog = await screen.findByRole('dialog', { name: 'Send this email again?' });
    expect(dialog.textContent).toContain('12 times');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retry now' }));
    await waitFor(() => expect(retryOutboxItem).toHaveBeenCalledWith('notification', '42'));
    expect(onChanged).toHaveBeenCalled();
  });

  it('steps back a page when a retry empties the last one', async () => {
    vi.mocked(retryOutboxItem).mockResolvedValue({ ok: true, status: 200, data: null });
    vi.mocked(listOutbox)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: { items: [outboxItem()], total: 51, limit: 50, offset: 50 },
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: { items: [], total: 50, limit: 50, offset: 50 },
      })
      .mockResolvedValue({
        ok: true,
        status: 200,
        data: {
          items: [outboxItem({ id: '7', lastError: 'quota' })],
          total: 50,
          limit: 50,
          offset: 0,
        },
      });
    renderAt(
      '/jobs?tab=outbox&page=2',
      <JobsOutboxPanel reload={0} outbox={null} onChanged={vi.fn()} />,
    );
    expect(await screen.findByText('mailbox full')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    const dialog = await screen.findByRole('dialog', { name: 'Send this email again?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retry now' }));
    expect(await screen.findByText('quota')).toBeTruthy();
    expect(listOutbox).toHaveBeenLastCalledWith({ kind: 'notification', limit: 50, offset: 0 });
  });

  it('resolves an email application with an outcome and a note, never a retry', async () => {
    vi.mocked(listOutbox).mockResolvedValue(
      page([
        outboxItem({
          kind: 'email_apply',
          id: 'op-1',
          state: 'needs_review',
          subject: 'Application: Platform Engineer',
        }),
      ]),
    );
    vi.mocked(resolveEmailApply).mockResolvedValue({
      ok: true,
      status: 200,
      data: {
        operationId: 'op-1',
        applicationId: 'a-1',
        resolution: 'confirmed_not_sent',
        applicationState: 'saved',
        creditsBalance: 5,
        alreadyResolved: false,
      },
    });
    renderAt(
      '/jobs?tab=outbox&kind=email_apply',
      <JobsOutboxPanel reload={0} outbox={null} onChanged={vi.fn()} />,
    );
    expect(listOutbox).toHaveBeenCalledWith({ kind: 'email_apply', limit: 50, offset: 0 });
    fireEvent.click(await screen.findByRole('button', { name: 'Resolve' }));
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    const dialog = await screen.findByRole('dialog', { name: 'Resolve email application' });
    const record = within(dialog).getByRole('button', {
      name: 'Record resolution',
    }) as HTMLButtonElement;
    // A provider id typed under "sent" stays out of a "not sent" resolution.
    fireEvent.click(within(dialog).getByLabelText(/It was sent/));
    fireEvent.change(within(dialog).getByLabelText(/Provider message id/), {
      target: { value: 'msg-123' },
    });
    fireEvent.click(within(dialog).getByLabelText(/It was not sent/));
    expect(record.disabled).toBe(true);
    fireEvent.change(within(dialog).getByRole('textbox'), {
      target: { value: 'Provider log shows a hard bounce' },
    });
    fireEvent.click(record);
    await waitFor(() =>
      expect(resolveEmailApply).toHaveBeenCalledWith('op-1', {
        resolution: 'confirmed_not_sent',
        providerId: '',
        note: 'Provider log shows a hard bounce',
      }),
    );
    expect(await screen.findByText(/credit was refunded \(balance 5\)/)).toBeTruthy();
  });

  it('links the recipient to the account and to the Jobs credit ledger', async () => {
    renderAt('/jobs?tab=outbox', <JobsOutboxPanel reload={0} outbox={null} onChanged={vi.fn()} />);
    const account = await screen.findByRole('link', { name: 'Account' });
    expect(account.getAttribute('href')).toBe('/admin/users?open=p-1');
    fireEvent.click(screen.getByRole('button', { name: 'Jobs credits' }));
    expect(await screen.findByText('Jobs credit balance')).toBeTruthy();
  });

  it('hides the credit link from an operator without Revenue access', async () => {
    authState.profile = {
      id: 'ops-1',
      email: 'ops@linearbits.com',
      admin_role: 'admin',
      admin_modules: { config: 'manage', users: 'view' },
    };
    try {
      renderAt(
        '/jobs?tab=outbox',
        <JobsOutboxPanel reload={0} outbox={null} onChanged={vi.fn()} />,
      );
      expect(await screen.findByRole('link', { name: 'Account' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Jobs credits' })).toBeNull();
    } finally {
      authState.profile = {
        id: 'owner-1',
        email: 'admin@linearbits.com',
        is_admin: true,
        admin_role: 'owner',
      };
    }
  });

  it('distinguishes suppressed rows, blocks retry, and filters by notification state', async () => {
    vi.mocked(listOutbox).mockResolvedValue(
      page([
        outboxItem({
          id: '99',
          state: 'suppressed',
          lastError: '550 5.1.1 User Unknown',
        }),
      ]),
    );
    renderAt('/jobs?tab=outbox', <JobsOutboxPanel reload={0} outbox={null} onChanged={vi.fn()} />);
    expect(await screen.findByText('550 5.1.1 User Unknown')).toBeTruthy();
    const stateGroup = screen.getByRole('group', { name: 'State filter' });
    expect(within(stateGroup).getByRole('button', { name: 'Suppressed' })).toBeTruthy();
    expect(screen.getByText('Blocked')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();

    fireEvent.click(within(stateGroup).getByRole('button', { name: 'Suppressed' }));
    await waitFor(() =>
      expect(listOutbox).toHaveBeenLastCalledWith({
        kind: 'notification',
        state: 'suppressed',
        limit: 50,
        offset: 0,
      }),
    );
  });
});

describe('Employers', () => {
  it('approves a request after confirming and drops it from the queue', async () => {
    vi.mocked(decideEmployerVerification).mockResolvedValue({
      ok: true,
      status: 200,
      data: { status: 'manual_verified' },
    });
    const onChanged = vi.fn();
    renderAt('/jobs?tab=employers', <JobsEmployersPanel reload={0} onChanged={onChanged} />);
    fireEvent.click(await screen.findByRole('button', { name: /Approve Globex/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Verify Globex?' });
    expect(dialog.textContent).toContain('globex.com');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Verify employer' }));
    await waitFor(() => expect(decideEmployerVerification).toHaveBeenCalledWith('org-1', true));
    expect(await screen.findByText('No employer is waiting for verification.')).toBeTruthy();
    expect(onChanged).toHaveBeenCalled();
  });

  it('keeps the request when the server refuses the decision', async () => {
    vi.mocked(decideEmployerVerification).mockResolvedValue({
      ok: false,
      status: 404,
      error: 'organization not found',
    });
    renderAt('/jobs?tab=employers', <JobsEmployersPanel reload={0} onChanged={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: /Reject Globex/ }));
    const dialog = await screen.findByRole('dialog', { name: /Reject Globex/ });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reject request' }));
    expect(await within(dialog).findByText('organization not found')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Approve Globex/ })).toBeTruthy();
  });
});

describe('Extension keys', () => {
  it('tells active, revoked and expired keys apart', () => {
    const now = Date.parse('2026-11-10T00:00:00Z');
    expect(tokenStatus(token(), now)).toBe('active');
    expect(tokenStatus(token({ revokedAt: '2026-11-09T00:00:00Z' }), now)).toBe('revoked');
    expect(tokenStatus(token({ expiresAt: '2026-11-01T00:00:00Z' }), now)).toBe('expired');
  });

  it('opens a stale page link on the last page that has keys', async () => {
    vi.mocked(listExtensionTokens)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: { items: [], total: 60, limit: 50, offset: 200 },
      })
      .mockResolvedValue({
        ok: true,
        status: 200,
        data: { items: [token()], total: 60, limit: 50, offset: 50 },
      });
    renderAt('/jobs?tab=extension&page=5', <JobsExtensionPanel reload={0} onChanged={vi.fn()} />);
    expect(await screen.findByText('ljx_ab12…')).toBeTruthy();
    expect(listExtensionTokens).toHaveBeenLastCalledWith({
      profileId: '',
      active: true,
      limit: 50,
      offset: 50,
    });
  });

  it('revokes a key after confirming', async () => {
    vi.mocked(revokeExtensionToken).mockResolvedValue({ ok: true, status: 204, data: null });
    renderAt('/jobs?tab=extension', <JobsExtensionPanel reload={0} onChanged={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: /Revoke Chrome on laptop/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Revoke this extension key?' });
    expect(dialog.textContent).toContain('ada@example.com');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Revoke key' }));
    await waitFor(() => expect(revokeExtensionToken).toHaveBeenCalledWith('t-1'));
    await waitFor(() => expect(listExtensionTokens).toHaveBeenCalledTimes(2));
  });

  it('filters by a whole profile id only, and asks for revoked keys under All', async () => {
    renderAt(
      '/jobs?tab=extension&status=all',
      <JobsExtensionPanel reload={0} onChanged={vi.fn()} />,
    );
    await screen.findByText('ljx_ab12…');
    expect(listExtensionTokens).toHaveBeenLastCalledWith({
      profileId: '',
      active: false,
      limit: 50,
      offset: 0,
    });
    fireEvent.change(screen.getByRole('searchbox', { name: 'Profile id' }), {
      target: { value: '1234' },
    });
    expect(await screen.findByText('Enter a full profile id')).toBeTruthy();
    const id = '0f5c2a8e-1b2c-4d3e-8f90-a1b2c3d4e5f6';
    fireEvent.change(screen.getByRole('searchbox', { name: 'Profile id' }), {
      target: { value: id },
    });
    await waitFor(() =>
      expect(listExtensionTokens).toHaveBeenLastCalledWith({
        profileId: id,
        active: false,
        limit: 50,
        offset: 0,
      }),
    );
  });

  it('searches extension keys by email, name, or token prefix via q parameter', async () => {
    renderAt('/jobs?tab=extension', <JobsExtensionPanel reload={0} onChanged={vi.fn()} />);
    await screen.findByText('ljx_ab12…');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search keys' }), {
      target: { value: 'ada@example.com' },
    });
    await waitFor(() =>
      expect(listExtensionTokens).toHaveBeenLastCalledWith({
        profileId: '',
        q: 'ada@example.com',
        active: true,
        limit: 50,
        offset: 0,
      }),
    );
  });
});
