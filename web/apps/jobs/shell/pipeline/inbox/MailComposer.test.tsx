/**
 * @vitest-environment happy-dom
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ draftFollowUp: vi.fn() }));
vi.mock('@jobs/shell/apply/kits/kitsApi', () => api);

vi.mock('@linearbits/shared/ui/toast', () => ({ useToast: () => ({ push: vi.fn() }) }));
vi.mock('@jobs/shell/apply/templates/useTemplateProfile', async () => {
  const { EMPTY_PROFILE } = await import('@jobs/shell/apply/templates/writingContext');
  return { useTemplateProfile: () => EMPTY_PROFILE };
});

import { templateLibrary } from '@/lib/templates';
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
});

// The library loads on first use, which can be slow on a busy machine.
const LIBRARY = { timeout: 30_000 };

function writingComposer(props: Partial<Parameters<typeof MailComposer>[0]> = {}) {
  const onSend = vi.fn();
  render(
    <MailComposer
      draftKey="mail:t20"
      placeholder="Reply"
      recipientName="Sam"
      senderName="Dev Rao"
      role="Data Engineer"
      company="Initech"
      signature=""
      onSend={onSend}
      {...props}
    />,
  );
  return onSend;
}

const box = () => screen.getByLabelText('Reply body') as HTMLTextAreaElement;

describe('MailComposer templates', () => {
  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  it('writes a complete quick reply with the names and the role filled in', async () => {
    writingComposer();
    fireEvent.click(screen.getByRole('button', { name: 'Ask about pay' }));
    await waitFor(() => expect(box().value).toContain('the Data Engineer role'), LIBRARY);
    expect(box().value).toMatch(/^Hi Sam,/);
    expect(box().value).toMatch(/Dev Rao$/);
  }, 40_000);

  it('asks when you are free before it confirms a time, then adds the answer', async () => {
    writingComposer();
    fireEvent.change(box(), { target: { value: 'Good news.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm interview' }));
    const dialog = await screen.findByRole('dialog', { name: 'Offer times to talk' }, LIBRARY);
    expect(box().value).toBe('Good news.');
    fireEvent.change(within(dialog).getByRole('textbox', { name: /Times that work/ }), {
      target: { value: 'on Monday after 2 PM' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add to message' }));
    expect(box().value).toMatch(/^Good news\.\n\nHi Sam,/);
    expect(box().value).toContain('I am free on Monday after 2 PM.');
    expect(screen.queryByRole('dialog')).toBeNull();
  }, 40_000);

  it('nudges with how long the person has waited', async () => {
    writingComposer({ awaitingDays: 14 });
    fireEvent.click(screen.getByRole('button', { name: 'Write a nudge' }));
    await waitFor(() => expect(box().value).toContain('my message from 2 weeks ago'), LIBRARY);
  }, 40_000);

  it('lists own templates in the menu and saves the reply as a new one', async () => {
    templateLibrary('jobs', 'writing').save({
      title: 'My short thanks',
      category: 'follow_up',
      payload: { subject: '', body: 'Thanks, {{contact}}! {{company}} sounds great.' },
      variables: [],
    });
    writingComposer();
    fireEvent.click(screen.getByRole('button', { name: 'Insert template' }));
    const menu = await screen.findByRole('menu', { name: 'Templates' }, LIBRARY);
    fireEvent.click(within(menu).getByRole('menuitem', { name: /My short thanks/ }));
    expect(box().value).toBe('Thanks, Sam! Initech sounds great.');

    fireEvent.click(screen.getByRole('button', { name: 'Insert template' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Save this message/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Save as template' });
    const text = within(dialog).getByRole('textbox', { name: /^Text/ }) as HTMLTextAreaElement;
    fireEvent.click(within(dialog).getByRole('button', { name: /^Turn Sam into/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: /^Turn Initech into/ }));
    expect(text.value).toBe('Thanks, {{contact}}! {{company}} sounds great.');
  }, 40_000);

  it.each(['Hi [Name],', 'Hi [[first name]],', 'Hi {{contact}},'])(
    'holds the first send of %s',
    (text) => {
      const onSend = writingComposer();
      fireEvent.change(box(), { target: { value: text } });
      fireEvent.click(screen.getByRole('button', { name: /Send reply/ }));
      expect(onSend).not.toHaveBeenCalled();
      expect(screen.getByRole('alert').textContent).toContain('Send again to send it as is');
      fireEvent.click(screen.getByRole('button', { name: /Send reply/ }));
      expect(onSend).toHaveBeenCalledWith(text);
    },
  );

  it('does not take a double-click or a held shortcut as a yes to the warning', () => {
    const onSend = writingComposer();
    fireEvent.change(box(), { target: { value: 'Hi [[first name]],' } });
    const send = screen.getByRole('button', { name: /Send reply/ });
    fireEvent.click(send, { detail: 1 });
    fireEvent.click(send, { detail: 2 });
    fireEvent.keyDown(box(), { key: 'Enter', metaKey: true, repeat: true });
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('[[first name]]');
    fireEvent.keyDown(box(), { key: 'Enter', metaKey: true });
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('signs a templated reply once', async () => {
    const onSend = writingComposer({ signature: 'Dev Rao\n+1 555 010 0199' });
    fireEvent.click(screen.getByRole('button', { name: 'Decline politely' }));
    await waitFor(() => expect(box().value).toMatch(/Dev Rao$/), LIBRARY);
    fireEvent.click(screen.getByRole('button', { name: /Send reply/ }));
    const sent = onSend.mock.calls[0]![0] as string;
    expect(sent.match(/Dev Rao/g)).toHaveLength(1);
    expect(sent).toMatch(/Dev Rao\n\+1 555 010 0199$/);
  }, 40_000);
});
