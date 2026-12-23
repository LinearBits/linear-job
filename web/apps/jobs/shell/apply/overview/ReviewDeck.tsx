import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useActiveRole } from '@jobs/shell/roles/activeRole';
import { PanelLoading } from '../PanelLoading';
import { CheckIcon, CheckCircle2Icon, Loader2Icon, XIcon } from 'lucide-react';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { fetchReviewDeck, type ReviewCard } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { JobsSegmented } from '@jobs/design/components/JobsCommandRow';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import { countLabel } from '@/lib/utils/plural';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { APPLY_BTN_SECONDARY, ApplyErrorNotice } from '../applyUi';
import { useSwipeCard } from './useSwipeCard';
import { fitPercent, MATCH_FLOOR_FILTERS, type DeclinedCard, type Fly } from './reviewDeckHelpers';
import { DeckAction, ReviewDeckGameCard } from './ReviewDeckGameCard';
import { DeclineReasonStrip, UpNext } from './ReviewDeckRails';
import { useReviewDeckActions } from './useReviewDeckActions';

/**
 * The match deck — one big game card at a time. Swipe (or →) approves, swipe
 * left (or ←) declines, S saves it for later, Enter opens the posting. With
 * `queueAiApply`, an approval also dispatches an AI Apply run; otherwise it
 * only drops the job into the tracker as "saved" — nothing is ever sent from
 * here without that flag.
 */
