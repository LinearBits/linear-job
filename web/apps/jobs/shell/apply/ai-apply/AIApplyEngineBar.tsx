import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AtSignIcon,
  CheckCircle2Icon,
  CopyIcon,
  CpuIcon,
  PuzzleIcon,
  RefreshCwIcon,
  SlidersHorizontalIcon,
} from 'lucide-react';
import { useToast } from '@linearbits/shared/ui/toast';
import { cn } from '@/lib/utils/cn';
import { APPLY_CARDS } from '@jobs/jobsPaths';
import type { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';
import {
  AllowAiApplyButtonOwnBridge,
  aiApplyNeedsScope,
} from '@jobs/shell/hub/shared/AllowAiApplyButton';
import {
  companionConnectionIssue,
  companionReady,
} from '@jobs/shell/hub/shared/companionConnectionIssue';
import { APPLY_BTN_SOFT, APPLY_ICON_BTN } from '../applyUi';
import type { AIApplyOverview } from './aiApplyApi';
import { copyToClipboard, timeAgo } from './aiApplyHelpers';

type BridgeState = ReturnType<typeof useCompanionBridge>['state'];

export const YOU_PICK_THE_JOBS =
  'You pick the jobs. AI Apply fills in and sends only the ones you choose.';

/** The Chrome companion's state in a few words, with the one action that fixes it. */
function CompanionRow({
  overview,
  bridgeState,
  busy,
  onToggleBrowserRunner,
}: {
  overview: AIApplyOverview;
  bridgeState: BridgeState;
  busy: boolean;
  onToggleBrowserRunner: (enabled: boolean) => void;
}) {
  const { runner } = overview;
  const [allowNote, setAllowNote] = useState<string | null>(null);
  const ready = bridgeState.installed && companionReady(bridgeState);
  const issue = ready ? null : companionConnectionIssue(bridgeState);
  const needsScope = ready && aiApplyNeedsScope(bridgeState);
  const ok = (ready && !needsScope) || (runner.connected && !issue);
  const text = needsScope
    ? 'Companion connected in this Chrome. AI Apply needs your OK once before it can run here.'
    : ready
      ? `Companion active in this Chrome${bridgeState.version ? ` (v${bridgeState.version})` : ''} · runner ${
          bridgeState.aiApplyEnabled
            ? bridgeState.activeRunTitle
              ? `working on ${bridgeState.activeRunTitle}`
              : 'on'
            : 'off'
        }`
      : issue
        ? `${issue.title}. ${issue.detail}`
        : bridgeState.aiApplyError
          ? bridgeState.aiApplyError
          : runner.connected
            ? `Companion extension linked${runner.lastSeenAt ? ` · seen ${timeAgo(runner.lastSeenAt)}` : ''}. Turn on its AI Apply runner and keep Chrome open.`
            : bridgeState.installed
              ? 'Companion is not responding in this Chrome. Reload the extension, then refresh.'
              : 'Browser applications run in the Linear Jobs Companion extension.';
  return (
    <div className="flex items-start gap-2 py-1">
      <PuzzleIcon
        className={cn('mt-0.5 size-3.5 shrink-0', ok ? 'text-ink3' : 'text-warn')}
        aria-hidden
      />
      <span className="min-w-0 flex-1 text-[12px] leading-4 text-ink2">
        {text}
        {allowNote ? (
          <span role="status" className="mt-0.5 block text-ink3">
            {allowNote}
          </span>
        ) : null}
      </span>
      {needsScope ? (
        <AllowAiApplyButtonOwnBridge
          onResult={(note) => setAllowNote(note)}
          className={APPLY_BTN_SOFT}
        />
      ) : ready ? (
        <button
          tabIndex={busy ? -1 : 0}
          type="button"
          onClick={() => onToggleBrowserRunner(!bridgeState.aiApplyEnabled)}
          disabled={busy}
          className={APPLY_BTN_SOFT}
        >
          {bridgeState.aiApplyEnabled ? 'Pause Chrome' : 'Enable in Chrome'}
        </button>
      ) : issue || !runner.connected ? (
        <Link to={APPLY_CARDS.extension.to} className={APPLY_BTN_SOFT}>
          {issue ? issue.action : bridgeState.installed ? 'Check Companion' : 'Connect'}
        </Link>
      ) : null}
    </div>
  );
}

/**
 * The AI Apply engine as one pill in the command row: on or paused, and in the
 * popover the Chrome companion, the private apply address, run capacity and a
 * refresh. Everything else is in Setup.
 */
export function AIApplyEngineMenu({
  overview,
  queueCapacity,
  lastSyncAt,
  bridgeState,
  busy,
  onRefresh,
  onToggleBrowserRunner,
  onOpenSettings,
}: {
  overview: AIApplyOverview;
  queueCapacity: number | 'Unlimited' | 'Unavailable';
  lastSyncAt: number | null;
  bridgeState: BridgeState;
  busy: boolean;
  onRefresh: () => void;
  onToggleBrowserRunner: (enabled: boolean) => void;
  onOpenSettings: () => void;
}) {
  const { push: toast } = useToast();
  const [copiedEmail, setCopiedEmail] = useState(false);
  const { settings, identity, counts } = overview;
  const engineLabel = settings.enabled ? 'Engine on' : 'Engine paused';

  return (
    <FilterDropdown
      label={engineLabel}
      value={engineLabel}
      active={settings.enabled}
      icon={CpuIcon}
      align="end"
      width={320}
      // Folds to its icon on phones; the name keeps the state for screen readers.
      className="jobs-cmd-phone-icon"
      ariaLabel={`AI Apply engine: ${engineLabel}`}
    >
      {(close) => (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2 p-2.5 text-[length:var(--fs-xs)]">
          <p className="text-ink2">{YOU_PICK_THE_JOBS}</p>

          <div className="grid gap-0.5 border-t border-[var(--jobs-hairline)] pt-1.5">
            <CompanionRow
              overview={overview}
              bridgeState={bridgeState}
              busy={busy}
              onToggleBrowserRunner={onToggleBrowserRunner}
            />
            {identity.email ? (
              <button
                tabIndex={0}
                type="button"
                onClick={() => {
                  void copyToClipboard(identity.email).then((ok) => {
                    if (!ok) {
                      toast(`Copy did not work. Your apply email: ${identity.email}`, 'bad');
                      return;
                    }
                    setCopiedEmail(true);
                    window.setTimeout(() => setCopiedEmail(false), 1500);
                  });
                }}
                className="-mx-1 flex min-w-0 items-center gap-2 rounded-md px-1 py-1 text-left text-ink2 transition-colors duration-150 hover:bg-[var(--jobs-muted-fill)] hover:text-ink"
                title="Copy private apply email"
              >
                <AtSignIcon className="size-3.5 shrink-0 text-ink3" aria-hidden />
                <span className="min-w-0 flex-1 truncate font-mono text-[length:var(--fs-2xs)]">
                  {identity.email}
                </span>
                {copiedEmail ? (
                  <CheckCircle2Icon className="size-3.5 text-good" aria-hidden />
                ) : (
                  <CopyIcon className="size-3.5 text-ink3" aria-hidden />
                )}
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--jobs-hairline)] pt-2 text-[12px] tabular-nums text-ink3">
            <span className="inline-flex items-center gap-1">
              <span>Applying</span>
              <strong className="font-semibold text-ink">{counts.running ?? 0}</strong>
            </span>
            <span className="inline-flex items-center gap-1">
              <span>Can queue</span>
              <strong className="font-semibold text-ink">{queueCapacity}</strong>
            </span>
            <span className="ml-auto flex items-center gap-1">
              {lastSyncAt ? `Updated ${timeAgo(new Date(lastSyncAt).toISOString())}` : null}
              <button
                tabIndex={0}
                type="button"
                className={APPLY_ICON_BTN}
                aria-label="Refresh AI Apply"
                onClick={onRefresh}
              >
                <RefreshCwIcon className="size-3.5" aria-hidden />
              </button>
            </span>
          </div>
          <button
            tabIndex={0}
            type="button"
            className="-mx-1 flex items-center gap-2 rounded-md px-1 py-1 text-left text-[12px] font-medium text-ink2 hover:bg-[var(--jobs-muted-fill)] hover:text-ink"
            onClick={() => {
              close();
              onOpenSettings();
            }}
          >
            <SlidersHorizontalIcon className="size-3.5 text-ink3" aria-hidden />
            Automation settings
          </button>
        </div>
      )}
    </FilterDropdown>
  );
}
