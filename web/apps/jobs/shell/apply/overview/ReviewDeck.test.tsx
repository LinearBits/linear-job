/**
 * @vitest-environment happy-dom
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReviewCard } from '@jobs/shell/hub/auto-apply/autoApplyApi';

const mockFetchReviewDeck = vi.fn();
const mockSubmitReviewDecision = vi.fn();
const mockUndoReviewDecision = vi.fn();
const mockToastPush = vi.fn();

vi.mock('@jobs/hooks/useSignedIn', () => ({
  useSignedIn: () => true,
}));

vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', () => ({
  fetchReviewDeck: (...args: unknown[]) => mockFetchReviewDeck(...args),
  submitReviewDecision: (...args: unknown[]) => mockSubmitReviewDecision(...args),
  undoReviewDecision: (...args: unknown[]) => mockUndoReviewDecision(...args),
}));

vi.mock('@linearbits/shared/ui/toast', () => ({
  useToast: () => ({ push: mockToastPush }),
}));

import { ReviewDeck } from './ReviewDeck';

function card(jobId: string, title: string): ReviewCard {
  return {
    job: {
      id: jobId,
      companyId: 'c1',
      companyName: 'Acme',
      companySlug: 'acme',
      source: 'greenhouse',
      title,
      location: 'Berlin',
      remote: true,
      department: 'Engineering',
      applyUrl: 'https://example.com/apply',
      status: 'active',
      ghostScore: 0,
    },
    match: {
      score: 82,
      matchedSkills: ['go'],
      missingSkills: [],
    },
  } as unknown as ReviewCard;
}

describe('ReviewDeck', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSubmitReviewDecision.mockReset().mockResolvedValue(null);
    mockFetchReviewDeck.mockReset();
    mockUndoReviewDecision.mockReset().mockResolvedValue(undefined);
  });

  it('renders the deck for the current resume', async () => {
    mockFetchReviewDeck.mockResolvedValue([card('j1', 'Backend Engineer')]);

    render(<ReviewDeck resumeId="r1" onOpenJob={vi.fn()} onApplied={vi.fn()} />);

    expect(await screen.findByText('Backend Engineer')).toBeTruthy();
    await act(async () => {});
    expect(mockFetchReviewDeck).toHaveBeenCalledWith('r1', 15);
  });

  it('ignores a stale deck response after the resume switches', async () => {
    // Decisions record against the rendered resumeId, so a slow first fetch
    // must never paint its cards under the newly selected resume.
    const pending = new Map<string, (cards: ReviewCard[]) => void>();
    mockFetchReviewDeck.mockImplementation(
      (resumeId: string) =>
        new Promise<ReviewCard[]>((resolve) => {
          pending.set(resumeId, resolve);
        }),
    );

    const { rerender } = render(
      <ReviewDeck resumeId="r1" onOpenJob={vi.fn()} onApplied={vi.fn()} />,
    );
    rerender(<ReviewDeck resumeId="r2" onOpenJob={vi.fn()} onApplied={vi.fn()} />);

    await act(async () => {
      pending.get('r2')!([card('j2', 'Platform Engineer')]);
    });
    expect(await screen.findByText('Platform Engineer')).toBeTruthy();

    // The stale r1 response lands late — it must not replace r2's cards.
    await act(async () => {
      pending.get('r1')!([card('j1', 'Stale Role')]);
    });
    expect(screen.queryByText('Stale Role')).toBeNull();
    expect(screen.getByText('Platform Engineer')).toBeTruthy();
  });

  it('declines in one step with optional reason chips and an undo toast', async () => {
    const prompt = vi.fn();
    Object.defineProperty(window, 'prompt', { configurable: true, writable: true, value: prompt });
    mockFetchReviewDeck.mockResolvedValue([
      card('j1', 'Backend Engineer'),
      card('j2', 'Platform Engineer'),
    ]);
    mockSubmitReviewDecision.mockResolvedValue(null);
    mockUndoReviewDecision.mockResolvedValue(undefined);

    render(<ReviewDeck resumeId="r1" onOpenJob={vi.fn()} onApplied={vi.fn()} />);
    expect(await screen.findByText('Backend Engineer')).toBeTruthy();
    await act(async () => {});

    fireEvent.keyDown(window, { key: 'ArrowLeft' });

    await waitFor(() =>
      expect(mockSubmitReviewDecision).toHaveBeenCalledWith(
        'j1',
        'decline',
        undefined,
        undefined,
        'r1',
      ),
    );
    expect(prompt).not.toHaveBeenCalled();
    expect(
      await screen.findByRole('group', { name: 'Reason for declining Backend Engineer' }),
    ).toBeTruthy();
    expect(mockToastPush).toHaveBeenCalledWith(
      'Declined Backend Engineer.',
      'info',
      expect.objectContaining({ label: 'Undo' }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Salary' }));
    await waitFor(() =>
      expect(mockSubmitReviewDecision).toHaveBeenCalledWith(
        'j1',
        'decline',
        'Salary',
        undefined,
        'r1',
      ),
    );
    expect(await screen.findByText(/Reason saved\./)).toBeTruthy();

    const undo = mockToastPush.mock.calls[0]![2] as { onClick: () => void };
    await act(async () => undo.onClick());
    expect(mockUndoReviewDecision).toHaveBeenCalledWith('j1');
    expect(screen.getByRole('button', { name: 'Backend Engineer' })).toBeTruthy();
    // The restored card is dealt face up, not left mid fly-out.
    expect(
      screen.getByRole('article', { name: 'Backend Engineer at Acme' }).getAttribute('data-fly'),
    ).toBeNull();
  }, 20_000);

  it('submits only one decision when shortcuts arrive in the same frame', async () => {
    mockFetchReviewDeck.mockResolvedValue([
      card('j1', 'Backend Engineer'),
      card('j2', 'Platform Engineer'),
    ]);
    let finishDecision!: () => void;
    mockSubmitReviewDecision.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishDecision = resolve;
        }),
    );
    const onApplied = vi.fn();
    render(<ReviewDeck resumeId="r1" onOpenJob={vi.fn()} onApplied={onApplied} />);
    expect(await screen.findByText('Backend Engineer')).toBeTruthy();
    await act(async () => {});

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', cancelable: true }));
    });
    expect(mockSubmitReviewDecision).toHaveBeenCalledTimes(1);
    expect(mockSubmitReviewDecision).toHaveBeenCalledWith('j1', 'apply');

    await act(async () => finishDecision());
    expect(onApplied).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Platform Engineer')).toBeTruthy();
  });

  it('takes a held arrow key as one decision, not a run of approvals', async () => {
    mockFetchReviewDeck.mockResolvedValue([
      card('j1', 'Backend Engineer'),
      card('j2', 'Platform Engineer'),
      card('j3', 'Data Engineer'),
    ]);
    render(<ReviewDeck resumeId="r1" onOpenJob={vi.fn()} onApplied={vi.fn()} queueAiApply />);
    expect(await screen.findByText('Backend Engineer')).toBeTruthy();
    await act(async () => {});

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(await screen.findByRole('article', { name: 'Platform Engineer at Acme' })).toBeTruthy();
    // The key is still down: its auto-repeat must not approve (and queue) the next card.
    fireEvent.keyDown(window, { key: 'ArrowRight', repeat: true });
    fireEvent.keyDown(window, { key: 'ArrowLeft', repeat: true });
    await act(async () => {});
    expect(mockSubmitReviewDecision).toHaveBeenCalledTimes(1);
    expect(mockSubmitReviewDecision).toHaveBeenCalledWith('j1', 'apply', undefined, true);
  });

  it('says an approval was saved but not queued when AI Apply skips it, and why', async () => {
    mockFetchReviewDeck.mockResolvedValue([
      { ...card('j1', 'Backend Engineer'), skipReason: 'no-sponsorship' },
      card('j2', 'Platform Engineer'),
      card('j3', 'Data Engineer'),
    ]);
    mockSubmitReviewDecision
      .mockResolvedValueOnce({ application: null, queued: false, skipReason: 'no-sponsorship' })
      .mockResolvedValueOnce({ application: null, queued: true });
    render(<ReviewDeck resumeId="r1" onOpenJob={vi.fn()} onApplied={vi.fn()} queueAiApply />);
    expect(await screen.findByText('Backend Engineer')).toBeTruthy();
    await act(async () => {});

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await waitFor(() =>
      expect(mockToastPush).toHaveBeenCalledWith(
        'Saved Backend Engineer to your tracker. AI Apply will skip it: The employer does not sponsor visas, and you said you need sponsorship.',
        'info',
      ),
    );
    expect(mockToastPush).not.toHaveBeenCalledWith(
      expect.stringContaining('queued for AI Apply'),
      expect.anything(),
    );

    expect(await screen.findByRole('article', { name: 'Platform Engineer at Acme' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await waitFor(() =>
      expect(mockToastPush).toHaveBeenLastCalledWith(
        'Approved Platform Engineer — queued for AI Apply.',
        'good',
      ),
    );
  });

  it('leaves asks it cannot check out of the key matches, gaps and covered count', async () => {
    const base = card('j1', 'Backend Engineer');
    mockFetchReviewDeck.mockResolvedValue([
      {
        ...base,
        match: {
          ...base.match,
          requirements: [
            { label: 'Go', kind: 'skill', required: true, covered: true, basis: 'literal' },
            { label: 'AWS', kind: 'skill', required: false, covered: false, basis: 'literal' },
            {
              label: 'AWS',
              kind: 'certification',
              required: true,
              covered: false,
              basis: 'literal',
            },
            {
              label: '8+ years of experience',
              kind: 'experience',
              required: true,
              covered: false,
              basis: 'unevaluable',
            },
          ],
        },
      },
    ]);
    render(<ReviewDeck resumeId="r1" onOpenJob={vi.fn()} onApplied={vi.fn()} />);
    const panel = await screen.findByRole('region', { name: 'Why this might be a good fit' });

    expect(panel.textContent).toContain('1/3 of their asks covered');
    expect(panel.textContent).not.toContain('8+ years of experience');
    expect(screen.getAllByText('AWS')).toHaveLength(2);
  });

  it('leaves the deck shortcuts alone while the deck is scrolled out of view', async () => {
    const observers: { cb: IntersectionObserverCallback }[] = [];
    class FakeObserver {
      constructor(cb: IntersectionObserverCallback) {
        observers.push({ cb });
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    try {
      mockFetchReviewDeck.mockResolvedValue([card('j1', 'Backend Engineer')]);
      render(<ReviewDeck resumeId="r1" onOpenJob={vi.fn()} onApplied={vi.fn()} queueAiApply />);
      expect(await screen.findByText('Backend Engineer')).toBeTruthy();
      await act(async () => {});
      const offScreen = [{ isIntersecting: false }] as unknown as IntersectionObserverEntry[];
      act(() => observers.at(-1)?.cb(offScreen, {} as IntersectionObserver));

      fireEvent.keyDown(window, { key: 'ArrowRight' });
      await act(async () => {});
      expect(mockSubmitReviewDecision).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('ignores deck shortcuts while a fresh hand loads after Approve all stops', async () => {
    mockFetchReviewDeck
      .mockResolvedValueOnce([
        card('j1', 'Backend Engineer'),
        card('j2', 'Platform Engineer'),
        card('j3', 'Data Engineer'),
      ])
      .mockImplementationOnce(() => new Promise(() => undefined));
    mockSubmitReviewDecision
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('Network down'));
    render(<ReviewDeck resumeId="r1" onOpenJob={vi.fn()} onApplied={vi.fn()} queueAiApply />);
    await approveAllFromMore(3);
    expect(await screen.findByRole('status', { name: 'Loading your matches' })).toBeTruthy();
    expect(mockSubmitReviewDecision).toHaveBeenCalledTimes(2);

    // The unapproved cards are off screen behind the loader; → must not queue one.
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await act(async () => {});
    expect(mockSubmitReviewDecision).toHaveBeenCalledTimes(2);
  });

  it('keeps a card undone while another decision was in flight', async () => {
    mockFetchReviewDeck.mockResolvedValue([
      card('j1', 'Backend Engineer'),
      card('j2', 'Platform Engineer'),
      card('j3', 'Data Engineer'),
    ]);
    let finishApprove!: () => void;
    mockSubmitReviewDecision.mockResolvedValueOnce(null).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishApprove = () => resolve(null);
        }),
    );
    render(<ReviewDeck resumeId="r1" onOpenJob={vi.fn()} onApplied={vi.fn()} />);
    expect(await screen.findByText('Backend Engineer')).toBeTruthy();
    await act(async () => {});

    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    await waitFor(() => expect(mockToastPush).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(mockSubmitReviewDecision).toHaveBeenLastCalledWith('j2', 'apply');

    const undo = mockToastPush.mock.calls[0]![2] as { onClick: () => void };
    await act(async () => undo.onClick());
    expect(mockUndoReviewDecision).toHaveBeenCalledWith('j1');
    await act(async () => finishApprove());

    expect(screen.getByRole('article', { name: 'Backend Engineer at Acme' })).toBeTruthy();
    expect(screen.queryByText('Platform Engineer')).toBeNull();
    expect(screen.getByText('Data Engineer')).toBeTruthy();
  });

  it('waits for a decline reason write before undoing the decline', async () => {
    mockFetchReviewDeck.mockResolvedValue([
      card('j1', 'Backend Engineer'),
      card('j2', 'Platform Engineer'),
    ]);
    let finishReason!: () => void;
    mockSubmitReviewDecision.mockResolvedValueOnce(null).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishReason = () => resolve(null);
        }),
    );
    mockUndoReviewDecision.mockResolvedValue(undefined);
    render(<ReviewDeck resumeId="r1" onOpenJob={vi.fn()} onApplied={vi.fn()} />);
    expect(await screen.findByText('Backend Engineer')).toBeTruthy();
    await act(async () => {});

    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    fireEvent.click(await screen.findByRole('button', { name: 'Salary' }));
    await waitFor(() => expect(mockSubmitReviewDecision).toHaveBeenCalledTimes(2));
    const undo = mockToastPush.mock.calls[0]![2] as { onClick: () => void };
    act(() => undo.onClick());
    expect(mockUndoReviewDecision).not.toHaveBeenCalled();

    await act(async () => finishReason());
    await waitFor(() => expect(mockUndoReviewDecision).toHaveBeenCalledWith('j1'));
    expect(screen.getByRole('button', { name: 'Backend Engineer' })).toBeTruthy();
  });

  it('lets the next card save a reason while an earlier reason is pending', async () => {
    mockFetchReviewDeck.mockResolvedValue([
      card('j1', 'Backend Engineer'),
      card('j2', 'Platform Engineer'),
      card('j3', 'Data Engineer'),
    ]);
    let finishFirstReason!: () => void;
    mockSubmitReviewDecision.mockImplementation(
      (jobId: string, _decision: string, reason?: string) =>
        jobId === 'j1' && reason === 'Salary'
          ? new Promise((resolve) => {
              finishFirstReason = () => resolve(null);
            })
          : Promise.resolve(null),
    );
    render(<ReviewDeck resumeId="r1" onOpenJob={vi.fn()} onApplied={vi.fn()} />);
    expect(await screen.findByText('Backend Engineer')).toBeTruthy();
    await act(async () => {});

    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Salary' }));
    await waitFor(() =>
      expect(mockSubmitReviewDecision).toHaveBeenCalledWith(
        'j1',
        'decline',
        'Salary',
        undefined,
        'r1',
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    expect(
      await screen.findByRole('group', { name: 'Reason for declining Platform Engineer' }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Location' }));
    await waitFor(() =>
      expect(mockSubmitReviewDecision).toHaveBeenCalledWith(
        'j2',
        'decline',
        'Location',
        undefined,
        'r1',
      ),
    );

    await act(async () => finishFirstReason());
  });

  it('keeps an old résumé decline out of a newly selected deck', async () => {
    mockFetchReviewDeck
      .mockResolvedValueOnce([card('j1', 'Backend Engineer'), card('j3', 'Data Engineer')])
      .mockResolvedValueOnce([card('j2', 'Platform Engineer')]);
    mockSubmitReviewDecision.mockResolvedValue(null);
    mockUndoReviewDecision.mockResolvedValue(undefined);
    const props = { onOpenJob: vi.fn(), onApplied: vi.fn() };
    const view = render(<ReviewDeck key="r1" resumeId="r1" {...props} />);
    expect(await screen.findByText('Backend Engineer')).toBeTruthy();
    await act(async () => {});
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    await waitFor(() => expect(mockToastPush).toHaveBeenCalledTimes(1));

    view.rerender(<ReviewDeck key="r2" resumeId="r2" {...props} />);
    expect(await screen.findByText('Platform Engineer')).toBeTruthy();
    expect(
      screen.queryByRole('group', { name: 'Reason for declining Backend Engineer' }),
    ).toBeNull();

    const undo = mockToastPush.mock.calls[0]![2] as { onClick: () => void };
    await act(async () => undo.onClick());
    expect(mockUndoReviewDecision).toHaveBeenCalledWith('j1');
    expect(screen.queryByText('Backend Engineer')).toBeNull();
    expect(screen.getByText('Platform Engineer')).toBeTruthy();
  });

  it('ignores deck shortcuts while a select is focused or the key was handled', async () => {
    mockFetchReviewDeck.mockResolvedValue([card('j1', 'Backend Engineer')]);

    render(
      <>
        <select aria-label="Résumé">
          <option>One</option>
        </select>
        <ReviewDeck resumeId="r1" onOpenJob={vi.fn()} onApplied={vi.fn()} />
      </>,
    );
    expect(await screen.findByText('Backend Engineer')).toBeTruthy();
    await act(async () => {});

    const select = screen.getByRole('combobox', { name: 'Résumé' });
    select.focus();
    fireEvent.keyDown(select, { key: 'ArrowRight' });
    select.blur();

    const handled = new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true });
    handled.preventDefault();
    window.dispatchEvent(handled);

    expect(mockSubmitReviewDecision).not.toHaveBeenCalled();
  });

  it('approves on a long swipe right and springs back from a short one', async () => {
    mockFetchReviewDeck.mockResolvedValue([
      card('j1', 'Backend Engineer'),
      card('j2', 'Platform Engineer'),
    ]);
    render(<ReviewDeck resumeId="r1" onOpenJob={vi.fn()} onApplied={vi.fn()} queueAiApply />);
    const top = await screen.findByRole('article', { name: 'Backend Engineer at Acme' });
    const pointer = { pointerId: 1, button: 0, isPrimary: true };

    fireEvent.pointerDown(top, { ...pointer, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(top, { ...pointer, clientX: 140, clientY: 102 });
    expect(top.style.getPropertyValue('--swipe-x')).toBe('40px');
    fireEvent.pointerUp(top, { ...pointer, clientX: 140, clientY: 102 });
    expect(top.style.getPropertyValue('--swipe-x')).toBe('0px');
    expect(mockSubmitReviewDecision).not.toHaveBeenCalled();

    fireEvent.pointerDown(top, { ...pointer, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(top, { ...pointer, clientX: 260, clientY: 104 });
    fireEvent.pointerUp(top, { ...pointer, clientX: 260, clientY: 104 });
    await waitFor(() =>
      expect(mockSubmitReviewDecision).toHaveBeenCalledWith('j1', 'apply', undefined, true),
    );
    expect(await screen.findByRole('article', { name: 'Platform Engineer at Acme' })).toBeTruthy();
  });

  it('leaves arrow keys to the sidebar tree, tab strips and open dialogs', async () => {
    mockFetchReviewDeck.mockResolvedValue([card('j1', 'Backend Engineer')]);
    render(
      <>
        <nav aria-label="Jobs">
          <a href="/apply/ai">AI Apply</a>
        </nav>
        <button tabIndex={0} type="button">
          Queued 3
        </button>
        <ReviewDeck resumeId="r1" onOpenJob={vi.fn()} onApplied={vi.fn()} queueAiApply />
      </>,
    );
    expect(await screen.findByText('Backend Engineer')).toBeTruthy();
    await act(async () => {});

    // A leaf row in the tree leaves → unused; it must not approve (and queue) the job.
    fireEvent.keyDown(screen.getByRole('link', { name: 'AI Apply' }), { key: 'ArrowRight' });
    expect(mockSubmitReviewDecision).not.toHaveBeenCalled();
    // Nor does a focused control elsewhere on the page, like a command-row stat pill.
    fireEvent.keyDown(screen.getByRole('button', { name: 'Queued 3' }), { key: 'ArrowRight' });
    expect(mockSubmitReviewDecision).not.toHaveBeenCalled();

    const sheet = document.createElement('div');
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    document.body.appendChild(sheet);
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    sheet.remove();
    expect(mockSubmitReviewDecision).not.toHaveBeenCalled();
  });

  it('keeps keyboard focus in the deck as cards leave', async () => {
    mockFetchReviewDeck.mockResolvedValue([
      card('j1', 'Backend Engineer'),
      card('j2', 'Platform Engineer'),
      card('j3', 'Data Engineer'),
    ]);
    let finishDecision!: () => void;
    mockSubmitReviewDecision.mockImplementation(
      () =>
        new Promise<null>((resolve) => {
          finishDecision = () => resolve(null);
        }),
    );
    render(<ReviewDeck resumeId="r1" onOpenJob={vi.fn()} onApplied={vi.fn()} />);
    expect(await screen.findByText('Backend Engineer')).toBeTruthy();
    await act(async () => {});

    // Focus on the card itself follows to the next card's title.
    screen.getByRole('button', { name: 'Backend Engineer' }).focus();
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    await act(async () => finishDecision());
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Platform Engineer' }),
      ),
    );

    // A pressed action stays focusable while its decision is in flight.
    const save = screen.getByRole('button', { name: 'Save to tracker' });
    save.focus();
    fireEvent.click(save);
    expect(save.getAttribute('aria-disabled')).toBe('true');
    expect(save.hasAttribute('disabled')).toBe(false);
    expect(document.activeElement).toBe(save);
    await act(async () => finishDecision());
    expect(await screen.findByText('Data Engineer')).toBeTruthy();
    expect(document.activeElement).toBe(save);
    expect(save.hasAttribute('aria-disabled')).toBe(false);
  });

  it('keeps keyboard focus in the deck when the next hand is dealt', async () => {
    let dealNextHand!: () => void;
    const nextHand = (next: ReviewCard) =>
      new Promise<ReviewCard[]>((resolve) => {
        dealNextHand = () => resolve([next]);
      });
    mockFetchReviewDeck
      .mockResolvedValueOnce([card('j1', 'Backend Engineer')])
      .mockImplementationOnce(() => nextHand(card('j2', 'Platform Engineer')))
      .mockImplementationOnce(() => nextHand(card('j3', 'Data Engineer')));
    render(<ReviewDeck resumeId="r1" onOpenJob={vi.fn()} onApplied={vi.fn()} />);
    const save = await screen.findByRole('button', { name: 'Save to tracker' });
    save.focus();
    fireEvent.click(save);

    // The hand's last card left, so the deck reloads behind a loader and deals again.
    expect(await screen.findByRole('status', { name: 'Loading your matches' })).toBeTruthy();
    await act(async () => dealNextHand());
    expect(await screen.findByText('Platform Engineer')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Save to tracker' }));

    // Focus on the card's title follows to the next hand's top card the same way.
    screen.getByRole('button', { name: 'Platform Engineer' }).focus();
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(await screen.findByRole('status', { name: 'Loading your matches' })).toBeTruthy();
    await act(async () => dealNextHand());
    expect(await screen.findByText('Data Engineer')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Data Engineer' }));
  });

  it('supports hybrid approval mode: renders Approve & Apply and dispatches AI Apply', async () => {
    mockFetchReviewDeck.mockResolvedValue([
      card('j1', 'Backend Engineer'),
      card('j2', 'Platform Engineer'),
    ]);
    const onApplied = vi.fn();
    render(<ReviewDeck resumeId="r1" onOpenJob={vi.fn()} onApplied={onApplied} queueAiApply />);
    expect(await screen.findByText('Backend Engineer')).toBeTruthy();
    await act(async () => {});

    const approveBtn = screen.getByRole('button', { name: 'Approve & Apply' });
    expect(approveBtn).toBeTruthy();

    fireEvent.click(approveBtn);
    await waitFor(() =>
      expect(mockSubmitReviewDecision).toHaveBeenCalledWith('j1', 'apply', undefined, true),
    );
    expect(onApplied).toHaveBeenCalled();

    // Check Approve all button is available for remaining cards
    expect(await screen.findByText('Platform Engineer')).toBeTruthy();
  });

  it('keeps Approve all in the deck menu and asks before queuing every card', async () => {
    mockFetchReviewDeck.mockResolvedValue([
      card('j1', 'Backend Engineer'),
      card('j2', 'Platform Engineer'),
      card('j3', 'Data Engineer'),
    ]);
    render(<ReviewDeck resumeId="r1" onOpenJob={vi.fn()} onApplied={vi.fn()} queueAiApply />);
    expect(await screen.findByText('Backend Engineer')).toBeTruthy();
    await act(async () => {});
    // Nothing in the toolbar approves in bulk at one click.
    expect(screen.queryByRole('button', { name: /Approve all/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'More deck actions' }));
    fireEvent.click(await screen.findByRole('button', { name: /Approve all \(3\)/ }));
    const confirm = await screen.findByRole('group', { name: 'Confirm approve all' });
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    expect(confirm.textContent).toContain('Approve all 3 matches');

    // While it asks, the deck's keys take no single-card decision either.
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    await act(async () => {});
    expect(mockSubmitReviewDecision).not.toHaveBeenCalled();

    fireEvent.click(cancel);
    expect(screen.queryByRole('group', { name: 'Confirm approve all' })).toBeNull();
    expect(mockSubmitReviewDecision).not.toHaveBeenCalled();

    mockSubmitReviewDecision
      .mockResolvedValueOnce({ application: null, queued: true })
      .mockResolvedValueOnce({ application: null, queued: false, skipReason: 'clearance-required' })
      .mockResolvedValueOnce({ application: null, queued: true });
    await approveAllFromMore(3);
    await waitFor(() => expect(mockSubmitReviewDecision).toHaveBeenCalledTimes(3));
    expect(mockSubmitReviewDecision).toHaveBeenCalledWith('j1', 'apply', undefined, true);
    await waitFor(() =>
      expect(mockToastPush).toHaveBeenCalledWith(
        'Approved 3 jobs: 2 queued for AI Apply, 1 saved to your tracker without it.',
        'info',
      ),
    );
  });

  it('offers no Approve all when approving only saves, but keeps the host’s menu items', async () => {
    mockFetchReviewDeck.mockResolvedValue([card('j1', 'Backend Engineer'), card('j2', 'Data')]);
    const onDeclined = vi.fn();
    render(
      <ReviewDeck
        resumeId="r1"
        onOpenJob={vi.fn()}
        onApplied={vi.fn()}
        toolbarMore={(close) => (
          <button
            tabIndex={0}
            type="button"
            onClick={() => {
              onDeclined();
              close();
            }}
          >
            Declined jobs
          </button>
        )}
      />,
    );
    expect(await screen.findByText('Backend Engineer')).toBeTruthy();
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'More deck actions' }));
    const menu = await screen.findByRole('dialog', { name: 'More deck actions' });
    expect(menu.textContent).not.toContain('Approve all');
    fireEvent.click(screen.getByRole('button', { name: 'Declined jobs' }));
    expect(onDeclined).toHaveBeenCalled();
  });
});

/** Opens the deck's "⋯" menu, picks "Approve all (n)…", then confirms it. */
async function approveAllFromMore(count: number) {
  fireEvent.click(await screen.findByRole('button', { name: 'More deck actions' }));
  fireEvent.click(
    await screen.findByRole('button', { name: new RegExp(`Approve all \\(${count}\\)`) }),
  );
  fireEvent.click(await screen.findByRole('button', { name: `Approve ${count} & queue` }));
}
