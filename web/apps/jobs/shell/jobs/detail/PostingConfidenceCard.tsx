/**
 * Posting freshness / ghost-risk signal for the job dialog's side rail.
 *
 * Confidence is the inverse of ghost risk: higher is better. The section shows
 * that score, its plain verdict and the server's advice in one place; the
 * lifecycle dates and the factors behind the score open in a popover.
 */

import { CalendarClockIcon, CalendarDaysIcon, EyeIcon, TimerIcon } from 'lucide-react';
import type { JobDetail } from '@jobs/lib/types/jobTypes';
import type { JobSignalsBreakdown } from '@jobs/shell/jobs/data/featuresApi';
import { AnalysisDebugFooter } from '@jobs/components/AnalysisDebugFooter';
import { cn } from '@/lib/utils/cn';
import { fmtDate, ghostLabel } from '@jobs/shell/hub/shared/hubUi';
import { daysSince } from '@jobs/lib/format';
import { DetailFact, DetailPopover } from './DetailPopover';

/** "Today", "1 day", "12 days" — a plain age instead of "0d". */
function postingAge(days: number): string {
  if (days < 1) return 'Today';
  return `${days.toLocaleString()} ${days === 1 ? 'day' : 'days'}`;
}

function toneClasses(level: 'low' | 'med' | 'high') {
  if (level === 'high') return { text: 'text-bad', bar: 'bg-bad' };
  if (level === 'med') return { text: 'text-warn', bar: 'bg-warn' };
  return { text: 'text-good', bar: 'bg-good' };
}

const FRESHNESS_COPY: Record<JobSignalsBreakdown['freshnessTier'], string | null> = {
  hot: 'Just posted',
  fresh: 'Fresh',
  aging: 'Aging',
  stale: 'Stale',
  unknown: null,
};

export function PostingConfidence({
  job,
  signals = null,
  className,
}: {
  job: Pick<
    JobDetail,
    | 'ghostScore'
    | 'firstSeenAt'
    | 'lastSeenAt'
    | 'lastChangedAt'
    | 'postedAt'
    | 'remote'
    | 'workMode'
  >;
  /** The server's freshness read (advice + the factors behind it), when loaded. */
  signals?: Pick<JobSignalsBreakdown, 'freshnessTier' | 'recommendation' | 'factors'> | null;
  className?: string;
}) {
  const ghostRisk = Math.max(0, Math.min(100, job.ghostScore));
  const confidence = 100 - ghostRisk;
  const risk = ghostLabel(job.ghostScore);
  const tone = toneClasses(risk.level);
  const ageDays = daysSince(job.postedAt ?? job.firstSeenAt);
  const freshness = signals ? FRESHNESS_COPY[signals.freshnessTier] : null;
  const age = job.postedAt || job.firstSeenAt ? postingAge(ageDays) : 'Not reported';

  return (
    <div className={className}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1">
            <h3 className="text-sm font-semibold tracking-[-0.01em] text-ink">
              Posting confidence
            </h3>
            <DetailPopover label="Posting details">
              {signals && signals.factors.length > 0 ? (
                <ul className="grid gap-1.5" aria-label="What the score weighs">
                  {signals.factors.map((factor) => (
                    <li key={factor.key} className="flex min-w-0 items-baseline gap-2">
                      <span
                        className={cn(
                          'jobs-dot mt-1 shrink-0 self-start',
                          factor.impact > 0 ? 'jobs-dot--warn' : 'jobs-dot--good',
                        )}
                        aria-hidden
                      />
                      <span className="min-w-0">
                        <span className="font-medium text-ink">{factor.label}</span>
                        {factor.detail ? (
                          <span className="text-ink3"> · {factor.detail}</span>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
              <dl
                className={cn(
                  'grid grid-cols-2 gap-x-4 gap-y-2.5',
                  signals &&
                    signals.factors.length > 0 &&
                    'border-t border-[var(--jobs-hairline)] pt-3',
                )}
              >
                <DetailFact
                  icon={CalendarDaysIcon}
                  label="First seen"
                  value={fmtDate(job.firstSeenAt)}
                />
                <DetailFact
                  icon={CalendarClockIcon}
                  label="Last changed"
                  value={fmtDate(job.lastChangedAt)}
                />
                <DetailFact icon={TimerIcon} label="Posting age" value={age} />
                <DetailFact icon={EyeIcon} label="Last seen" value={fmtDate(job.lastSeenAt)} />
              </dl>
            </DetailPopover>
          </div>
          <p className="mt-0.5 flex items-center gap-1.5 text-[length:var(--fs-xs)] text-ink2">
            <span className={cn('size-1.5 shrink-0 rounded-full', tone.bar)} aria-hidden />
            {[risk.label, freshness].filter(Boolean).join(' · ')}
          </p>
        </div>
        <span
          className="shrink-0 text-xl font-semibold leading-none tracking-[-0.02em] tabular-nums text-ink"
          role="img"
          aria-label={`${confidence}% posting confidence`}
        >
          {confidence}%
        </span>
      </div>

      <div className="relative mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-panel2">
        <div
          className={cn(
            'h-full rounded-full transition-[width] duration-150 motion-reduce:transition-none',
            tone.bar,
          )}
          style={{ width: `${confidence}%` }}
        />
      </div>

      <p className="mt-2 text-[length:var(--fs-xs)] leading-5 text-ink3">
        {signals?.recommendation ? (
          <span className="text-ink2">{signals.recommendation} </span>
        ) : null}
        {!(job.postedAt || job.firstSeenAt)
          ? 'Posting date not reported.'
          : ageDays < 1
            ? 'Posted today.'
            : `Posted ${postingAge(ageDays)} ago.`}
      </p>

      <AnalysisDebugFooter
        method="Heuristic · Go ingest"
        detail="Confidence = 100 − ghost risk. Ghost risk is a days-unchanged ladder at ingest (0→14d = 0, then 20/40/60/80), plus +20 when the posting is evergreen (first seen >90d and unchanged >60d)."
      />
    </div>
  );
}
