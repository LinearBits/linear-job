/** @vitest-environment happy-dom */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InterviewEvent } from '@jobs/shell/hub/auto-apply/autoApplyApi';

const api = vi.hoisted(() => ({ listInterviewEvents: vi.fn(), updateInterviewEvent: vi.fn() }));
vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', () => api);
vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => true }));

import {
  InterviewEventsProvider,
  useInterviewEvents,
  type InterviewEventsApi,
} from './interviewEventsStore';

const event: InterviewEvent = {
  id: '11111111-1111-1111-1111-111111111111',
  threadId: 't',
  status: 'action_required',
  title: 'Phone screen',
  counterpart: '',
  summary: '',
  confidence: 90,
  createdAt: '2026-11-18T00:00:00Z',
  updatedAt: '2026-11-18T00:00:00Z',
};

let store: InterviewEventsApi | null = null;
function Probe() {
  store = useInterviewEvents();
  return <p data-testid="statuses">{(store.events ?? []).map((e) => e.status).join(',')}</p>;
}

describe('interview events store', () => {
  afterEach(cleanup);

  it('keeps a change made while a reload was in flight', async () => {
    api.listInterviewEvents.mockResolvedValueOnce([event]);
    render(
      <InterviewEventsProvider>
        <Probe />
      </InterviewEventsProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('statuses').textContent).toBe('action_required'));

    // A Retry starts; its response was read before the dismiss below.
    let finish: (list: InterviewEvent[]) => void = () => {};
    api.listInterviewEvents.mockReturnValueOnce(
      new Promise<InterviewEvent[]>((resolve) => {
        finish = resolve;
      }),
    );
    let reloading: Promise<void> = Promise.resolve();
    act(() => {
      reloading = store!.reload();
    });
    api.updateInterviewEvent.mockResolvedValue({ ...event, status: 'dismissed' });
    await act(async () => {
      await store!.act(event, 'dismiss');
    });
    expect(screen.getByTestId('statuses').textContent).toBe('dismissed');

    await act(async () => {
      finish([event]);
      await reloading;
    });
    expect(screen.getByTestId('statuses').textContent).toBe('dismissed');
    expect(store!.loading).toBe(false);

    // A reload that starts after the change trusts the server again.
    api.listInterviewEvents.mockResolvedValueOnce([{ ...event, status: 'scheduled' }]);
    await act(async () => {
      await store!.reload();
    });
    expect(screen.getByTestId('statuses').textContent).toBe('scheduled');
  });
});
