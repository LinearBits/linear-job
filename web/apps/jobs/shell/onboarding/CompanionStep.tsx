import { Link } from 'react-router-dom';
import { RefreshCwIcon } from 'lucide-react';
import { APPLY_CARDS } from '@jobs/jobsPaths';
import { companionConnectionIssue } from '@jobs/shell/hub/shared/companionConnectionIssue';
import { CompanionReloadHint } from '@jobs/shell/hub/shared/CompanionReloadHint';
import { useCompanionBrowser } from '@jobs/shell/hub/shared/extensionStoreLinks';
import { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';
import type { CompanionStepMode } from './onboardingApi';

/** The Companion step's one-line summary, for its row in the checklist. */
export function companionStepSummary(done: boolean, mode: CompanionStepMode): string {
  if (done) return 'Job Companion is connected to your account.';
  if (mode === 'optional') {
    return 'Optional here: the Job Companion runs in desktop Chrome and Edge. Elsewhere, apply by email or with the autofill bookmarklet.';
  }
  return 'AI Apply fills forms in your browser through the Job Companion. Connect it once.';
}

/**
 * Connecting the Job Companion: what this browser has, and the way to the
 * Companion setup (install links, one-click pairing and connected browsers).
 */
export function CompanionStep({ onRecheck }: { onRecheck: () => void }) {
  const { state } = useCompanionBridge();
  const browser = useCompanionBrowser();
  // Paired with another account, waiting on the member, or with a dead key is not connected here.
  const issue = companionConnectionIssue(state);
  const live = state.installed && state.connected && !issue;
  const message = live
    ? 'Connected in this browser. Check again to finish this step.'
    : issue
      ? `${issue.title}. ${issue.detail}`
      : state.installed
        ? 'The Job Companion is installed in this browser. Connect it to your account in one click.'
        : 'Install the Job Companion extension, then connect it to your account.';
  const action =
    issue?.kind === 'pending'
      ? issue.action
      : issue
        ? 'Reconnect Job Companion'
        : state.installed
          ? 'Connect Job Companion'
          : 'Set up Job Companion';
  return (
    <div className="flex flex-col gap-2.5 text-[length:var(--fs-xs)]">
      <p role="status" className="text-ink2">
        {message}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {live ? null : (
          <Link to={APPLY_CARDS.extension.to} className="jobs-btn-hue">
            {action}
          </Link>
        )}
        <button tabIndex={0} type="button" className="jobs-btn-soft" onClick={onRecheck}>
          <RefreshCwIcon className="size-3.5" aria-hidden />
          Check again
        </button>
        {!state.installed && browser === 'supported' ? <CompanionReloadHint /> : null}
      </div>
    </div>
  );
}
