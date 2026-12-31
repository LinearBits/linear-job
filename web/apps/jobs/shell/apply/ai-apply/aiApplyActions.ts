import { requestConfirm } from '@/lib/chrome/confirmDialogStore';
import { ApiRequestError } from '@jobs/platform/api/platformClient';
import { notifyCreditsChanged } from '@jobs/shell/hub/shared/creditsSignal';
import {
  allowAiApplyOnThisChrome,
  CONFIRM_IN_COMPANION,
  quickPairCompanion,
} from '@jobs/shell/hub/shared/quickPairCompanion';
import {
  companionConnectionIssue,
  startCompanionRunner,
} from '@jobs/shell/hub/shared/companionConnectionIssue';
import {
  queueAIApply,
  saveAIApplySettings,
  type AIApplyQueueResult,
  type AIApplyRun,
  type AIApplySkip,
} from './aiApplyApi';
import {
  COMPANION_OTHER_ACCOUNT,
  type CompanionBridgeState,
  type CompanionPairInput,
} from '@jobs/shell/hub/shared/useCompanionBridge';
import { queueSkipReason, SKIP_POSSIBLE_PREVIOUS_SUBMIT } from './aiApplyReasonCopy';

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
  | 'needs_reconnect'
  | 'needs_scope'
  | 'not_installed'
  | 'skipped'
  | 'wake_failed';

export interface DispatchAIApplyResult {
  queued: AIApplyRun[];
  canceled?: boolean;
  newlyQueued: number;
  skipped: AIApplySkip[];
  emailSentCount: number;
  browserQueuedCount: number;
  autoResumed: boolean;
  wakeOutcome: CompanionWakeOutcome;
  wakeError?: string;
}

export function newQueueRuns(result: AIApplyQueueResult): AIApplyRun[] {
  const runs = result.queued ?? [];
  if (result.newlyQueuedIds) {
    const ids = new Set(result.newlyQueuedIds);
    return runs.filter((run) => ids.has(run.id));
  }
  return runs.slice(0, Math.max(0, result.newlyQueued ?? runs.length));
}

function isPausedConflict(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /paused/i.test(msg);
}

function isPermissionError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /https sites|host permission|allow access/i.test(msg);
}

function isReconnectError(text: string): boolean {
  return text === COMPANION_OTHER_ACCOUNT || /^reconnect /i.test(text);
}

/** Asks whether an earlier AI Apply run might have sent these already. */
function confirmNothingSent(skips: AIApplySkip[]): Promise<boolean> {
  const what =
    skips.length === 1 ? skips[0]?.title || 'this application' : `${skips.length} applications`;
  return requestConfirm({
    title: 'Already submitted?',
    body: `An earlier AI Apply run may already have submitted ${what}. Check the employer site and your email first.\n\nQueue it again only if it was not sent.`,
    confirmLabel: 'Not sent, queue again',
    tone: 'primary',
  });
}

export function isAIApplyUpgradeError(err: unknown): boolean {
  if (err instanceof ApiRequestError && err.status === 402) return true;
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /upgrade required|not included in your plan/i.test(msg);
}

/**
 * Queues one or more jobs/applications for AI Apply, optionally enabling AI Apply
 * when the candidate explicitly clicks 1-click AI Apply while paused, and
 * immediately wakes up the Linear Jobs Companion browser runner when available.
 */
