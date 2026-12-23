import { useEffect, useState } from 'react';
import { BarChart3Icon, ClockIcon, Loader2Icon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { errorText } from './aiApplyHelpers';
import {
  getAIApplyAnalytics,
  type AIApplyAnalytics,
  type AIApplyAnalyticsWindow,
} from './aiApplyCockpitApi';

const WINDOWS: { id: AIApplyAnalyticsWindow; label: string }[] = [
  { id: '7d', label: '7d' },
  { id: '30d', label: '30d' },
  { id: 'all', label: 'All' },
];

function formatDuration(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds)) return '—';
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}m ${s}s`;
}

function formatSavedTime(minutes: number): string {
  if (minutes <= 0) return '0m';
  if (minutes < 60) return `${minutes}m`;
  const hours = minutes / 60;
  return `${hours >= 10 ? Math.round(hours) : hours.toFixed(1)}h`;
}

function totalRunsSublabel(funnel: AIApplyAnalytics['funnel']): string {
  if (funnel.queued > 0) return `${funnel.queued} queued`;
  if (funnel.needsUser > 0) return `${funnel.needsUser} needs you`;
  if (funnel.failed > 0) return `${funnel.failed} failed`;
  return '0 queued';
}

function dailyBarTone(
  pt: AIApplyAnalytics['dailyVelocity'][number],
): 'empty' | 'submitted' | 'failed' | 'needs_user' | 'mixed' {
  const total = pt.submitted + pt.failed + pt.needsUser + pt.queued;
  if (total === 0) return 'empty';
  if (pt.submitted > 0 && pt.failed === 0 && pt.needsUser === 0) return 'submitted';
  if (pt.failed > 0 && pt.submitted === 0) return 'failed';
  if (pt.needsUser > 0 && pt.submitted === 0) return 'needs_user';
  return 'mixed';
}

function dailyBarTitle(pt: AIApplyAnalytics['dailyVelocity'][number]): string {
  const parts: string[] = [];
  if (pt.submitted > 0) parts.push(`${pt.submitted} sent`);
  if (pt.needsUser > 0) parts.push(`${pt.needsUser} needs you`);
  if (pt.failed > 0) parts.push(`${pt.failed} failed`);
  if (pt.queued > 0) parts.push(`${pt.queued} queued`);
  return parts.length > 0 ? `${pt.date}: ${parts.join(' · ')}` : `${pt.date}: no runs`;
}

/**
 * Compact Bloomberg-lite conversion funnel, velocity sparkline, and ATS pass-rate
 * breakdown rendered above Activity history.
 */
interface AIApplyAnalyticsStripProps {
  /** True when the caller knows runs or reviews exist even if the default window is empty. */
  hasActivity?: boolean;
  /** Bumped by the parent when run counts change so open analytics stay current. */
  refreshKey?: string | number;
}

export function AIApplyAnalyticsStrip({
  hasActivity = false,
  refreshKey = 0,
}: AIApplyAnalyticsStripProps = {}) {
  const [windowId, setWindowId] = useState<AIApplyAnalyticsWindow>('30d');
  const [data, setData] = useState<AIApplyAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retryCount, setRetryCount] = useState(0);
  const [hasLoadedRuns, setHasLoadedRuns] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    void getAIApplyAnalytics(windowId, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setData(res);
        if (res.funnel.totalRuns > 0) setHasLoadedRuns(true);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setData(null);
        setError(errorText(err, 'Could not load AI Apply analytics.'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [windowId, retryCount, refreshKey]);

  const isEmpty = !loading && !error && data !== null && data.funnel.totalRuns === 0;
  // Hide the strip only on an untouched default 30d window with no known activity anywhere;
  // keep it mounted after a window switch or error so the user can change ranges or retry.
  if (isEmpty && windowId === '30d' && !hasLoadedRuns && !hasActivity) {
    return null;
  }

  const maxDay = Math.max(
    1,
    ...(data?.dailyVelocity ?? []).map((pt) => pt.submitted + pt.failed + pt.needsUser + pt.queued),
  );

  return (
    <section aria-label="AI Apply funnel analytics" className="ai-analytics">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BarChart3Icon className="size-3.5 text-ink3" aria-hidden />
          <h2 className="text-[12px] font-semibold tracking-[-0.01em] text-ink">
            Conversion &amp; velocity
          </h2>
          {loading && data ? (
            <Loader2Icon
              className="size-3 animate-spin text-ink3"
              aria-label="Refreshing analytics"
            />
          ) : null}
          {data && data.estimatedMinutesSaved > 0 ? (
            <span className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums text-ink3">
              <ClockIcon className="size-3" aria-hidden />~
              {formatSavedTime(data.estimatedMinutesSaved)} saved
              {data.avgSubmitSeconds ? ` · ${formatDuration(data.avgSubmitSeconds)} avg` : ''}
            </span>
          ) : null}
        </div>
        <div
          role="group"
          aria-label="Analytics window"
          className="inline-flex rounded-md bg-[var(--jobs-muted-fill)] p-0.5"
        >
          {WINDOWS.map((w) => (
            <button
              tabIndex={0}
              key={w.id}
              type="button"
              aria-pressed={windowId === w.id}
              onClick={() => setWindowId(w.id)}
              className={cn(
                'h-6 rounded px-2 text-[11px] font-medium transition-colors',
                windowId === w.id ? 'bg-panel text-ink shadow-sm' : 'text-ink3 hover:text-ink',
              )}
            >
              {w.label}
            </button>
          ))}
        </div>
      </div>

      {loading && !data ? (
        <div className="flex h-12 items-center justify-center text-ink3">
          <Loader2Icon className="size-4 animate-spin" aria-label="Loading analytics" />
        </div>
      ) : error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-bad/30 bg-badbg/40 px-3 py-2 text-[12px] text-bad"
        >
          <span>{error}</span>
          <button
            tabIndex={0}
            type="button"
            onClick={() => setRetryCount((n) => n + 1)}
            className="rounded border border-bad/30 bg-panel px-2 py-0.5 text-[11px] font-medium text-ink hover:bg-[var(--jobs-muted-fill)]"
          >
            Retry
          </button>
        </div>
      ) : data && data.funnel.totalRuns === 0 ? (
        <p className="rounded-md bg-[var(--jobs-muted-fill)] px-3 py-2 text-[12px] text-ink2">
          No AI Apply runs in this window yet. Switch ranges above to inspect earlier activity.
        </p>
      ) : data ? (
        <>
          <div className="ai-funnel-grid" role="list" aria-label="Application funnel">
            {[
              {
                label: 'Total runs',
                value: data.funnel.totalRuns,
                sub: totalRunsSublabel(data.funnel),
              },
              {
                label: 'Submitted',
                value: data.funnel.submitted,
                sub: `${Math.round(data.rates.submitRate)}% pass`,
                tone: 'text-good',
              },
              {
                label: 'Replies',
                value: data.funnel.replies,
                sub: `${Math.round(data.rates.replyRate)}% rate`,
              },
              {
                label: 'Interviews',
                value: data.funnel.interviews,
                sub: `${Math.round(data.rates.interviewRate)}% rate`,
                tone: data.funnel.interviews > 0 ? 'text-good' : undefined,
              },
              {
                label: 'Offers',
                value: data.funnel.offers,
                sub: `${Math.round(data.rates.offerRate)}% rate`,
                tone: data.funnel.offers > 0 ? 'text-good' : undefined,
              },
            ].map((cell) => (
              <div key={cell.label} role="listitem" className="ai-funnel-cell">
                <span className="text-[11px] font-medium uppercase tracking-wider text-ink3">
                  {cell.label}
                </span>
                <span
                  className={cn(
                    'text-[16px] font-semibold leading-5 tabular-nums text-ink',
                    cell.tone,
                  )}
                >
                  {cell.value.toLocaleString()}
                </span>
                <span className="font-mono text-[11px] tabular-nums text-ink3">{cell.sub}</span>
              </div>
            ))}
          </div>

          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
            {data.dailyVelocity.length > 0 ? (
              <div className="min-w-0">
                <p className="text-[11px] font-medium uppercase tracking-wider text-ink3">
                  Daily velocity ({data.dailyVelocity.length}d UTC)
                </p>
                <div
                  className="ai-spark"
                  role="img"
                  aria-label={`Daily application velocity (${data.dailyVelocity.length}d UTC)`}
                >
                  {data.dailyVelocity.map((pt) => {
                    const total = pt.submitted + pt.failed + pt.needsUser + pt.queued;
                    const heightPct =
                      total > 0 ? Math.max(12, Math.round((total / maxDay) * 100)) : 6;
                    const tone = dailyBarTone(pt);
                    return (
                      <span
                        key={pt.date}
                        className="ai-spark__bar"
                        data-tone={tone}
                        style={{
                          height: `${heightPct}%`,
                          opacity: total > 0 ? 1 : 0.25,
                        }}
                        title={dailyBarTitle(pt)}
                      />
                    );
                  })}
                </div>
              </div>
            ) : null}

            {data.byAts.length > 0 ? (
              <div className="min-w-0">
                <p className="mb-1 text-[11px] font-medium uppercase tracking-wider text-ink3">
                  ATS pass rates
                </p>
                <ul className="flex flex-wrap gap-1.5">
                  {data.byAts.slice(0, 6).map((row) => (
                    <li
                      key={row.atsProvider}
                      className="inline-flex items-center gap-1.5 rounded border border-[var(--jobs-hairline)] bg-[var(--jobs-muted-fill)] px-2 py-0.5 text-[11px] tabular-nums"
                    >
                      <span className="font-medium text-ink">{row.label}</span>
                      <span
                        className={cn(
                          'font-mono text-[11px] font-semibold',
                          row.successRate >= 80
                            ? 'text-good'
                            : row.successRate >= 55
                              ? 'text-warn'
                              : 'text-bad',
                        )}
                      >
                        {Math.round(row.successRate)}%
                      </span>
                      <span className="text-[11px] text-ink3">
                        ({row.submitted}/{row.total})
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>

          {data.topBlockers.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--jobs-hairline)] pt-2">
              <span className="text-[11px] font-medium uppercase tracking-wider text-ink3">
                Top blockers
              </span>
              <ul className="flex flex-wrap gap-1.5">
                {data.topBlockers.slice(0, 5).map((blocker) => (
                  <li
                    key={blocker.reason}
                    className="inline-flex max-w-full items-center gap-1.5 rounded border border-warn/20 bg-warnbg px-2 py-0.5 text-[11px] tabular-nums text-warn"
                  >
                    <span className="truncate font-medium" title={blocker.label}>
                      {blocker.label}
                    </span>
                    <span className="shrink-0 rounded bg-warn/15 px-1 font-mono text-[10px] font-semibold leading-4">
                      {blocker.count}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
