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
  within,
} from '@testing-library/react';
import { useState, type ReactElement, type ReactNode } from 'react';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';

const sendMail = vi.hoisted(() => vi.fn());
const getApplyInboxHealth = vi.hoisted(() => vi.fn());
vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', () => ({ sendMail, getApplyInboxHealth }));
const getMailSignature = vi.hoisted(() => vi.fn());
vi.mock('./mailActionsApi', () => ({ getMailSignature }));
const fetchApplicationsPage = vi.hoisted(() => vi.fn());
vi.mock('@jobs/shell/jobs/data/jobsApi', () => ({ fetchApplicationsPage }));

vi.mock('@linearbits/shared/ui/toast', () => ({ useToast: () => ({ push: vi.fn() }) }));
vi.mock('@jobs/shell/apply/templates/useTemplateProfile', async () => {
  const { EMPTY_PROFILE } = await import('@jobs/shell/apply/templates/writingContext');
  return { useTemplateProfile: () => EMPTY_PROFILE };
});

import { EmailComposeDialog, type EmailComposeDialogProps } from './EmailComposeDialog';
import { MailOutboxBar } from './MailOutboxBar';
import {
  outboxSnapshot,
  resetOutboxForTests,
  restoredDraftsSnapshot,
  undoMailSend,
} from './mailOutbox';

let runtime = createTestRuntime();
const wrapper = ({ children }: { children: ReactNode }) => (
  <RuntimeProvider runtime={runtime}>{children}</RuntimeProvider>
);
const render = (ui: ReactElement) => rtlRender(ui, { wrapper });

function renderDialog(props: Partial<EmailComposeDialogProps> = {}) {
  const handlers = { onClose: vi.fn(), onSent: vi.fn() };
  render(
    <EmailComposeDialog
      isOpen
      senderAddress="u_1@careers.example"
      senderName="Ahmed Amer"
      sendDelayMs={0}
      {...handlers}
      {...props}
    />,
  );
  return handlers;
}

function fill(to: string, subject: string, body?: string) {
  fireEvent.change(screen.getByLabelText('To'), { target: { value: to } });
  fireEvent.change(screen.getByLabelText('Subject'), { target: { value: subject } });
  if (body !== undefined) {
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: body } });
  }
}

