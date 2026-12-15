import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ExternalLink, Pause, Play, Zap } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { APPLY_CARDS } from '@jobs/jobsPaths';
import { JobsLiveDot } from '@jobs/design/components/JobsCommandRow';
import {
  useCompanionBridge,
  type CompanionTelemetry,
} from '@jobs/shell/hub/shared/useCompanionBridge';
import { AllowAiApplyButton, aiApplyNeedsScope } from '@jobs/shell/hub/shared/AllowAiApplyButton';
import { APPLY_BTN_SOFT } from '../applyUi';
import type { AIApplyRun, AIApplySettings } from './aiApplyApi';
import { APPLY_STAGES, STEP_COPY, runProgress } from './aiApplyHelpers';
import { countLabel } from '@/lib/utils/plural';

interface AIApplyLiveCockpitProps {
  /** The run the extension is applying to now. */
  activeRun: AIApplyRun | null;
  queuedCount: number;
  isEngineActive: boolean;
  /** How jobs reach the queue; Review mode sends only what the user approves. */
  mode?: AIApplySettings['mode'];
  onToggleEngine: (enabled: boolean) => void;
  onRunNow?: () => void | Promise<unknown>;
  /** Turns the browser runner on in this Chrome when it is off. */
  onEnableRunner?: () => void;
  /** A settings save is in flight; the strip's actions wait for it. */
  busy?: boolean;
  /** Id for the Pause / Resume button, so other controls can send focus to it. */
  toggleId?: string;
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

/**
 * The runner as one line over the queue: what the Chrome runner is doing now
 * ("Applying to X at Y · Form 3/5"), the one action that moves it on, Pause or
 * Resume, and a live log merged from the server's steps and the extension's events.
 */
export function AIApplyLiveCockpit({
  activeRun,
  queuedCount,
  isEngineActive,
  mode = 'hybrid',
  onToggleEngine,
  onRunNow,
  onEnableRunner,
  busy = false,
  toggleId,
}: AIApplyLiveCockpitProps) {
  const bridge = useCompanionBridge();
  const [expandedTrace, setExpandedTrace] = useState(false);
  const [telemetry, setTelemetry] = useState<CompanionTelemetry | null>(null);
  const [runningNow, setRunningNow] = useState(false);
  const [allowNote, setAllowNote] = useState<string | null>(null);

  const { getTelemetry, focusRunTab, runAiApplyNow, state: bridgeState } = bridge;

  // Poll the extension's live telemetry while it is connected and has work.
  const bridgeConnected = bridgeState.connected;
  const hasLiveWorker = Boolean(activeRun || telemetry?.active);
  useEffect(() => {
    if (!bridgeConnected || typeof getTelemetry !== 'function') {
      setTelemetry(null);
      return;
    }
    let cancelled = false;
    let pending = false;
    const pull = async () => {
      if (pending || cancelled) return;
      pending = true;
      try {
        const next = await getTelemetry(false);
        if (!cancelled) setTelemetry(next);
      } catch {
        if (!cancelled) setTelemetry(null);
      } finally {
        pending = false;
      }
    };
    void pull();
    if (!hasLiveWorker && !isEngineActive)
      return () => {
        cancelled = true;
      };
    const intervalMs = hasLiveWorker ? 3000 : 12000;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void pull();
    }, intervalMs);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [bridgeConnected, hasLiveWorker, isEngineActive, getTelemetry]);

  const liveActive = telemetry?.active ?? null;
  const activeTitle = activeRun?.jobTitle || liveActive?.title || '';
  const activeCompany = activeRun?.jobCompany || liveActive?.company || '';
  const isRunning = Boolean(activeRun?.status === 'running' || liveActive);

  // The extension's live step can be ahead of the last step the server saved.
  const progress = useMemo(() => {
    if (!activeRun && !liveActive) return 0;
    const serverSteps = activeRun?.steps ?? [];
    const steps = liveActive?.stepKind
      ? [...serverSteps, { at: '', step: liveActive.stepKind }]
      : serverSteps;
    return Math.max(1, runProgress({ status: activeRun?.status ?? 'running', steps }));
  }, [activeRun, liveActive]);

