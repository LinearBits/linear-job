/**
 * @vitest-environment happy-dom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import type { AIApplySkip } from './aiApplyApi';

const queueAIApply = vi.fn();
vi.mock('./aiApplyApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./aiApplyApi')>()),
  queueAIApply: (...args: unknown[]) => queueAIApply(...args),
}));

import { AIApplyFlashBanner } from './AIApplyFlashBanner';
import { useAIApplyActions } from './useAIApplyActions';

const unsure: AIApplySkip = {
  id: 'app-7',
  title: 'Backend Engineer',
  reason: 'possible-previous-submit',
};

function bridge(pauseReason: string | null = null) {
  return {
    state: {
      installed: true,
      connected: true,
      aiApplyEnabled: false,
      aiApplyPermission: true,
      aiApplyPauseReason: pauseReason,
    },
    setAiApplyRunner: vi.fn().mockResolvedValue({}),
    runAiApplyNow: vi.fn().mockResolvedValue({}),
  } as unknown as Parameters<typeof useAIApplyActions>[0]['bridge'];
}

function renderActions(b = bridge()) {
  return renderHook(() =>
    useAIApplyActions({
      bridge: b,
      load: vi.fn().mockResolvedValue(undefined),
      setOverview: vi.fn(),
      activeLimit: 10,
      refreshExpandedActive: vi.fn().mockResolvedValue(undefined),
      removeEmailReview: vi.fn(),
      loadEmailReviews: vi.fn().mockResolvedValue(undefined),
    }),
  );
}

describe('a skip an earlier run may have submitted', () => {
  beforeEach(() => {
    queueAIApply.mockReset();
  });

  it('explains the skip and offers to queue it again once the member says it was not sent', () => {
    const onForceReapply = vi.fn();
    render(
      <AIApplyFlashBanner
        flash={{ kind: 'warn', text: 'Queued 0 roles.', skipped: [unsure] }}
        busy={null}
        onDismiss={vi.fn()}
        onUndoRun={vi.fn()}
        onForceReapply={onForceReapply}
      />,
    );

    expect(screen.getByText(/may already have submitted this application/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'It was not sent · queue again' }));
    expect(onForceReapply).toHaveBeenCalledWith(unsure);
  });

  it('queues it again with confirmNotSubmitted, not a cooldown override', async () => {
    queueAIApply.mockResolvedValue({ queued: [{ id: 'run-7', channel: 'browser' }], skipped: [] });
    const b = bridge();
    const { result } = renderActions(b);

    await act(async () => result.current.forceReapplySkipped(unsure));

    expect(queueAIApply).toHaveBeenCalledWith({
      applicationIds: ['app-7'],
      origin: 'manual',
      confirmNotSubmitted: true,
    });
    await vi.waitFor(() =>
      expect(result.current.flash?.text).toBe('Queued Backend Engineer again.'),
    );
    expect(b.runAiApplyNow).toHaveBeenCalled();
  });

  it('leaves a Chrome without the AI Apply scope alone', async () => {
    queueAIApply.mockResolvedValue({ queued: [{ id: 'run-7', channel: 'browser' }], skipped: [] });
    const b = bridge('scope');
    const { result } = renderActions(b);

    await act(async () => result.current.forceReapplySkipped(unsure));

    await vi.waitFor(() => expect(result.current.flash).not.toBeNull());
    expect(b.setAiApplyRunner).not.toHaveBeenCalled();
    expect(b.runAiApplyNow).not.toHaveBeenCalled();
  });
});