describe('EmailComposeDialog', () => {
  beforeEach(() => {
    runtime = createTestRuntime();
    resetOutboxForTests(runtime);
    getMailSignature.mockResolvedValue('');
    getApplyInboxHealth.mockResolvedValue({ address: 'u_9@careers.example', name: 'Loaded Name' });
    fetchApplicationsPage.mockResolvedValue({
      applications: [
        {
          id: 'app-1',
          jobId: 'job-1',
          jobTitle: 'Backend Engineer',
          jobCompany: 'Acme',
          status: 'applied',
        },
      ],
    });
  });

  afterEach(() => {
    cleanup();
    resetOutboxForTests(runtime);
    vi.clearAllMocks();
  });

  it('says up front when this deployment cannot send, and holds Send', async () => {
    getApplyInboxHealth.mockResolvedValue({
      address: 'u_9@careers.example',
      checks: { outboundSender: false },
    });
    render(<EmailComposeDialog isOpen onClose={vi.fn()} sendDelayMs={0} />);
    expect(await screen.findByText(/Sending mail isn’t available right now/)).toBeTruthy();
    fill('dana@umbrella.test', 'Hello', 'Hi Dana.');
    const send = screen.getByRole('button', { name: /Send message/ }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.keyDown(screen.getByLabelText('Message'), { key: 'Enter', metaKey: true });
    expect(outboxSnapshot(runtime)).toEqual([]);
  });

  it('takes the host’s word that sending is off', () => {
    renderDialog({ sendingUnavailable: true });
    expect(screen.getByText(/Sending mail isn’t available right now/)).toBeTruthy();
  });

  it('shows who the mail is sent as', () => {
    renderDialog();
    expect(screen.getByText('Ahmed Amer')).toBeTruthy();
    expect(screen.getByText('<u_1@careers.example>')).toBeTruthy();
  });

  it('loads the sender identity when the host does not pass it', async () => {
    render(<EmailComposeDialog isOpen onClose={vi.fn()} sendDelayMs={0} />);
    expect(await screen.findByText('<u_9@careers.example>')).toBeTruthy();
    expect(screen.getByText('Loaded Name')).toBeTruthy();
  });

  it('holds the first send while template placeholders remain', async () => {
    sendMail.mockResolvedValue({ thread: { id: 't7' }, message: { id: 1 } });
    const handlers = renderDialog();
    fill('dana@umbrella.test', 'Hello', 'Hi [Name], free on [Available Dates & Times].');
    fireEvent.click(screen.getByRole('button', { name: /Send message/ }));
    expect(sendMail).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('Send again to send it as is');
    fireEvent.click(screen.getByRole('button', { name: /Send message/ }));
    await waitFor(() => expect(sendMail).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(handlers.onSent).toHaveBeenCalledWith({ id: 't7' }));
    expect(handlers.onClose).toHaveBeenCalled();
  });

  it('sends with ⌘/Ctrl+Enter, filed under the chosen role', async () => {
    sendMail.mockResolvedValue({ thread: { id: 't8' }, message: { id: 2 } });
    renderDialog();
    await screen.findByRole('option', { name: /Backend Engineer · Acme/ });
    fill('dana@umbrella.test', 'Hello', 'Hi Dana, Thursday works.');
    fireEvent.change(screen.getByLabelText(/Role/), { target: { value: 'app-1' } });
    fireEvent.keyDown(screen.getByLabelText('Message'), { key: 'Enter', metaKey: true });
    await waitFor(() =>
      expect(sendMail).toHaveBeenCalledWith({
        to: 'dana@umbrella.test',
        subject: 'Hello',
        body: 'Hi Dana, Thursday works.',
        applicationId: 'app-1',
      }),
    );
  });

  it('starts from a prefill and appends the saved signature below it', async () => {
    getMailSignature.mockResolvedValue('Ahmed Amer\nlinkedin.com/in/ahmed');
    renderDialog({
      initial: {
        to: 'pat@globex.test',
        subject: 'Following up',
        applicationId: 'app-1',
        jobId: 'job-1',
      },
    });
    expect((screen.getByLabelText('To') as HTMLInputElement).value).toBe('pat@globex.test');
    expect((screen.getByLabelText('Subject') as HTMLInputElement).value).toBe('Following up');
    await waitFor(() =>
      expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe(
        '\n\nAhmed Amer\nlinkedin.com/in/ahmed',
      ),
    );
    expect(await screen.findByText('About Backend Engineer at Acme')).toBeTruthy();
  });

  it('refuses an address that is not one', () => {
    renderDialog();
    fill('not-an-address', 'Hello', 'Body');
    fireEvent.click(screen.getByRole('button', { name: /Send message/ }));
    expect(screen.getByRole('alert').textContent).toContain('does not look right');
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('waits in the outbox, and Undo brings the whole draft back', async () => {
    function Host() {
      const [open, setOpen] = useState(true);
      return (
        <EmailComposeDialog
          isOpen={open}
          onClose={() => setOpen(false)}
          senderAddress="u_1@careers.example"
          sendDelayMs={60_000}
        />
      );
    }
    render(
      <>
        <Host />
        <MailOutboxBar />
      </>,
    );
    fill('dana@umbrella.test', 'Hello', 'Hi Dana.');
    fireEvent.click(screen.getByRole('button', { name: /Send message/ }));
    expect(screen.queryByLabelText('To')).toBeNull();
    const [pending] = outboxSnapshot(runtime);
    expect(pending?.label).toBe('To dana@umbrella.test');
    expect(sendMail).not.toHaveBeenCalled();
    act(() => {
      undoMailSend(pending!.id, runtime);
    });
    expect(((await screen.findByLabelText('To')) as HTMLInputElement).value).toBe(
      'dana@umbrella.test',
    );
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('Hi Dana.');
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('gives a refused send back as its draft instead of dropping it', async () => {
    sendMail.mockRejectedValue(new Error('Recipient domain is blocked'));
    renderDialog({ onClose: vi.fn() });
    render(<MailOutboxBar />);
    fill('dana@umbrella.test', 'Hello', 'A long, careful note.');
    fireEvent.click(screen.getByRole('button', { name: /Send message/ }));
    await waitFor(() => expect(outboxSnapshot(runtime)[0]?.status).toBe('failed'));
    // The host that sent it is gone: only the outbox bar is left.
    cleanup();
    render(<MailOutboxBar />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit: To dana@umbrella.test' }));
    expect(((await screen.findByLabelText('Message')) as HTMLTextAreaElement).value).toBe(
      'A long, careful note.',
    );
    expect(outboxSnapshot(runtime)).toEqual([]);
    expect(restoredDraftsSnapshot(runtime)).toHaveLength(1);
    // Closing it is a decision, so it asks first; then it is gone.
    const confirm = vi.fn(() => true);
    vi.stubGlobal('confirm', confirm);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(confirm).toHaveBeenCalledWith('This message has not been sent.');
    await waitFor(() => expect(restoredDraftsSnapshot(runtime)).toEqual([]));
    vi.unstubAllGlobals();
  });

  it('reopens an undone role draft under that role after its sheet closed', async () => {
    sendMail.mockResolvedValue({ thread: { id: 't1' } });
    const sheet = render(
      <EmailComposeDialog
        isOpen
        onClose={vi.fn()}
        senderAddress="u_1@careers.example"
        initial={{ applicationId: 'app-1', jobId: 'job-1', subject: 'About my application' }}
        sendDelayMs={60_000}
      />,
    );
    fill('dana@umbrella.test', 'About my application', 'Following up.');
    fireEvent.click(screen.getByRole('button', { name: /Send message/ }));
    // The role sheet closes before the Undo, so nothing is left to reopen it there.
    sheet.unmount();
    act(() => {
      undoMailSend(outboxSnapshot(runtime)[0]!.id, runtime);
    });

    // A plain new message elsewhere starts empty.
    renderDialog();
    expect((screen.getByLabelText('To') as HTMLInputElement).value).toBe('');
    cleanup();

    // The outbox bar, on whatever page is open, brings the draft back as written.
    render(<MailOutboxBar />);
    expect(((await screen.findByLabelText('To')) as HTMLInputElement).value).toBe(
      'dana@umbrella.test',
    );
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('Following up.');
    expect(await screen.findByText('About Backend Engineer at Acme')).toBeTruthy();
    expect(restoredDraftsSnapshot(runtime)[0]).toMatchObject({
      applicationId: 'app-1',
      jobId: 'job-1',
    });
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('closes on Escape', async () => {
    const handlers = renderDialog();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(handlers.onClose).toHaveBeenCalled());
  });

  it('asks before Cancel throws away a written message', async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    const handlers = renderDialog();
    fill('dana@umbrella.test', 'Hello', 'Hi Dana.');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(confirm).toHaveBeenCalledWith('This message has not been sent.');
    await act(async () => {});
    expect(handlers.onClose).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(handlers.onClose).toHaveBeenCalled());
    vi.unstubAllGlobals();
  });

  it('puts the cursor in the field a send was refused for', () => {
    renderDialog();
    fill('dana@umbrella.test', '', 'Hi Dana.');
    fireEvent.click(screen.getByRole('button', { name: /Send message/ }));
    expect(screen.getByRole('alert').textContent).toContain('Add a subject line');
    expect(document.activeElement).toBe(screen.getByLabelText('Subject'));
  });

  it('closes the template menu on Escape without closing the dialog', () => {
    const handlers = renderDialog();
    const trigger = screen.getByRole('button', { name: /Insert template/ });
    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(trigger, { key: 'Escape' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(handlers.onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);
  });

  it('puts a template above the signature, with the role, company and names filled in', async () => {
    getMailSignature.mockResolvedValue('Ahmed Amer\n+1 555 010 0199');
    renderDialog({ initial: { to: 'pat@globex.test', applicationId: 'app-1', jobId: 'job-1' } });
    await screen.findByText('About Backend Engineer at Acme');
    const message = screen.getByLabelText('Message') as HTMLTextAreaElement;
    await waitFor(() => expect(message.value).toContain('+1 555 010 0199'));

    fireEvent.click(screen.getByRole('button', { name: 'Insert template' }));
    const menu = await screen.findByRole('menu', { name: 'Templates' }, { timeout: 30_000 });
    fireEvent.click(within(menu).getByRole('menuitem', { name: /All templates/ }));
    const picker = await screen.findByRole('dialog', { name: 'Templates' });
    fireEvent.change(within(picker).getByRole('searchbox'), { target: { value: 'withdraw' } });
    fireEvent.click(within(picker).getByRole('button', { name: /^Withdrawing/ }));
    const add = await screen.findByRole('button', { name: 'Add to message' });
    const form = screen.getByRole('region', { name: 'Details to fill in' });
    expect((within(form).getByLabelText(/^Job title/) as HTMLInputElement).value).toBe(
      'Backend Engineer',
    );
    fireEvent.click(add);

    expect((screen.getByLabelText('Subject') as HTMLInputElement).value).toContain(
      'Backend Engineer',
    );
    expect(message.value).toContain('the Backend Engineer process because [[Reason]]');
    expect(screen.getByText(/Fill in \[\[Reason\]\] before sending/)).toBeTruthy();
    expect(message.value.match(/Ahmed Amer/g)).toHaveLength(1);
    expect(message.value).toMatch(/Ahmed Amer\n\+1 555 010 0199$/);
  }, 40_000);

  it('does not take a double-click or a held key as a yes to the warning', () => {
    renderDialog();
    fill('dana@umbrella.test', 'Hello', 'Hi [[first name]].');
    const send = screen.getByRole('button', { name: /Send message/ });
    fireEvent.click(send, { detail: 1 });
    fireEvent.click(send, { detail: 2 });
    const held = { key: 'Enter', repeat: true };
    fireEvent.keyDown(screen.getByLabelText('Message'), { ...held, metaKey: true });
    // The browser submits the form unless this is prevented.
    expect(fireEvent.keyDown(screen.getByLabelText('Subject'), held)).toBe(false);
    expect(outboxSnapshot(runtime)).toEqual([]);
    expect(screen.getByRole('alert').textContent).toContain('[[first name]]');
  });

  it('holds the first send for a gap in the subject too', () => {
    renderDialog();
    fill('dana@umbrella.test', 'About [[role]]', 'Hi Dana.');
    fireEvent.click(screen.getByRole('button', { name: /Send message/ }));
    expect(screen.getByRole('alert').textContent).toContain('[[role]]');
    expect(outboxSnapshot(runtime)).toEqual([]);
  });
});
