import type { MouseEvent, ReactNode } from 'react';
import { Clock3Icon, NavigationIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { JobSummary } from '@jobs/shell/jobs/data/jobsApi';
import { FIT_FLOORS } from '@jobs/shell/jobs/data/fitThresholds';
import { MatchRing, ghostLabel, sourceLabel } from '../shared/hubUi';
import { CompanyHoverTrigger } from '@jobs/shell/jobs/company/CompanyPopover';
import { jobAccent } from './JobRoleArt';
import { jobIsClosed } from './jobAvailability';
import {
  ApplyControl,
  CompanyMark,
  LocationText,
  MetaLine,
  ResultTitleButton,
  StaleDot,
  ViewedMark,
  rowFacts,
  type JobCardSignalVisibility,
} from './JobCardParts';

export function JobCardRow({
  job,
  titleId,
  companyNameId,
  viewedId,
  describedById,
  active,
  selected,
  viewed,
  hasLocation,
  distance,
  mode,
  pay,
  freshness,
  signalVisibility,
  showMatch,
  matchScore,
  matchVerdict,
  scorerLabel,
  reserveMatchSlot,
  compareTick,
  aiStatus,
  saveIcon,
  more,
  saveError,
  openFromArea,
  onOpen,
}: {
  job: JobSummary;
  titleId: string;
  companyNameId: string;
  viewedId: string;
  describedById: string;
  active: boolean;
  selected: boolean;
  viewed: boolean;
  hasLocation: boolean;
  distance: string | null;
  mode: string | null;
  pay: string | null;
  freshness: { label: string; title: string; fresh: boolean; goldenHour: boolean };
  signalVisibility: JobCardSignalVisibility;
  showMatch: boolean;
  matchScore: number | null;
  matchVerdict: string | undefined;
  scorerLabel: string | null;
  reserveMatchSlot: boolean;
  compareTick: ReactNode;
  aiStatus: ReactNode;
  saveIcon: ReactNode;
  more: ReactNode;
  saveError: string;
  openFromArea: (event: MouseEvent<HTMLElement>) => void;
  onOpen: (id: string) => void;
}) {
  const ghost = ghostLabel(job.ghostScore);
  const staleRisk = signalVisibility.ghostRisk && ghost.level !== 'low';
  const facts = rowFacts(job, mode);
  return (
    <article
      aria-labelledby={titleId}
      data-hue={jobAccent(job)}
      data-active={active ? 'true' : undefined}
      data-viewed={viewed ? 'true' : undefined}
      className={cn(
        'jobs-card jobs-card--interactive jobs-job-row @container/job-row group relative flex flex-wrap items-center gap-x-2.5 gap-y-2 px-3 py-2.5 sm:flex-nowrap sm:gap-3',
        (selected || active) && 'jobs-card--active',
        jobIsClosed(job.status) && 'jobs-job-card--closed',
        saveError && 'sm:flex-wrap',
      )}
    >
      {compareTick}
      {/* The title button inside is the control; this area is its larger mouse target. */}
      <div
        onClick={openFromArea}
        className="jobs-result-area flex min-w-0 flex-1 items-center gap-3 rounded-md text-left max-sm:basis-[calc(100%-1.75rem)]"
      >
        <CompanyMark job={job} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex min-w-0 items-center gap-2">
            <h3
              id={titleId}
              className={cn(
                'min-w-0 text-sm font-semibold leading-5 tracking-[-0.01em]',
                viewed ? 'text-ink2' : 'text-ink',
              )}
            >
              <ResultTitleButton
                job={job}
                describedBy={describedById}
                className="block max-w-full truncate"
              >
                {job.title}
              </ResultTitleButton>
            </h3>
            {viewed && <ViewedMark id={viewedId} />}
          </div>
          <MetaLine
            items={[
              <CompanyHoverTrigger
                key="company"
                companyId={job.companyId}
                companySlug={job.companySlug}
                name={job.companyName}
                logoUrl={job.companyLogoUrl}
                hoverOnly
                className="min-w-0 max-w-[14rem] font-medium text-ink2"
              >
                <span id={companyNameId} className="truncate">
                  {job.companyName}
                </span>
              </CompanyHoverTrigger>,
              hasLocation || distance ? (
                <span key="where" className="inline-flex min-w-0 max-w-[16rem] items-center gap-1">
                  {hasLocation ? <LocationText job={job} /> : null}
                  {distance ? (
                    <span className="inline-flex shrink-0 items-center gap-0.5 text-ink2">
                      <NavigationIcon className="h-3 w-3" aria-hidden />
                      {distance}
                    </span>
                  ) : null}
                </span>
              ) : null,
              // Wide rows carry pay and work mode in their own facts column.
              {
                from: 'inlineMode',
                node: mode,
              },
              {
                from: 'inlinePay',
                node: pay ? (
                  <span
                    title={`Reported compensation: ${pay}`}
                    className="jobs-job-card__pay font-medium text-ink2"
                  >
                    {pay}
                  </span>
                ) : null,
              },
              {
                from: 'inlineFreshness',
                node: signalVisibility.freshness ? freshness.label : null,
              },
              { from: 'wideRow', node: job.sponsorship === true ? 'Visa sponsorship' : null },
              {
                from: 'extraWideRow',
                node: job.source
                  ? `via ${sourceLabel(job.source)}${
                      job.topSources && job.topSources.length > 1
                        ? ` (+${job.topSources.length - 1} boards)`
                        : job.sourceCount && job.sourceCount > 1
                          ? ` (+${job.sourceCount - 1})`
                          : ''
                    }`
                  : null,
              },
            ]}
          />
        </div>
        <span className="jobs-job-row__facts hidden shrink-0 items-center gap-1.5 @5xl/job-row:flex">
          {pay ? (
            <span
              title={`Reported compensation: ${pay}`}
              className="jobs-job-card__pay jobs-job-row__pay"
            >
              {pay}
            </span>
          ) : null}
          {facts.map((fact) => (
            <span key={fact} className="jobs-tag shrink-0">
              {fact}
            </span>
          ))}
        </span>
        {(signalVisibility.freshness || staleRisk) && (
          <span className="hidden w-[7rem] shrink-0 items-center justify-end gap-1.5 text-[length:var(--fs-xs)] tabular-nums text-ink3 @3xl/job-row:flex">
            {staleRisk ? (
              <StaleDot score={job.ghostScore} />
            ) : freshness.fresh ? (
              <span className="jobs-dot jobs-dot--good" aria-hidden />
            ) : (
              <Clock3Icon className="h-3 w-3 shrink-0" aria-hidden />
            )}
            {signalVisibility.freshness ? (
              <span
                title={freshness.title}
                aria-label={`Freshness: ${freshness.label}`}
                className="whitespace-nowrap"
              >
                {freshness.label}
              </span>
            ) : (
              <span className="whitespace-nowrap">{ghost.label}</span>
            )}
          </span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2.5 max-sm:w-full max-sm:flex-wrap max-sm:gap-y-2 max-sm:pl-12 sm:gap-3">
        {showMatch && matchScore != null && matchScore >= FIT_FLOORS.promising ? (
          <span
            className="flex shrink-0 items-center gap-1.5 max-sm:mr-auto @4xl/job-row:w-[6.5rem] @4xl/job-row:justify-end"
            title={`${matchVerdict ?? 'Résumé fit'}: an estimate from your résumé${scorerLabel ? ` (${scorerLabel})` : ''}`}
          >
            <span className="whitespace-nowrap text-[length:var(--fs-xs)] text-ink3 sm:sr-only @6xl/job-row:not-sr-only">
              {matchVerdict}
            </span>
            <MatchRing score={matchScore} size={28} />
          </span>
        ) : reserveMatchSlot && signalVisibility.match ? (
          <span
            aria-hidden
            className="hidden shrink-0 @4xl/job-row:block @4xl/job-row:w-[6.5rem]"
          />
        ) : null}
        <div className="flex shrink-0 items-center justify-end gap-1.5 max-sm:ml-auto @4xl/job-row:w-[10rem]">
          {aiStatus}
          {saveIcon}
          <ApplyControl job={job} onOpen={onOpen} />
          {more}
        </div>
      </div>
      {saveError && (
        <p
          role="status"
          aria-live="polite"
          className="w-full basis-full text-[length:var(--fs-xs)] text-bad max-sm:pl-12"
        >
          {saveError}
        </p>
      )}
    </article>
  );
}
