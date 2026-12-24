/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import type { Profile } from '@linearbits/shared/api/types';
import {
  decideEmployerVerification,
  listExtensionTokens,
  listOutbox,
  listPendingEmployers,
  resolveEmailApply,
  retryOutboxItem,
  revokeExtensionToken,
  type ExtensionToken,
  type OutboxItem,
} from './jobsAdminApi';
import { JobsEmployersPanel } from './JobsEmployersPanel';
import { JobsExtensionPanel, tokenStatus } from './JobsExtensionPanel';
import { JobsOutboxPanel } from './JobsOutboxPanel';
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
  listOutbox: vi.fn(),
  retryOutboxItem: vi.fn(),
  resolveEmailApply: vi.fn(),
  listPendingEmployers: vi.fn(),
  decideEmployerVerification: vi.fn(),
  listExtensionTokens: vi.fn(),
  revokeExtensionToken: vi.fn(),
}));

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

  it('asks before a typed resolution note is thrown away', async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    try {
      vi.mocked(listOutbox).mockResolvedValue(
        page([outboxItem({ id: 'op-1', kind: 'email_apply', state: 'needs_review' })]),
      );
      renderAt(
        '/jobs?tab=outbox&kind=email_apply',
        <JobsOutboxPanel reload={0} outbox={null} onChanged={vi.fn()} />,
      );
      fireEvent.click(await screen.findByRole('button', { name: 'Resolve' }));
      const dialog = await screen.findByRole('dialog', { name: 'Resolve email application' });
      const note = within(dialog).getByRole('textbox') as HTMLTextAreaElement;
      fireEvent.change(note, { target: { value: 'Checked the log' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      expect(confirm).toHaveBeenCalledExactlyOnceWith('This resolution has not been recorded.');
      expect(note.value).toBe('Checked the log');

      confirm.mockReturnValue(true);
      fireEvent.click(within(dialog).getByRole('button', { name: /^Close/ }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(resolveEmailApply).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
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
    const stateGroup = screen.getByRole('radiogroup', { name: 'State filter' });
    expect(within(stateGroup).getByRole('radio', { name: 'Suppressed' })).toBeTruthy();
    expect(screen.getByText('Blocked')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();

    fireEvent.click(within(stateGroup).getByRole('radio', { name: 'Suppressed' }));
    await waitFor(() =>
      expect(listOutbox).toHaveBeenLastCalledWith({
        kind: 'notification',
        state: 'suppressed',
        limit: 50,
        offset: 0,
      }),
    );
  });

  it('offers every row again when the state filter hides them all', async () => {
    vi.mocked(listOutbox).mockResolvedValue(page([]));
    renderAt(
      '/jobs?tab=outbox&state=suppressed',
      <JobsOutboxPanel reload={0} outbox={null} onChanged={vi.fn()} />,
    );
    expect(await screen.findByText(/No suppressed notification/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(await screen.findByText(/Nothing stuck/)).toBeTruthy();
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
    vi.mocked(listExtensionTokens).mockResolvedValue(page([]));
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
    expect(await screen.findByText('No key matches this search.')).toBeTruthy();
  });
});
