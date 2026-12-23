/** @vitest-environment happy-dom */
import { act, cleanup, render, renderHook, screen, fireEvent } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';
import type { Application, JobDetail } from '@jobs/shell/jobs/data/jobsApi';

const applyByEmail = vi.fn();
vi.mock('./emailApply', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./emailApply')>()),
  applyByEmail: (...args: unknown[]) => applyByEmail(...args),
}));
vi.mock('@/lib/analytics/track', () => ({ track: vi.fn() }));
const notifyCreditsChanged = vi.fn();
vi.mock('@jobs/shell/hub/shared/creditsSignal', () => ({
  notifyCreditsChanged: () => notifyCreditsChanged(),
}));

import { setUndoSeconds, outboxSnapshot } from '@jobs/shell/pipeline/inbox/mailOutbox';
import { useEmailApply } from './useEmailApply';
import { EmailApplyConfirmDialog } from './EmailApplyConfirmDialog';
import type { JobDrawerNotice } from './jobDetailHelpers';

const job = {
  id: 'job-1',
  title: 'Platform Engineer',
  companyName: 'Acme',
  status: 'active',
  applyEmail: 'jobs@acme.test',
  applyUrl: '',
} as unknown as JobDetail;

const application = {
  id: '00000000-0000-4000-8000-000000000001',
  jobId: 'job-1',
  status: 'saved',
  jobTitle: 'Platform Engineer',
  jobCompany: 'Acme',
  kitReady: true,
} as unknown as Application;

let runtime = createTestRuntime();
const wrapper = ({ children }: { children: ReactNode }) => (
  <RuntimeProvider runtime={runtime}>{children}</RuntimeProvider>
);

function setup() {
  const notices: (JobDrawerNotice | null)[] = [];
  const onApplicationUpdated = vi.fn();
  const applyInFlight = { current: false };
  const hook = renderHook(
    () =>
      useEmailApply({
        jobId: 'job-1',
        job,
        application,
        canWrite: true,
        guestSave: false,
        applying: false,
        applyInFlight,
        setApplying: vi.fn(),
        setNotice: (notice) => notices.push(notice),
        leftRole: () => false,
        creditsLeft: (n) => ` — ${n} application credits left`,
        onApplicationUpdated,
      }),
    { wrapper },
  );
  return { hook, notices, onApplicationUpdated, applyInFlight };
}

async function send(hook: ReturnType<typeof setup>['hook']) {
  act(() => hook.result.current.request());
  expect(hook.result.current.confirming).toBe(true);
  await act(async () => {
    hook.result.current.confirm();
    await vi.waitFor(() => expect(outboxSnapshot(runtime)).toHaveLength(0));
  });
}

