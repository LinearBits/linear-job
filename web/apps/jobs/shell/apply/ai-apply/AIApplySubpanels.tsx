import { resumeLabel } from '@jobs/shell/resumes/library/resumeSummary';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArchiveXIcon, CheckIcon, FileTextIcon } from 'lucide-react';
import { AIApplyProofModal } from './AIApplyProofModal';
import { AIApplyUpsell } from './AIApplyUpsell';
import { cn } from '@/lib/utils/cn';
import { notifyCreditsChanged } from '@jobs/shell/hub/shared/creditsSignal';
import { MenuItem, MenuLabel } from '@jobs/shell/hub/shared/JobsCondense';
import { SideSheet } from '@jobs/shell/pipeline/SideSheet';
import { APPLY_BTN_SOFT, ApplyErrorNotice } from '../applyUi';
import {
  cancelAIApplyRun,
  canceledReason,
  completeAIApplyRun,
  getAIApplyActivity,
  getAIApplyOverview,
  getEmailApplyReviews,
  resolveEmailApplyReview,
  type AIApplyActivity,
  type AIApplyOverview,
  type AIApplyRun,
  type EmailApplyReview,
} from './aiApplyApi';
import { STATUS_COPY, errorText, stopReason } from './aiApplyHelpers';
import { AI_APPLY_EMAIL_REVIEW_LIVE_LIMIT, AIApplyEmailReviews } from './AIApplyEmailReviews';
import { AccountsCard } from './AIApplySetupPanel';
import { SettingsSection } from './AIApplySettingsUI';
import { APPLY_CARDS, JOBS_PATHS, searchJobPath } from '@jobs/jobsPaths';
import { ExtensionPanel } from '@jobs/shell/hub/shared/ExtensionPanel';
import { useScrollToHashCard } from '../ApplyCard';
import { AutopilotPill } from '../overview/AutopilotPill';
import { DeclinedPanel } from '../overview/DeclinedPanel';
import { ReviewDeck } from '../overview/ReviewDeck';
import { useDeckResume } from '../overview/useDeckResume';

export const IDLE_POLL_MS = 45000;

function olderEmailReview(review: EmailApplyReview, cutoff: EmailApplyReview): boolean {
  const time = Date.parse(review.createdAt);
  const cutoffTime = Date.parse(cutoff.createdAt);
  return time < cutoffTime || (time === cutoffTime && review.id < cutoff.id);
}

