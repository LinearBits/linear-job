/**
 * @vitest-environment happy-dom
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ draftFollowUp: vi.fn() }));
vi.mock('@jobs/shell/apply/kits/kitsApi', () => api);

import { MailComposer } from './MailComposer';
import { readDraft } from './mailDrafts';

function composer(draftKey: string) {
  return (
    <MailComposer
      draftKey={draftKey}
      placeholder="Reply"
      recipientName="Sam"
      senderName="Dev"
      signature=""
      applicationId="app-1"
      onSend={vi.fn()}
    />
  );
}

function pendingDraft() {
  let resolve: (body: string) => void = () => {};
  api.draftFollowUp.mockReturnValue(
    new Promise((r) => {
      resolve = (body) => r({ subject: 'S', body, draftedAt: '', usedAi: true });
    }),
  );
  return (body: string) => act(async () => resolve(body));
}

describe('MailComposer follow-up draft', () => {
  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  it('keeps what was typed while the follow-up was being drafted', async () => {
    const finish = pendingDraft();
    render(composer('mail:t1'));
    fireEvent.click(screen.getByRole('button', { name: 'Draft follow-up' }));
    const box = screen.getByLabelText('Reply body') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'Hi Sam,' } });

    await finish('Following up on my application.');

    expect(box.value).toBe('Hi Sam,\n\nFollowing up on my application.');
    expect(readDraft('mail:t1')).toBe(box.value);
  });

  it('drops a follow-up drafted for another conversation on the same application', async () => {
    const finish = pendingDraft();
    const view = render(composer('mail:t1'));
    fireEvent.click(screen.getByRole('button', { name: 'Draft follow-up' }));
    view.rerender(composer('mail:t2'));

    await finish('For thread one.');

    expect((screen.getByLabelText('Reply body') as HTMLTextAreaElement).value).toBe('');
    expect(readDraft('mail:t1')).toBe('');
    expect(readDraft('mail:t2')).toBe('');
  });
});

describe('MailComposer when sending is blocked', () => {
  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  it('says why, keeps the draft, and holds Send and the shortcut', () => {
    const onSend = vi.fn();
    render(
      <MailComposer
        draftKey="mail:t9"
        placeholder="Reply"
        recipientName=""
        senderName="Dev"
        signature=""
        blocked="Sending mail isn’t available right now."
        onSend={onSend}
      />,
    );
    expect(screen.getByRole('status').textContent).toContain('Sending mail isn’t available');
    const box = screen.getByLabelText('Reply body');
    fireEvent.change(box, { target: { value: 'Thanks for the update.' } });
    expect(readDraft('mail:t9')).toBe('Thanks for the update.');
    const send = screen.getByRole('button', { name: /Send reply/ }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.keyDown(box, { key: 'Enter', metaKey: true });
    expect(onSend).not.toHaveBeenCalled();
  });

  it('inserts 1-click smart recruiter reply chips personalized with recipient and sender names', () => {
    render(composer('mail:t10'));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm interview' }));
    const box = screen.getByLabelText('Reply body') as HTMLTextAreaElement;
    expect(box.value).toContain('Hi Sam,');
    expect(box.value).toContain('I’d love to connect for the interview');
    expect(box.value).toContain('Dev');
  });
});