beforeEach(() => {
  runtime = createTestRuntime();
  applyByEmail.mockReset();
  notifyCreditsChanged.mockReset();
  setUndoSeconds(0);
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('useEmailApply', () => {
  it('sends only after the confirm step and passes the sent application on (200)', async () => {
    const { hook, notices, onApplicationUpdated, applyInFlight } = setup();
    const sent = { ...application, status: 'applied' };
    applyByEmail.mockResolvedValue({ status: 'sent', application: sent, creditsBalance: 4 });
    act(() => hook.result.current.request());
    expect(applyByEmail).not.toHaveBeenCalled();
    await send(hook);
    expect(applyByEmail).toHaveBeenCalledOnce();
    expect(onApplicationUpdated).toHaveBeenCalledWith(sent);
    expect(notices.at(-1)).toEqual({
      kind: 'ok',
      text: 'Application emailed — 4 application credits left. Replies show up in Pipeline → Inbox.',
    });
    expect(applyInFlight.current).toBe(false);
  });

  it('explains a pending send (202) without passing on an application', async () => {
    const { hook, notices, onApplicationUpdated } = setup();
    applyByEmail.mockResolvedValue({ status: 'pending', message: '', creditsBalance: 3 });
    await send(hook);
    expect(onApplicationUpdated).not.toHaveBeenCalled();
    expect(notifyCreditsChanged).toHaveBeenCalled();
    expect(notices.at(-1)).toMatchObject({ kind: 'ok', text: expect.stringMatching(/on its way/) });
  });

  it('says a send needing review (409) was not repeated', async () => {
    const { hook, notices, onApplicationUpdated } = setup();
    applyByEmail.mockResolvedValue({ status: 'needs_review', message: '', creditsBalance: 3 });
    await send(hook);
    expect(onApplicationUpdated).not.toHaveBeenCalled();
    expect(notices.at(-1)).toMatchObject({
      kind: 'err',
      text: expect.stringMatching(/not sent again/),
    });
  });

  it('says when a paced send (429) can go', async () => {
    const { hook, notices, onApplicationUpdated } = setup();
    applyByEmail.mockResolvedValue({ status: 'held', message: '', until: null });
    await send(hook);
    expect(onApplicationUpdated).not.toHaveBeenCalled();
    expect(notifyCreditsChanged).not.toHaveBeenCalled();
    expect(notices.at(-1)).toMatchObject({
      kind: 'err',
      text: expect.stringMatching(/^Not sent yet: .*Try again later\.$/),
    });
  });

  it('waits in the undo window, and Undo sends nothing', async () => {
    vi.useFakeTimers();
    try {
      setUndoSeconds(5);
      const { hook, notices } = setup();
      act(() => hook.result.current.request());
      act(() => hook.result.current.confirm());
      const sending = notices.at(-1);
      expect(sending).toMatchObject({ actionButtonLabel: 'Undo' });
      act(() => sending?.onAction?.());
      await act(async () => vi.advanceTimersByTimeAsync(10_000));
      expect(applyByEmail).not.toHaveBeenCalled();
      expect(notices.at(-1)).toEqual({ kind: 'ok', text: 'Application email not sent.' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('takes Undo away once the email starts sending', async () => {
    vi.useFakeTimers();
    try {
      setUndoSeconds(5);
      let finish!: (outcome: unknown) => void;
      applyByEmail.mockReturnValue(new Promise((resolve) => (finish = resolve)));
      const { hook, notices } = setup();
      act(() => hook.result.current.request());
      act(() => hook.result.current.confirm());
      expect(notices.at(-1)).toMatchObject({ actionButtonLabel: 'Undo' });

      await act(async () => vi.advanceTimersByTimeAsync(5_000));
      expect(applyByEmail).toHaveBeenCalledOnce();
      expect(notices.at(-1)).toEqual({ kind: 'ok', text: 'Sending your application to Acme…' });

      await act(async () => {
        finish({ status: 'pending' });
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(notices.at(-1)?.text).toMatch(/on its way/);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows a refusal from the server', async () => {
    const { hook, notices } = setup();
    applyByEmail.mockRejectedValue(
      Object.assign(new Error('not enough apply credits'), { status: 402 }),
    );
    act(() => hook.result.current.request());
    await act(async () => {
      hook.result.current.confirm();
      await vi.waitFor(() => expect(outboxSnapshot(runtime)[0]?.status).toBe('failed'));
    });
    expect(notices.at(-1)).toEqual({ kind: 'err', text: 'Not enough apply credits' });
  });
});

describe('EmailApplyConfirmDialog', () => {
  it('shows the recipient, subject, body and attachment, and sends only on Send', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <EmailApplyConfirmDialog
        preview={{
          to: 'jobs@acme.test',
          replyTo: 'sam@apply.example.test',
          subject: 'Application: Platform Engineer — Sam Lee',
          body: 'Hello,\n\nPlease find my application',
          attachment: 'Your résumé (Word document)',
          coverLetterTitle: null,
        }}
        company="Acme"
        creditNote="Uses 1 application credit."
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    const dialog = screen.getByRole('dialog', { name: 'Send your application by email?' });
    expect(dialog.textContent).toContain('jobs@acme.test');
    expect(dialog.textContent).toContain('sam@apply.example.test');
    expect(dialog.textContent).toContain('Application: Platform Engineer — Sam Lee');
    expect(dialog.textContent).toContain('Your résumé (Word document)');
    expect(screen.getByRole('region', { name: 'Email body' }).textContent).toContain(
      'Please find my application',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Send application' }));
    expect(onConfirm).toHaveBeenCalledOnce();
  });
});