  // Server steps plus the extension's recent events for this run, oldest first.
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
        text: `Confirmed: “${activeRun.confirmation}”`,
        kind: 'success',
      });
    }

    return combined;
  }, [activeRun, telemetry, liveActive]);

  const handleRunNowClick = async () => {
    if (runningNow) return;
    setRunningNow(true);
    try {
      if (onRunNow) {
        await onRunNow();
      } else if (typeof runAiApplyNow === 'function') {
        await runAiApplyNow();
      }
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
        ? bridgeState.installed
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
    <section aria-label="Live runner" data-state={state} className="jobs-ai-status">
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-[12rem] flex-1">
          <p className="jobs-ai-status__title">
            <JobsLiveDot
              label={statusLabel}
              tone={isRunning ? 'good' : state === 'idle' ? 'idle' : 'warn'}
            />
          </p>
          <p className="mt-1 truncate text-[length:var(--fs-xs)] text-ink2">
            {isRunning ? (
              <>
                <span className="font-medium text-ink">{activeTitle}</span>
                {activeCompany ? ` at ${activeCompany}` : ''}
                {stage ? ` · ${stage} ${progress}/5` : ''}
                {liveDetail ? ` · ${liveDetail}` : ''}
              </>
            ) : isEngineActive ? (
              state === 'idle' ? (
                `${mode === 'manual' ? 'We send the jobs you approve' : 'We send your applications as matches come in'} · ${queued.toLowerCase()}`
              ) : (
                `${queued} · applications start once the extension is ready`
              )
            ) : (
              `${queued} · nothing in progress is lost`
            )}
          </p>
          {allowNote ? (
            <p role="status" className="mt-1 text-[length:var(--fs-xs)] text-ink2">
              {allowNote}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {activeRun && isRunning ? (
            <button
              type="button"
              onClick={() => void focusRunTab(activeRun.id)}
              className={APPLY_BTN_SOFT}
              title="Bring the employer tab AI Apply is working in to the front"
            >
              <ExternalLink className="size-3.5" aria-hidden />
              Show tab
            </button>
          ) : null}
          {!isRunning && isEngineActive && !bridgeConnected ? (
            <Link to={APPLY_CARDS.extension.to} className={APPLY_BTN_SOFT}>
              {bridgeState.installed ? 'Check extension' : 'Set up extension'}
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
              type="button"
              disabled={runningNow || busy}
              onClick={() => void handleRunNowClick()}
              className={APPLY_BTN_SOFT}
              title="Ask the extension to start the next queued application now"
            >
              <Zap className="size-3.5" aria-hidden />
              {runningNow ? 'Starting…' : 'Start next'}
            </button>
          ) : null}
          {showLog ? (
            <button
              type="button"
              onClick={() => setExpandedTrace(!expandedTrace)}
              aria-expanded={expandedTrace}
              aria-label={expandedTrace ? 'Hide live log' : 'Show live log'}
              title={`Live log · ${countLabel(liveLog.length, 'event')}`}
              className="inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-[12px] font-medium tabular-nums text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
            >
              Log {liveLog.length}
              <ChevronDown
                className={cn('size-3.5 transition-transform', expandedTrace && 'rotate-180')}
                aria-hidden
              />
            </button>
          ) : null}
          <button
            type="button"
            id={toggleId}
            disabled={busy}
            onClick={() => onToggleEngine(!isEngineActive)}
            data-resume={isEngineActive ? undefined : ''}
            className="jobs-ai-toggle"
            title={
              isEngineActive
                ? 'Pause AI Apply. Nothing in progress is lost.'
                : 'Turn AI Apply back on'
            }
          >
            {isEngineActive ? (
              <>
                <Pause className="size-3.5" aria-hidden /> Pause
              </>
            ) : (
              <>
                <Play className="size-3.5" aria-hidden /> Resume
              </>
            )}
          </button>
        </div>
      </div>

      {isRunning ? (
        <div
          role="progressbar"
          aria-label="Application progress"
          aria-valuemin={0}
          aria-valuemax={5}
          aria-valuenow={progress}
          aria-valuetext={stage ? `${stage}, step ${progress} of 5` : undefined}
          className="jobs-ai-status__progress"
        >
          <span style={{ width: `${(Math.min(progress, 5) / 5) * 100}%` }} />
        </div>
      ) : null}

      {expandedTrace ? (
        <ol className="max-h-48 space-y-1 overflow-y-auto rounded-lg bg-[var(--jobs-muted-fill)] p-2.5 text-[12px]">
          {liveActive?.url ? (
            <li className="truncate font-mono text-[11px] text-ink3">{liveActive.url}</li>
          ) : null}
          {liveLog.length === 0 ? (
            <li className="text-ink3">Steps show here once the runner starts an application.</li>
          ) : (
            liveLog.map((log, i) => (
              <li key={i} className="flex items-start gap-2 leading-5">
                <span className="w-14 shrink-0 font-mono text-[11px] tabular-nums text-ink3">
                  {log.time}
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
