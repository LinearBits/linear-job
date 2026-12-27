/**
 * @vitest-environment happy-dom
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MailForwardingMenu } from './MailForwardingMenu';
import { MailSettingsMenu } from './MailSettingsMenu';

const api = vi.hoisted(() => ({
  getMailForwarding: vi.fn(),
  getMailSignature: vi.fn(),
  saveMailForwarding: vi.fn(),
  saveMailSignature: vi.fn(),
}));

const profile = vi.hoisted(() => ({ current: {} as Record<string, string> }));
vi.mock('@jobs/shell/apply/templates/useTemplateProfile', async () => {
  const { EMPTY_PROFILE } = await import('@jobs/shell/apply/templates/writingContext');
  return { useTemplateProfile: () => ({ ...EMPTY_PROFILE, ...profile.current }) };
});
vi.mock('./mailActionsApi', async (load) => ({
  ...(await load<typeof import('./mailActionsApi')>()),
  ...api,
}));

describe('Mail settings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getMailForwarding.mockResolvedValue({
      forwarding: { forwardAll: true, labels: [] },
      labels: ['interview', 'offer'],
    });
    api.getMailSignature.mockResolvedValue('Jordan');
  });

  it('retries a failed load from Jobs settings and restores previous forwarding choices if saving fails', async () => {
    api.getMailForwarding.mockRejectedValueOnce(new Error('Request failed (404)'));
    api.saveMailForwarding.mockRejectedValueOnce(new Error('Request failed (500)'));
    render(<MailForwardingMenu />);
    expect(api.getMailForwarding).not.toHaveBeenCalled();
    const button = screen.getByRole('button', { name: 'Forwarding' });
    fireEvent.click(button);
    const panel = within(
      await screen.findByRole('dialog', { name: 'Forward to your personal inbox' }),
    );
    expect(await panel.findByText('Could not load forwarding settings.')).toBeTruthy();
    expect(panel.queryByRole('checkbox')).toBeNull();
    fireEvent.click(panel.getByRole('button', { name: 'Retry' }));
    const toggle = await panel.findByRole<HTMLInputElement>('checkbox', {
      name: 'Forward everything',
    });
    fireEvent.click(toggle);
    expect(await panel.findByText(/Could not save forwarding settings/)).toBeTruthy();
    expect(toggle.checked).toBe(true);
    expect(panel.queryByText(/Request failed/)).toBeNull();
    expect(api.saveMailForwarding).toHaveBeenCalledWith({
      forwardAll: false,
      labels: ['interview', 'offer'],
    });
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(button));
  });

  it('never replaces a failed signature load with an editable blank signature', async () => {
    api.getMailSignature.mockRejectedValueOnce(new Error('Request failed (500)'));
    render(<MailSettingsMenu />);
    fireEvent.click(screen.getByRole('button', { name: 'Inbox settings' }));
    const panel = within(await screen.findByRole('dialog', { name: 'Inbox settings' }));
    expect(await panel.findByText('Could not load your signature.')).toBeTruthy();
    expect(panel.queryByRole('textbox', { name: 'Signature' })).toBeNull();
    expect(panel.getByRole('checkbox', { name: 'Forward everything' })).toBeTruthy();
    fireEvent.click(panel.getByRole('button', { name: 'Retry' }));
    const input = await panel.findByRole<HTMLTextAreaElement>('textbox', { name: 'Signature' });
    expect(input.value).toBe('Jordan');
    expect(api.getMailForwarding).toHaveBeenCalledOnce();
    expect(api.saveMailSignature).not.toHaveBeenCalled();
  });

  it('keeps a signature typed while an earlier save is still on its way', async () => {
    let finish = () => {};
    api.saveMailSignature.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
    render(<MailSettingsMenu />);
    const open = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Inbox settings' }));
      return screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Signature' });
    };
    fireEvent.change(await open(), { target: { value: 'Jordan Lee' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save signature' }));
    await waitFor(() => expect(api.saveMailSignature).toHaveBeenCalledWith('Jordan Lee'));
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Inbox settings' })).toBeNull(),
    );

    fireEvent.change(await open(), { target: { value: 'Jordan Lee, Austin' } });
    await act(async () => finish());
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Signature' }).value).toBe(
      'Jordan Lee, Austin',
    );
    vi.unstubAllGlobals();
  });

  it('writes the signature from the profile, under anything already typed', async () => {
    profile.current = { name: 'Priya Shah', linkedin: 'https://www.linkedin.com/in/priya/' };
    api.getMailSignature.mockResolvedValue('');
    render(<MailSettingsMenu />);
    fireEvent.click(screen.getByRole('button', { name: 'Inbox settings' }));
    const input = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Signature' });
    fireEvent.click(screen.getByRole('button', { name: 'Write it from my profile' }));
    expect(input.value).toBe('Priya Shah\nlinkedin.com/in/priya');
    expect(screen.queryByRole('button', { name: /my profile/ })).toBeNull();

    fireEvent.change(input, { target: { value: 'Talk soon,' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add my profile details' }));
    expect(input.value).toBe('Talk soon,\nPriya Shah\nlinkedin.com/in/priya');
    profile.current = {};
  });
});
