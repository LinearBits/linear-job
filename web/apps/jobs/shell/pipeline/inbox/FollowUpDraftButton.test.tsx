/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ draftFollowUp: vi.fn() }));
vi.mock('@jobs/shell/apply/kits/kitsApi', () => api);

import { FollowUpDraftButton } from './FollowUpDraftButton';

describe('FollowUpDraftButton', () => {
  afterEach(() => cleanup());

  it('drafts for the linked application and hands over the body', async () => {
    api.draftFollowUp.mockResolvedValue({
      subject: 'S',
      body: 'Hello team',
      draftedAt: '',
      usedAi: true,
    });
    const onDraft = vi.fn();
    render(<FollowUpDraftButton applicationId="app-1" onDraft={onDraft} />);
    fireEvent.click(screen.getByRole('button', { name: 'Draft follow-up' }));
    await waitFor(() => expect(onDraft).toHaveBeenCalledWith('Hello team'));
    expect(api.draftFollowUp).toHaveBeenCalledWith('app-1');
  });

  it('drops a draft that arrives after the thread changed', async () => {
    let resolve: (v: unknown) => void = () => {};
    api.draftFollowUp.mockReturnValue(new Promise((r) => (resolve = r)));
    const onDraft = vi.fn();
    const view = render(<FollowUpDraftButton applicationId="app-1" onDraft={onDraft} />);
    fireEvent.click(screen.getByRole('button', { name: 'Draft follow-up' }));
    view.rerender(<FollowUpDraftButton applicationId="app-2" onDraft={onDraft} />);
    resolve({ subject: 'S', body: 'For app 1', draftedAt: '', usedAi: false });
    await new Promise((r) => setTimeout(r, 0));
    expect(onDraft).not.toHaveBeenCalled();
  });

  it('says what went wrong', async () => {
    api.draftFollowUp.mockRejectedValue(new Error('not found'));
    render(<FollowUpDraftButton applicationId="app-1" onDraft={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Draft follow-up' }));
    expect((await screen.findByRole('alert')).textContent).toBe('not found');
  });
});
