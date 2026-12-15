import { useMemo } from 'react';
import { BellRing, TrendingUp } from 'lucide-react';
import { ProgressRingSvg, SegmentedBarSvg } from '@linearbits/design/ui/feedback';
import { TONE_BAR, type UiTone } from '@linearbits/design/ui/tone';
import type { Application, ApplicationCounts } from '@jobs/shell/jobs/data/jobsApi';
import type { InterviewEvent } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { PIPELINE_STAGES, type PipelineStageId } from '@jobs/shell/hub/applications/pipelineMeta';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';
import { usePipelineIntel } from './ApplicationWorkspaceFeatures';
import { stageCounts } from './PipelineBoard';
import { isStaleApplication } from './trackerSignals';
import { formatDays, formatRate, trackerStats } from './trackerStats';
import { ResumePerformanceCard } from './ResumePerformanceCard';
import type { ResumeSummary } from '@jobs/shell/resumes/data/resumesApi';

const STAGE_TONES = {
  saved: 'muted',
  applied: 'accent',
  interviewing: 'warn',
  offer: 'good',
  closed: 'bad',
} satisfies Record<PipelineStageId, UiTone>;

function Stat({
  label,
  value,
  detail,
  ringPct,
  title,
}: {
  label: string;
  value: string;
  detail?: string | undefined;
  ringPct?: number | undefined;
  title: string;
}) {
  const hasRing = ringPct !== undefined && Number.isFinite(ringPct);
  return (
    <div
      title={title}
      className={`relative grid min-w-0 content-start gap-1 rounded-md border border-[var(--jobs-hairline)] bg-panel p-2${hasRing ? ' pr-9' : ''}`}
    >
      <dt className="text-[length:var(--fs-xs)] font-medium text-ink3 [overflow-wrap:anywhere]">
        {label}
      </dt>
      <dd className="text-lg font-semibold leading-tight tracking-[-0.02em] tabular-nums text-ink">
        {value}
        {hasRing ? (
          <ProgressRingSvg
            className="absolute right-2 top-1/2 -translate-y-1/2"
            value={Math.round(ringPct * 100)}
            size={24}
            strokeWidth={2.4}
            tone={ringPct >= 0.25 ? 'good' : 'accent'}
          />
        ) : null}
      </dd>
      {detail ? (
        <dd className="text-[11px] tabular-nums text-ink3 [overflow-wrap:anywhere]">{detail}</dd>
      ) : null}
    </div>
  );
}

/**
 * The tracker's numbers behind one pill: the stage mix as a coloured meter,
 * response / interview / offer rates, median first reply, and the 90-day
 * funnel. The trigger names the response rate so the headline stays visible.
 */
