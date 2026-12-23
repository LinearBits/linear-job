/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render as rtlRender,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import {
  outboxSnapshot,
  resetOutboxForTests,
  sendMailNow,
  setUndoSeconds,
  undoMailSend,
} from '../inbox/mailOutbox';

const push = vi.hoisted(() => vi.fn());
const api = vi.hoisted(() => ({
  withdrawApplicationByEmail: vi.fn(),
  previewWithdrawalEmail: vi.fn(),
}));

vi.mock('@linearbits/shared/ui/toast', () => ({ useToast: () => ({ push }) }));
vi.mock('./withdrawByEmailApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./withdrawByEmailApi')>()),
  ...api,
}));

import { useWithdrawByEmail } from './WithdrawByEmail';
import { NO_EMPLOYER_ADDRESS } from './withdrawByEmailApi';

const PREVIEW = {
  from: 'Alex Kim <alex@apply.linearbits.com>',
  to: 'recruiter@acme.test',
  subject: 'Withdrawing my application: Staff Backend Engineer',
  body: 'Hello,\n\nI am withdrawing my application.\n\nAlex',
  threadId: '',
};

function makeApp(over: Partial<Application> = {}): Application {
  return {
    id: 'app-1',
    jobId: 'job-1',
    status: 'applied',
    notes: '',
    job: { title: 'Staff Backend Engineer', companyName: 'Acme' },
    ...over,
  } as Application;
}

function Harness({
  app,
  enabled = true,
  onWithdrawn,
}: {
  app: Application;
  enabled?: boolean;
  onWithdrawn?: () => void;
}) {
  const withdrawal = useWithdrawByEmail(app, enabled, onWithdrawn);
  return (
    <>
      <div data-testid="menu">{withdrawal.menuItem(() => undefined)}</div>
      {withdrawal.dialog}
    </>
  );
}

async function openDialog() {
  fireEvent.click(screen.getByRole('button', { name: /Withdraw by email/ }));
  return screen.findByRole('dialog');
}

let runtime = createTestRuntime();
const wrapper = ({ children }: { children: ReactNode }) => (
  <RuntimeProvider runtime={runtime}>{children}</RuntimeProvider>
);
const render = (ui: ReactElement) => rtlRender(ui, { wrapper });

function queued() {
  const items = outboxSnapshot(runtime);
  expect(items).toHaveLength(1);
  return items[0]!;
}

