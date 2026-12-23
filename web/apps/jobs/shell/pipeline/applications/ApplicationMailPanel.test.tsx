/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import type { EmailThread } from '@jobs/shell/hub/auto-apply/autoApplyApi';

const api = vi.hoisted(() => ({ listMailThreads: vi.fn() }));
const surface = vi.hoisted(() => ({ hidden: false }));

vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', () => api);
vi.mock('@jobs/hooks/useJobsPrivateSurface', () => ({
  useJobsPrivateSurface: () => ({ hidden: surface.hidden }),
}));
vi.mock('../inbox/EmailComposeDialog', () => ({
  EmailComposeDialog: (props: {
    isOpen: boolean;
    initial?: unknown;
    onSent?: () => void;
    onClose: () => void;
  }) =>
    props.isOpen ? (
      <div role="dialog" aria-label="New email">
        <pre data-testid="compose-initial">{JSON.stringify(props.initial)}</pre>
        <button tabIndex={0} type="button" onClick={() => props.onSent?.()}>
          Simulate sent
        </button>
        <button tabIndex={0} type="button" onClick={props.onClose}>
          Close compose
        </button>
      </div>
    ) : null,
}));

import { ApplicationMailPanel } from './ApplicationMailPanel';

const DAY = 86_400_000;

const role: Application = {
  id: 'app-1',
  jobId: 'job-1',
  status: 'applied',
  notes: '',
  resumeId: null,
  resumeVariantId: null,
  jobTitle: 'Backend Engineer',
  jobCompany: 'Acme',
  job: null,
  appliedAt: '2026-11-01T00:00:00Z',
  createdAt: '2026-11-01T00:00:00Z',
  updatedAt: '2026-11-01T00:00:00Z',
};

function thread(patch: Partial<EmailThread>): EmailThread {
  return {
    id: 't1',
    subject: 'Interview availability',
    counterpart: 'dana@acme.test',
    counterpartName: 'Dana Recruiter',
    lastMessageAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
    createdAt: '2026-11-01T00:00:00Z',
    unreadCount: 0,
    ...patch,
  };
}

function renderPanel(props: Partial<{ signedIn: boolean; canWrite: boolean }> = {}) {
  return render(
    <MemoryRouter>
      <ApplicationMailPanel app={role} signedIn canWrite {...props} />
    </MemoryRouter>,
  );
}

describe('ApplicationMailPanel', () => {
  beforeEach(() => {
    surface.hidden = false;
    api.listMailThreads.mockReset().mockResolvedValue({ threads: [], total: 0, unread: 0 });
  });
  afterEach(() => cleanup());

  it("lists the role's threads, each opening in the inbox", async () => {
    api.listMailThreads.mockResolvedValue({
      threads: [
        thread({ id: 't1', unreadCount: 2, label: 'interview', labelSource: 'auto' }),
        thread({
          id: 't2',
          subject: 'Following up',
          counterpartName: 'Sam Hiring',
          counterpart: 'sam@acme.test',
          lastDirection: 'outbound',
          lastMessageAt: new Date(Date.now() - 6 * DAY).toISOString(),
        }),
      ],
      total: 12,
      unread: 1,
    });
    renderPanel();

    const list = await screen.findByRole('list', { name: 'Mail about Backend Engineer' });
    expect(api.listMailThreads).toHaveBeenCalledWith({
      folder: 'all',
      application: 'app-1',
      limit: 10,
    });
    const [first, second] = within(list).getAllByRole('link');
    expect(first!.getAttribute('href')).toBe('/jobs/pipeline/inbox?thread=t1');
    expect(first!.textContent).toContain('Unread.');
    expect(within(first!).getByText('Interview invite')).toBeTruthy();
    expect(second!.getAttribute('href')).toBe('/jobs/pipeline/inbox?thread=t2');
    expect(within(second!).getByText('Waiting 6d')).toBeTruthy();
    expect(second!.textContent).not.toContain('Unread.');
    expect(screen.getByText('1 unread')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'All 12' }).getAttribute('href')).toBe(
      '/jobs/pipeline/inbox?app=app-1',
    );
  });

  it('offers to write when there is no mail yet, filed under this role', async () => {
    renderPanel();

    expect(await screen.findByText('No mail about this role yet.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /All/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Email' }));

    const initial = JSON.parse((await screen.findByTestId('compose-initial')).textContent ?? '');
    expect(initial).toEqual({
      applicationId: 'app-1',
      jobId: 'job-1',
      subject: 'Backend Engineer application — Acme',
    });

    fireEvent.click(screen.getByRole('button', { name: 'Simulate sent' }));
    await waitFor(() => expect(api.listMailThreads).toHaveBeenCalledTimes(2));
  });

  it('shows a failed read inline and retries', async () => {
    api.listMailThreads.mockRejectedValueOnce(new Error('offline'));
    renderPanel();

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Mail could not be loaded. offline');
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('No mail about this role yet.')).toBeTruthy();
    expect(api.listMailThreads).toHaveBeenCalledTimes(2);
  });

  it('shows a loading state until the threads arrive', () => {
    api.listMailThreads.mockReturnValue(new Promise(() => {}));
    renderPanel();
    expect(screen.getByRole('status', { name: 'Loading messages' })).toBeTruthy();
  });

  it('hides compose for a read-only viewer', async () => {
    renderPanel({ canWrite: false });
    expect(await screen.findByText('No mail about this role yet.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Email' })).toBeNull();
  });

  it('renders nothing signed out or while the mail is private', () => {
    const { container, unmount } = renderPanel({ signedIn: false });
    expect(container.innerHTML).toBe('');
    unmount();

    surface.hidden = true;
    const hidden = renderPanel();
    expect(hidden.container.innerHTML).toBe('');
    expect(api.listMailThreads).not.toHaveBeenCalled();
  });
});
