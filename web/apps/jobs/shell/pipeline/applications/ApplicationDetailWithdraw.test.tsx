/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';

const hoisted = vi.hoisted(() => ({
  push: vi.fn(),
  withdrawApplicationByEmail: vi.fn(),
  previewWithdrawalEmail: vi.fn(),
  auth: {
    loading: false,
    impersonating: false,
    userId: 'u1',
    identityEpoch: 1,
    profile: { id: 'u1' },
  },
}));

vi.mock('@/platform/session/authContext', () => ({
  useAuth: () => hoisted.auth,
  useAuthOptional: () => hoisted.auth,
}));
vi.mock('@/hooks/useEntitlements', () => ({ useEntitlements: () => ({ can: () => true }) }));
vi.mock('@linearbits/shared/ui/toast', () => ({ useToast: () => ({ push: hoisted.push }) }));
vi.mock('@jobs/platform/api/platformClient', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  platformFetchResult: vi.fn().mockResolvedValue({ ok: false, status: 0, error: 'offline' }),
  platformFetch: vi.fn().mockResolvedValue(null),
  apiRequestOrThrow: vi.fn().mockRejectedValue(new Error('offline')),
  apiRequest: vi.fn().mockResolvedValue({ ok: false, status: 0, error: 'offline' }),
}));
vi.mock('../useSchedulingAvailable', () => ({ useSchedulingAvailable: () => false }));
vi.mock('./CredentialPicker', () => ({
  CredentialPicker: () => null,
  credentialNoteLine: () => '',
}));
vi.mock('./withdrawByEmailApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./withdrawByEmailApi')>()),
  withdrawApplicationByEmail: hoisted.withdrawApplicationByEmail,
  previewWithdrawalEmail: hoisted.previewWithdrawalEmail,
}));

import { outboxSnapshot, resetOutboxForTests, sendMailNow } from '../inbox/mailOutbox';
import { ApplicationDetail } from './ApplicationDetail';

function makeApp(status: Application['status']): Application {
  return {
    id: 'app-1',
    jobId: 'job-1',
    status,
    notes: '',
    resumeId: null,
    resumeVariantId: null,
    jobTitle: 'Staff Engineer',
    jobCompany: 'Acme',
    job: null,
    appliedAt: '2026-12-01T00:00:00Z',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  } as Application;
}

let runtime = createTestRuntime();

function renderDetail(status: Application['status'], onReviewed = vi.fn()) {
  render(
    <RuntimeProvider runtime={runtime}>
      <MemoryRouter>
        <ApplicationDetail
          app={makeApp(status)}
          signedIn
          canWrite
          embedded
          onClose={vi.fn()}
          onMove={vi.fn()}
          onReviewed={onReviewed}
          onSaveNotes={vi.fn().mockResolvedValue({ ok: true })}
          onRemove={vi.fn().mockResolvedValue({ ok: true })}
        />
      </MemoryRouter>
    </RuntimeProvider>,
  );
  return onReviewed;
}

async function openMore() {
  fireEvent.click(screen.getAllByRole('button', { name: 'More actions' })[0]!);
}

describe('ApplicationDetail › Withdraw by email', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    runtime = createTestRuntime();
    resetOutboxForTests(runtime);
  });
  afterEach(() => {
    cleanup();
    resetOutboxForTests(runtime);
  });

  it('withdraws an applied role from the More menu and refreshes the board', async () => {
    hoisted.withdrawApplicationByEmail.mockResolvedValue({
      ok: true,
      application: { ...makeApp('withdrawn') },
      to: 'recruiter@acme.test',
    });
    hoisted.previewWithdrawalEmail.mockResolvedValue({
      ok: true,
      preview: {
        from: 'alex@apply.linearbits.com',
        to: 'recruiter@acme.test',
        subject: 'Withdrawing my application',
        body: 'Hello, I am withdrawing.',
        threadId: '',
      },
    });
    const onReviewed = renderDetail('applied');

    await openMore();
    fireEvent.click(await screen.findByRole('button', { name: /Withdraw by email/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Withdraw by email' });
    await within(dialog).findByText('recruiter@acme.test');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send withdrawal' }));
    expect(hoisted.withdrawApplicationByEmail).not.toHaveBeenCalled();
    await act(async () => sendMailNow(outboxSnapshot(runtime)[0]!.id, runtime));

    await waitFor(() => expect(onReviewed).toHaveBeenCalled());
    expect(hoisted.withdrawApplicationByEmail).toHaveBeenCalledWith('app-1', '');
    expect(hoisted.push).toHaveBeenCalledWith(
      'Withdrawal sent to recruiter@acme.test. Marked withdrawn.',
      'good',
    );
  });

  it('does not offer it before the employer has the application', async () => {
    renderDetail('saved');
    await openMore();
    await screen.findByRole('button', { name: /Copy application link/ });
    expect(screen.queryByRole('button', { name: /Withdraw by email/ })).toBeNull();
  });
});

describe('ApplicationDetail › posting state', () => {
  afterEach(() => cleanup());

  it('keeps the signed-in detail panels distinct when opening the menu', async () => {
    const errors = vi.spyOn(console, 'error');
    try {
      renderDetail('applied');
      await openMore();
      await screen.findByRole('button', { name: /Copy application link/ });
      const collisions = errors.mock.calls.filter(([message]) =>
        String(message).includes('same key'),
      );
      expect(collisions).toHaveLength(0);
    } finally {
      errors.mockRestore();
    }
  });

  it('labels a role whose posting its source can no longer confirm', async () => {
    render(
      <RuntimeProvider runtime={runtime}>
        <MemoryRouter>
          <ApplicationDetail
            app={{
              ...makeApp('applied'),
              job: {
                title: 'Staff Engineer',
                companyName: 'Acme',
                status: 'unverified',
              } as Application['job'],
            }}
            signedIn
            canWrite
            embedded
            onClose={vi.fn()}
            onMove={vi.fn()}
            onSaveNotes={vi.fn().mockResolvedValue({ ok: true })}
            onRemove={vi.fn().mockResolvedValue({ ok: true })}
          />
        </MemoryRouter>
      </RuntimeProvider>,
    );
    const tag = await screen.findByText('Unverified posting');
    expect(tag.getAttribute('title')).toMatch(/can’t be applied to/);
    expect(screen.queryByText('Posting closed')).toBeNull();
  });
});