export function useEmailApplyReviews(enabled: boolean) {
  const [emailReviews, setEmailReviews] = useState<EmailApplyReview[]>([]);
  const emailReviewsRef = useRef(emailReviews);
  emailReviewsRef.current = emailReviews;
  const [emailReviewHasMore, setEmailReviewHasMore] = useState(false);
  const [emailReviewError, setEmailReviewError] = useState('');
  const [emailReviewMoreError, setEmailReviewMoreError] = useState('');
  const [emailReviewLoading, setEmailReviewLoading] = useState(false);
  const [emailReviewLoadingMore, setEmailReviewLoadingMore] = useState(false);
  const emailReviewRequest = useRef(0);
  const emailReviewMorePending = useRef(false);

  const loadEmailReviews = useCallback(async (preserveOlder = false) => {
    const request = ++emailReviewRequest.current;
    const previousReviews = emailReviewsRef.current;
    const loadedCount = preserveOlder ? previousReviews.length : 0;
    const refreshLimit =
      loadedCount > 50 ? Math.min(loadedCount, AI_APPLY_EMAIL_REVIEW_LIVE_LIMIT) : undefined;
    emailReviewMorePending.current = false;
    setEmailReviewLoading(true);
    setEmailReviewLoadingMore(false);
    try {
      const page = await getEmailApplyReviews(undefined, refreshLimit);
      if (request !== emailReviewRequest.current) return;
      const freshIds = new Set(page.reviews.map((review) => review.id));
      const cutoff = page.reviews.at(-1);
      const deepIds = new Set(
        previousReviews.slice(AI_APPLY_EMAIL_REVIEW_LIVE_LIMIT).map((review) => review.id),
      );
      const keepDeepSnapshot =
        loadedCount > AI_APPLY_EMAIL_REVIEW_LIVE_LIMIT &&
        page.hasMore &&
        cutoff &&
        page.reviews.some((review) => deepIds.has(review.id));
      if (keepDeepSnapshot && cutoff) {
        setEmailReviews((previous) => {
          return [
            ...page.reviews,
            ...previous
              .slice(AI_APPLY_EMAIL_REVIEW_LIVE_LIMIT)
              .filter((review) => !freshIds.has(review.id) && olderEmailReview(review, cutoff)),
          ];
        });
      } else {
        setEmailReviews(page.reviews);
        setEmailReviewHasMore(page.hasMore);
      }
      setEmailReviewError('');
      setEmailReviewMoreError('');
    } catch {
      if (request !== emailReviewRequest.current) return;
      setEmailReviewError('Email reviews could not be loaded. Try again.');
    } finally {
      if (request === emailReviewRequest.current) setEmailReviewLoading(false);
    }
  }, []);

  const loadMoreEmailReviews = useCallback(async (): Promise<boolean> => {
    const last = emailReviews.at(-1);
    if (!last || !emailReviewHasMore || emailReviewLoading || emailReviewMorePending.current) {
      return false;
    }
    const request = ++emailReviewRequest.current;
    emailReviewMorePending.current = true;
    setEmailReviewLoadingMore(true);
    try {
      const page = await getEmailApplyReviews({ at: last.createdAt, id: last.id });
      if (request !== emailReviewRequest.current) return false;
      setEmailReviews((previous) => {
        const seen = new Set(previous.map((review) => review.id));
        return [...previous, ...page.reviews.filter((review) => !seen.has(review.id))];
      });
      setEmailReviewHasMore(page.hasMore);
      setEmailReviewMoreError('');
      return true;
    } catch {
      if (request === emailReviewRequest.current) {
        setEmailReviewMoreError('Older email reviews could not be loaded. Try again.');
      }
      return false;
    } finally {
      if (request === emailReviewRequest.current) {
        emailReviewMorePending.current = false;
        setEmailReviewLoadingMore(false);
      }
    }
  }, [emailReviews, emailReviewHasMore, emailReviewLoading]);

  useEffect(() => {
    if (!enabled) return;
    void loadEmailReviews();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void loadEmailReviews(true);
    };
    const timer = window.setInterval(onVisible, IDLE_POLL_MS);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled, loadEmailReviews]);

  const removeEmailReview = useCallback((id: string) => {
    setEmailReviews((previous) => previous.filter((review) => review.id !== id));
  }, []);

  return {
    emailReviews,
    emailReviewHasMore,
    emailReviewError,
    emailReviewMoreError,
    emailReviewLoading,
    emailReviewLoadingMore,
    loadEmailReviews,
    loadMoreEmailReviews,
    removeEmailReview,
  };
}

