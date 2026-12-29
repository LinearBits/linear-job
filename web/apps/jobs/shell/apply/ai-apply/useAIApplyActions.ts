import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { notifyCreditsChanged } from '@jobs/shell/hub/shared/creditsSignal';
import { companionReady } from '@jobs/shell/hub/shared/companionConnectionIssue';
import type { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';
import {
  cancelAIApplyRun,
  completeAIApplyRun,
  queueAIApply,
  resolveEmailApplyReview,
  retryAIApplyRun,
  saveAIApplySettings,
  type AIApplyOverview,
  type AIApplyRun,
  type AIApplySettingsPatch,
  type AIApplySkip,
} from './aiApplyApi';
import { batchAIApplyRuns, type AIApplyBatchAction } from './aiApplyCockpitApi';
import { newQueueRuns, runnerStartHint } from './aiApplyActions';
import { canRetryRun, errorText, heldCancelText, needsReviewBeforeRetry } from './aiApplyHelpers';
import { queueSkipReason, SKIP_POSSIBLE_PREVIOUS_SUBMIT } from './aiApplyReasonCopy';
import { refreshSearchedRuns } from './useActivitySearch';
import { safeExternalUrl } from '@jobs/lib/utils/url';

export interface AIApplyFlash {
  kind: 'ok' | 'warn' | 'err';
  text: string;
  skipped?: AIApplySkip[];
  /** Puts a run canceled a moment ago back in the queue. */
  undo?: AIApplyRun;
}

interface UseAIApplyActionsArgs {
  bridge: ReturnType<typeof useCompanionBridge>;
  load: (signal?: AbortSignal) => Promise<void>;
  setOverview: Dispatch<SetStateAction<AIApplyOverview | null>>;
  activeLimit: number;
  refreshExpandedActive: (limit: number, incremental?: boolean) => Promise<void>;
  removeEmailReview: (id: string) => void;
  loadEmailReviews: (force?: boolean) => Promise<void>;
}

/** Run lifecycle, queue, email review, settings, and extension runner mutations for AI Apply. */
export function useAIApplyActions({
  bridge,
  load,
  setOverview,
  activeLimit,
  refreshExpandedActive,
  removeEmailReview,
  loadEmailReviews,
}: UseAIApplyActionsArgs) {
  const { queryClient } = useAppRuntime();
  const [busy, setBusy] = useState<string | null>(null);
  const [flash, setFlash] = useState<AIApplyFlash | null>(null);
  const actionPending = useRef(false);

  const act = useCallback(
    async (
      key: string,
      fn: () => Promise<
        | string
        | { text: string; kind?: 'ok' | 'warn'; skipped?: AIApplySkip[]; undo?: AIApplyRun }
        | void
      >,
    ) => {
      if (actionPending.current) return false;
      actionPending.current = true;
      setBusy(key);
      setFlash(null);
      try {
        const message = await fn();
        if (typeof message === 'string') setFlash({ kind: 'ok', text: message });
        else if (message) {
          setFlash({
            kind: message.kind ?? 'ok',
            text: message.text,
            ...(message.skipped ? { skipped: message.skipped } : {}),
            ...(message.undo ? { undo: message.undo } : {}),
          });
        }
        refreshSearchedRuns(queryClient);
        await load();
        return true;
      } catch (err) {
        setFlash({ kind: 'err', text: errorText(err, 'That did not work') });
        return false;
      } finally {
        actionPending.current = false;
        setBusy(null);
      }
    },
    [load, queryClient],
  );

  const updateSettings = useCallback(
    (patch: AIApplySettingsPatch) => {
      void act('settings', async () => {
        const settings = await saveAIApplySettings(patch);
        setOverview((prev) => (prev ? { ...prev, settings } : prev));
      });
    },
    [act, setOverview],
  );

  const wakeExtensionRunner = useCallback(async () => {
    const state = bridge.state;
    if (!state.installed || !companionReady(state) || state.aiApplyPermission === false) return;
    if (state.aiApplyPauseReason === 'scope') return;
    try {
      if (state.aiApplyEnabled === false && bridge.setAiApplyRunner) {
        await bridge.setAiApplyRunner(true);
      }
      if (bridge.runAiApplyNow) {
        await bridge.runAiApplyNow();
      }
    } catch {
      // Background auto-wake should never interrupt queuing feedback.
    }
  }, [bridge]);

  const handleRunAction = useCallback(
    (run: AIApplyRun, action: 'cancel' | 'retry' | 'complete', confirmNotSubmitted = false) => {
      void act(`${action}:${run.id}`, async () => {
        const title = run.jobTitle || 'the application';
        if (action === 'cancel') {
          const canceled = await cancelAIApplyRun(run.id);
          if (canceled && canceled.status !== 'canceled') {
            if (canceled.channel === 'email') void loadEmailReviews(true);
            return { kind: 'warn', text: heldCancelText(canceled) };
          }
          // A browser run whose application still waits can go straight back in.
          // Undo is a plain retry, so a run that may already have gone through gets no Undo.
          const after = canceled ?? run;
          const undoable =
            run.channel === 'browser' && canRetryRun(after) && !needsReviewBeforeRetry(after);
          return {
            text: `Canceled ${title}.`,
            ...(undoable ? { undo: after } : {}),
          };
        }
        if (action === 'retry') {
          await retryAIApplyRun(run.id, confirmNotSubmitted);
          if (run.channel !== 'email') void wakeExtensionRunner();
          return `${title} is back in the queue.`;
        }
        await completeAIApplyRun(run.id);
        return `Marked ${title} as applied.`;
      }).then((success) => {
        if (success && activeLimit > 100) void refreshExpandedActive(activeLimit, true);
      });
    },
    [act, activeLimit, loadEmailReviews, refreshExpandedActive, wakeExtensionRunner],
  );

  const handleEmailReview = useCallback(
    (id: string, resolution: 'confirmed_sent' | 'confirmed_not_sent', note: string) =>
      act(`email-review:${id}`, async () => {
        await resolveEmailApplyReview(id, resolution, note);
        removeEmailReview(id);
        notifyCreditsChanged();
        await loadEmailReviews(true);
        return 'Email outcome recorded.';
      }),
    [act, loadEmailReviews, removeEmailReview],
  );

  const handleFocusRunTab = useCallback(
    async (run: AIApplyRun) => {
      const focused = (await bridge.focusRunTab?.(run.id)) ?? false;
      if (focused) return;
      const fallbackUrl = safeExternalUrl(run.applyUrl);
      if (fallbackUrl) {
        window.open(fallbackUrl, '_blank', 'noopener,noreferrer');
      }
    },
    [bridge],
  );

  const handleToggleBrowserRunner = useCallback(
    (enabled: boolean) =>
      void act('browser-runner', async () => {
        await bridge.setAiApplyRunner(enabled);
        return enabled
          ? 'Turned on AI Apply runner in this Chrome.'
          : 'Paused AI Apply runner in this Chrome.';
      }),
    [act, bridge],
  );

  const handleAllowConsents = useCallback(
    (run: AIApplyRun) =>
      void act(`consent:${run.id}`, async () => {
        const settings = await saveAIApplySettings({ acceptRequiredConsents: true });
        setOverview((prev) => (prev ? { ...prev, settings } : prev));
        await retryAIApplyRun(run.id, false);
        void wakeExtensionRunner();
        return `Standard privacy notices are allowed. ${run.jobTitle || 'The application'} is back in the queue.`;
      }),
    [act, setOverview, wakeExtensionRunner],
  );

  const answerSaved = useCallback(
    (_question?: string, text = 'Saved answer to your Answer Library.') => {
      setFlash({ kind: 'ok', text });
      refreshSearchedRuns(queryClient);
    },
    [queryClient],
  );

  const queueSavedJobs = useCallback(
    async (applicationIds: string[]) => {
      let queuedRuns: Pick<AIApplyRun, 'id' | 'applicationId'>[] = [];
      let staleIds: string[] = [];
      const success = await act('queue', async () => {
        const out = await queueAIApply({ applicationIds, origin: 'manual' });
        if (out.canceled) return 'AI Apply canceled before queuing.';
        queuedRuns = out.queued.map((run) => ({
          id: run.id,
          applicationId: run.applicationId,
        }));
        staleIds = out.skipped
          .filter((item) =>
            ['already applied', 'application not found', 'invalid application id'].includes(
              item.reason,
            ),
          )
          .map((item) => item.id);
        notifyCreditsChanged();
        const created = newQueueRuns(out);
        const alreadyOpen = out.queued.length - created.length;
        const sentByEmail = created.filter(
          (run) => run.channel === 'email' && run.status === 'submitted',
        ).length;
        const waiting = created.length - sentByEmail;
        const forBrowser = created.filter((run) => run.channel !== 'email').length;
        if (forBrowser) void wakeExtensionRunner();
        const summary = [
          sentByEmail
            ? `Sent ${sentByEmail} application${sentByEmail === 1 ? '' : 's'} by email`
            : '',
          waiting ? `Queued ${waiting} application${waiting === 1 ? '' : 's'}` : '',
          alreadyOpen
            ? `${alreadyOpen} application${alreadyOpen === 1 ? '' : 's'} already in AI Apply`
            : '',
          runnerStartHint(bridge.state, forBrowser),
        ]
          .filter(Boolean)
          .join('. ');
        return {
          text: `${summary || 'No new applications queued'}.${out.skipped.length ? ` Skipped ${out.skipped.length}.` : ''}`,
          kind: out.skipped.length ? ('warn' as const) : ('ok' as const),
          skipped: out.skipped,
        };
      });
      return success ? { queuedRuns, staleIds } : { queuedRuns: [], staleIds: [] };
    },
    [act, bridge.state, wakeExtensionRunner],
  );

  /** Queues a skipped job again once the candidate vouched for it (cooldown, or not sent before). */
  const forceReapplySkipped = useCallback(
    (item: AIApplySkip) =>
      void act('force-reapply', async () => {
        const unsent = item.reason === SKIP_POSSIBLE_PREVIOUS_SUBMIT;
        const out = await queueAIApply({
          applicationIds: [item.id],
          origin: 'manual',
          ...(unsent ? { confirmNotSubmitted: true } : { forceReapply: true }),
        });
        if (out.canceled) return 'AI Apply canceled before queuing.';
        const title = item.title || 'selected application';
        const [created] = newQueueRuns(out);
        if (created?.channel === 'email' && created.status === 'submitted') {
          return `Sent ${title} by email.`;
        }
        if (created && created.channel !== 'email') void wakeExtensionRunner();
        if (!created && out.queued.length > 0) return `${title} is already in AI Apply.`;
        return out.queued.length > 0
          ? `${unsent ? 'Queued' : 'Re-apply queued for'} ${title}${unsent ? ' again' : ''}.`
          : `${unsent ? 'Could not queue it' : 'Could not override cooldown'}: ${queueSkipReason(out.skipped[0]?.reason ?? 'skipped')}.`;
      }),
    [act, wakeExtensionRunner],
  );

  /** Bulk cancel, retry, or prioritize runs with partial-success reporting. */
  const handleBatchAction = useCallback(
    async (action: AIApplyBatchAction, runIds: string[]) => {
      if (runIds.length === 0) return false;
      const verb =
        action === 'cancel' ? 'Canceled' : action === 'retry' ? 'Re-queued' : 'Prioritized';
      const success = await act(`batch:${action}`, async () => {
        const res = await batchAIApplyRuns(action, runIds);
        if (action !== 'cancel' && res.succeeded.length > 0) void wakeExtensionRunner();
        if (action === 'cancel' && res.succeeded.length > 0) notifyCreditsChanged();
        // An older server counts a run it had to keep open as canceled.
        const held = action === 'cancel' ? res.runs.filter((run) => run.status !== 'canceled') : [];
        if (held.some((run) => run.channel === 'email')) void loadEmailReviews(true);
        const failed = new Map(res.failed.map((item) => [item.id, item.error]));
        for (const run of held) if (!failed.has(run.id)) failed.set(run.id, heldCancelText(run));
        const okCount = res.succeeded.filter((id) => !failed.has(id)).length;
        const failCount = failed.size;
        const [firstError] = failed.values();
        if (okCount === 0 && failCount > 0) {
          return {
            kind: 'warn' as const,
            text: firstError || 'No selected runs could be updated.',
          };
        }
        return {
          kind: failCount > 0 ? ('warn' as const) : ('ok' as const),
          text: `${verb} ${okCount} application${okCount === 1 ? '' : 's'}${failCount > 0 ? ` · ${failCount} skipped (${(firstError || 'check individually').replace(/\.$/, '')})` : ''}.`,
        };
      });
      if (success && activeLimit > 100) void refreshExpandedActive(activeLimit, true);
      return success;
    },
    [act, activeLimit, loadEmailReviews, refreshExpandedActive, wakeExtensionRunner],
  );

  const handlePrioritizeRun = useCallback(
    (run: AIApplyRun) => {
      void handleBatchAction('prioritize', [run.id]);
    },
    [handleBatchAction],
  );

  return {
    busy,
    flash,
    setFlash,
    act,
    updateSettings,
    wakeExtensionRunner,
    handleRunAction,
    handleBatchAction,
    handlePrioritizeRun,
    handleEmailReview,
    handleFocusRunTab,
    handleToggleBrowserRunner,
    handleAllowConsents,
    answerSaved,
    queueSavedJobs,
    forceReapplySkipped,
  };
}
