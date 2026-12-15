import { ApiRequestError } from '@jobs/platform/api/platformClient';
import { notifyCreditsChanged } from '@jobs/shell/hub/shared/creditsSignal';
import { queueAIApply, saveAIApplySettings, type AIApplyRun, type AIApplySkip } from './aiApplyApi';
import type { CompanionBridgeState } from '@jobs/shell/hub/shared/useCompanionBridge';

export const AI_APPLY_CHANGED_EVENT = 'linear-job:ai-apply-changed';

function notifyAIApplyChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(AI_APPLY_CHANGED_EVENT));
}

type CompanionWakeOutcome =
  | 'email_only'
  | 'woken'
  | 'needs_permission'
  | 'needs_pair'
  | 'not_installed'
  | 'skipped'
  | 'wake_failed';

export interface DispatchAIApplyResult {
  queued: AIApplyRun[];
  newlyQueued: number;
  skipped: AIApplySkip[];
  emailSentCount: number;
  browserQueuedCount: number;
  autoResumed: boolean;
  wakeOutcome: CompanionWakeOutcome;
  wakeError?: string;
}

function isPausedConflict(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /paused/i.test(msg);
}

function isPermissionError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /https sites|host permission|allow access/i.test(msg);
}

export function isAIApplyUpgradeError(err: unknown): boolean {
  if (err instanceof ApiRequestError && err.status === 402) return true;
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /upgrade required|not included in your plan/i.test(msg);
}

/**
 * Queues one or more jobs/applications for AI Apply, optionally enabling AI Apply
 * when the candidate explicitly clicks 1-click AI Apply while paused, and
 * immediately wakes up the Linear Job Companion browser runner when available.
 */
export async function dispatchAIApply(input: {
  jobIds?: string[];
  applicationIds?: string[];
  resumeId?: string;
  resumeVariantId?: string;
  autoEnableIfPaused?: boolean;
  bridge?: {
    state: CompanionBridgeState;
    runAiApplyNow: () => Promise<Record<string, unknown>>;
    setAiApplyRunner?: (enabled: boolean) => Promise<Record<string, unknown>>;
    refresh?: () => Promise<Record<string, unknown> | null>;
  };
}): Promise<DispatchAIApplyResult> {
  const {
    jobIds,
    applicationIds,
    resumeId,
    resumeVariantId,
    autoEnableIfPaused = true,
    bridge,
  } = input;
  // The member picked these jobs; without an origin the server records
  // 'hybrid' while hybrid mode is on, which no Activity filter could tell apart.
  const payload = {
    ...(jobIds?.length ? { jobIds } : {}),
    ...(applicationIds?.length ? { applicationIds } : {}),
    ...(resumeId ? { resumeId } : {}),
    ...(resumeVariantId ? { resumeVariantId } : {}),
    origin: 'manual' as const,
  };

  let autoResumed = false;
  let response: { queued: AIApplyRun[]; newlyQueued?: number; skipped: AIApplySkip[] };
  try {
    response = await queueAIApply(payload);
  } catch (err) {
    if (!autoEnableIfPaused || !isPausedConflict(err)) throw err;
    await saveAIApplySettings({ enabled: true });
    autoResumed = true;
    response = await queueAIApply(payload);
  }

  const queued = response.queued ?? [];
  const skipped = response.skipped ?? [];
  const newlyQueued = Math.min(queued.length, Math.max(0, response.newlyQueued ?? queued.length));
  const emailSentCount = queued.filter(
    (run) => run.channel === 'email' && run.status === 'submitted',
  ).length;
  const browserQueuedCount = queued.filter((run) => run.channel !== 'email').length;

  if (queued.length > 0) {
    notifyAIApplyChanged();
    if (emailSentCount > 0) notifyCreditsChanged();
  }

  let wakeOutcome: CompanionWakeOutcome = 'skipped';
  let wakeError: string | undefined;

  if (queued.length > 0 && browserQueuedCount === 0 && emailSentCount > 0) {
    wakeOutcome = 'email_only';
  } else if (browserQueuedCount > 0) {
    let state = bridge?.state;
    if (bridge?.refresh && state?.installed && !state.connected) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const ping = await Promise.race([
        bridge.refresh().catch(() => null),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), 250);
        }),
      ]).finally(() => {
        if (timer !== undefined) clearTimeout(timer);
      });
      if (ping && typeof ping === 'object') {
        state = {
          ...state,
          installed: true,
          connected: Boolean(ping.connected),
          aiApplyPermission:
            typeof ping.aiApplyPermission === 'boolean'
              ? ping.aiApplyPermission
              : state.aiApplyPermission,
        };
      }
    }
    if (!state?.installed) {
      wakeOutcome = 'not_installed';
    } else if (!state.connected) {
      wakeOutcome = 'needs_pair';
    } else if (state.aiApplyPermission === false) {
      wakeOutcome = 'needs_permission';
    } else if (bridge?.runAiApplyNow) {
      try {
        if (state.aiApplyEnabled === false && bridge.setAiApplyRunner) {
          await bridge.setAiApplyRunner(true);
        }
        await bridge.runAiApplyNow();
        wakeOutcome = 'woken';
      } catch (err) {
        if (isPermissionError(err)) {
          wakeOutcome = 'needs_permission';
        } else {
          wakeOutcome = 'wake_failed';
          wakeError = err instanceof Error ? err.message : 'Could not wake Chrome runner';
        }
      }
    }
  }

  return {
    queued,
    newlyQueued,
    skipped,
    emailSentCount,
    browserQueuedCount,
    autoResumed,
    wakeOutcome,
    ...(wakeError ? { wakeError } : {}),
  };
}

/** Human-readable single-line toast summary after 1-click AI Apply. */
export function formatDispatchToast(result: DispatchAIApplyResult): {
  text: string;
  tone: 'good' | 'info' | 'bad';
} {
  if (result.queued.length === 0) {
    const reason = result.skipped[0]?.reason;
    return {
      text: reason ? `AI Apply skipped: ${reason}.` : 'AI Apply could not queue this job.',
      tone: 'bad',
    };
  }
  if (result.wakeOutcome === 'email_only') {
    return {
      text:
        result.emailSentCount === 1
          ? 'Sent application via your Linear Job apply inbox.'
          : `Sent ${result.emailSentCount} applications via email.`,
      tone: 'good',
    };
  }
  const count = result.queued.length;
  const prefix = result.autoResumed ? 'Turned AI Apply on & queued' : 'Queued for AI Apply';
  const unit = count === 1 ? 'role' : `${count} roles`;
  switch (result.wakeOutcome) {
    case 'woken':
      return { text: `${prefix} (${unit}) — Chrome runner started.`, tone: 'good' };
    case 'needs_permission':
      return {
        text: `${prefix} (${unit}) — allow HTTPS sites in the Companion Side Panel to run.`,
        tone: 'info',
      };
    case 'needs_pair':
      return {
        text: `${prefix} (${unit}) — click Pair Chrome in the top bar to start applying.`,
        tone: 'info',
      };
    case 'not_installed':
      return {
        text: `${prefix} (${unit}) — pair Linear Job Companion in Chrome to run automatically.`,
        tone: 'info',
      };
    case 'wake_failed':
      return {
        text: result.wakeError
          ? `${prefix} (${unit}) — ${result.wakeError}`
          : `${prefix} (${unit}) — queued for Chrome runner.`,
        tone: 'info',
      };
    default:
      return { text: `${prefix} (${unit}).`, tone: 'good' };
  }
}