export function AIApplyGatedWorkspace({
  signedIn,
  showPlanGate = true,
}: {
  signedIn: boolean;
  showPlanGate?: boolean;
}) {
  const {
    emailReviews,
    emailReviewHasMore,
    emailReviewError,
    emailReviewMoreError,
    emailReviewLoading,
    emailReviewLoadingMore,
    loadEmailReviews,
    loadMoreEmailReviews,
    removeEmailReview,
  } = useEmailApplyReviews(signedIn);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');
  const [savedOverview, setSavedOverview] = useState<AIApplyOverview | null>(null);
  const [fallbackActivity, setFallbackActivity] = useState<AIApplyActivity | null>(null);
  const [readError, setReadError] = useState('');
  const [runLimit, setRunLimit] = useState(15);
  const [proofRunId, setProofRunId] = useState<string | null>(null);
  const actionPending = useRef(false);
  // "Use in the extension" (Profile & answers) links here: the extension's
  // autofill is not a Pro feature, so its setup stays reachable under the wall.
  const [gatedParams] = useSearchParams();
  const showExtensionSetup = signedIn && showPlanGate && gatedParams.get('view') === 'setup';
  useScrollToHashCard();

  const loadSavedOverview = useCallback(async () => {
    if (!signedIn) {
      setSavedOverview(null);
      setFallbackActivity(null);
      setReadError('');
      return;
    }
    try {
      const next = await getAIApplyOverview();
      setSavedOverview(next);
      setFallbackActivity(null);
      setReadError('');
    } catch {
      try {
        setFallbackActivity(await getAIApplyActivity());
        setReadError('Could not load the saved site accounts.');
      } catch {
        setReadError('Could not load saved activity or site accounts.');
      }
    }
  }, [signedIn]);

  useEffect(() => {
    void loadSavedOverview();
  }, [loadSavedOverview]);

  const handleEmailReview = useCallback(
    async (id: string, resolution: 'confirmed_sent' | 'confirmed_not_sent', note: string) => {
      if (actionPending.current) return false;
      actionPending.current = true;
      setBusy(`email-review:${id}`);
      try {
        await resolveEmailApplyReview(id, resolution, note);
        removeEmailReview(id);
        notifyCreditsChanged();
        await loadEmailReviews(true);
        setActionError('');
        return true;
      } catch {
        setActionError('Could not record the email outcome. Try again.');
        return false;
      } finally {
        actionPending.current = false;
        setBusy(null);
      }
    },
    [loadEmailReviews, removeEmailReview],
  );

  const handleDowngradedRun = useCallback(
    async (run: AIApplyRun, action: 'cancel' | 'complete') => {
      if (actionPending.current) return;
      actionPending.current = true;
      setBusy(`${action}:${run.id}`);
      try {
        const settled = await (action === 'cancel'
          ? cancelAIApplyRun(run.id)
          : completeAIApplyRun(run.id));
        const replace = (item: AIApplyRun) => (item.id === run.id ? settled : item);
        setSavedOverview((value) => (value ? { ...value, runs: value.runs.map(replace) } : value));
        setFallbackActivity((value) =>
          value ? { ...value, runs: value.runs.map(replace) } : value,
        );
        if (action === 'cancel' && settled?.reason === 'email-review') void loadEmailReviews(true);
        notifyCreditsChanged();
        setActionError('');
      } catch (err) {
        setActionError(
          errorText(
            err,
            action === 'cancel'
              ? 'Could not cancel that run. Try again.'
              : 'Could not mark that run as applied. Try again.',
          ),
        );
      } finally {
        actionPending.current = false;
        setBusy(null);
      }
    },
    [loadEmailReviews],
  );

  const savedRuns = fallbackActivity?.runs ?? savedOverview?.runs ?? [];
  const savedAccounts = savedOverview?.accounts ?? [];
  const hasSavedState = savedRuns.length > 0 || savedAccounts.length > 0;

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col gap-3 overflow-y-auto">
      {signedIn ? (
        <AIApplyEmailReviews
          reviews={emailReviews}
          hasMore={emailReviewHasMore}
          error={emailReviewError}
          moreError={emailReviewMoreError}
          busy={busy}
          refreshing={emailReviewLoading}
          loadingMore={emailReviewLoadingMore}
          onRefresh={() => void loadEmailReviews()}
          onLoadMore={loadMoreEmailReviews}
          onResolve={handleEmailReview}
        />
      ) : null}
      {actionError ? (
        <p role="alert" className="text-sm text-bad">
          {actionError}
        </p>
      ) : null}
      {showPlanGate ? (
        <AIApplyUpsell
          title="Unlock AI Apply"
          lede="You pick the jobs. AI Apply fills in and submits each application on the employer's site, from your own apply address."
        />
      ) : null}
      {showExtensionSetup ? (
        <div id={APPLY_CARDS.extension.id} className="min-w-0 scroll-mt-3">
          <ExtensionPanel aiApply />
        </div>
      ) : null}
      {readError ? (
        <ApplyErrorNotice
          title="Saved AI Apply data is incomplete"
          description={readError}
          onRetry={() => void loadSavedOverview()}
        />
      ) : null}
      {signedIn && hasSavedState ? (
        <section
          aria-label="Saved AI Apply history and site accounts"
          className="mx-auto flex w-full max-w-3xl flex-col gap-6"
        >
          {savedRuns.length > 0 ? (
            <SettingsSection title="Earlier runs" help="Still yours to view, cancel or remove.">
              <ul className="flex flex-col divide-y divide-[var(--jobs-hairline)]">
                {savedRuns.slice(0, runLimit).map((run) => {
                  const open = ['queued', 'running', 'needs_user'].includes(run.status);
                  return (
                    <li
                      key={run.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-[length:var(--fs-xs)]"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-ink">
                          {run.jobTitle || 'Application run'}
                          {run.jobCompany ? ` · ${run.jobCompany}` : ''}
                        </p>
                        <p className="text-[12px] text-ink3">
                          {STATUS_COPY[run.status]?.label ?? run.status}
                          {run.reason
                            ? ` · ${run.status === 'canceled' ? canceledReason(run.reason) : stopReason(run)}`
                            : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {run.status === 'submitted' ? (
                          <button
                            tabIndex={0}
                            type="button"
                            className={APPLY_BTN_SOFT}
                            onClick={() => setProofRunId(run.id)}
                          >
                            View proof
                          </button>
                        ) : null}
                        {run.status === 'needs_user' && run.reason === 'uncertain-submit' ? (
                          <button
                            tabIndex={0}
                            type="button"
                            className={APPLY_BTN_SOFT}
                            disabled={busy !== null}
                            onClick={() => void handleDowngradedRun(run, 'complete')}
                          >
                            Mark as applied
                          </button>
                        ) : null}
                        {open ? (
                          <button
                            tabIndex={0}
                            type="button"
                            className={APPLY_BTN_SOFT}
                            disabled={busy !== null}
                            onClick={() => void handleDowngradedRun(run, 'cancel')}
                          >
                            Cancel
                          </button>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
              {savedRuns.length > runLimit ? (
                <div className="px-3.5 py-2">
                  <button
                    tabIndex={0}
                    type="button"
                    className={APPLY_BTN_SOFT}
                    onClick={() => setRunLimit((limit) => limit + 15)}
                  >
                    Show more runs
                  </button>
                </div>
              ) : null}
            </SettingsSection>
          ) : null}
          {savedAccounts.length > 0 ? (
            <AccountsCard
              accounts={savedAccounts}
              hasSharedPassword={Boolean(
                savedOverview?.identity.hasCustomPassword &&
                !savedOverview?.identity.sharedPasswordWeak,
              )}
              secretsReady={savedOverview?.identity.secretsReady ?? false}
              onChanged={() => void loadSavedOverview()}
            />
          ) : null}
        </section>
      ) : null}
      {proofRunId ? (
        <AIApplyProofModal
          runId={proofRunId}
          isOpen={Boolean(proofRunId)}
          onClose={() => setProofRunId(null)}
        />
      ) : null}
    </div>
  );
}

/**
 * The match deck view: big game cards scored against the chosen résumé. Swipe
 * right approves (and queues AI Apply while the engine is on), left declines.
 * Declined jobs and the review autopilot sit in the deck's own toolbar.
 */
export function MatchDeckPanel({
  engineOn,
  onApplied,
  onOpenSetup,
  onOpenEngineSwitch,
}: {
  engineOn: boolean;
  onApplied: () => void;
  onOpenSetup: () => void;
  onOpenEngineSwitch: () => void;
}) {
  const navigate = useNavigate();
  const [declinedOpen, setDeclinedOpen] = useState(false);
  // An undo in the Declined sheet returns the job to the server's deck; deal a
  // fresh hand when the sheet closes so it shows up.
  const [deckEpoch, setDeckEpoch] = useState(0);
  const undoneInSheet = useRef(false);
  const {
    resumes,
    resumeId,
    setResumeId,
    loading: resumesLoading,
    error: resumesError,
    retry: retryResumes,
  } = useDeckResume();
  const openJob = useCallback((jobId: string) => void navigate(searchJobPath(jobId)), [navigate]);

  return (
    <section aria-label="Match deck" className="min-w-0">
      <ReviewDeck
        key={`${resumeId ?? 'no-resume'}:${deckEpoch}`}
        resumeId={resumeId}
        queueAiApply
        onOpenJob={openJob}
        onApplied={() => {
          notifyCreditsChanged();
          onApplied();
        }}
        onOpenPreferences={onOpenSetup}
        onOpenResumeTab={() => void navigate(JOBS_PATHS.resumes)}
        resumesLoading={resumesLoading}
        resumesError={resumesError}
        onRetryResumes={retryResumes}
        toolbarEnd={
          <>
            {!engineOn ? (
              <button
                tabIndex={0}
                type="button"
                data-hue="amber"
                className="jobs-stat jobs-stat--action"
                onClick={onOpenEngineSwitch}
                title="AI Apply is paused; swiping right turns it on and queues the role, or click to adjust automation."
              >
                <span aria-hidden className="jobs-stat__dot" />
                <span className="jobs-stat__label">Engine paused · swipe queues &amp; resumes</span>
              </button>
            ) : null}
            <AutopilotPill />
          </>
        }
        toolbarMore={(close) => (
          <>
            <MenuItem
              icon={ArchiveXIcon}
              label="Declined jobs"
              hint="Undo a decline to deal it back in"
              close={close}
              opensDialog
              onClick={() => setDeclinedOpen(true)}
            />
            {resumes.length > 1 ? (
              <>
                <MenuLabel>Matching for</MenuLabel>
                {resumes.map((resume) => {
                  const selected = resume.id === resumeId;
                  return (
                    <button
                      tabIndex={0}
                      key={resume.id}
                      type="button"
                      data-option
                      aria-pressed={selected}
                      onClick={() => {
                        setResumeId(resume.id);
                        close();
                      }}
                      className={cn(
                        'flex min-h-8 w-full items-center gap-2 rounded-lg px-2 text-left text-[length:var(--fs-xs)] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jh-glow)]',
                        selected
                          ? 'bg-[var(--jobs-muted-fill)] font-medium text-ink'
                          : 'text-ink2 hover:bg-[var(--jobs-muted-fill)] hover:text-ink',
                      )}
                    >
                      <FileTextIcon className="size-3.5 shrink-0 text-ink3" aria-hidden />
                      <span className="min-w-0 flex-1 truncate">{resumeLabel(resume)}</span>
                      {selected ? (
                        <CheckIcon className="size-3.5 shrink-0 text-ink2" aria-hidden />
                      ) : null}
                    </button>
                  );
                })}
              </>
            ) : null}
          </>
        )}
      />
      {declinedOpen ? (
        <SideSheet
          title="Declined jobs"
          subtitle="Undo a decline to put the job back in your deck"
          icon={ArchiveXIcon}
          onClose={() => {
            setDeclinedOpen(false);
            if (undoneInSheet.current) {
              undoneInSheet.current = false;
              setDeckEpoch((value) => value + 1);
            }
          }}
        >
          <DeclinedPanel
            onOpenJob={openJob}
            onUndone={() => {
              undoneInSheet.current = true;
            }}
          />
        </SideSheet>
      ) : null}
    </section>
  );
}
