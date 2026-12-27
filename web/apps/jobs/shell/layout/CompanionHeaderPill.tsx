import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BotIcon,
  ExternalLinkIcon,
  Loader2Icon,
  PanelRightOpenIcon,
  PlayIcon,
  PowerIcon,
  RefreshCwIcon,
  ZapIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useAuthOptional } from '@/platform/session/authContext';
import { useEntitlements } from '@/shell/jobsHostSeam';
import { useAiApplyPlan } from '@jobs/hooks/useAiApplyPlan';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { useUpgradeCheckout } from '@jobs/hooks/useUpgradeCheckout';
import { APPLY_CARDS, JOBS_PATHS } from '@jobs/jobsPaths';
import type { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';
import { companionCan } from '@jobs/shell/hub/shared/companionCapabilities';
import { CompanionReloadHint } from '@jobs/shell/hub/shared/CompanionReloadHint';
import { CompanionWeekStrip } from '@jobs/shell/hub/shared/CompanionWeekStrip';
import {
  CONFIRM_IN_COMPANION,
  quickPairCompanion,
} from '@jobs/shell/hub/shared/quickPairCompanion';
import { AllowAiApplyButton, aiApplyNeedsScope } from '@jobs/shell/hub/shared/AllowAiApplyButton';
import {
  storeLinkForThisBrowser,
  useCompanionBrowser,
  useExtensionStoreLinks,
} from '@jobs/shell/hub/shared/extensionStoreLinks';
import { companionBrowser, type CompanionBrowser } from '@jobs/shell/hub/shared/browserSupport';
import {
  companionConnectionIssue,
  startCompanionRunner,
} from '@jobs/shell/hub/shared/companionConnectionIssue';

export type CompanionTone = 'live' | 'ready' | 'warn' | 'idle';
type CompanionBridge = ReturnType<typeof useCompanionBridge>;

/** The Companion's one-line status: what the top bar menu shows and how loudly. */
export function companionStatus(
  state: CompanionBridge['state'],
  browser: CompanionBrowser = companionBrowser(),
): {
  tone: CompanionTone;
  label: string;
  detail: string;
  hue: 'violet' | 'emerald' | 'amber' | 'slate';
} {
  if (!state.installed) {
    return browser === 'supported'
      ? {
          tone: 'idle',
          label: 'Not installed',
          detail:
            'Install the Chrome extension to save jobs in one click and let AI Apply fill forms.',
          hue: 'slate',
        }
      : {
          tone: 'idle',
          label: 'Needs desktop Chrome',
          detail:
            'Job Companion runs in desktop Chrome. Here, use the autofill bookmarklet or Email Apply.',
          hue: 'slate',
        };
  }
  const issue = companionConnectionIssue(state);
  if (issue) {
    return {
      tone: 'warn',
      label:
        issue.kind === 'pending'
          ? 'Confirm in Companion'
          : issue.kind === 'other-account'
            ? 'Other account'
            : 'Reconnect',
      detail: issue.kind === 'pending' ? CONFIRM_IN_COMPANION : issue.title + '.',
      hue: 'amber',
    };
  }
  if (!state.connected) {
    return {
      tone: 'warn',
      label: 'Not connected',
      detail: 'The extension is installed. Connect it to your account in one click.',
      hue: 'amber',
    };
  }
  if (state.aiApplyEntitled === false) {
    return {
      tone: 'ready',
      label: 'Connected',
      detail: 'Extension paired for job capture, autofill, and tracking. AI Apply requires Pro.',
      hue: 'emerald',
    };
  }
  if (aiApplyNeedsScope(state)) {
    return {
      tone: 'warn',
      label: 'Allow AI Apply',
      detail: 'Connected. AI Apply needs your OK once before it can run in this Chrome.',
      hue: 'amber',
    };
  }
  if (state.aiApplyBusy) {
    return {
      tone: 'live',
      label: 'Applying',
      detail: state.activeRunTitle
        ? `${state.activeRunTitle}${state.aiApplyActiveStep ? ` · ${state.aiApplyActiveStep}` : ''}`
        : 'AI Apply is filling in an application in another tab.',
      hue: 'violet',
    };
  }
  if (state.aiApplyNeedsUser > 0) {
    return {
      tone: 'warn',
      label: `${state.aiApplyNeedsUser} need you`,
      detail: `${state.aiApplyNeedsUser} AI Apply ${state.aiApplyNeedsUser === 1 ? 'run needs' : 'runs need'} attention.`,
      hue: 'amber',
    };
  }
  if (state.aiApplyPermission === false) {
    return {
      tone: 'warn',
      label: 'Needs site access',
      detail: 'Open the side panel and turn on AI Apply so it can open application sites.',
      hue: 'amber',
    };
  }
  if (!state.aiApplyEnabled) {
    return {
      tone: 'idle',
      label: 'AI Apply paused',
      detail:
        state.aiApplyQueued > 0
          ? `${state.aiApplyQueued} waiting · Turn AI Apply on in this Chrome to send them.`
          : 'Connected. Turn AI Apply on in this Chrome to send queued applications.',
      hue: 'slate',
    };
  }
  if (state.aiApplyQueued > 0) {
    return {
      tone: 'live',
      label: `${state.aiApplyQueued} queued`,
      detail: 'AI Apply is on in this Chrome and working through them.',
      hue: 'emerald',
    };
  }
  return {
    tone: 'ready',
    label: 'Ready',
    detail: state.applyInboxAddress
      ? `Connected · replies go to ${state.applyInboxAddress}`
      : 'Connected and ready for AI Apply.',
    hue: 'emerald',
  };
}

/** The status dot for a Companion tone. */
function companionDotClass(tone: CompanionTone): string {
  return tone === 'live'
    ? 'jobs-live-dot bg-[var(--jh)] text-[var(--jh)]'
    : tone === 'ready' || tone === 'warn'
      ? 'size-1.5 rounded-full bg-[var(--jh)]'
      : 'size-1.5 rounded-full bg-ink3/55';
}

/** True while AI Apply is filling a form or a run waits on the user. */
export function companionNeedsAttention(state: CompanionBridge['state']): boolean {
  return Boolean(state.connected && (state.aiApplyBusy || state.aiApplyNeedsUser > 0));
}

const SOFT_BTN =
  'inline-flex h-7 items-center gap-1 rounded-theme border border-edge bg-panel px-2 text-[11px] font-medium text-ink2 transition hover:bg-panel2 hover:text-ink disabled:opacity-50';

/**
 * Chrome Companion + AI Apply readiness, with 1-click pairing, the runner
 * toggle, Run now and the Side Panel — the Companion section of the top bar's
 * menu. The caller owns the bridge (one per bar) so its status can also mark
 * the menu's trigger.
 */
export function CompanionPanel({ bridge }: { bridge: CompanionBridge }) {
  const auth = useAuthOptional();
  const signedIn = useSignedIn();
  const { can } = useEntitlements();
  const { startUpgrade: startAIApplyUpgrade, available: aiApplyUpgradeAvailable } =
    useUpgradeCheckout('auto_apply', 'companion-pill');
  // Pairing mints the member's extension key into this Chrome, and the runner
  // signs in with it (site passwords included): never from an impersonated session.
  const impersonating = Boolean(auth?.impersonating);
  const plan = useAiApplyPlan(can);
  // The account's own plan decides once known: the extension's last answer can
  // predate an upgrade.
  const planKnown =
    Boolean(auth?.profile) && !auth?.isAnonymous && (plan === 'granted' || plan === 'locked');
  const proLocked = planKnown ? plan === 'locked' : bridge.state.aiApplyEntitled === false;
  const storeLink = storeLinkForThisBrowser(useExtensionStoreLinks());
  const browser = useCompanionBrowser();
  const [busy, setBusy] = useState<'pair' | 'toggle' | 'run' | 'panel' | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const status = companionStatus(
    planKnown ? { ...bridge.state, aiApplyEntitled: !proLocked } : bridge.state,
    browser,
  );
  const dotClass = companionDotClass(status.tone);
  const week =
    bridge.state.connected && companionCan(bridge.state, 'companionStats')
      ? bridge.state.companion
      : null;

  const handleQuickPair = async (restart = false) => {
    if (!signedIn || impersonating || busy) return;
    setBusy('pair');
    setFeedback(null);
    const out = await quickPairCompanion({ pairBrowser: bridge.pairBrowser, restart });
    setFeedback(out.ok ? (out.pending ? CONFIRM_IN_COMPANION : 'Chrome is connected.') : out.error);
    setBusy(null);
  };
  const issue = companionConnectionIssue(bridge.state);
  const unsupported = browser !== 'supported';
  const wasPending = useRef(bridge.state.pairingPending);
  useEffect(() => {
    const was = wasPending.current;
    wasPending.current = bridge.state.pairingPending;
    if (was && !bridge.state.pairingPending) {
      setFeedback((current) => (current === CONFIRM_IN_COMPANION ? null : current));
    }
  }, [bridge.state.pairingPending]);

  const handleToggleRunner = async () => {
    if (busy) return;
    setBusy('toggle');
    setFeedback(null);
    try {
      await bridge.setAiApplyRunner(!bridge.state.aiApplyEnabled);
      setFeedback(
        !bridge.state.aiApplyEnabled
          ? 'AI Apply is on in this Chrome.'
          : 'AI Apply is paused in this Chrome.',
      );
    } catch (err) {
      setFeedback(
        err instanceof Error
          ? err.message
          : 'Open the side panel to let AI Apply open application sites.',
      );
    } finally {
      setBusy(null);
    }
  };

  const handleRunNow = async () => {
    if (busy) return;
    setBusy('run');
    setFeedback(null);
    try {
      await startCompanionRunner(bridge);
      setFeedback('AI Apply is checking for applications to send.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not start AI Apply in this Chrome.');
    } finally {
      setBusy(null);
    }
  };

  const handleOpenPanel = async () => {
    if (busy) return;
    setBusy('panel');
    setFeedback(null);
    try {
      await bridge.openSidePanel();
    } catch (err) {
      setFeedback(
        err instanceof Error
          ? err.message
          : 'Press Alt+Shift+K or click the Linear Jobs icon to open the side panel.',
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      data-hue={status.hue}
      role="group"
      aria-label="Job Companion & AI Apply"
      className="rounded-lg border border-edge bg-panel2/40 p-2"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span
              aria-hidden
              data-pulse={status.tone === 'live' ? 'true' : undefined}
              className={dotClass}
            />
            <p className="truncate text-xs font-semibold text-ink">
              <span className="sr-only">Companion: </span>
              {status.label}
            </p>
            {bridge.state.version ? (
              <span className="text-[11px] tabular-nums text-ink3">v{bridge.state.version}</span>
            ) : null}
          </div>
          <p className="mt-0.5 text-[length:var(--fs-2xs)] leading-snug text-ink3">
            {status.detail}
          </p>
        </div>
        <button
          tabIndex={0}
          type="button"
          onClick={() => void bridge.refresh()}
          aria-label="Check the Companion again"
          title="Check the Companion again"
          className="grid size-6 shrink-0 place-items-center rounded-md text-ink3 transition hover:bg-panel2 hover:text-ink"
        >
          <RefreshCwIcon className="h-3 w-3" aria-hidden />
        </button>
      </div>

      {week ? <CompanionWeekStrip stats={week} className="mt-2" /> : null}

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {!bridge.state.installed ? (
          <>
            {storeLink && !unsupported ? (
              <a
                href={storeLink.href}
                target="_blank"
                rel="noreferrer"
                className="jobs-primary-btn inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded-theme px-2.5 text-[11px] font-semibold"
                data-hue="violet"
              >
                Install the extension
                <ExternalLinkIcon className="h-3 w-3" aria-hidden />
              </a>
            ) : null}
            <Link to={APPLY_CARDS.extension.to} className={SOFT_BTN}>
              {unsupported ? 'Other ways to apply' : 'Settings'}
            </Link>
            {unsupported ? null : <CompanionReloadHint />}
          </>
        ) : issue && issue.kind !== 'pending' ? (
          impersonating || !signedIn ? (
            <Link to={APPLY_CARDS.extension.to} className={cn(SOFT_BTN, 'flex-1 justify-center')}>
              Connected browsers
            </Link>
          ) : (
            <button
              tabIndex={0}
              type="button"
              disabled={busy !== null}
              onClick={() => void handleQuickPair()}
              className="jobs-primary-btn inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded-theme px-2.5 text-[11px] font-semibold disabled:opacity-50"
              data-hue="amber"
            >
              {busy === 'pair' ? (
                <Loader2Icon className="h-3 w-3 animate-spin" aria-hidden />
              ) : (
                <RefreshCwIcon className="h-3 w-3" aria-hidden />
              )}
              {issue.action}
            </button>
          )
        ) : issue?.kind === 'pending' ? (
          <>
            <p role="status" className="flex-1 text-[length:var(--fs-2xs)] leading-snug text-ink3">
              Waiting for you to confirm in the Job Companion window.
            </p>
            {impersonating || !signedIn ? null : (
              <button
                tabIndex={0}
                type="button"
                disabled={busy !== null}
                onClick={() => void handleQuickPair(true)}
                className={SOFT_BTN}
              >
                {issue.action}
              </button>
            )}
          </>
        ) : !bridge.state.connected || issue ? (
          <>
            {impersonating ? (
              <p className="flex-1 text-[length:var(--fs-2xs)] leading-snug text-ink3">
                Only the member can pair Chrome with this account.
              </p>
            ) : signedIn ? (
              <button
                tabIndex={0}
                type="button"
                disabled={busy !== null}
                onClick={() => void handleQuickPair()}
                className="jobs-primary-btn inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded-theme px-2.5 text-[11px] font-semibold disabled:opacity-50"
                data-hue="emerald"
              >
                {busy === 'pair' ? (
                  <Loader2Icon className="h-3 w-3 animate-spin" aria-hidden />
                ) : (
                  <ZapIcon className="h-3 w-3" aria-hidden />
                )}
                Pair this Chrome
              </button>
            ) : (
              <Link to={APPLY_CARDS.extension.to} className={cn(SOFT_BTN, 'flex-1 justify-center')}>
                Sign in to pair
              </Link>
            )}
            <button
              tabIndex={0}
              type="button"
              disabled={busy !== null}
              onClick={() => void handleOpenPanel()}
              className={SOFT_BTN}
            >
              <PanelRightOpenIcon className="h-3 w-3" aria-hidden />
              Side panel
            </button>
          </>
        ) : proLocked ? (
          <>
            {aiApplyUpgradeAvailable ? (
              <button
                tabIndex={0}
                type="button"
                onClick={startAIApplyUpgrade}
                className="inline-flex h-7 items-center gap-1 rounded-theme border border-edge2 bg-panel px-2 text-[11px] font-semibold text-ink transition hover:bg-panel2"
                data-hue="indigo"
              >
                <ZapIcon className="h-3 w-3" aria-hidden />
                AI Apply · Pro
              </button>
            ) : (
              <Link to={JOBS_PATHS.applyAI} className={SOFT_BTN}>
                <BotIcon className="h-3 w-3" aria-hidden />
                AI Apply · Pro
              </Link>
            )}
            <button
              tabIndex={0}
              type="button"
              disabled={busy !== null}
              onClick={() => void handleOpenPanel()}
              className={SOFT_BTN}
            >
              <PanelRightOpenIcon className="h-3 w-3" aria-hidden />
              Side panel
            </button>
          </>
        ) : aiApplyNeedsScope(bridge.state) ? (
          <>
            <AllowAiApplyButton
              bridge={bridge}
              onResult={(text) => setFeedback(text)}
              className="jobs-primary-btn inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded-theme px-2.5 text-[11px] font-semibold disabled:opacity-50"
            />
            <button
              tabIndex={0}
              type="button"
              disabled={busy !== null}
              onClick={() => void handleOpenPanel()}
              className={SOFT_BTN}
            >
              <PanelRightOpenIcon className="h-3 w-3" aria-hidden />
              Side panel
            </button>
          </>
        ) : (
          <>
            <button
              tabIndex={0}
              type="button"
              disabled={busy !== null}
              onClick={() => void handleToggleRunner()}
              className={cn(
                'inline-flex h-7 items-center gap-1 rounded-theme border px-2 text-[11px] font-semibold transition disabled:opacity-50',
                bridge.state.aiApplyEnabled
                  ? 'border-edge bg-panel2 text-ink hover:border-bad/40'
                  : 'border-edge2 bg-panel text-ink hover:bg-panel2',
              )}
              data-hue="emerald"
            >
              {busy === 'toggle' ? (
                <Loader2Icon className="h-3 w-3 animate-spin" aria-hidden />
              ) : (
                <PowerIcon className="h-3 w-3" aria-hidden />
              )}
              {bridge.state.aiApplyEnabled ? 'Pause AI Apply' : 'Turn on AI Apply'}
            </button>
            <button
              tabIndex={0}
              type="button"
              disabled={busy !== null}
              onClick={() => void handleRunNow()}
              className={cn(SOFT_BTN, 'font-semibold text-ink')}
            >
              {busy === 'run' ? (
                <Loader2Icon className="h-3 w-3 animate-spin" aria-hidden />
              ) : (
                <PlayIcon className="h-3 w-3" aria-hidden />
              )}
              Run now
            </button>
            <button
              tabIndex={0}
              type="button"
              disabled={busy !== null}
              onClick={() => void handleOpenPanel()}
              className={SOFT_BTN}
            >
              <PanelRightOpenIcon className="h-3 w-3" aria-hidden />
              Side panel
            </button>
          </>
        )}
      </div>

      {feedback ? (
        <p
          role="status"
          className="mt-2 rounded-theme border border-edge bg-panel px-2 py-1 text-[length:var(--fs-2xs)] text-ink2"
        >
          {feedback}
        </p>
      ) : null}

      <div className="mt-2 flex items-center justify-between border-t border-edge/70 pt-1.5 text-[length:var(--fs-2xs)]">
        <Link
          to={JOBS_PATHS.applyAI}
          className="inline-flex items-center gap-1 font-semibold text-ink2 hover:text-ink"
        >
          <BotIcon className="h-3 w-3" aria-hidden />
          Open AI Apply →
        </Link>
        <Link to={APPLY_CARDS.extension.to} className="text-ink3 hover:text-ink">
          Connected browsers
        </Link>
      </div>
    </div>
  );
}
