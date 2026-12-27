/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { EmailMessage, EmailThread } from '@jobs/lib/types/jobTypes';

const api = vi.hoisted(() => ({
  archiveMailThread: vi.fn(),
  deleteMailThread: vi.fn(),
  restoreMailThread: vi.fn(),
  linkMailThread: vi.fn(),
  labelMailThread: vi.fn(),
  forwardMailMessage: vi.fn(),
  getMailForwarding: vi.fn(),
  saveMailForwarding: vi.fn(),
}));
const push = vi.hoisted(() => vi.fn());

vi.mock('./mailActionsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./mailActionsApi')>()),
  ...api,
}));
vi.mock('@linearbits/shared/ui/toast', () => ({ useToast: () => ({ push }) }));
vi.mock('@jobs/shell/jobs/data/jobsApi', () => ({
  fetchApplicationsPage: vi.fn().mockResolvedValue({
    applications: [{ id: 'a1', jobTitle: 'Backend Engineer', jobCompany: 'Acme' }],
  }),
}));

import { MailThreadActions } from './MailThreadActions';
import { MailForwardingMenu } from './MailForwardingMenu';

const thread: EmailThread = {
  id: 't1',
  subject: 'Interview at Acme',
  counterpart: 'hr@acme.test',
  lastMessageAt: '2026-11-15T00:00:00Z',
  createdAt: '2026-11-15T00:00:00Z',
  unreadCount: 0,
};
const messages = [
  {
    id: 41,
    threadId: 't1',
    direction: 'inbound',
    fromAddress: 'hr@acme.test',
    subject: 'Interview',
  },
] as unknown as EmailMessage[];

function renderActions(over: Partial<EmailThread> = {}, canForward = true) {
  const props = { onRemoved: vi.fn(), onRestored: vi.fn(), onLinked: vi.fn(), onTagged: vi.fn() };
  render(
    <MailThreadActions
      thread={{ ...thread, ...over }}
      messages={messages}
      canForward={canForward}
      {...props}
    />,
  );
  return props;
}