export function TrackerInsights({
  applications,
  counts,
  interviews,
  partial,
  signedIn,
  resumes = [],
}: {
  applications: readonly Application[];
  counts?: ApplicationCounts | undefined;
  interviews: readonly InterviewEvent[];
  partial: boolean;
  signedIn: boolean;
  resumes?: readonly ResumeSummary[];
}) {
  const stats = useMemo(() => trackerStats(applications, interviews), [applications, interviews]);
  const stages = useMemo(() => stageCounts(applications, counts), [applications, counts]);
  const { ghostedCount, medianStageAgeDays } = useMemo(() => {
    const now = Date.now();
    let ghosted = 0;
    const ages: number[] = [];
    for (const app of applications) {
      if (app.status === 'applied' && isStaleApplication(app)) ghosted += 1;
      if (app.status === 'applied' || app.status === 'interviewing' || app.status === 'offer') {
        const ts = Date.parse(app.pipelineActivityAt || app.appliedAt || app.createdAt);
        if (Number.isFinite(ts) && ts <= now) {
          ages.push(Math.max(0, Math.round((now - ts) / 86_400_000)));
        }
      }
    }
    ages.sort((a, b) => a - b);
    const medianAge = ages.length === 0 ? null : (ages[Math.floor(ages.length / 2)] ?? null);
    return { ghostedCount: ghosted, medianStageAgeDays: medianAge };
  }, [applications]);
  const intel = usePipelineIntel(signedIn);
  const totalCount = PIPELINE_STAGES.reduce((sum, stage) => sum + stages[stage.id].total, 0);
  if (stats.submitted === 0 && totalCount === 0) return null;
  const basis = partial ? ` (the ${applications.length} loaded)` : '';
  const rate = !partial && stats.submitted > 0 ? formatRate(stats.responseRate) : null;
  return (
    <FilterDropdown
      label="Insights"
      icon={TrendingUp}
      active
      value={rate ? `${rate} replies` : 'Insights'}
      ariaLabel={`Tracker insights${rate ? `: ${rate} replies` : ''}`}
      align="end"
      width={340}
      className="jobs-cmd-phone-icon"
    >
      {() => (
        <section
          aria-label="Tracker stats"
          className="grid gap-2.5 p-2.5 text-[length:var(--fs-xs)]"
        >
          {partial && (
            <p className="text-ink3">
              Rates below describe the {applications.length} loaded applications. Load all
              applications for complete rates.
            </p>
          )}
          {totalCount > 0 ? (
            <div className="grid gap-1.5">
              <SegmentedBarSvg
                width={316}
                height={6}
                className="w-full"
                title="Application pipeline stages"
                segments={PIPELINE_STAGES.map((stage) => ({
                  label: stage.label,
                  value: stages[stage.id].total,
                  tone: STAGE_TONES[stage.id],
                }))}
              />
              <p className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[length:var(--fs-xs)] text-ink3">
                {PIPELINE_STAGES.map((stage) => (
                  <span key={stage.id} className="inline-flex items-center gap-1">
                    <span
                      aria-hidden
                      className="jobs-dot"
                      style={{ backgroundColor: TONE_BAR[STAGE_TONES[stage.id]] }}
                    />
                    {stage.label}
                    <span className="font-medium tabular-nums text-ink">
                      {stages[stage.id].total}
                    </span>
                  </span>
                ))}
              </p>
            </div>
          ) : null}
          {stats.submitted > 0 ? (
            <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(8rem,100%),1fr))] gap-2">
              <Stat
                label="Response rate"
                value={formatRate(stats.responseRate)}
                detail={`${stats.responded} of ${stats.submitted}`}
                ringPct={stats.responseRate ?? undefined}
                title={`Sent applications${basis} that got a reply: an interview, an offer, or a rejection.`}
              />
              <Stat
                label="Interview rate"
                value={formatRate(stats.interviewRate)}
                detail={`${stats.interviewed} of ${stats.submitted}`}
                ringPct={stats.interviewRate ?? undefined}
                title={`Sent applications${basis} that reached an interview.`}
              />
              <Stat
                label="Offers"
                value={String(stats.offers)}
                detail={stats.offers ? formatRate(stats.offers / stats.submitted) : undefined}
                title={`Applications${basis} at the offer stage.`}
              />
              <Stat
                label="Median first reply"
                value={formatDays(stats.medianDaysToResponse)}
                detail={
                  stats.timedResponses
                    ? `${stats.timedResponses} ${stats.timedResponses === 1 ? 'reply' : 'replies'}`
                    : undefined
                }
                title="Median days from applying to the first reply, where both dates are known."
              />
              <Stat
                label="Stage velocity"
                value={formatDays(medianStageAgeDays)}
                detail="median time in stage"
                title="Median days active applications have spent in their current stage."
              />
              <Stat
                label="Ghosted risk"
                value={String(ghostedCount)}
                detail={ghostedCount > 0 ? 'applied >14d quiet' : 'all active fresh'}
                title="Applied roles with no update or scheduled interview in over 14 days."
              />
            </dl>
          ) : null}
          {intel.funnel || intel.nudges > 0 ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--jobs-hairline)] pt-3 text-[length:var(--fs-xs)] text-ink2">
              {intel.funnel ? (
                <span className="inline-flex items-center gap-1.5">
                  <TrendingUp className="h-3.5 w-3.5 text-ink3" aria-hidden />
                  90 days:{' '}
                  <span className="font-medium tabular-nums text-ink">
                    {intel.funnel.interviewRate}%
                  </span>{' '}
                  interview ·{' '}
                  <span className="font-medium tabular-nums text-ink">
                    {intel.funnel.offerRate}%
                  </span>{' '}
                  offer
                </span>
              ) : null}
              {intel.nudges > 0 ? (
                <span className="inline-flex items-center gap-1 font-medium">
                  <BellRing className="h-3 w-3 text-warn" aria-hidden />
                  {intel.nudges} follow-up {intel.nudges === 1 ? 'nudge' : 'nudges'}
                </span>
              ) : null}
            </div>
          ) : null}
          {signedIn ? (
            <ResumePerformanceCard
              applications={applications}
              resumes={resumes}
              signedIn={signedIn}
            />
          ) : null}
        </section>
      )}
    </FilterDropdown>
  );
}
