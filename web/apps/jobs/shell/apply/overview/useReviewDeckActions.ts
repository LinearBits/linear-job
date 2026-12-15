import {
  useCallback,
  useEffect,
  useRef,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import { track } from '@/lib/analytics/track';
import { useToast } from '@linearbits/shared/ui/toast';
import {
  submitReviewDecision,
  undoReviewDecision,
  type ReviewCard,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import {
  approvedForAiApplyText,
  FLY_FOR,
  KEY_CAPTURING_LAYERS,
  KEY_OWNERS,
  OUTSIDE_CONTROL,
  type Decision,
  type DeclinedCard,
  type Fly,
} from './reviewDeckHelpers';
import { isTypingTarget } from '@jobs/lib/dom/typingTarget';

interface UseReviewDeckActionsArgs {
  resumeId: string | null;
  queueAiApply: boolean;
  loading: boolean;
  busyJobId: string | null;
  cards: ReviewCard[];
  cardsRef: MutableRefObject<ReviewCard[]>;
  visibleCards: ReviewCard[];
  confirmAllRef: MutableRefObject<HTMLDivElement | null>;
  load: () => void;
  onApplied: () => void;
  onOpenJob: (jobId: string) => void;
  setCards: Dispatch<SetStateAction<ReviewCard[]>>;
  setBusyJobId: Dispatch<SetStateAction<string | null>>;
  setDecideError: Dispatch<SetStateAction<string | null>>;
  setDeclined: Dispatch<SetStateAction<DeclinedCard | null>>;
  setConfirmAll: Dispatch<SetStateAction<boolean>>;
  setFly: Dispatch<SetStateAction<{ jobId: string; dir: Fly } | null>>;
}

/** Handles swipe/click/keyboard triage decisions, decline reasons, undo, and approve-all batching. */
export function useReviewDeckActions({
  resumeId,
  queueAiApply,
  loading,
  busyJobId,
  cards,
  cardsRef,
  visibleCards,
  confirmAllRef,
  load,
  onApplied,
  onOpenJob,
  setCards,
  setBusyJobId,
  setDecideError,
  setDeclined,
  setConfirmAll,
  setFly,
}: UseReviewDeckActionsArgs) {
  const { push: toast } = useToast();
  const decisionPending = useRef(false);
  // Focus sat inside the card that just left; hand it to the next card.
  const refocusNextCard = useRef(false);
  // Focus sat on a round action (its `data-kind`). Deciding on a hand's last card
  // swaps the deck for a loader, which drops that focus; the next hand gets it back.
  const refocusAction = useRef<string | null>(null);
  const declineReasonPending = useRef<Map<string, Promise<unknown>>>(new Map());
  const swipeReset = useRef<() => void>(() => undefined);

  const undoDecline = useCallback(
    async (card: ReviewCard) => {
      try {
        await declineReasonPending.current.get(card.job.id)?.catch(() => undefined);
        await undoReviewDecision(card.job.id);
        // The card comes back on top: drop its fly-out so it is dealt face up again.
        setFly((prev) => (prev?.jobId === card.job.id ? null : prev));
        setCards((prev) => [card, ...prev.filter((c) => c.job.id !== card.job.id)]);
        setDeclined((prev) => (prev?.card.job.id === card.job.id ? null : prev));
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Could not undo the decline', 'bad');
      }
    },
    [setCards, setDeclined, setFly, toast],
  );

  /** Records one decision; resolves false when it failed (the card stays). */
  const decide = useCallback(
    async (jobId: string, decision: Decision): Promise<boolean> => {
      if (decisionPending.current) return true;
      decisionPending.current = true;
      const card = cards.find((c) => c.job.id === jobId);
      setBusyJobId(jobId);
      setDecideError(null);
      try {
        let result: Awaited<ReturnType<typeof submitReviewDecision>> = null;
        if (decision === 'decline') {
          // A decline teaches AI Apply which roles and skill gaps to rank down,
          // measured against the résumé this deck scored.
          await submitReviewDecision(jobId, decision, undefined, undefined, resumeId ?? undefined);
        } else if (queueAiApply) {
          result = await submitReviewDecision(jobId, decision, undefined, true);
        } else {
          await submitReviewDecision(jobId, decision);
        }
        // Read the deck as it is now: an undo landing while this decision was in
        // flight dealt a card back that the hand captured at the start lacks.
        const remaining = cardsRef.current.filter((c) => c.job.id !== jobId);
        setCards((prev) => prev.filter((c) => c.job.id !== jobId));
        // The card has left the deck; a fly-out kept for its id would deal it
        // face down if it ever came back (an undo from the Declined sheet).
        setFly(null);
        if (decision === 'decline' && card) {
          setDeclined({ card, reason: null, saving: false, error: false });
          toast(`Declined ${card.job.title}.`, 'info', {
            label: 'Undo',
            onClick: () => void undoDecline(card),
          });
        } else {
          setDeclined(null);
        }
        if (decision === 'apply') {
          track('jobs_job_save', { signed_in: 'yes' });
          if (queueAiApply) {
            // An approval the server saved without queueing says so, and why.
            const done = approvedForAiApplyText(
              card?.job.title ?? 'job',
              result,
              card?.job.country,
            );
            toast(done.text, done.tone);
          }
          onApplied();
        }
        // The deck server-side excludes anything already decided on, so an
        // emptied stack means the next batch is a fresh fetch rather than a dead end.
        if (remaining.length === 0) load();
        return true;
      } catch (err) {
        setDecideError(err instanceof Error ? err.message : 'Could not record your decision');
        return false;
      } finally {
        decisionPending.current = false;
        setBusyJobId(null);
      }
    },
    [
      cards,
      cardsRef,
      load,
      onApplied,
      queueAiApply,
      resumeId,
      setBusyJobId,
      setCards,
      setDecideError,
      setDeclined,
      setFly,
      toast,
      undoDecline,
    ],
  );

  const recordDeclineReason = useCallback(
    async (jobId: string, reason: string) => {
      if (declineReasonPending.current.has(jobId)) return;
      setDeclined((prev) =>
        prev?.card.job.id === jobId ? { ...prev, saving: true, error: false } : prev,
      );
      const pending = submitReviewDecision(
        jobId,
        'decline',
        reason,
        undefined,
        resumeId ?? undefined,
      );
      declineReasonPending.current.set(jobId, pending);
      try {
        await pending;
        setDeclined((prev) =>
          prev?.card.job.id === jobId ? { ...prev, reason, saving: false } : prev,
        );
      } catch {
        setDeclined((prev) =>
          prev?.card.job.id === jobId ? { ...prev, saving: false, error: true } : prev,
        );
      } finally {
        if (declineReasonPending.current.get(jobId) === pending) {
          declineReasonPending.current.delete(jobId);
        }
      }
    },
    [resumeId, setDeclined],
  );

  /**
   * A decision with its fly-out: the card leaves at once and comes back on
   * failure. False when another decision is still in flight (nothing started).
   */
  const play = useCallback(
    (jobId: string, decision: Decision): boolean => {
      if (decisionPending.current) return false;
      const active = document.activeElement;
      refocusNextCard.current =
        active instanceof Element && active.closest('.jobs-game-card') !== null;
      refocusAction.current =
        active instanceof HTMLElement && active.classList.contains('jobs-game-btn')
          ? (active.dataset.kind ?? null)
          : null;
      setFly({ jobId, dir: FLY_FOR[decision] });
      void decide(jobId, decision).then((ok) => {
        if (ok) return;
        refocusNextCard.current = false;
        refocusAction.current = null;
        setFly(null);
        swipeReset.current();
      });
      return true;
    },
    [decide, setFly],
  );

  const approveAll = useCallback(async () => {
    setConfirmAll(false);
    if (decisionPending.current || visibleCards.length === 0) return;
    decisionPending.current = true;
    setBusyJobId('all');
    setDecideError(null);
    try {
      let count = 0;
      let notQueued = 0;
      for (const card of visibleCards) {
        if (queueAiApply) {
          const result = await submitReviewDecision(card.job.id, 'apply', undefined, true);
          if (result && !result.queued) notQueued++;
        } else {
          await submitReviewDecision(card.job.id, 'apply');
        }
        count++;
        // Drop each approved card at once: if a later one fails, "Approve all"
        // must not resubmit (and re-queue AI Apply for) the ones already done.
        const doneId = card.job.id;
        setCards((prev) => prev.filter((c) => c.job.id !== doneId));
      }
      track('jobs_job_save', { signed_in: 'yes' });
      toast(
        !queueAiApply
          ? `Saved ${count} jobs to tracker.`
          : notQueued === 0
            ? `Approved ${count} jobs for AI Apply.`
            : `Approved ${count} jobs: ${count - notQueued} queued for AI Apply, ${notQueued} saved to your tracker without it.`,
        notQueued === 0 ? 'good' : 'info',
      );
      onApplied();
      load();
    } catch (err) {
      setDecideError(err instanceof Error ? err.message : 'Could not complete approving all');
      load();
    } finally {
      decisionPending.current = false;
      setBusyJobId(null);
    }
  }, [
    load,
    onApplied,
    queueAiApply,
    setBusyJobId,
    setCards,
    setConfirmAll,
    setDecideError,
    toast,
    visibleCards,
  ]);

  // The deck can share a page with other work (AI Apply's Apply tab): keys reach it
  // only while it is on screen, so a key pressed further down never spends a credit.
  const deckOnScreen = useRef(true);
  const hasDeck = visibleCards.length > 0 && !loading;
  useEffect(() => {
    deckOnScreen.current = true;
    const deck = hasDeck ? document.querySelector('.jobs-game') : null;
    if (!deck || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (entry) deckOnScreen.current = entry.isIntersecting;
    });
    observer.observe(deck);
    return () => observer.disconnect();
  }, [hasDeck]);

  // Keyboard shortcuts for rapid triage — ← decline, → approve, S later, Enter/O inspect.
  // Guarded so typing in a field never fires a decision.
  useEffect(() => {
    const top = visibleCards[0];
    // While a fresh hand loads the old top card is off screen; it is not the player's pick.
    if (!top || loading) return;
    const onKey = (event: KeyboardEvent) => {
      // A held key auto-repeats: one press is one decision, never a run of approvals.
      if (event.repeat || busyJobId || event.defaultPrevented) return;
      // Never hijack native browser/OS shortcuts (⌘←, Ctrl+→, Alt+S, …).
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(document.activeElement)) return;
      if (event.target instanceof Element && isTypingTarget(event.target)) return;
      if (event.target instanceof Element && event.target.closest(KEY_OWNERS)) return;
      // A focused control outside the deck (a stat pill, a nav link) keeps its keys:
      // only the deck itself, or nothing in particular, takes a decision.
      if (
        event.target instanceof Element &&
        event.target.closest(OUTSIDE_CONTROL) &&
        !event.target.closest('.jobs-game')
      ) {
        return;
      }
      if (document.querySelector(KEY_CAPTURING_LAYERS)) return;
      const inDeck = event.target instanceof Element && event.target.closest('.jobs-game');
      if (!inDeck && !deckOnScreen.current) return;
      // Deciding "approve all" is pending: no single-card decision underneath it.
      if (confirmAllRef.current) return;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        play(top.job.id, 'decline');
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        play(top.job.id, 'apply');
      } else if (event.key === 's' || event.key === 'S') {
        event.preventDefault();
        play(top.job.id, 'skip');
      } else if (event.key === 'Enter' || event.key === 'o' || event.key === 'O') {
        if (
          event.target instanceof HTMLButtonElement ||
          event.target instanceof HTMLAnchorElement
        ) {
          return;
        }
        event.preventDefault();
        onOpenJob(top.job.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visibleCards, loading, busyJobId, play, onOpenJob, confirmAllRef]);

  return {
    swipeReset,
    refocusNextCard,
    refocusAction,
    undoDecline,
    recordDeclineReason,
    play,
    approveAll,
  };
}