describe('MailThreadActions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const fn of Object.values(api)) fn.mockResolvedValue(undefined);
  });
  afterEach(() => cleanup());

  it('tags the thread, and Undo puts the automatic category back', async () => {
    api.labelMailThread
      .mockResolvedValueOnce({ label: 'offer', labelSource: 'user' })
      .mockResolvedValueOnce({ label: 'interview', labelSource: 'auto' });
    const props = renderActions({ label: 'interview', labelSource: 'auto' });
    fireEvent.click(screen.getByRole('button', { name: 'Tag' }));
    expect(screen.getByText('Tagged automatically')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Interview invite', pressed: true })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Offer' }));
    await waitFor(() => expect(api.labelMailThread).toHaveBeenCalledWith('t1', 'offer'));
    expect(props.onTagged).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 't1', label: 'offer', labelSource: 'user' }),
    );
    const [message, , action] = push.mock.calls[0]!;
    expect(message).toBe('Tagged Offer.');
    action.onClick();
    await waitFor(() => expect(api.labelMailThread).toHaveBeenLastCalledWith('t1', ''));
    await waitFor(() =>
      expect(props.onTagged).toHaveBeenLastCalledWith(
        expect.objectContaining({ label: 'interview', labelSource: 'auto' }),
      ),
    );
  });

  it('clears a tag back to the automatic category', async () => {
    api.labelMailThread.mockResolvedValueOnce({ label: '', labelSource: '' });
    const props = renderActions({ label: 'recruiter', labelSource: 'user' });
    fireEvent.click(screen.getByRole('button', { name: 'Tag' }));
    expect(screen.getByText('Tagged by you')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Use the automatic category' }));
    await waitFor(() => expect(api.labelMailThread).toHaveBeenCalledWith('t1', ''));
    expect(props.onTagged).toHaveBeenCalledWith(expect.objectContaining({ label: '' }));
    expect(push.mock.calls[0]![0]).toBe('Tag cleared.');
  });

  it('archives with an Undo that moves it back', async () => {
    const props = renderActions();
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(api.archiveMailThread).toHaveBeenCalledWith('t1', true));
    expect(props.onRemoved).toHaveBeenCalled();
    const [message, , action] = push.mock.calls[0]!;
    expect(message).toBe('Archived.');
    action.onClick();
    await waitFor(() => expect(api.archiveMailThread).toHaveBeenLastCalledWith('t1', false));
    expect(props.onRestored).toHaveBeenCalled();
  });

  it('moves an archived thread back to the inbox', async () => {
    renderActions({ archived: true });
    fireEvent.click(screen.getByRole('button', { name: 'Move to inbox' }));
    await waitFor(() => expect(api.archiveMailThread).toHaveBeenCalledWith('t1', false));
  });

  it('deletes with an Undo that restores', async () => {
    const props = renderActions();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(api.deleteMailThread).toHaveBeenCalledWith('t1'));
    expect(props.onRemoved).toHaveBeenCalled();
    push.mock.calls[0]![2].onClick();
    await waitFor(() => expect(api.restoreMailThread).toHaveBeenCalledWith('t1'));
  });

  it('closes a panel on a tap outside it (pointer events, so touch counts)', () => {
    renderActions();
    fireEvent.click(screen.getByRole('button', { name: 'Tag' }));
    expect(screen.getByRole('dialog', { name: 'Tag this conversation' })).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('dialog', { name: 'Tag this conversation' })).toBeNull();
  });

  it('keeps focus on the safe choice while Delete forever asks', () => {
    renderActions({ deleted: true });
    const ask = screen.getByRole('button', { name: 'Delete forever' });
    fireEvent.click(ask);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Keep' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete forever' }));
  });

  it('wraps the Delete forever question, so Keep never slides under the Newer arrow', () => {
    renderActions({ deleted: true });
    fireEvent.click(screen.getByRole('button', { name: 'Delete forever' }));
    expect(screen.getByRole('group', { name: 'Thread actions' }).className).toContain('flex-wrap');
    expect(screen.getByRole('alert').className).toContain('flex-wrap');
  });

  it('forwards the latest inbound message with a note', async () => {
    renderActions();
    fireEvent.click(screen.getByRole('button', { name: 'Forward' }));
    expect(screen.getByText(/Forward the latest message to/).textContent).toContain(
      'your account email',
    );
    fireEvent.change(screen.getByPlaceholderText('Add a note (optional)'), {
      target: { value: 'FYI' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(api.forwardMailMessage).toHaveBeenCalledWith(41, '', 'FYI'));
    expect(push).toHaveBeenCalledWith('Forwarded.', 'good');
  });

  it('holds Forward while the apply address cannot send', () => {
    renderActions({}, false);
    const forward = screen.getByRole('button', { name: 'Forward' }) as HTMLButtonElement;
    expect(forward.disabled).toBe(true);
    expect(forward.title).toBe('Forwarding needs a working apply address');
  });

  it('links the thread to a role', async () => {
    api.linkMailThread.mockResolvedValue({ ...thread, applicationId: 'a1' });
    const props = renderActions();
    fireEvent.click(screen.getByRole('button', { name: 'Link to role' }));
    fireEvent.change(await screen.findByLabelText('Which application is this mail about?'), {
      target: { value: 'a1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.linkMailThread).toHaveBeenCalledWith('t1', 'a1'));
    expect(props.onLinked).toHaveBeenCalledWith(expect.objectContaining({ applicationId: 'a1' }));
  });

  it('shows what went wrong', async () => {
    api.deleteMailThread.mockRejectedValue(new Error('thread not found'));
    const props = renderActions();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect((await screen.findByRole('alert')).textContent).toBe('thread not found');
    expect(props.onRemoved).not.toHaveBeenCalled();
  });
});

describe('MailForwardingMenu', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it('narrows forwarding to chosen categories', async () => {
    api.getMailForwarding.mockResolvedValue({
      forwarding: { forwardAll: true, labels: [] },
      labels: ['interview', 'offer', 'newsletter'],
    });
    api.saveMailForwarding.mockImplementation(async (input: unknown) => input);
    render(<MailForwardingMenu />);
    fireEvent.click(screen.getByRole('button', { name: 'Forwarding' }));
    const all = await screen.findByLabelText('Forward everything');
    expect((screen.getByLabelText('Newsletter') as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(all);
    await waitFor(() =>
      expect(api.saveMailForwarding).toHaveBeenCalledWith({
        forwardAll: false,
        labels: ['interview', 'offer'],
      }),
    );
    fireEvent.click(screen.getByLabelText('Offer'));
    await waitFor(() =>
      expect(api.saveMailForwarding).toHaveBeenLastCalledWith({
        forwardAll: false,
        labels: ['interview'],
      }),
    );
  });
});
