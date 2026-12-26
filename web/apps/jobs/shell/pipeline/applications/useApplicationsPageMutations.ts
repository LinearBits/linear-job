import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { requestConfirm } from '@/lib/chrome/confirmDialogStore';
import { useToast } from '@linearbits/shared/ui/toast';
import { useUpgradeCheckout } from '@jobs/hooks/useUpgradeCheckout';
import {
  AI_APPLY_CHANGED_EVENT,
  dispatchAIApply,
  formatDispatchToast,
  isAIApplyUpgradeError,
} from '@jobs/shell/apply/ai-apply/aiApplyActions';
import {
  getAIApplyOpenApplications,
  type AIApplyOpenApplication,
} from '@jobs/shell/apply/ai-apply/aiApplyApi';
import { subscribeApplicationEvents } from './applicationEvents';
import type { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';
import type { Application, ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import {
  stageOf,
  statusLabel,
  type PipelineStage,
} from '@jobs/shell/hub/applications/pipelineMeta';
import { applicationTitle } from './applicationText';
import { formatWake } from './trackerSnooze';
import type { PipelineApplications } from './pipelineTypes';

export function useApplicationsAIApply({
  canAutoApply,
  aiApplyLocked,
  bridge,
}: {
  canAutoApply: boolean;
  aiApplyLocked: boolean;
  bridge: ReturnType<typeof useCompanionBridge>;
}) {
  const runtime = useAppRuntime();
  const { push } = useToast();
  const [emptyRuns] = useState<ReadonlyMap<string, AIApplyOpenApplication>>(() => new Map());
  const [aiApplyingAppId, setAiApplyingAppId] = useState<string | null>(null);
  const { startUpgrade: startAIApplyUpgrade, available: aiApplyUpgradeAvailable } =
    useUpgradeCheckout('auto_apply', 'applications-tracker');

  const aiQueuedQuery = useQuery(
    {
      queryKey: ['jobs', 'ai-apply-open-applications'],
      queryFn: async () =>
        new Map((await getAIApplyOpenApplications()).map((run) => [run.applicationId, run])),
      enabled: canAutoApply,
      staleTime: 0,
    },
    runtime.queryClient,
  );
  const aiOpenRuns = canAutoApply ? (aiQueuedQuery.data ?? emptyRuns) : emptyRuns;
  const refetchQueued = aiQueuedQuery.refetch;

  useEffect(() => {
    if (!canAutoApply) return;
    const refresh = () => void refetchQueued();
    window.addEventListener(AI_APPLY_CHANGED_EVENT, refresh);
    const stop = subscribeApplicationEvents((event) => {
      if (event.kind === 'resync' || event.change.source === 'ai-apply') refresh();
    }, runtime);
    return () => {
      stop();
      window.removeEventListener(AI_APPLY_CHANGED_EVENT, refresh);
    };
  }, [canAutoApply, refetchQueued, runtime]);

  const handleQuickAIApply = useCallback(
    async (app: Application) => {
      if (aiApplyLocked) {
        if (aiApplyUpgradeAvailable) startAIApplyUpgrade();
        else push('AI Apply is a Pro feature. Upgrade to Pro to automate applications.', 'info');
        return;
      }
      setAiApplyingAppId(app.id);
      try {
        const result = await dispatchAIApply({
          applicationIds: [app.id],
          autoEnableIfPaused: true,
          bridge,
        });
        const run = result.queued.find((item) => item.applicationId === app.id);
        if (run && !['submitted', 'failed', 'canceled'].includes(run.status)) {
          runtime.queryClient.setQueryData<Map<string, AIApplyOpenApplication>>(
            ['jobs', 'ai-apply-open-applications'],
            (prev) =>
              new Map(prev).set(app.id, {
                applicationId: app.id,
                runId: run.id,
                status: run.status,
              }),
          );
        }
        const toast = formatDispatchToast(result);
        push(toast.text, toast.tone);
      } catch (err) {
        if (isAIApplyUpgradeError(err) && aiApplyUpgradeAvailable) {
          startAIApplyUpgrade();
        } else {
          push('Could not queue AI Apply.', 'bad');
        }
      } finally {
        setAiApplyingAppId((prev) => (prev === app.id ? null : prev));
      }
    },
    [
      aiApplyLocked,
      aiApplyUpgradeAvailable,
      bridge,
      push,
      runtime.queryClient,
      startAIApplyUpgrade,
    ],
  );

  const handleQuickAIApplyClick = useCallback(
    (app: Application) => {
      void handleQuickAIApply(app);
    },
    [handleQuickAIApply],
  );

  return {
    aiOpenRuns,
    aiApplyingAppId,
    handleQuickAIApplyClick,
  };
}

export function useApplicationsPageMoves({
  pipeline,
  aiOpenRuns,
  snooze,
  wake,
  setShowPeripheral,
  setSelectedIds,
  setAnnouncement,
}: {
  pipeline: PipelineApplications;
  aiOpenRuns: ReadonlyMap<string, AIApplyOpenApplication>;
  snooze: (id: string, days: number) => string;
  wake: (id: string) => void;
  setShowPeripheral: (show: boolean) => void;
  setSelectedIds: React.Dispatch<React.SetStateAction<Set<string>>>;
  setAnnouncement: (message: string) => void;
}) {
  const { push } = useToast();
  // Undo reads the rows and AI Apply queue as they are when it is clicked, not when the move ran.
  const rowsRef = useRef(pipeline.applications);
  rowsRef.current = pipeline.applications;
  const aiQueuedRef = useRef(aiOpenRuns);
  aiQueuedRef.current = aiOpenRuns;

  /**
   * Whether a stage move can be put back by a plain move. Not when the server
   * did more than change the stage: the first move to Applied stamps the
   * applied date, and leaving Saved cancels any queued AI Apply run; moving
   * back would undo neither.
   */
  const undoBlocker = useCallback(
    (app: Application, status: ApplicationStatus): 'dated' | 'ai' | 'saved' | null => {
      if (status === 'applied' && !app.appliedAt) return 'dated';
      if (status !== 'saved' && aiQueuedRef.current.has(app.id)) return 'ai';
      if (app.status === 'saved') return 'saved';
      return null;
    },
    [],
  );

  const moveRef = useRef<
    (app: Application, status: ApplicationStatus, options?: { undo?: boolean }) => Promise<boolean>
  >(async () => false);

  const move = useCallback(
    async (app: Application, status: ApplicationStatus, { undo = true } = {}): Promise<boolean> => {
      if (app.status === status) return false;
      if (app.status === 'tentative') {
        push('Open this tentative entry and review its details before moving it.', 'info');
        return false;
      }
      const blocker = undoBlocker(app, status);
      const result = await pipeline.move(app.id, status);
      const name = applicationTitle(app);
      if (!result.ok) {
        push(result.error, 'bad');
        setAnnouncement(`Could not move ${name}.`);
        return false;
      }
      if (result.resolution === 'theirs') {
        const kept = `Kept the stage ${name} was given elsewhere.`;
        push(kept, 'info');
        setAnnouncement(kept);
        return false;
      }
      if (stageOf(status).id === 'saved' || stageOf(status).id === 'closed')
        setShowPeripheral(true);
      setAnnouncement(`Moved ${name} to ${statusLabel(status)}.`);
      if (!undo) return true;
      if (status === 'rejected') {
        push(`Moved ${name} to Closed as rejected.`, 'info', {
          label: 'Mark withdrawn',
          onClick: () => {
            // Like Undo: only a role still where this move put it is changed.
            const current = rowsRef.current.find((row) => row.id === app.id);
            if (!current || current.status !== status) {
              push(`${name} has moved since, so it was not marked withdrawn.`, 'info');
              return;
            }
            void moveRef.current(current, 'withdrawn', { undo: false });
          },
        });
        return true;
      }
      if (blocker) {
        // No Undo: say what the move did that a move back would not reverse.
        push(
          blocker === 'dated'
            ? `Moved ${name} to Applied and dated it today.`
            : blocker === 'ai'
              ? `Moved ${name} to ${statusLabel(status)}. Its queued AI Apply run was canceled.`
              : `Moved ${name} to ${statusLabel(status)}.`,
          'info',
        );
        return true;
      }
      // A drag or a stage pick lands on the server at once; the toast puts it back.
      const previous = app.status;
      push(`Moved ${name} to ${statusLabel(status)}.`, 'info', {
        label: 'Undo',
        onClick: () => {
          const current = rowsRef.current.find((row) => row.id === app.id);
          if (!current || current.status !== status) {
            push(`${name} has moved since, so there is nothing to undo.`, 'info');
            return;
          }
          void moveRef.current(current, previous, { undo: false }).then((ok) => {
            if (ok) setAnnouncement(`Moved ${name} back to ${statusLabel(previous)}.`);
          });
        },
      });
      return true;
    },
    [pipeline, push, setAnnouncement, setShowPeripheral, undoBlocker],
  );
  moveRef.current = move;

  const bulkMove = useCallback(
    async (apps: readonly Application[], status: ApplicationStatus) => {
      const targets = apps.filter((app) => app.status !== status && app.status !== 'tentative');
      if (apps.some((app) => app.status === 'tentative'))
        push('Tentative entries were skipped. Open each one to review it first.', 'info');
      if (targets.length === 0) return;
      const label = statusLabel(status);
      const roles = (n: number) => `${n} ${n === 1 ? 'role' : 'roles'}`;
      if (
        (status === 'rejected' || status === 'withdrawn' || status === 'no_response') &&
        targets.length > 1 &&
        !(await requestConfirm({
          title: `Move ${roles(targets.length)} to ${label}?`,
          body: `Move ${roles(targets.length)} to ${label}? They leave your active pipeline.`,
          confirmLabel: `Move to ${label}`,
        }))
      ) {
        return;
      }
      setSelectedIds(new Set());
      const undoable = targets.every((app) => undoBlocker(app, status) === null);
      const results = await Promise.all(targets.map((app) => pipeline.move(app.id, status)));
      const failed = results.filter((result) => !result.ok).length;
      const movedApps = targets.filter((_, index) => {
        const result = results[index];
        return result?.ok && result.resolution !== 'theirs';
      });
      const moved = movedApps.length;
      const kept = targets.length - failed - moved;
      const message = [
        moved > 0 ? `Moved ${roles(moved)} to ${label}.` : '',
        kept > 0 ? `${roles(kept)} kept the stage set elsewhere.` : '',
        failed === 0
          ? ''
          : moved === 0 && kept === 0
            ? `Could not move ${roles(failed)}. Try again.`
            : `${roles(failed)} could not be moved.`,
      ]
        .filter(Boolean)
        .join(' ');
      setAnnouncement(message);
      // Each role goes back to the stage it came from, and only if it is still where this put it.
      const undo =
        moved > 0 && undoable
          ? {
              label: 'Undo',
              onClick: () => {
                const still = movedApps.filter(
                  (app) => rowsRef.current.find((row) => row.id === app.id)?.status === status,
                );
                const skipped = movedApps.length - still.length;
                void Promise.all(still.map((app) => pipeline.move(app.id, app.status))).then(
                  (undone) => {
                    const back = undone.filter((result) => result.ok).length;
                    const missed = still.length - back;
                    const parts = [`Moved ${roles(back)} back.`];
                    if (skipped) parts.push(`${roles(skipped)} had moved since.`);
                    if (missed) parts.push(`${roles(missed)} could not be moved.`);
                    const text = parts.join(' ');
                    setAnnouncement(text);
                    if (skipped || missed) push(text, missed ? 'bad' : 'info');
                  },
                );
              },
            }
          : undefined;
      push(message, failed > 0 ? 'bad' : 'good', undo);
    },
    [pipeline, push, setAnnouncement, setSelectedIds, undoBlocker],
  );

  const moveToStage = useCallback(
    (app: Application, stage: PipelineStage) => void move(app, stage.target),
    [move],
  );

  // A snooze lives on this device only: the application keeps its stage on the server.
  const snoozeApplications = useCallback(
    (apps: readonly Application[], days: number) => {
      if (apps.length === 0) return;
      let until = '';
      for (const app of apps) until = snooze(app.id, days);
      setSelectedIds((prev) => {
        if (!apps.some((app) => prev.has(app.id))) return prev;
        const next = new Set(prev);
        for (const app of apps) next.delete(app.id);
        return next;
      });
      const name = apps.length === 1 ? `“${applicationTitle(apps[0]!)}”` : `${apps.length} roles`;
      const message = `Snoozed ${name} until ${formatWake(until)}.`;
      setAnnouncement(message);
      push(message, 'info', {
        label: 'Undo',
        onClick: () => {
          for (const app of apps) wake(app.id);
        },
      });
    },
    [push, setAnnouncement, setSelectedIds, snooze, wake],
  );

  const snoozeApplication = useCallback(
    (app: Application, days: number) => snoozeApplications([app], days),
    [snoozeApplications],
  );

  return {
    move,
    bulkMove,
    moveToStage,
    snoozeApplications,
    snoozeApplication,
  };
}