export async function dispatchAIApply(input: {
  jobIds?: string[];
  applicationIds?: string[];
  resumeId?: string;
  resumeVariantId?: string;
  autoEnableIfPaused?: boolean;
  /** Asked when the server thinks an earlier run may have submitted; true queues again. */
  confirmNotSubmitted?: (skips: AIApplySkip[]) => boolean | Promise<boolean>;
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
    confirmNotSubmitted = confirmNothingSent,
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
  let response: AIApplyQueueResult;
  try {
    response = await queueAIApply(payload);
  } catch (err) {
    if (!autoEnableIfPaused || !isPausedConflict(err)) throw err;
    await saveAIApplySettings({ enabled: true });
    autoResumed = true;
    response = await queueAIApply(payload);
  }
  const unsure = (response.skipped ?? []).filter(
    (skip) => skip.reason === SKIP_POSSIBLE_PREVIOUS_SUBMIT,
  );
  if (unsure.length > 0 && (await confirmNotSubmitted(unsure))) {
    // Runs already queued show up even if queueing the confirmed ones fails.
    if (response.queued?.length) notifyAIApplyChanged();
    // The server names these skips by application id, even for a jobIds request.
    const again = await queueAIApply({
      applicationIds: unsure.map((skip) => skip.id),
      ...(resumeId ? { resumeId } : {}),
      ...(resumeVariantId ? { resumeVariantId } : {}),
      origin: 'manual',
      confirmNotSubmitted: true,
    });
    const first = response.queued ?? [];
    const second = again.queued ?? [];
    response = {
      queued: [...first, ...second],
      newlyQueuedIds: [...newQueueRuns(response), ...newQueueRuns(again)].map((run) => run.id),
      skipped: [
        ...(response.skipped ?? []).filter((skip) => !unsure.includes(skip)),
        ...(again.skipped ?? []),
      ],
    };
  }

  const queued = response.queued ?? [];
  const skipped = response.skipped ?? [];
  const created = newQueueRuns(response);
  const newlyQueued = created.length;
  const emailSentCount = created.filter(
    (run) => run.channel === 'email' && run.status === 'submitted',
  ).length;
  const browserQueuedCount = created.filter((run) => run.channel !== 'email').length;

  if (queued.length > 0) {
    notifyAIApplyChanged();
    if (emailSentCount > 0) notifyCreditsChanged();
  }

  let wakeOutcome: CompanionWakeOutcome = 'skipped';
  let wakeError: string | undefined;

  if (newlyQueued > 0 && emailSentCount === newlyQueued) {
    wakeOutcome = 'email_only';
  } else if (browserQueuedCount > 0) {
    let state = bridge?.state;
    if (bridge?.refresh && state?.installed && (!state.connected || state.needsReconnect)) {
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
        const nestedAi =
          ping.aiApply && typeof ping.aiApply === 'object'
            ? (ping.aiApply as Record<string, unknown>)
            : null;
        const rawPause =
          typeof ping.aiApplyPauseReason === 'string'
            ? ping.aiApplyPauseReason
            : ping.aiApplyPauseReason === null
              ? null
              : typeof nestedAi?.pauseReason === 'string'
                ? nestedAi.pauseReason
                : nestedAi && 'pauseReason' in nestedAi && nestedAi.pauseReason === null
                  ? null
                  : undefined;
        state = {
          ...state,
          installed: true,
          connected: Boolean(ping.connected),
          aiApplyPermission:
            typeof ping.aiApplyPermission === 'boolean'
              ? ping.aiApplyPermission
              : typeof nestedAi?.permission === 'boolean'
                ? nestedAi.permission
                : state.aiApplyPermission,
          aiApplyEnabled:
            typeof ping.aiApplyEnabled === 'boolean'
              ? ping.aiApplyEnabled
              : typeof nestedAi?.enabled === 'boolean'
                ? nestedAi.enabled
                : state.aiApplyEnabled,
          aiApplyPauseReason: rawPause === undefined ? state.aiApplyPauseReason : rawPause || null,
          needsReconnect:
            typeof ping.needsReconnect === 'boolean'
              ? ping.needsReconnect
              : nestedAi?.needsReconnect === true
                ? true
                : state.needsReconnect,
          accountMismatch:
            typeof ping.accountMismatch === 'boolean'
              ? ping.accountMismatch
              : state.accountMismatch,
          pairingPending:
            typeof ping.pairingPending === 'boolean' ? ping.pairingPending : state.pairingPending,
        };
      }
    }
    if (!state?.installed) {
      wakeOutcome = 'not_installed';
    } else if (state.needsReconnect || state.accountMismatch) {
      wakeOutcome = 'needs_reconnect';
    } else if (!state.connected) {
      wakeOutcome = 'needs_pair';
    } else if (state.aiApplyPermission === false) {
      wakeOutcome = 'needs_permission';
    } else if (state.aiApplyPauseReason === 'scope') {
      wakeOutcome = 'needs_scope';
    } else if (bridge?.runAiApplyNow) {
      try {
        if (state.aiApplyEnabled === false && bridge.setAiApplyRunner) {
          await bridge.setAiApplyRunner(true);
        }
        await startCompanionRunner(bridge);
        wakeOutcome = 'woken';
      } catch (err) {
        if (isPermissionError(err)) {
          wakeOutcome = 'needs_permission';
        } else {
          wakeError = err instanceof Error ? err.message : 'Could not wake Chrome runner';
          wakeOutcome = isReconnectError(wakeError) ? 'needs_reconnect' : 'wake_failed';
        }
      }
    }
  }

  return {
    queued,
    ...(response.canceled ? { canceled: true } : {}),
    newlyQueued,
    skipped,
    emailSentCount,
    browserQueuedCount,
    autoResumed,
    wakeOutcome,
    ...(wakeError ? { wakeError } : {}),
  };
}

