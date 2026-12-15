/**
 * @vitest-environment happy-dom
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InterviewLoopApp } from '@jobs/shell/jobs/data/featuresApi';

const api = vi.hoisted(() => ({
  listInterviewLoops: vi.fn(),
  updateInterviewPrepNote: vi.fn(),
}));
vi.mock('@jobs/shell/jobs/data/featuresApi', () => api);
vi.mock('@linearbits/shared/ui/toast', () => ({ useToast: () => ({ push: vi.fn() }) }));

import { InterviewLoopsPanel } from './InterviewLoopsPanel';

const LOOP: InterviewLoopApp = {
  applicationId: 'a1',
  company: 'Acme',
  roleTitle: 'Engineer',
  status: 'interviewing',
  notes: [
    {
      id: 'n1',
      applicationId: 'a1',
      roundName: 'Coding',
      roundType: 'technical',
      interviewers: '',
      questionsAsked: '',
      notes: '',
      outcome: 'upcoming',
      createdAt: '2026-11-01T00:00:00Z',
      updatedAt: '2026-11-01T00:00:00Z',
    },
  ],
  checklistDone: 0,
  checklistTotal: 2,
  thankYouPendingCount: 0,
  recommendedProblems: [],
  readinessSummary: '',
} as unknown as InterviewLoopApp;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('InterviewLoopsPanel', () => {
  it('says when the loops failed to load, and retries', async () => {
    api.listInterviewLoops.mockResolvedValueOnce(null).mockResolvedValueOnce([LOOP]);
    render(
      <MemoryRouter>
        <InterviewLoopsPanel />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Could not load your interview loops.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('button', { name: /core patterns/ })).toBeTruthy();
  });

  it('keeps the first tick when a second item is ticked after it', async () => {
    api.listInterviewLoops.mockResolvedValue([LOOP]);
    let finish: (value: { ok: true; data: unknown }) => void = () => {};
    api.updateInterviewPrepNote.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    render(
      <MemoryRouter>
        <InterviewLoopsPanel />
      </MemoryRouter>,
    );
    const first = await screen.findByRole('button', { name: /core patterns/ });
    const second = screen.getByRole('button', { name: /edge-case narration/ });
    fireEvent.click(first);
    expect(first.getAttribute('aria-pressed')).toBe('true');
    expect(second).toHaveProperty('disabled', true);

    api.updateInterviewPrepNote.mockResolvedValue({ ok: true, data: {} });
    api.listInterviewLoops.mockResolvedValue([
      {
        ...LOOP,
        notes: [
          {
            ...LOOP.notes[0]!,
            prepChecklist: api.updateInterviewPrepNote.mock.calls[0]![1].prepChecklist,
          },
        ],
      },
    ]);
    finish({ ok: true, data: {} });
    await waitFor(() => expect(second).toHaveProperty('disabled', false));
    fireEvent.click(second);
    await waitFor(() => expect(api.updateInterviewPrepNote).toHaveBeenCalledTimes(2));
    expect(api.updateInterviewPrepNote).toHaveBeenLastCalledWith('n1', {
      prepChecklist: [
        expect.objectContaining({ id: 'tech-patterns', done: true }),
        expect.objectContaining({ id: 'tech-edges', done: true }),
      ],
    });
  });
  it('keeps a tick on screen when a reload started before its save lands', async () => {
    const deferred = <T,>() => {
      let resolve: (value: T) => void = () => {};
      const promise = new Promise<T>((done) => {
        resolve = done;
      });
      return { promise, resolve };
    };
    const withList = (done: Record<string, boolean>): InterviewLoopApp => ({
      ...LOOP,
      notes: [
        {
          ...LOOP.notes[0]!,
          prepChecklist: [
            { id: 'tech-patterns', label: 'Review core patterns', done: !!done.patterns },
            { id: 'tech-edges', label: 'Practice edge-case narration aloud', done: !!done.edges },
          ],
        },
      ],
    });
    api.listInterviewLoops.mockResolvedValueOnce([LOOP]);
    const firstSave = deferred<{ ok: true; data: unknown }>();
    const secondSave = deferred<{ ok: true; data: unknown }>();
    const staleReload = deferred<InterviewLoopApp[]>();
    api.updateInterviewPrepNote
      .mockReturnValueOnce(firstSave.promise)
      .mockReturnValueOnce(secondSave.promise)
      .mockResolvedValue({ ok: true, data: {} });
    api.listInterviewLoops
      .mockReturnValueOnce(staleReload.promise)
      .mockReturnValue(new Promise(() => {}));
    render(
      <MemoryRouter>
        <InterviewLoopsPanel />
      </MemoryRouter>,
    );
    const first = await screen.findByRole('button', { name: /core patterns/ });
    const second = screen.getByRole('button', { name: /edge-case narration/ });
    fireEvent.click(first);
    await act(async () => firstSave.resolve({ ok: true, data: {} }));
    // The reload after the first save is still out when the second tick is saved.
    fireEvent.click(second);
    expect(second.getAttribute('aria-pressed')).toBe('true');
    await act(async () => staleReload.resolve([withList({ patterns: true })]));
    expect(second.getAttribute('aria-pressed')).toBe('true');

    await act(async () => secondSave.resolve({ ok: true, data: {} }));
    fireEvent.click(first);
    expect(api.updateInterviewPrepNote).toHaveBeenLastCalledWith('n1', {
      prepChecklist: [
        expect.objectContaining({ id: 'tech-patterns', done: false }),
        expect.objectContaining({ id: 'tech-edges', done: true }),
      ],
    });
  });
});
