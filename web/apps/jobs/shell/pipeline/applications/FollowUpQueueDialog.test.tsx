/** @vitest-environment happy-dom */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FollowUpQueueDialog } from './FollowUpQueueDialog';

const api = vi.hoisted(() => ({
  listFollowUpQueue: vi.fn(),
  actOnFollowUp: vi.fn(),
  push: vi.fn(),
}));
vi.mock('@jobs/shell/jobs/data/featuresApi', () => api);
vi.mock('@jobs/shell/privateWorkspace/usePrivateFollowUps', () => ({
  usePrivateFollowUps: () => ({ status: 'hidden' }),
}));
vi.mock('@linearbits/shared/ui/toast', () => ({ useToast: () => ({ push: api.push }) }));
vi.mock('../inbox/EmailComposeDialog', () => ({
  EmailComposeDialog: ({ onSent }: { onSent: () => void }) => (
    <button tabIndex={0} onClick={onSent}>
      Simulate sent mail
    </button>
  ),
}));

const role = {
  applicationId: 'role1',
  targetType: 'application',
  jobTitle: 'Engineer',
  company: 'Example',
  cadenceKind: 'applied_checkin_7d',
  priority: 2,
  reason: 'Check in',
  daysWaiting: 7,
  suggestedSubject: 'Next steps',
  suggestedBody: 'Thank you for your time.',
  recipientName: 'Morgan',
  recipientEmail: 'morgan@example.test',
  linkedinUrl: 'https://www.linkedin.com/in/person',
};
const contact = {
  ...role,
  applicationId: 'role1',
  contactId: 'c1',
  jobTitle: 'Recruiter',
  targetType: 'contact',
  cadenceKind: 'contact_follow_up',
};
const dialog = <FollowUpQueueDialog open onClose={vi.fn()} />;
const button = (name: string | RegExp) => screen.getByRole('button', { name });

let serverQueue: (typeof role)[] = [];
beforeEach(() => {
  vi.resetAllMocks();
  serverQueue = [role];
  api.listFollowUpQueue.mockImplementation(async () => [...serverQueue]);
  api.actOnFollowUp.mockImplementation(
    async (body: { targetType?: string; contactId?: string; applicationId?: string }) => {
      serverQueue = serverQueue.filter((item) =>
        body.targetType === 'contact'
          ? item.contactId !== body.contactId
          : item.targetType === 'contact' || item.applicationId !== body.applicationId,
      );
      return { ok: true, data: { ok: true } };
    },
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('follow-up queue', () => {
  it('never reports a failed list as caught up and allows retry', async () => {
    api.listFollowUpQueue.mockRejectedValueOnce(new Error('offline'));
    render(dialog);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText(/caught up/)).toBeNull();
    fireEvent.click(button('Retry'));
    expect(await screen.findByText('Engineer · Example')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the recipient and full draft and only logs after explicit LinkedIn confirmation', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    render(dialog);
    await screen.findByText(/Morgan · morgan/);
    fireEvent.click(button(/Preview/));
    expect(screen.getByText(role.suggestedBody)).toBeTruthy();
    fireEvent.click(button(/Copy & LinkedIn/));
    expect(open).toHaveBeenCalledWith(role.linkedinUrl, '_blank', 'noopener,noreferrer');
    await waitFor(() =>
      expect(api.push).toHaveBeenCalledWith(expect.stringContaining('Clipboard'), 'bad'),
    );
    expect(api.actOnFollowUp).not.toHaveBeenCalled();
    fireEvent.click(button('Not sent'));
    expect(screen.queryByText('I sent it')).toBeNull();
    fireEvent.click(button(/Copy & LinkedIn/));
    fireEvent.click(button('I sent it'));
    expect(api.actOnFollowUp).toHaveBeenCalledExactlyOnceWith({
      action: 'log_outreach',
      applicationId: 'role1',
      targetType: 'application',
      channel: 'linkedin',
      followUpDays: 5,
      note: role.suggestedBody,
    });
    expect(await screen.findByText(/caught up/)).toBeTruthy();
  });

  it('refuses deceptive LinkedIn links and does not hide rejected changes', async () => {
    serverQueue = [{ ...role, linkedinUrl: 'https://linkedin.com.example.test/in/person' }];
    api.actOnFollowUp.mockResolvedValueOnce({ ok: false, error: 'Reconnect' });
    render(dialog);
    await screen.findByText('Engineer · Example');
    expect(screen.queryByText(/LinkedIn/)).toBeNull();
    fireEvent.click(button('Done'));
    await waitFor(() => expect(api.push).toHaveBeenCalledWith('Reconnect', 'bad'));
    expect(button('Done').hasAttribute('disabled')).toBe(false);
    fireEvent.click(button('Done'));
    expect(await screen.findByText(/caught up/)).toBeTruthy();
  });

  it('keeps contact and application updates independent, including pending actions', async () => {
    serverQueue = [role, contact];
    let resolve!: (value: unknown) => void;
    api.actOnFollowUp.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = () => {
            serverQueue = serverQueue.filter(
              (item) => item.targetType === 'contact' || item.applicationId !== role.applicationId,
            );
            done({ ok: true, data: { ok: true } });
          };
        }),
    );
    render(dialog);
    const [a, b] = (await screen.findAllByRole('listitem')).map((el) => within(el));
    fireEvent.click(a!.getByText('Snooze 3d'));
    fireEvent.click(b!.getByText('Done'));
    await waitFor(() => expect(screen.queryByText('Recruiter · Example')).toBeNull());
    expect(button('Done').hasAttribute('disabled')).toBe(true);
    expect(api.actOnFollowUp.mock.calls[1]?.[0]).toEqual({
      action: 'done',
      targetType: 'contact',
      contactId: 'c1',
      note: 'Completed Contact follow-up',
    });
    resolve({ ok: true, data: { ok: true } });
    expect(await screen.findByText(/caught up/)).toBeTruthy();
  });

  it('distinguishes sent mail from a failed history update', async () => {
    api.actOnFollowUp.mockResolvedValue({ ok: false, error: 'failed' });
    render(dialog);
    fireEvent.click(await screen.findByText('Draft email'));
    fireEvent.click(await screen.findByText('Simulate sent mail'));
    await waitFor(() =>
      expect(api.push).toHaveBeenCalledWith(
        expect.stringContaining('without sending again'),
        'bad',
      ),
    );
    expect(screen.getByText('Engineer · Example')).toBeTruthy();
    expect(api.actOnFollowUp).toHaveBeenCalledOnce();
  });
});
