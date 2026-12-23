import { memo, useId, type MouseEvent } from 'react';
import { CheckIcon, NavigationIcon, ShieldCheckIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { salaryLabel, daysSince } from '@jobs/lib/format';
import type { Application, JobMatch, JobSummary } from '@jobs/shell/jobs/data/jobsApi';
import { extractSkills } from '@jobs/shell/jobs/data/jobDigest';
import {
  contractTypeLabel,
  employmentTypeLabel,
  seniorityLabel,
} from '@jobs/shell/jobs/data/jobLabels';
import {
  formatJobLocation,
  jobWorkMode,
  WORK_MODE_LABELS,
} from '@jobs/shell/jobs/data/jobLocation';
import { MlBadge } from '@linearbits/design/components/MlBadge';
import { skillLabel } from '@jobs/shell/jobs/data/skillSpans';
import { SkillChipMark } from '@jobs/shell/jobs/detail/TechSkillHover';
import { jobEligibility } from '../../jobs/data/jobEligibility';
import { MatchRing, ghostLabel, matchBand, sourceLabel } from '../shared/hubUi';
import { AIApplyControl, CardMoreMenu } from './JobCardMoreMenu';
import { displayMatchScore } from './matchExplain';
import { formatDistanceMi } from './nearbyLocation';
import '../shared/jobSearch.css';
import './jobSearchBoard.css';
import { jobAccent } from './JobRoleArt';
import { matchScorerLabel } from './matchScorerLabel';
import { jobAvailabilityNote, jobIsClosed } from './jobAvailability';
import {
  ApplyControl,
  CompanyMark,
  DEFAULT_SIGNAL_VISIBILITY,
  GhostPill,
  LocationText,
  MetaLine,
  ResultTitleButton,
  RoleLabel,
  SaveControl,
  SelectBox,
  ViewedMark,
  applicationsAreEqual,
  freshnessSignal,
  matchesAreEqual,
  openFromCardArea,
  relativeAge,
  signalVisibilityEqual,
  useSaveHandler,
  type JobCardSignalVisibility,
} from './JobCardParts';
import { JobCardRow } from './JobCardRow';

export type { JobCardSignalVisibility };

export interface JobCardProps {
  job: JobSummary;
  match: JobMatch | null;
  application: Application | null;
  canSave: boolean;
  guestSave?: boolean;
  variant?: 'grid' | 'row';
  active?: boolean;
  selectable?: boolean;
  selected?: boolean;
  selectDisabled?: boolean;
  onToggleSelect?: (job: JobSummary) => void;
  onOpen: (id: string) => void;
  onSave: (jobId: string) => Promise<string | null>;
  onUnsave?: (applicationId: string) => Promise<string | null>;
  onHide?: (jobId: string) => void;
  /** "Not interested in <company>": hides every role from the company. */
  onHideCompany?: (job: JobSummary) => void;
  onAIApply?: (job: JobSummary) => Promise<void> | void;
  aiApplyProLocked?: boolean;
  aiQueued?: boolean;
  aiApplying?: boolean;
  /** The user opened this role before; the card reads as visited. */
  viewed?: boolean;
  signalVisibility?: JobCardSignalVisibility;
  /** Rows keep an empty match column when other rows on the page are scored. */
  reserveMatchSlot?: boolean;
}

function jobCardPropsAreEqual(prev: JobCardProps, next: JobCardProps): boolean {
  return (
    prev.job === next.job &&
    matchesAreEqual(prev.match, next.match) &&
    applicationsAreEqual(prev.application, next.application) &&
    prev.canSave === next.canSave &&
    prev.guestSave === next.guestSave &&
    prev.variant === next.variant &&
    Boolean(prev.active) === Boolean(next.active) &&
    prev.selectable === next.selectable &&
    prev.selected === next.selected &&
    prev.selectDisabled === next.selectDisabled &&
    prev.reserveMatchSlot === next.reserveMatchSlot &&
    Boolean(prev.onHide) === Boolean(next.onHide) &&
    Boolean(prev.onHideCompany) === Boolean(next.onHideCompany) &&
    Boolean(prev.onAIApply) === Boolean(next.onAIApply) &&
    Boolean(prev.aiApplyProLocked) === Boolean(next.aiApplyProLocked) &&
    Boolean(prev.aiQueued) === Boolean(next.aiQueued) &&
    Boolean(prev.aiApplying) === Boolean(next.aiApplying) &&
    Boolean(prev.viewed) === Boolean(next.viewed) &&
    signalVisibilityEqual(
      prev.signalVisibility ?? DEFAULT_SIGNAL_VISIBILITY,
      next.signalVisibility ?? DEFAULT_SIGNAL_VISIBILITY,
    )
  );
}

export const JobCard = memo(function JobCard({
  job,
  match,
  application,
  canSave,
  guestSave = false,
  variant = 'grid',
  active = false,
  selectable = false,
  selected = false,
  selectDisabled = false,
  onToggleSelect,
  onOpen,
  onSave,
  onUnsave,
  onHide,
  onHideCompany,
  onAIApply,
  aiApplyProLocked = false,
  aiQueued = false,
  aiApplying = false,
  viewed = false,
  signalVisibility = DEFAULT_SIGNAL_VISIBILITY,
  reserveMatchSlot = false,
}: JobCardProps) {
  const titleId = useId();
  const companyNameId = useId();
  const viewedId = useId();
  // Read after the title: the company, and "Viewed" once it was opened.
  const describedById = viewed ? `${companyNameId} ${viewedId}` : companyNameId;
  const openFromArea = (event: MouseEvent<HTMLElement>) =>
    openFromCardArea(event, () => onOpen(job.id));
  const { saving, saveError, handleSave } = useSaveHandler(job, application, onSave, onUnsave);
  // firstSeenAt is our crawl time, not the posting date, so it may only be
  // labelled as such — it is the fallback for sources that report no posted_at.
  const firstSeenDays = daysSince(job.firstSeenAt);
  // No "0%" ring: an unscored posting or a bare zero shows no number at all.
  const matchScore = displayMatchScore(
    match ??
      (typeof job.matchScore === 'number'
        ? { score: job.matchScore, ...(job.matchVerdict ? { verdict: job.matchVerdict } : {}) }
        : null),
  );
  const band = matchScore != null ? matchBand(matchScore) : null;
  const matchVerdict = match?.verdict ?? job.matchVerdict ?? band?.verdict;
  const scorerLabel = matchScorerLabel(match?.scorerVersion ?? job.matchScorerVersion);
  const compensation = salaryLabel(job);
  const workModeKey = jobWorkMode(job);
  const mode = workModeKey ? WORK_MODE_LABELS[workModeKey] : null;
  const hasLocation = Boolean(formatJobLocation(job.location).label);
  const employmentType = job.contractType
    ? contractTypeLabel(job.contractType)
    : job.employmentType
      ? employmentTypeLabel(job.employmentType)
      : null;
  const freshness = freshnessSignal(job);
  const distance =
    job.distanceKm != null && Number.isFinite(job.distanceKm)
      ? formatDistanceMi(job.distanceKm)
      : null;
  // Only a plain save is reversible from a card; once the application has moved
  // down the pipeline the card just reports its status.
  const canUnsave = Boolean(onUnsave) && application?.status === 'saved';
  const showMatch = signalVisibility.match && matchScore != null && band != null;
  const save = (
    <SaveControl
      jobTitle={job.title}
      saving={saving}
      saveError={saveError}
      canSave={canSave}
      canUnsave={canUnsave}
      guestSave={guestSave}
      application={application}
      onSave={() => void handleSave()}
    />
  );
  // Rows keep Save as a bookmark icon so Apply stays the one labelled action.
  const saveIcon = (
    <SaveControl
      jobTitle={job.title}
      saving={saving}
      saveError={saveError}
      canSave={canSave}
      canUnsave={canUnsave}
      guestSave={guestSave}
      application={application}
      onSave={() => void handleSave()}
      iconOnly
    />
  );
  const more = (
    <CardMoreMenu
      job={job}
      match={match}
      application={application}
      selectable={selectable}
      selected={selected}
      selectDisabled={selectDisabled}
      onToggleSelect={onToggleSelect}
      onHide={onHide}
      onHideCompany={onHideCompany}
      onAIApply={onAIApply}
      aiApplyProLocked={aiApplyProLocked}
      aiQueued={aiQueued}
      aiApplying={aiApplying}
    />
  );
  // AI Apply lives in the ⋯ menu; a queued or running run stays in sight.
  const aiStatus =
    onAIApply && (aiQueued || aiApplying) ? (
      <AIApplyControl
        job={job}
        application={application}
        queued={aiQueued}
        applying={aiApplying}
        onAIApply={onAIApply}
      />
    ) : null;
  // Compare is a ⋯ action; a card already in the comparison keeps its tick.
  const compareTick =
    selectable && onToggleSelect && selected ? (
      <SelectBox
        job={job}
        selected
        disabled={false}
        onToggleSelect={onToggleSelect}
        className="grid size-8 shrink-0 place-items-center rounded-md transition-colors hover:bg-[var(--jobs-muted-fill)]"
      />
    ) : null;
  const pay = signalVisibility.salary && compensation ? compensation : null;
  const sponsorshipText =
    typeof job.sponsorship === 'boolean' ? (
      <span
        className={cn('inline-flex shrink-0 items-center gap-1', job.sponsorship && 'text-ink2')}
      >
        {job.sponsorship ? <ShieldCheckIcon className="h-3 w-3 text-good" aria-hidden /> : null}
        <span>{job.sponsorship ? 'Visa sponsor' : 'No sponsorship'}</span>
      </span>
    ) : null;
  const sourceText = job.source ? (
    <span className="inline-flex min-w-0 items-center gap-1 flex-wrap">
      <span className="truncate">via {sourceLabel(job.source)}</span>
      {job.topSources && job.topSources.length > 1 ? (
        <span
          className="inline-flex items-center gap-0.5 text-[length:var(--fs-2xs)] text-ink3"
          title={`Also found on: ${job.topSources.map(sourceLabel).join(', ')}`}
        >
          · on{' '}
          {job.topSources
            .filter((s) => s !== job.source)
            .slice(0, 2)
            .map(sourceLabel)
            .join(', ')}
          {job.topSources.length > 3 ? ` +${job.topSources.length - 3}` : ''}
        </span>
      ) : job.sourceCount && job.sourceCount > 1 ? (
        <span className="shrink-0" title={`Listed on ${job.sourceCount} sources`}>
          +{job.sourceCount - 1}
        </span>
      ) : null}
    </span>
  ) : null;
  const matchLabel = (
    <MlBadge title="Résumé match score from a LinearBits model — an estimate, not a verdict" />
  );

  if (variant === 'row') {
    return (
      <JobCardRow
        job={job}
        titleId={titleId}
        companyNameId={companyNameId}
        viewedId={viewedId}
        describedById={describedById}
        active={active}
        selected={selected}
        viewed={viewed}
        hasLocation={hasLocation}
        distance={distance}
        mode={mode}
        pay={pay}
        freshness={freshness}
        signalVisibility={signalVisibility}
        showMatch={showMatch}
        matchScore={matchScore}
        matchVerdict={matchVerdict}
        scorerLabel={scorerLabel}
        reserveMatchSlot={reserveMatchSlot}
        compareTick={compareTick}
        aiStatus={aiStatus}
        saveIcon={saveIcon}
        more={more}
        saveError={saveError}
        openFromArea={openFromArea}
        onOpen={onOpen}
      />
    );
  }

  const posted =
    jobAvailabilityNote(job.status) ??
    (job.postedAt
      ? `Posted ${relativeAge(daysSince(job.postedAt))}`
      : `First seen ${relativeAge(firstSeenDays)}`);
  const freshDot = signalVisibility.freshness && !jobIsClosed(job.status) && freshness.fresh;
  const allSkills = (
    match?.matchedSkills.length
      ? match.matchedSkills
      : extractSkills(`${job.title} ${job.department}`)
  )
    .map((s) => skillLabel(s))
    .filter(Boolean);
  const cardSkills = allSkills.slice(0, 5);
  const moreSkills = allSkills.length - cardSkills.length;
  const skillsMatched = Boolean(match?.matchedSkills.length);

  return (
    <article
      aria-labelledby={titleId}
      data-hue={jobAccent(job)}
      data-active={active ? 'true' : undefined}
      data-viewed={viewed ? 'true' : undefined}
      className={cn(
        'jobs-card jobs-card--interactive jobs-job-card group relative flex min-h-0 min-w-0 flex-col',
        (selected || active) && 'jobs-card--active',
        jobIsClosed(job.status) && 'jobs-job-card--closed',
      )}
    >
      {/* The title button inside is the control; this area is its larger mouse target. */}
      <div
        onClick={openFromArea}
        className="jobs-result-area jobs-result-area--inset flex min-w-0 flex-1 flex-col gap-2 rounded-t-[inherit] p-3.5 pb-3 text-left"
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <CompanyMark job={job} size="sm" />
          <span
            id={companyNameId}
            title={job.companyName}
            className="min-w-0 flex-1 truncate text-[length:var(--fs-sm)] font-medium text-ink2"
          >
            {job.companyName}
          </span>
          {viewed && <ViewedMark id={viewedId} />}
          {showMatch ? (
            <span
              className="flex shrink-0 items-center gap-1"
              title={[matchVerdict, scorerLabel].filter(Boolean).join(' · ') || undefined}
            >
              <span className="sr-only">{matchVerdict}</span>
              {matchLabel}
              <MatchRing score={matchScore} size={32} />
            </span>
          ) : null}
        </span>

        <div className="flex min-w-0 flex-col gap-1">
          <h3
            id={titleId}
            className={cn(
              'text-sm font-semibold leading-5 tracking-[-0.01em]',
              viewed ? 'text-ink2' : 'text-ink',
            )}
          >
            <ResultTitleButton job={job} describedBy={describedById} className="block w-full">
              <span className="line-clamp-2">{job.title}</span>
            </ResultTitleButton>
          </h3>
          <MetaLine
            items={[
              hasLocation || distance ? (
                <span key="where" className="inline-flex min-w-0 max-w-full items-center gap-1">
                  {hasLocation ? <LocationText job={job} /> : null}
                  {distance ? (
                    <span className="inline-flex shrink-0 items-center gap-0.5 text-ink2">
                      <NavigationIcon className="h-3 w-3" aria-hidden />
                      {distance}
                    </span>
                  ) : null}
                </span>
              ) : null,
              mode ? <span key="mode">{mode}</span> : null,
              employmentType ? <span key="type">{employmentType}</span> : null,
              job.seniority ? <span key="level">{seniorityLabel(job.seniority)}</span> : null,
              <span
                key="posted"
                aria-label={
                  signalVisibility.freshness ? `Freshness: ${freshness.label}` : undefined
                }
                title={
                  job.postedAt
                    ? `Published ${relativeAge(daysSince(job.postedAt))}; last verified ${relativeAge(daysSince(job.lastSeenAt))}`
                    : `First discovered ${relativeAge(firstSeenDays)}; last verified ${relativeAge(daysSince(job.lastSeenAt))}`
                }
                className={cn(
                  'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap',
                  jobIsClosed(job.status) ? 'text-bad' : freshDot && 'text-ink2',
                )}
              >
                {freshDot ? <span className="jobs-dot jobs-dot--good" aria-hidden /> : null}
                {posted}
                {jobEligibility(job).category === 'evergreen' ? (
                  <span className="text-ink3">· Verified active</span>
                ) : null}
              </span>,
            ]}
          />
        </div>

        {pay ? (
          <span
            title={`Reported compensation: ${pay}`}
            className="jobs-job-card__pay truncate text-[length:var(--fs-sm)] font-medium text-ink"
          >
            {pay}
          </span>
        ) : null}

        {cardSkills.length > 0 && (
          <span
            className="flex min-w-0 flex-wrap items-center gap-1"
            title={skillsMatched ? 'Skills you share with this role' : undefined}
          >
            {skillsMatched ? (
              <>
                <CheckIcon className="mr-0.5 h-3.5 w-3.5 shrink-0 text-good" aria-hidden />
                <span className="sr-only">Matched skills:</span>
              </>
            ) : null}
            {cardSkills.map((skill) => (
              <SkillChipMark key={skill} name={skill} showInfo={false} />
            ))}
            {moreSkills > 0 && (
              <span className="inline-flex h-5 items-center px-1 text-[11px] font-medium text-ink3">
                +{moreSkills}
              </span>
            )}
          </span>
        )}

        <MetaLine
          className="mt-auto"
          items={[
            job.roleCategory ? <RoleLabel key="role" job={job} className="text-ink2" /> : null,
            sponsorshipText,
            signalVisibility.ghostRisk && ghostLabel(job.ghostScore).level !== 'low' ? (
              <GhostPill key="ghost" score={job.ghostScore} />
            ) : null,
            sourceText,
          ]}
        />
      </div>

      <div className="flex min-w-0 items-center gap-1.5 border-t border-[var(--jobs-hairline)] px-3.5 py-2">
        <span className="flex min-w-0 flex-1 items-center gap-1">
          {compareTick}
          {aiStatus}
        </span>
        {save}
        <ApplyControl job={job} onOpen={onOpen} />
        {more}
      </div>
      {saveError && (
        <p
          role="status"
          aria-live="polite"
          className="px-4 pb-2 text-[length:var(--fs-xs)] text-bad"
        >
          {saveError}
        </p>
      )}
    </article>
  );
}, jobCardPropsAreEqual);