describe('Withdraw by email', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    runtime = createTestRuntime();
    resetOutboxForTests(runtime);
    setUndoSeconds(5);
    api.previewWithdrawalEmail.mockResolvedValue({ ok: true, preview: PREVIEW });
    api.withdrawApplicationByEmail.mockResolvedValue({
      ok: true,
      application: { id: 'app-1', status: 'withdrawn' },
      to: 'recruiter@acme.test',
    });
  });
  afterEach(() => {
    cleanup();
    resetOutboxForTests(runtime);
    window.localStorage.clear();
  });

  it('is offered only once the employer has the application, and only to a writer', () => {
    const { rerender } = render(<Harness app={makeApp({ status: 'saved' })} />);
    expect(screen.queryByRole('button', { name: /Withdraw by email/ })).toBeNull();
    rerender(<Harness app={makeApp({ status: 'withdrawn' })} />);
    expect(screen.queryByRole('button', { name: /Withdraw by email/ })).toBeNull();
    rerender(<Harness app={makeApp()} enabled={false} />);
    expect(screen.queryByRole('button', { name: /Withdraw by email/ })).toBeNull();
    rerender(<Harness app={makeApp({ status: 'interviewing' })} />);
    expect(screen.getByRole('button', { name: /Withdraw by email/ })).toBeTruthy();
  });

  it('shows the email the server would send before anything goes out', async () => {
    render(<Harness app={makeApp()} />);
    const dialog = await openDialog();

    expect(await screen.findByText('recruiter@acme.test')).toBeTruthy();
    expect(dialog.textContent).toContain(PREVIEW.from);
    expect(dialog.textContent).toContain(PREVIEW.subject);
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe(PREVIEW.body);
    expect(dialog.textContent).toMatch(/undo for a few seconds/);
    expect(api.previewWithdrawalEmail).toHaveBeenCalledWith('app-1');
    expect(api.withdrawApplicationByEmail).not.toHaveBeenCalled();
  });

  it('sends the standard letter after the undo window and reports where it went', async () => {
    const onWithdrawn = vi.fn();
    render(<Harness app={makeApp()} onWithdrawn={onWithdrawn} />);
    await openDialog();
    await screen.findByText('recruiter@acme.test');
    fireEvent.click(screen.getByRole('button', { name: 'Send withdrawal' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    const item = queued();
    expect(item).toMatchObject({ label: 'Withdrawal to Acme', status: 'pending', delayMs: 5000 });
    expect(api.withdrawApplicationByEmail).not.toHaveBeenCalled();

    await act(async () => sendMailNow(item.id, runtime));
    await waitFor(() => expect(onWithdrawn).toHaveBeenCalled());
    expect(api.withdrawApplicationByEmail).toHaveBeenCalledWith('app-1', '');
    expect(push).toHaveBeenCalledWith(
      'Withdrawal sent to recruiter@acme.test. Marked withdrawn.',
      'good',
    );
  });

  it('keeps an undo window for a withdrawal even when mail is set to send at once', async () => {
    setUndoSeconds(0);
    render(<Harness app={makeApp()} />);
    await openDialog();
    await screen.findByText('recruiter@acme.test');
    fireEvent.click(screen.getByRole('button', { name: 'Send withdrawal' }));

    expect(queued()).toMatchObject({ status: 'pending', delayMs: 5000 });
    expect(api.withdrawApplicationByEmail).not.toHaveBeenCalled();

    setUndoSeconds(20);
    resetOutboxForTests(runtime);
    render(<Harness app={makeApp()} />);
    fireEvent.click(screen.getAllByRole('button', { name: /Withdraw by email/ }).at(-1)!);
    await screen.findByText('recruiter@acme.test');
    fireEvent.click(screen.getByRole('button', { name: 'Send withdrawal' }));
    expect(queued().delayMs).toBe(20000);
  });

  it('checks a rewritten letter with the server, then sends it as written', async () => {
    const onWithdrawn = vi.fn();
    render(<Harness app={makeApp()} onWithdrawn={onWithdrawn} />);
    await openDialog();
    await screen.findByText('recruiter@acme.test');
    fireEvent.change(screen.getByLabelText('Message'), {
      target: { value: 'I accepted another offer. Thank you!' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send withdrawal' }));

    await waitFor(() => expect(outboxSnapshot(runtime)).toHaveLength(1));
    expect(api.previewWithdrawalEmail).toHaveBeenLastCalledWith(
      'app-1',
      'I accepted another offer. Thank you!',
    );
    await act(async () => sendMailNow(queued().id, runtime));
    await waitFor(() => expect(onWithdrawn).toHaveBeenCalled());
    expect(api.withdrawApplicationByEmail).toHaveBeenCalledWith(
      'app-1',
      'I accepted another offer. Thank you!',
    );
  });

  it('keeps a rewritten letter the server refuses in the dialog, unsent', async () => {
    render(<Harness app={makeApp()} />);
    await openDialog();
    await screen.findByText('recruiter@acme.test');
    api.previewWithdrawalEmail.mockResolvedValueOnce({
      ok: false,
      status: 400,
      error: 'Replace the placeholders before sending.',
    });
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Hi [Name],' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send withdrawal' }));

    expect(await screen.findByText('Replace the placeholders before sending.')).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(outboxSnapshot(runtime)).toHaveLength(0);
  });

  it('takes the withdrawal back with Undo: nothing is sent and the role stays as it was', async () => {
    const onWithdrawn = vi.fn();
    render(<Harness app={makeApp()} onWithdrawn={onWithdrawn} />);
    await openDialog();
    await screen.findByText('recruiter@acme.test');
    fireEvent.click(screen.getByRole('button', { name: 'Send withdrawal' }));

    act(() => {
      expect(undoMailSend(queued().id, runtime)).toBe(true);
    });
    expect(outboxSnapshot(runtime)).toHaveLength(0);
    expect(api.withdrawApplicationByEmail).not.toHaveBeenCalled();
    expect(onWithdrawn).not.toHaveBeenCalled();
    expect(push).toHaveBeenCalledWith('Withdrawal not sent.', 'info');
  });

  it('shows a send the server refuses on the outbox bar with its reason', async () => {
    api.withdrawApplicationByEmail.mockResolvedValue({
      ok: false,
      status: 409,
      code: 'already_withdrawn',
      error: 'This application is already withdrawn.',
    });
    const onWithdrawn = vi.fn();
    render(<Harness app={makeApp()} onWithdrawn={onWithdrawn} />);
    await openDialog();
    await screen.findByText('recruiter@acme.test');
    fireEvent.click(screen.getByRole('button', { name: 'Send withdrawal' }));

    await act(async () => sendMailNow(queued().id, runtime));
    await waitFor(() => expect(queued().status).toBe('failed'));
    expect(queued().error).toBe('This application is already withdrawn.');
    expect(onWithdrawn).not.toHaveBeenCalled();
  });

  it('explains a missing employer address and offers no send', async () => {
    api.previewWithdrawalEmail.mockResolvedValue({
      ok: false,
      status: 409,
      code: 'no_employer_address',
      error: NO_EMPLOYER_ADDRESS,
    });
    render(<Harness app={makeApp()} />);
    await openDialog();

    expect(await screen.findByText(NO_EMPLOYER_ADDRESS)).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Send withdrawal' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.queryByLabelText('Message')).toBeNull();
  });

  it('cancels without sending anything', async () => {
    render(<Harness app={makeApp()} />);
    await openDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(outboxSnapshot(runtime)).toHaveLength(0);
    expect(api.withdrawApplicationByEmail).not.toHaveBeenCalled();
  });
});
