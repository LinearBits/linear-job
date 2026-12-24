import { Link } from 'react-router-dom';
import { ExternalLinkIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { relativeTime } from '@jobs/lib/utils/relativeTime';
import type { Application } from '@jobs/lib/types/jobTypes';
import { stageOf, statusLabel } from '@jobs/shell/hub/applications/pipelineMeta';
import { FitBadge } from '@jobs/shell/pipeline/applications/ApplicationFit';
import {
  applicationSources,
  matchReason,
} from '@jobs/shell/pipeline/applications/applicationSource';
import {
  applicationCompany,
  applicationTitle,
  stageEvent,
  trackerCardPath,
} from '@jobs/shell/pipeline/applications/applicationText';
import { useWeeklyGoal } from '@jobs/shell/dashboard/useWeeklyGoal';
import {
  ActionLink,
  CompactPrompt,
  HomeCard,
  metaClass,
  RowMark,
  RowsLabel,
  TileBody,
} from './HomeCardParts';
import { PIPELINE_STAGES, weeklyApplied, type StageBreakdown } from './jobsHomeModel';
import type { PipelineTile, Tile } from './useJobsHomeData';
import { WeeklyActivityChart } from './WeeklyActivityChart';
import { WeeklyGoal } from './WeeklyGoal';
import '@jobs/shell/pipeline/playCards.css';
import '@jobs/shell/pipeline/applications/applicationFit.css';

/** Every stage with its count, in order; each opens the pipeline on that stage. */
function StageRow({ stages }: { stages: StageBreakdown['stages'] }) {
  // Tentative is a review step for imported leads: shown only while something waits in it.
  const shown = PIPELINE_STAGES.filter((stage) => stage !== 'tentative' || stages.tentative > 0);
  return (
    <ul aria-label="Pipeline stages" className="jobs-stage-row">
      {shown.map((stage) => (
        <li key={stage} data-hue={stageOf(stage).hue} data-empty={stages[stage] === 0 || undefined}>
          <Link to={`${JOBS_PATHS.pipeline}?stage=${stage}`} className="jobs-stage-row__link">
            <span className="jobs-stage-row__count">{stages[stage]}</span>
            <span className="jobs-stage-row__label">
              {stage === 'tentative' ? 'To review' : statusLabel(stage)}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function RecentJob({ application }: { application: Application }) {
  const title = applicationTitle(application);
  const company = applicationCompany(application);
  const event = stageEvent(application);
  const [source, ...elsewhere] = applicationSources(application);
  const reason = matchReason(application.fit);
  return (
    <li className="jobs-recent-job">
      <Link to={trackerCardPath(application.id)} className="jobs-recent-job__link">
        <RowMark name={company} job={application.job} />
        <span className="min-w-0 flex-1">
          <span
            className="block truncate text-[length:var(--fs-sm)] font-medium text-ink"
            title={title}
          >
            {title}
          </span>
          <span className={cn(metaClass, 'block truncate')}>
            {company}
            {source ? ` · from ${source.site}` : ''}
            {elsewhere.length > 0
              ? `, also on ${elsewhere.map(({ site }) => site).join(', ')}`
              : ''}
          </span>
          {reason ? (
            <span className={cn(metaClass, 'block truncate')}>
              <span className="text-ink2">You match</span> {reason}
            </span>
          ) : null}
        </span>
        <FitBadge fit={application.fit} className="shrink-0" />
        <span className="flex shrink-0 flex-col items-end gap-0.5 text-[length:var(--fs-xs)]">
          <span className="inline-flex items-center gap-1.5 text-ink2">
            <span data-hue={stageOf(application.status).hue} className="jobs-dot" aria-hidden />
            {statusLabel(application.status)}
          </span>
          <time dateTime={event.at} className="tabular-nums text-ink3">
            {relativeTime(event.at)}
          </time>
        </span>
      </Link>
      {source ? (
        <a
          href={source.url}
          target="_blank"
          rel="noopener noreferrer"
          className="jobs-recent-job__open"
          aria-label={`Open ${title} on ${source.site}`}
          title={`Open on ${source.site}`}
        >
          <ExternalLinkIcon className="size-3.5" aria-hidden />
        </a>
      ) : null}
    </li>
  );
}

function paceLine(stages: StageBreakdown, streakWeeks: number, local: boolean): string {
  const { applied, interviewing, offer } = stages.stages;
  const sent = applied + interviewing + offer;
  const heardBack = interviewing + offer;
  return [
    local && stages.appliedLast7 != null ? `${stages.appliedLast7} applied this week` : null,
    stages.appliedLast30 != null && stages.appliedLast30 !== stages.appliedLast7
      ? `${stages.appliedLast30} in 30 days`
      : null,
    sent > 0 && heardBack > 0 ? `${Math.round((heardBack / sent) * 100)}% interview rate` : null,
    streakWeeks >= 2 ? `${streakWeeks}w streak` : null,
    stages.closed > 0 ? `${stages.closed} closed` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** The whole search at a glance: how many jobs sit in each stage, and the latest ones. */
export function HomePipeline({
  tile,
  activity,
  now,
  onRetry,
}: {
  tile: Tile<PipelineTile>;
  /** When recent applications were sent; the weekly chart is offered once any fall in range. */
  activity: Tile<readonly string[]>;
  now: number;
  onRetry: () => void;
}) {
  const [weeklyGoal, setWeeklyGoal] = useWeeklyGoal();
  const weeks = activity.status === 'ready' ? weeklyApplied(activity.data, now) : [];
  const quietWeek = weeks.findLastIndex((week) => week.applied === 0);
  const streakWeeks = weeks.length - 1 - quietWeek;
  return (
    <HomeCard
      id="home-pipeline"
      title="Pipeline"
      action={{ label: 'Open pipeline', to: JOBS_PATHS.pipeline }}
    >
      <TileBody tile={tile} signedOut="Sign in to track applications." onRetry={onRetry}>
        {({ stages, recent, local }) => {
          const pace = paceLine(stages, streakWeeks, local);
          return (
            <>
              <StageRow stages={stages.stages} />
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                <p className={cn(metaClass, 'tabular-nums')}>
                  <span className="font-medium text-ink">{stages.active}</span> active
                  {pace ? ` · ${pace}` : ''}
                </p>
                {local ? (
                  <span className="jobs-pill">On this device</span>
                ) : (
                  <WeeklyGoal
                    applied={stages.appliedLast7 ?? 0}
                    goal={weeklyGoal}
                    onChange={setWeeklyGoal}
                  />
                )}
              </div>
              {recent.length > 0 ? (
                <div className="grid gap-1">
                  <RowsLabel id="home-pipeline-recent">Latest</RowsLabel>
                  <ul aria-labelledby="home-pipeline-recent" className="jobs-recent-jobs">
                    {recent.map((application) => (
                      <RecentJob key={application.id} application={application} />
                    ))}
                  </ul>
                </div>
              ) : stages.active + stages.closed === 0 ? (
                <CompactPrompt
                  title="Add your first job"
                  hint="Open a job on any website with Job Companion, or paste its link."
                  action={<ActionLink to={`${JOBS_PATHS.pipeline}?add=1`}>Add a job</ActionLink>}
                />
              ) : null}
              {weeks.some((week) => week.applied > 0) ? (
                <details className="jobs-home-chart">
                  <summary>Applications sent by week</summary>
                  <WeeklyActivityChart weeks={weeks} goal={weeklyGoal} />
                </details>
              ) : null}
            </>
          );
        }}
      </TileBody>
    </HomeCard>
  );
}