/** Human-readable single-line toast summary after AI Apply. */
export function formatDispatchToast(result: DispatchAIApplyResult): {
  text: string;
  tone: 'good' | 'info' | 'bad';
} {
  if (result.queued.length === 0) {
    if (result.canceled) return { text: 'AI Apply canceled before queuing.', tone: 'info' };
    const reason = result.skipped[0]?.reason;
    return {
      text: reason
        ? `AI Apply skipped: ${queueSkipReason(reason)}.`
        : 'AI Apply could not queue this job.',
      tone: 'bad',
    };
  }
  if (result.newlyQueued === 0) {
    return { text: 'Already in AI Apply.', tone: 'info' };
  }
  if (result.wakeOutcome === 'email_only') {
    return {
      text:
        result.emailSentCount === 1
          ? 'Sent application via your Linear Jobs apply inbox.'
          : `Sent ${result.emailSentCount} applications via email.`,
      tone: 'good',
    };
  }
  const count = result.newlyQueued;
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
    case 'needs_reconnect':
      return {
        text: `${prefix} (${unit}). Reconnect Job Companion to start applying.`,
        tone: 'info',
      };
    case 'needs_scope':
      return {
        text: `${prefix} (${unit}) — allow AI Apply on this Chrome to start applying.`,
        tone: 'info',
      };
    case 'not_installed':
      return {
        text: `${prefix} (${unit}) — pair Linear Jobs Companion in Chrome to run automatically.`,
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

/** What this Chrome still needs before jobs just queued for it can start; empty when nothing. */
export function runnerStartHint(
  state: Pick<
    CompanionBridgeState,
    | 'installed'
    | 'connected'
    | 'pairingPending'
    | 'accountMismatch'
    | 'needsReconnect'
    | 'aiApplyPermission'
    | 'aiApplyPauseReason'
  >,
  count: number,
): string {
  if (!count) return '';
  const them = count === 1 ? 'it' : 'them';
  if (!state.installed) return `Add Job Companion to this Chrome to start ${them}`;
  const issue = companionConnectionIssue(state);
  if (issue?.kind === 'pending') return `Confirm in the Job Companion window to start ${them}`;
  if (issue) return `Reconnect Job Companion to start ${them}`;
  if (!state.connected) return `Connect Job Companion to start ${them}`;
  if (state.aiApplyPauseReason === 'scope') return `Allow AI Apply in this Chrome to start ${them}`;
  if (state.aiApplyPermission === false)
    return `Allow Job Companion to open employer sites to start ${them}`;
  return '';
}

type WakeBridge = {
  openSidePanel: () => Promise<unknown>;
  pairBrowser: (arg: CompanionPairInput) => Promise<unknown>;
  setAiApplyRunner: (enabled: boolean) => Promise<unknown>;
  runAiApplyNow: () => Promise<unknown>;
};

export type WakeAction = { label: string; run: () => void };

/**
 * The one click that gets a queued run moving when Chrome could not be woken:
 * open the side panel, pair with an AI Apply key, allow AI Apply on an older
 * key, or start the runner again (Chrome may refuse a start that no click
 * began). `report` shows what happened; on a failure it passes the same action
 * back as `again`, so the notice keeps its button for the next click.
 */
export function companionWakeAction(
  outcome: CompanionWakeOutcome,
  bridge: WakeBridge,
  report: (text: string, ok: boolean, again?: WakeAction) => void,
): WakeAction | null {
  if (outcome === 'needs_permission') {
    return {
      label: 'Open Side Panel',
      run: () => void bridge.openSidePanel().catch(() => undefined),
    };
  }
  if (outcome === 'needs_pair' || outcome === 'needs_reconnect') {
    const done = outcome === 'needs_pair' ? 'Paired Chrome' : 'Reconnected Job Companion';
    // After pairing, a refused start leaves the next click only the start.
    let paired = false;
    const action: WakeAction = {
      label: outcome === 'needs_pair' ? 'Pair Chrome' : 'Reconnect',
      run: () =>
        void (async () => {
          if (!paired) {
            const out = await quickPairCompanion({
              pairBrowser: bridge.pairBrowser,
              aiApply: true,
            });
            if (!out.ok) return report(out.error, false, action);
            // Once confirmed there, the Companion starts the runner itself.
            if (out.pending) return report(CONFIRM_IN_COMPANION, true);
            paired = true;
          }
          try {
            await startCompanionRunner(bridge);
            report(`${done} and started AI Apply.`, true);
          } catch (err) {
            report(
              `${done}. ${err instanceof Error ? err.message : 'Start AI Apply from the Companion.'}`,
              false,
              action,
            );
          }
        })(),
    };
    return action;
  }
  if (outcome === 'wake_failed') {
    const action: WakeAction = {
      label: 'Start AI Apply',
      run: () =>
        void (async () => {
          try {
            await bridge.setAiApplyRunner(true);
            await startCompanionRunner(bridge);
            report('Started AI Apply in this Chrome.', true);
          } catch (err) {
            report(err instanceof Error ? err.message : 'Could not start AI Apply.', false, action);
          }
        })(),
    };
    return action;
  }
  if (outcome === 'needs_scope') {
    // A click that re-paired but could not turn the runner on leaves the next click only that.
    let paired = false;
    const action: WakeAction = {
      label: 'Allow AI Apply',
      run: () =>
        void allowAiApplyOnThisChrome({ ...bridge, paired }).then((out) => {
          if (out.ok && out.pending) return report(CONFIRM_IN_COMPANION, true);
          if (out.ok) return report('AI Apply is allowed and on in this Chrome.', true);
          paired = out.paired;
          report(out.error, false, action);
        }),
    };
    return action;
  }
  return null;
}
