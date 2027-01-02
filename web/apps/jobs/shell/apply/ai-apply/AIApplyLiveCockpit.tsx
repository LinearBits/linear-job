import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { Link } from 'react-router-dom';
import {
  ChevronDownIcon,
  ExternalLinkIcon,
  PauseIcon,
  PlayIcon,
  TerminalIcon,
  ZapIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { APPLY_CARDS } from '@jobs/jobsPaths';
import { JobsLiveDot } from '@jobs/design/components/JobsCommandRow';
import {
  useCompanionBridge,
  type CompanionTelemetry,
} from '@jobs/shell/hub/shared/useCompanionBridge';
import { AllowAiApplyButton, aiApplyNeedsScope } from '@jobs/shell/hub/shared/AllowAiApplyButton';
import {
  companionConnectionIssue,
  companionReady,
} from '@jobs/shell/hub/shared/companionConnectionIssue';
import { APPLY_BTN_SOFT } from '../applyUi';
import type { AIApplyRun } from './aiApplyApi';
import { APPLY_STAGES, STEP_COPY, atsProviderLabel, runProgress } from './aiApplyHelpers';
import { countLabel } from '@/lib/utils/plural';

interface AIApplyLiveCockpitProps {
  /** The run the extension is applying to now. */
  activeRun: AIApplyRun | null;
  queuedCount: number;
  isEngineActive: boolean;
  onToggleEngine: (enabled: boolean) => void;
  onRunNow?: () => void | Promise<unknown>;
  /** Turns the browser runner on in this Chrome when it is off. */
  onEnableRunner?: () => void;
  /** A settings save is in flight; the strip's actions wait for it. */
  busy?: boolean;
  /** Id for the Pause / Resume button, so other controls can send focus to it. */
  toggleId?: string;
  /** Keep the terminal stream open by default when docked inside the cockpit. */
  defaultExpanded?: boolean;
}

function formatElapsedOffset(atMs: number, originMs: number): string {
  if (!Number.isFinite(atMs) || !Number.isFinite(originMs) || originMs <= 0) return '+0.0s';
  const diffMs = Math.max(0, atMs - originMs);
  if (diffMs < 60_000) {
    return `+${(diffMs / 1000).toFixed(1)}s`;
  }
  const totalSec = Math.floor(diffMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `+${mins}m${String(secs).padStart(2, '0')}s`;
}

function stepTag(step: string): string {
  switch (step) {
    case 'open':
    case 'apply-button':
      return 'OPEN';
    case 'signup':
    case 'signin':
      return 'AUTH';
    case 'verify':
      return '2FA';
    case 'fill':
      return 'FILL';
    case 'upload':
      return 'FILE';
    case 'answers':
      return 'ANS';
    case 'next':
      return 'NEXT';
    case 'submit':
      return 'SUBMIT';
    case 'confirm':
    case 'confirmation':
    case 'submitted':
      return 'PROOF';
    case 'captcha':
    case 'needs_user':
      return 'WAIT';
    case 'error':
      return 'ERR';
    default:
      return step.slice(0, 6).toUpperCase() || 'STEP';
  }
}

/**
 * Docked terminal-style live runner console: single-line telemetry header with
 * stage progress, 1-click runner controls, and an expandable monospace stream
 * merging server steps and live extension events.
 */
export function AIApplyLiveCockpit({
  activeRun,
  queuedCount,
  isEngineActive,
  onToggleEngine,
  onRunNow,
  onEnableRunner,
  busy = false,
  toggleId,
  defaultExpanded = false,
}: AIApplyLiveCockpitProps) {
  const bridge = useCompanionBridge();
  const { queryClient } = useAppRuntime();
  const [expandedTrace, setExpandedTrace] = useState(defaultExpanded);
  const [runningNow, setRunningNow] = useState(false);
  const [allowNote, setAllowNote] = useState<string | null>(null);
  const streamRef = useRef<HTMLOListElement>(null);

  const { getTelemetry, focusRunTab, runAiApplyNow, state: bridgeState } = bridge;

  const bridgeConnected = companionReady(bridgeState);
  const issue = bridgeConnected ? null : companionConnectionIssue(bridgeState);
  const telemetryEnabled = bridgeConnected && typeof getTelemetry === 'function';
  const telemetryQuery = useQuery<CompanionTelemetry | null>(
    {
      queryKey: ['jobs', 'ai-apply', 'companion-telemetry', bridgeConnected],
      enabled: telemetryEnabled,
      staleTime: 0,
      gcTime: 0,
      queryFn: async () => {
        try {
          return await getTelemetry(false);
        } catch {
          return null;
        }
      },
      refetchInterval: (query) => {
        const live = Boolean(activeRun || query.state.data?.active);
        if (!live && !isEngineActive) return false;
        return live ? 3000 : 12000;
      },
      refetchIntervalInBackground: false,
    },
    queryClient,
  );
  const telemetry = telemetryEnabled ? (telemetryQuery.data ?? null) : null;
  const hasLiveWorker = Boolean(activeRun || telemetry?.active);

  const liveActive = telemetry?.active ?? null;
  const activeTitle = activeRun?.jobTitle || liveActive?.title || '';
  const activeCompany = activeRun?.jobCompany || liveActive?.company || '';
  const activeAts = activeRun?.atsProvider ? atsProviderLabel(activeRun.atsProvider) : '';
  const isRunning = Boolean(activeRun?.status === 'running' || liveActive);

  const progress = useMemo(() => {
    if (!activeRun && !liveActive) return 0;
    const serverSteps = activeRun?.steps ?? [];
    const steps = liveActive?.stepKind
      ? [...serverSteps, { at: '', step: liveActive.stepKind }]
      : serverSteps;
    return Math.max(1, runProgress({ status: activeRun?.status ?? 'running', steps }));
  }, [activeRun, liveActive]);

  const liveLog = useMemo(() => {
    const serverSteps = activeRun?.steps ?? [];
    const extEvents = (telemetry?.recentEvents ?? []).filter(
      (ev) => !activeRun || ev.runId === activeRun.id,
    );

    const originStr =
      activeRun?.startedAt ||
      liveActive?.startedAt ||
      activeRun?.queuedAt ||
      serverSteps[0]?.at ||
      extEvents[0]?.at ||
      '';
    const originMs = originStr ? Date.parse(originStr) : 0;

    type LogEntry = {
      atMs: number;
      time: string;
      tag: string;
      text: string;
      kind: 'info' | 'step' | 'success' | 'warn';
    };
    const combined: LogEntry[] = [];
    const seen = new Set<string>();

    const pushEntry = (at: string, step: string, text: string) => {
      const atMs = Date.parse(at);
      const dedupeKey = `${step}:${text}`;
      if (seen.has(dedupeKey)) return;
      seen.add(dedupeKey);

      let kind: LogEntry['kind'] = 'step';
      if (
        step === 'submit' ||
        step === 'confirm' ||
        step === 'confirmation' ||
        step === 'submitted'
      ) {
        kind = 'success';
      } else if (step === 'verify' || step === 'answers') {
        kind = 'info';
      } else if (step === 'captcha' || step === 'error' || step === 'needs_user') {
        kind = 'warn';
      }
      combined.push({
        atMs: Number.isFinite(atMs) ? atMs : Date.now(),
        time: formatElapsedOffset(atMs, originMs),
        tag: stepTag(step),
        text,
        kind,
      });
    };

    for (const s of serverSteps) {
      pushEntry(s.at, s.step, s.detail || STEP_COPY[s.step] || s.step);
    }
    for (const ev of extEvents) {
      pushEntry(ev.at, ev.step, ev.detail || STEP_COPY[ev.step] || ev.step);
    }

    combined.sort((a, b) => a.atMs - b.atMs);

    if (activeRun?.status === 'submitted' && activeRun.confirmation) {
      combined.push({
        atMs: Number.MAX_SAFE_INTEGER,
        time: 'done',
        tag: 'PROOF',
        text: `Confirmed: “${activeRun.confirmation}”`,
        kind: 'success',
      });
    }

    return combined;
  }, [activeRun, telemetry, liveActive]);

  useEffect(() => {
    if (expandedTrace && streamRef.current) {
      streamRef.current.scrollTop = streamRef.current.scrollHeight;
    }
  }, [expandedTrace, liveLog.length]);

  const handleRunNowClick = async () => {
    if (runningNow) return;
    setRunningNow(true);
    try {
      if (onRunNow) {
        await onRunNow();
      } else if (typeof runAiApplyNow === 'function') {
        await runAiApplyNow();
      }
    } catch {
      // Extension bridge errors surface through bridge status; avoid unhandled rejections.
    } finally {
      setRunningNow(false);
    }
  };

  const needsScope = aiApplyNeedsScope(bridgeState);
  const runnerEnabled =
    bridgeConnected && !needsScope && (telemetry?.enabled ?? bridgeState.aiApplyEnabled);
  const statusLabel = isRunning
    ? 'Applying now'
    : !isEngineActive
      ? 'Paused'
      : !bridgeConnected
        ? issue
          ? issue.kind === 'pending'
            ? 'Confirm in Companion'
            : 'Reconnect Companion'
          : bridgeState.installed
            ? 'Extension not responding'
            : 'Waiting for extension'
        : needsScope
          ? 'Not allowed in this Chrome yet'
          : !runnerEnabled
            ? 'Browser runner off'
            : 'Watching the queue';
  const state = isRunning
    ? 'running'
    : !isEngineActive
      ? 'paused'
      : bridgeConnected && runnerEnabled
        ? 'idle'
        : 'blocked';
  const stage = progress > 0 ? APPLY_STAGES[Math.min(progress, 5) - 1] : '';
  const liveDetail = liveActive?.filledCount
    ? `${countLabel(liveActive.filledCount, 'field')} filled`
    : liveActive?.step || '';
  const queued = queuedCount > 0 ? `${queuedCount} queued` : 'Nothing queued';
  const showLog = liveLog.length > 0 || hasLiveWorker;

  return (
    <section aria-label="Live runner" data-state={state} className="ai-console">
      {isRunning ? (
        <div
          role="progressbar"
          aria-label="Application progress"
          aria-valuemin={0}
          aria-valuemax={5}
          aria-valuenow={progress}
          aria-valuetext={stage ? `${stage}, step ${progress} of 5` : undefined}
          className="ai-console__progress"
        >
          <span style={{ inlineSize: `${(Math.min(progress, 5) / 5) * 100}%` }} />
        </div>
      ) : null}

      <div className="ai-console__head">
        <div className="flex min-w-0 flex-[1_1_16rem] flex-wrap items-center gap-x-2.5 gap-y-0.5">
          <span className="inline-flex shrink-0 items-center gap-1.5 text-[12px] font-semibold text-ink">
            <TerminalIcon className="size-3.5 text-ink3" aria-hidden />
            <JobsLiveDot
              label={statusLabel}
              tone={isRunning ? 'good' : state === 'idle' ? 'idle' : 'warn'}
            />
          </span>
          <p className="min-w-0 flex-[1_1_12rem] text-[12px] text-ink2 [overflow-wrap:anywhere]">
            {isRunning ? (
              <>
                <span className="font-medium text-ink">{activeTitle}</span>
                {activeCompany ? ` at ${activeCompany}` : ''}
                {activeAts ? ` · ${activeAts}` : ''}
                {stage ? ` · ${stage} ${progress}/5` : ''}
                {liveDetail ? ` · ${liveDetail}` : ''}
              </>
            ) : isEngineActive ? (
              state === 'idle' ? (
                `Sends the jobs you pick · ${queued.toLowerCase()}`
              ) : (
                `${queued} · applications start once the extension is ready`
              )
            ) : (
              `${queued} · nothing in progress is lost`
            )}
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {activeRun && isRunning ? (
            <button
              tabIndex={0}
              type="button"
              onClick={() => void focusRunTab(activeRun.id)}
              className={APPLY_BTN_SOFT}
              title="Bring the employer tab AI Apply is working in to the front"
            >
              <ExternalLinkIcon className="size-3" aria-hidden />
              Show tab
            </button>
          ) : null}
          {!isRunning && isEngineActive && !bridgeConnected ? (
            <Link to={APPLY_CARDS.extension.to} className={APPLY_BTN_SOFT}>
              {issue
                ? issue.action
                : bridgeState.installed
                  ? 'Check extension'
                  : 'Set up extension'}
            </Link>
          ) : null}
          {!isRunning && isEngineActive && needsScope ? (
            <AllowAiApplyButton
              bridge={bridge}
              onResult={(text) => setAllowNote(text)}
              className={APPLY_BTN_SOFT}
            />
          ) : null}
          {!isRunning &&
          isEngineActive &&
          bridgeConnected &&
          !runnerEnabled &&
          !needsScope &&
          onEnableRunner ? (
            <button
              tabIndex={busy ? -1 : 0}
              type="button"
              disabled={busy}
              onClick={onEnableRunner}
              className={APPLY_BTN_SOFT}
            >
              Enable in Chrome
            </button>
          ) : null}
          {!isRunning && queuedCount > 0 && isEngineActive && bridgeConnected && runnerEnabled ? (
            <button
              tabIndex={runningNow || busy ? -1 : 0}
              type="button"
              disabled={runningNow || busy}
              onClick={() => void handleRunNowClick()}
              className={APPLY_BTN_SOFT}
              title="Ask the extension to start the next queued application now"
            >
              <ZapIcon className="size-3" aria-hidden />
              {runningNow ? 'Starting…' : 'Start next'}
            </button>
          ) : null}
          {showLog ? (
            <button
              tabIndex={0}
              type="button"
              onClick={() => setExpandedTrace(!expandedTrace)}
              aria-expanded={expandedTrace}
              aria-label={expandedTrace ? 'Hide live log' : 'Show live log'}
              title={`Live log · ${countLabel(liveLog.length, 'event')}`}
              className="inline-flex h-7 items-center gap-1 rounded-md px-1.5 font-mono text-[12px] font-medium tabular-nums text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
            >
              Stream ({liveLog.length})
              <ChevronDownIcon
                className={cn('size-3 transition-transform', expandedTrace && 'rotate-180')}
                aria-hidden
              />
            </button>
          ) : null}
          <button
            tabIndex={busy ? -1 : 0}
            type="button"
            id={toggleId}
            disabled={busy}
            onClick={() => onToggleEngine(!isEngineActive)}
            data-resume={isEngineActive ? undefined : ''}
            className="jobs-ai-toggle !h-7 !px-2.5 !text-[12px]"
            title={
              isEngineActive
                ? 'Pause AI Apply. Nothing in progress is lost.'
                : 'Turn AI Apply back on'
            }
          >
            {isEngineActive ? (
              <>
                <PauseIcon className="size-3" aria-hidden /> Pause
              </>
            ) : (
              <>
                <PlayIcon className="size-3" aria-hidden /> Resume
              </>
            )}
          </button>
        </div>
      </div>

      {allowNote ? (
        <p role="status" className="px-3 pb-1.5 text-[12px] text-ink2">
          {allowNote}
        </p>
      ) : null}

      {expandedTrace ? (
        <ol ref={streamRef} className="ai-console__stream space-y-1">
          {liveActive?.url ? <li className="truncate text-ink3">URL {liveActive.url}</li> : null}
          {liveLog.length === 0 ? (
            <li className="text-ink3">Waiting for runner telemetry…</li>
          ) : (
            liveLog.map((log, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="w-12 shrink-0 tabular-nums text-ink3">{log.time}</span>
                <span className="ai-console__tag shrink-0" data-kind={log.kind}>
                  {log.tag}
                </span>
                <span
                  className={cn(
                    'min-w-0 break-words',
                    log.kind === 'success' && 'font-medium text-good',
                    log.kind === 'warn' && 'font-medium text-warn',
                    log.kind === 'info' && 'text-ink',
                    log.kind === 'step' && 'text-ink2',
                  )}
                >
                  {log.text}
                </span>
              </li>
            ))
          )}
        </ol>
      ) : null}
    </section>
  );
}