export function ReviewDeck({
  resumeId,
  onOpenJob,
  onApplied,
  onOpenPreferences,
  onOpenResumeTab,
  resumesLoading = false,
  resumesError = null,
  onRetryResumes,
  queueAiApply = false,
  toolbarEnd,
  toolbarMore,
}: {
  resumeId: string | null;
  onOpenJob: (jobId: string) => void;
  onApplied: () => void;
  onOpenPreferences?: () => void;
  onOpenResumeTab?: () => void;
  /** The résumé list is still loading, so a missing `resumeId` is not yet "no résumé". */
  resumesLoading?: boolean;
  /** The résumé list failed to load, so a missing `resumeId` is unknown, not "no résumé". */
  resumesError?: string | null;
  onRetryResumes?: () => void;
  /** Approval immediately dispatches an AI Apply run (the engine is on). */
  queueAiApply?: boolean;
  /** Controls that stay visible at the end of the deck toolbar (engine state, autopilot). */
  toolbarEnd?: ReactNode;
  /**
   * Secondary deck actions (résumé picker, Declined) for the toolbar's "⋯"
   * menu, after the deck's own "Approve all…". Rendered with the menu's close.
   */
  toolbarMore?: (close: () => void) => ReactNode;
}) {
  const signedIn = useSignedIn();
  const [cards, setCards] = useState<ReviewCard[]>([]);
  const cardsRef = useRef(cards);
  cardsRef.current = cards;
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyJobId, setBusyJobId] = useState<string | null>(null);
  const [decideError, setDecideError] = useState<string | null>(null);
  const [declined, setDeclined] = useState<DeclinedCard | null>(null);
  const [minScoreFilter, setMinScoreFilter] = useState<number>(0);
  // "Approve all" queues a real application per card: it asks once more, in the deck.
  const [confirmAll, setConfirmAll] = useState(false);
  const confirmAllRef = useRef<HTMLDivElement>(null);
  // Cancel is the safe default: focus lands there, never on the bulk action.
  useEffect(() => {
    if (confirmAll) {
      confirmAllRef.current?.querySelector<HTMLElement>('[data-confirm-cancel]')?.focus();
    }
  }, [confirmAll]);
  // A fresh hand is a new question: never carry a pending "approve all" over to it.
  useEffect(() => {
    if (loading) setConfirmAll(false);
  }, [loading]);
  const [fly, setFly] = useState<{ jobId: string; dir: Fly } | null>(null);
  // Latest-wins: switching resumes mid-flight must not render the old resume's
  // cards under the new resumeId — decisions would record against the wrong resume.
  const deckRequestRef = useRef(0);

  const activeRole = useActiveRole();
  const load = useCallback(() => {
    const requestID = ++deckRequestRef.current;
    if (!signedIn || !resumeId) {
      setCards([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    fetchReviewDeck(resumeId, 15)
      .then((c) => {
        if (requestID !== deckRequestRef.current) return;
        setCards(c);
        setLoadError(null);
      })
      .catch((err) => {
        if (requestID !== deckRequestRef.current) return;
        setLoadError(err instanceof Error ? err.message : 'Could not load your matches');
      })
      .finally(() => {
        if (requestID === deckRequestRef.current) setLoading(false);
      });
    // The deck follows the role search picked in the sidebar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumeId, signedIn, activeRole?.id]);

  useEffect(() => {
    load();
  }, [load]);

  const visibleCards =
    minScoreFilter > 0
      ? cards.filter((card) => fitPercent(card.match.score) >= minScoreFilter)
      : cards;

  const {
    swipeReset,
    refocusNextCard,
    refocusAction,
    undoDecline,
    recordDeclineReason,
    play,
    approveAll,
  } = useReviewDeckActions({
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
  });

  const topId = visibleCards[0]?.job.id ?? null;
  const swipe = useSwipeCard({
    disabled: busyJobId !== null || topId === null,
    onSwipe: (direction) => {
      // A release while another decision is in flight springs the card back.
      if (!topId || !play(topId, direction === 'right' ? 'apply' : 'decline')) {
        swipeReset.current();
      }
    },
  });
  swipeReset.current = swipe.reset;

  useEffect(() => {
    // A fresh hand's cards land a render before the loader gives way to the deck.
    if (!topId || loading) return;
    const action = refocusAction.current;
    refocusAction.current = null;
    const focusLost = !document.activeElement || document.activeElement === document.body;
    if (action && focusLost) {
      swipe.ref.current
        ?.closest('.jobs-game')
        ?.querySelector<HTMLElement>(`.jobs-game-btn[data-kind="${action}"]`)
        ?.focus();
    }
    if (!refocusNextCard.current) return;
    refocusNextCard.current = false;
    swipe.ref.current?.querySelector<HTMLElement>('button')?.focus();
  }, [topId, loading, refocusAction, refocusNextCard, swipe.ref]);

  if (!resumeId) {
    if (resumesLoading) return <PanelLoading label="Loading your résumés" />;
    if (resumesError) {
      return (
        <div className="mx-auto my-3 w-full max-w-sm">
          <ApplyErrorNotice
            title="Could not load your résumés"
            description={resumesError}
            {...(onRetryResumes ? { onRetry: onRetryResumes } : {})}
          />
        </div>
      );
    }
    return (
      <div className="grid flex-1 place-items-center py-5">
        <JobsEmptyState
          compact
          art="resume"
          title="Add a résumé first"
          hint="The deck scores open tech roles against your résumé. Upload one in Résumé Studio to start swiping."
          actions={
            onOpenResumeTab ? (
              <button
                tabIndex={0}
                type="button"
                onClick={onOpenResumeTab}
                className={APPLY_BTN_SECONDARY}
              >
                Open Résumé Studio
              </button>
            ) : undefined
          }
        />
      </div>
    );
  }

  if (loading) return <PanelLoading label="Loading your matches" />;

  const declineStrip = declined ? (
    <DeclineReasonStrip
      declined={declined}
      onReason={(reason) => void recordDeclineReason(declined.card.job.id, reason)}
      onUndo={() => void undoDecline(declined.card)}
      onDismiss={() => setDeclined(null)}
    />
  ) : null;

  if (loadError && cards.length === 0) {
    return (
      <div className="mx-auto my-3 w-full max-w-sm">
        <ApplyErrorNotice
          title="Could not load your matches"
          description={loadError}
          onRetry={load}
        />
      </div>
    );
  }

  const current = visibleCards[0];
  const floorCounts = MATCH_FLOOR_FILTERS.map((floor) =>
    floor === 0
      ? cards.length
      : cards.filter((card) => fitPercent(card.match.score) >= floor).length,
  );

  const canApproveAll = queueAiApply && visibleCards.length > 1;
  const showConfirmAll = confirmAll && canApproveAll;

  // Secondary deck actions behind one "⋯": Approve all (it asks again), then the host's.
  const moreMenu =
    canApproveAll || toolbarMore ? (
      <MoreMenu label="More deck actions" iconOnly width={280}>
        {(close) => (
          <>
            {canApproveAll ? (
              <MenuItem
                icon={CheckCircle2Icon}
                label={`Approve all (${visibleCards.length})…`}
                hint="Asks first — queues AI Apply for every card"
                disabled={busyJobId !== null}
                close={close}
                opensDialog
                onClick={() => setConfirmAll(true)}
              />
            ) : null}
            {toolbarMore?.(close)}
          </>
        )}
      </MoreMenu>
    ) : null;

  const confirmAllStrip = showConfirmAll ? (
    <div
      ref={confirmAllRef}
      role="group"
      aria-label="Confirm approve all"
      className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--jobs-hairline)] bg-panel px-3 py-2"
    >
      <p className="min-w-0 flex-1 text-[length:var(--fs-xs)] text-ink">
        {visibleCards.length === 1
          ? 'Approve 1 match'
          : `Approve all ${countLabel(visibleCards.length, 'match', 'matches')}`}
        {minScoreFilter > 0 ? ` at ${minScoreFilter}%+ fit` : ''}? AI Apply queues an application
        for each one.
      </p>
      <button
        tabIndex={0}
        type="button"
        className="jobs-btn-soft"
        data-confirm-cancel
        onClick={() => setConfirmAll(false)}
      >
        Cancel
      </button>
      <button
        tabIndex={0}
        type="button"
        className="jobs-btn-hue"
        disabled={busyJobId !== null}
        onClick={() => void approveAll()}
      >
        <CheckCircle2Icon className="h-3.5 w-3.5" aria-hidden />
        Approve {visibleCards.length} &amp; queue
      </button>
    </div>
  ) : null;

  const toolbar = (
    <div className="jobs-deck-toolbar">
      {/* The fit filter's badges carry the counts; no separate "N to review" pill. */}
      {cards.length > 0 ? (
        <JobsSegmented
          label="Filter matches by fit"
          size="sm"
          value={String(minScoreFilter)}
          onChange={(id) => {
            setConfirmAll(false);
            setMinScoreFilter(Number(id));
          }}
          options={MATCH_FLOOR_FILTERS.map((floor, index) => ({
            id: String(floor),
            label: floor === 0 ? 'All' : `${floor}%+`,
            badge: floorCounts[index],
          }))}
        />
      ) : null}
      <div className="jobs-deck-toolbar__end">
        {toolbarEnd}
        {moreMenu}
      </div>
    </div>
  );

  if (cards.length === 0) {
    return (
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        {toolbarEnd || toolbarMore ? (
          <div className="jobs-deck-toolbar">
            <div className="jobs-deck-toolbar__end">
              {toolbarEnd}
              {moreMenu}
            </div>
          </div>
        ) : null}
        {declineStrip}
        <div className="grid flex-1 place-items-center py-6">
          <JobsEmptyState
            compact
            art="target"
            title="You've cleared the deck"
            hint="No new matches right now. Lower the match floor, broaden titles or locations, or wait for the next sync."
            actions={
              onOpenPreferences ? (
                <button
                  tabIndex={0}
                  type="button"
                  onClick={onOpenPreferences}
                  className={APPLY_BTN_SECONDARY}
                >
                  Adjust preferences
                </button>
              ) : undefined
            }
          />
        </div>
      </div>
    );
  }

  if (!current) {
    return (
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        {toolbar}
        {declineStrip}
        <div className="flex flex-col items-start justify-between gap-2 rounded-lg border border-[var(--jobs-hairline)] bg-panel px-4 py-3 sm:flex-row sm:items-center">
          <p className="text-[length:var(--fs-xs)] text-ink2">
            No queued matches meet the {minScoreFilter}%+ filter ({cards.length} available at lower
            scores).
          </p>
          <button
            tabIndex={0}
            type="button"
            onClick={() => setMinScoreFilter(0)}
            className={APPLY_BTN_SECONDARY}
          >
            Show all ({cards.length})
          </button>
        </div>
      </div>
    );
  }

  const upNext = visibleCards.slice(1);
  const busy = busyJobId === current.job.id;
  const flying = fly?.jobId === current.job.id ? fly.dir : null;
  const pending = (dir: Fly) => busy && flying === dir;
  const approveLabel = queueAiApply ? 'Approve & Apply' : 'Save to tracker';

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {toolbar}
      {confirmAllStrip}
      {decideError && (
        <ApplyErrorNotice title="Could not record your decision" description={decideError} />
      )}
      {/* The card and its rail sit together: no wide empty gutter between them. */}
      <div className="grid min-w-0 items-start gap-4 2xl:grid-cols-[minmax(0,58rem)_minmax(14rem,18rem)] 2xl:justify-center 2xl:gap-6">
        <div className="jobs-game">
          <div className="jobs-game__stack">
            {upNext.length > 0 ? (
              <div aria-hidden className="jobs-game__ghost" data-depth="1" />
            ) : null}
            {upNext.length > 1 ? (
              <div aria-hidden className="jobs-game__ghost" data-depth="2" />
            ) : null}
            <ReviewDeckGameCard
              key={current.job.id}
              card={current}
              cardRef={swipe.ref}
              handlers={swipe.handlers}
              fly={flying}
              approveStamp={queueAiApply ? 'Apply' : 'Save'}
              onOpen={() => onOpenJob(current.job.id)}
            />
          </div>

          <div className="jobs-game-actions" role="group" aria-label="Decide on this match">
            <DeckAction
              kind="decline"
              label="Decline"
              hint="←"
              icon={pending('left') ? Loader2Icon : XIcon}
              spin={pending('left')}
              disabled={busy}
              onClick={() => play(current.job.id, 'decline')}
            />
            <DeckAction
              kind="later"
              label="Skip for now"
              caption="Skip"
              hint="S"
              icon={pending('up') ? Loader2Icon : undefined}
              spin={pending('up')}
              disabled={busy}
              onClick={() => play(current.job.id, 'skip')}
            />
            <DeckAction
              kind="info"
              label="Open details"
              caption="Details"
              hint="↵"
              onClick={() => onOpenJob(current.job.id)}
            />
            <DeckAction
              kind="approve"
              label={approveLabel}
              caption={queueAiApply ? 'Apply' : 'Save'}
              hint="→"
              icon={pending('right') ? Loader2Icon : CheckIcon}
              spin={pending('right')}
              disabled={busy}
              onClick={() => play(current.job.id, 'apply')}
            />
          </div>
          {queueAiApply ? (
            <p className="jobs-game-footnote">
              Applying sends your résumé, drafts a cover letter and answers the application
              questions. You can review every answer after it&apos;s sent.
            </p>
          ) : null}
          {declineStrip ? <div className="w-full max-w-[58rem]">{declineStrip}</div> : null}
        </div>
        <UpNext cards={upNext} onOpenJob={onOpenJob} />
      </div>
    </div>
  );
}
