import { jobEligibility } from '../../jobs/data/jobEligibility';
import { memo, useId, useState, type MouseEvent, type ReactNode } from 'react';
import { BookmarkPlus, Check, Clock3, Eye, Loader2, Navigation, ShieldCheck } from 'lucide-react';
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
  primaryCountry,
  jobWorkMode,
  WORK_MODE_LABELS,
} from '@jobs/shell/jobs/data/jobLocation';
import { roleLabel } from '@jobs/shell/jobs/data/roleTaxonomy';
import { ROLE_VISUALS } from '@jobs/design/roleVisuals';
import { MlBadge } from '@linearbits/design/components/MlBadge';
import { skillLabel } from '@jobs/shell/jobs/data/skillSpans';
import { SkillChipMark } from '@jobs/shell/jobs/detail/TechSkillHover';
import { stageOf, statusLabel } from '../applications/pipelineMeta';
import { CompanyAvatar, MatchRing, ghostLabel, matchBand, sourceLabel } from '../shared/hubUi';
import { CompanyHoverTrigger } from '@jobs/shell/jobs/company/CompanyPopover';
import { AIApplyControl, CardMoreMenu } from './JobCardMoreMenu';
import { jobLogoUrl } from './jobLogo';
import { displayMatchScore } from './matchExplain';
import { formatDistanceMi } from './nearbyLocation';
import '../shared/jobSearch.css';
import './jobSearchBoard.css';
import { jobAccent } from './JobRoleArt';
import { FIT_FLOORS } from '@jobs/shell/jobs/data/fitThresholds';
import { matchScorerLabel } from './matchScorerLabel';
import { jobAvailabilityNote, jobIsClosed } from './jobAvailability';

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

export interface JobCardSignalVisibility {
  salary: boolean;
  match: boolean;
  freshness: boolean;
  ghostRisk: boolean;
}

const DEFAULT_SIGNAL_VISIBILITY: JobCardSignalVisibility = {
  salary: true,
  match: true,
  freshness: true,
  ghostRisk: true,
};

/** "5d", then "3mo" / "2y" once a day count stops reading at a glance. */
function compactAge(days: number): string {
  if (days < 30) return `${days}d`;
  if (days < 365) return `${Math.floor(days / 30)}mo`;
  return `${Math.floor(days / 365)}y`;
}

function relativeAge(days: number): string {
  return days === 0 ? 'today' : `${compactAge(days)} ago`;
}

function freshnessSignal(job: JobSummary): {
  label: string;
  title: string;
  /** Published or found within three days: the one freshness cue that earns a dot. */
  fresh: boolean;
  goldenHour: boolean;
} {
  const published = Boolean(job.postedAt);
  const ts = job.postedAt ?? job.firstSeenAt;
  const age = daysSince(ts);
  const diffMs = ts && !Number.isNaN(Date.parse(ts)) ? Date.now() - new Date(ts).getTime() : -1;
  const goldenHour = published && diffMs >= 0 && diffMs < 60 * 60 * 1000;
  const label = goldenHour
    ? 'Just posted'
    : published
      ? age === 0
        ? 'New today'
        : `${compactAge(age)} ago`
      : age === 0
        ? 'Found today'
        : `Found ${compactAge(age)} ago`;
  return {
    label,
    title: goldenHour
      ? 'Published within the last 60 minutes'
      : published
        ? `Published ${age === 0 ? 'today' : `${age} days ago`}`
        : `First discovered ${age === 0 ? 'today' : `${age} days ago`}`,
    fresh: age <= 3 || goldenHour,
    goldenHour,
  };
}

/** A neutral chip; a status tone adds a coloured dot. */
function SignalPill({
  tone,
  title,
  label,
  className,
  children,
}: {
  tone?: 'warn' | 'bad' | undefined;
  title?: string | undefined;
  label?: string | undefined;
  className?: string | undefined;
  children: ReactNode;
}) {
  return (
    <span
      title={title}
      aria-label={label}
      className={cn('jobs-tag min-w-0 whitespace-nowrap', className)}
    >
      {tone ? <span className={cn('jobs-dot', `jobs-dot--${tone}`)} aria-hidden /> : null}
      {children}
    </span>
  );
}

function ViewedMark({ id }: { id?: string }) {
  return (
    <span
      id={id}
      title="You opened this role before"
      className="inline-flex shrink-0 items-center gap-0.5 text-[length:var(--fs-2xs)] font-medium text-ink3"
    >
      <Eye className="h-3 w-3" aria-hidden />
      Viewed
    </span>
  );
}

/** Only medium/high ghost risk earns a badge; low risk is the quiet default. */
function GhostPill({ score }: { score: number }) {
  const { label, level } = ghostLabel(score);
  if (level === 'low') return null;
  const pct = Math.round(score);
  return (
    <SignalPill
      tone={level === 'high' ? 'bad' : 'warn'}
      label={`Ghost risk ${pct}%`}
      title={`Ghost risk ${pct}% — how likely the posting is stale or never filled`}
    >
      {label}
    </SignalPill>
  );
}

/**
 * Medium/high ghost risk as a dot beside the posting's age: the age already
 * says "1mo old", so a second "Aging" chip only repeated it.
 */
function StaleDot({ score }: { score: number }) {
  const { label, level } = ghostLabel(score);
  const pct = Math.round(score);
  return (
    <span
      role="img"
      aria-label={`Ghost risk ${pct}%`}
      title={`${label}: ghost risk ${pct}% — how likely the posting is stale or never filled`}
      className={cn('jobs-dot', level === 'high' ? 'jobs-dot--bad' : 'jobs-dot--warn')}
    />
  );
}

const TYPE_IN_TITLE: Readonly<Record<string, RegExp>> = {
  internship: /\bintern(ship)?s?\b/i,
  contract: /\bcontract(or)?\b/i,
  part_time: /\bpart[\s-]?time\b/i,
  temporary: /\btemp(orary)?\b/i,
};

const LEVEL_IN_TITLE: Readonly<Record<string, RegExp>> = {
  intern: /\bintern(ship)?s?\b/i,
  junior: /\b(junior|jr\.?)\b/i,
  senior: /\b(senior|sr\.?)\b/i,
  mid: /\bmid\b/i,
  entry: /\b(entry|new grad|graduate)\b/i,
};

/** Whether the title already says this seniority ("Senior …", "Sr. …", "… Intern"). */
const LEVEL_BOUNDARY_CACHE = new Map<string, RegExp>();

function levelInTitle(level: string, title: string): boolean {
  const key = level.trim().toLowerCase();
  if (!key) return false;
  const known = LEVEL_IN_TITLE[key];
  if (known) return known.test(title);
  let pattern = LEVEL_BOUNDARY_CACHE.get(key);
  if (!pattern) {
    if (LEVEL_BOUNDARY_CACHE.size >= 256) LEVEL_BOUNDARY_CACHE.clear();
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    pattern = new RegExp(`\\b${escaped}\\b`, 'i');
    LEVEL_BOUNDARY_CACHE.set(key, pattern);
  }
  return pattern.test(title);
}

/**
 * The facts a wide row lists beside the title: work mode, then a job type
 * other than full-time, then the level, skipping what the title already says.
 * At most two, so the column stays one calm line.
 */
function rowFacts(job: JobSummary, mode: string | null): string[] {
  const facts: string[] = [];
  const availability = jobAvailabilityNote(job.status);
  if (availability) facts.push(availability);
  if (mode) facts.push(mode);
  const type = job.employmentType?.trim().toLowerCase() ?? '';
  const contract = job.contractType?.trim().toLowerCase() ?? '';
  if (contract) {
    facts.push(contractTypeLabel(contract));
  } else if (type && type !== 'full_time' && !TYPE_IN_TITLE[type]?.test(job.title)) {
    facts.push(employmentTypeLabel(type));
  }
  if (job.seniority && !levelInTitle(job.seniority, job.title)) {
    facts.push(seniorityLabel(job.seniority));
  }
  return facts.slice(0, 2);
}

/** "Austin, TX +2" with the full site list and country on hover; no emoji flag. */
function LocationText({ job, className }: { job: JobSummary; className?: string }) {
  const loc = formatJobLocation(job.location);
  if (!loc.label) return null;
  const title = [loc.places.join(' · '), primaryCountry(job.location)].filter(Boolean).join(' — ');
  return (
    <span className={cn('truncate', className)} title={title || undefined}>
      {loc.label}
    </span>
  );
}

/** The role family as plain text after a dot in its family colour (an identity cue). */
function RoleLabel({ job, className }: { job: JobSummary; className?: string }) {
  if (!job.roleCategory) return null;
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1.5', className)}>
      <span data-hue={ROLE_VISUALS[job.roleCategory]?.hue} className="jobs-dot" aria-hidden />
      {roleLabel(job.roleCategory)}
    </span>
  );
}

/** A meta item shown only at some widths (its separator hides with it). */
interface MetaFrom {
  from: keyof typeof META_FROM;
  node: ReactNode;
}

const META_FROM = {
  sm: 'hidden sm:contents',
  lg: 'hidden lg:contents',
  wideRow: 'hidden @5xl/job-row:contents',
  extraWideRow: 'hidden @6xl/job-row:contents',
  inlineFreshness: 'contents @3xl/job-row:hidden',
  inlinePay: 'contents @5xl/job-row:hidden',
  inlineMode: 'hidden @md/job-row:contents @5xl/job-row:hidden',
} as const;

function isMetaFrom(item: ReactNode | MetaFrom): item is MetaFrom {
  return typeof item === 'object' && item !== null && 'from' in item && 'node' in item;
}

/**
 * Meta items on one line, separated by a quiet middle dot. The first item
 * must always show: each later item carries the dot before it.
 */
function MetaLine({
  items,
  className,
}: {
  items: readonly (ReactNode | MetaFrom)[];
  className?: string;
}) {
  const shown = items.filter((item) => (isMetaFrom(item) ? Boolean(item.node) : Boolean(item)));
  if (shown.length === 0) return null;
  return (
    <span
      className={cn(
        'jobs-result-meta flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[length:var(--fs-xs)] leading-5 text-ink3',
        className,
      )}
    >
      {shown.map((item, index) => (
        <span key={index} className={isMetaFrom(item) ? META_FROM[item.from] : 'contents'}>
          {index > 0 ? (
            <span aria-hidden className="opacity-60">
              ·
            </span>
          ) : null}
          {isMetaFrom(item) ? item.node : item}
        </span>
      ))}
    </span>
  );
}

/** A quiet brand-ink button: twenty gradient Applies on one page drowned the real primary. */
const APPLY_CLASS = 'jobs-btn-soft jobs-job-apply shrink-0';

function useSaveHandler(
  job: JobSummary,
  application: Application | null,
  onSave: (jobId: string) => Promise<string | null>,
  onUnsave?: (applicationId: string) => Promise<string | null>,
) {
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const handleSave = async () => {
    if (saving) return;
    if (application && !onUnsave) return;
    setSaving(true);
    setSaveError('');
    const err = application ? await onUnsave!(application.id) : await onSave(job.id);
    setSaving(false);
    if (err) setSaveError(err);
  };
  return { saving, saveError, handleSave };
}

function SelectBox({
  job,
  selected,
  disabled,
  onToggleSelect,
  className,
}: {
  job: JobSummary;
  selected: boolean;
  disabled: boolean;
  onToggleSelect: (job: JobSummary) => void;
  className?: string;
}) {
  return (
    <label
      className={cn(
        'inline-flex cursor-pointer items-center',
        disabled && 'cursor-not-allowed',
        className,
      )}
      title={disabled ? 'Compare up to 4 jobs at once' : 'Select to compare'}
      onClick={(e) => e.stopPropagation()}
    >
      <input
        type="checkbox"
        checked={selected}
        disabled={disabled}
        onChange={() => onToggleSelect(job)}
        aria-label={`Select ${job.title} to compare`}
        className="h-4 w-4 cursor-pointer rounded border-input accent-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-40"
      />
    </label>
  );
}

/** The company mark: a plain logo tile (no artwork), with the company popover. */
function CompanyMark({ job, size = 'md' }: { job: JobSummary; size?: 'sm' | 'md' }) {
  return (
    <CompanyHoverTrigger
      companyId={job.companyId}
      companySlug={job.companySlug}
      name={job.companyName}
      logoUrl={job.companyLogoUrl}
      hoverOnly
    >
      <CompanyAvatar
        name={job.companyName}
        logoUrl={jobLogoUrl(job)}
        slug={job.companySlug}
        className={cn('shrink-0', size === 'sm' ? 'h-7 w-7 rounded-md' : 'h-9 w-9 rounded-lg')}
        {...(size === 'sm' ? { initialsClassName: 'text-[11px]' } : {})}
      />
    </CompanyHoverTrigger>
  );
}

function SaveControl({
  jobTitle,
  saving,
  saveError,
  canSave,
  canUnsave,
  guestSave,
  application,
  onSave,
  iconOnly = false,
}: {
  jobTitle: string;
  saving: boolean;
  saveError: string;
  canSave: boolean;
  canUnsave: boolean;
  guestSave: boolean;
  application: Application | null;
  onSave: () => void;
  iconOnly?: boolean;
}) {
  if (application) {
    // A tracked role shows its stage: a dot in the stage colour beside the label.
    const body = (
      <>
        {saving ? (
          <Loader2
            className="h-3.5 w-3.5 shrink-0 animate-spin motion-reduce:animate-none"
            aria-hidden
          />
        ) : (
          <span data-hue={stageOf(application.status).hue} className="jobs-dot" aria-hidden />
        )}
        <span className="truncate">{statusLabel(application.status)}</span>
      </>
    );
    if (!canUnsave) {
      return (
        <span className="inline-flex h-8 min-w-0 items-center gap-1.5 px-2 text-[length:var(--fs-xs)] font-medium text-ink2">
          {body}
        </span>
      );
    }
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onSave();
        }}
        disabled={saving}
        aria-busy={saving}
        aria-label={`${statusLabel(application.status)} — remove from tracker`}
        title={guestSave ? 'Remove from this device' : 'Remove from tracker'}
        className="jobs-btn-soft min-w-0 shrink-0 hover:!text-bad"
      >
        {body}
        {saveError ? <span className="sr-only">{saveError}</span> : null}
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onSave();
      }}
      disabled={saving || !canSave}
      aria-busy={saving}
      aria-label={`Save ${jobTitle}`}
      title={
        guestSave
          ? 'Save on this device — sign in to sync'
          : canSave
            ? 'Save to tracker'
            : 'Read-only while viewing as this member'
      }
      {...(iconOnly ? { 'data-icon-only': '' } : {})}
      className="jobs-btn-soft shrink-0"
    >
      {saving ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
      ) : (
        <BookmarkPlus className="h-3.5 w-3.5" aria-hidden />
      )}
      {iconOnly ? null : 'Save'}
      {saveError ? <span className="sr-only">{saveError}</span> : null}
    </button>
  );
}

/**
 * The control that opens a result: the title, as a button inside the card's
 * heading, so screen readers list results by heading and name each by its
 * title. Its click — mouse, Enter or Space — bubbles to the card area's
 * handler ({@link openFromCardArea}), which also makes the rest of that area
 * a mouse target. `describedBy` names the company (and "Viewed") after the title.
 */
function ResultTitleButton({
  job,
  describedBy,
  className,
  children,
}: {
  job: JobSummary;
  describedBy: string;
  className: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      data-job-open={job.id}
      aria-describedby={describedBy}
      title={job.title}
      className={cn('jobs-result-title', className)}
    >
      {children}
    </button>
  );
}

/**
 * The card area around the title opens the role on a mouse click, as the
 * whole card did when it was one button. Dragging across it to select text is
 * not a click; a click on the title button itself always opens.
 */
function openFromCardArea(event: MouseEvent<HTMLElement>, open: () => void) {
  const fromTitle = event.target instanceof Element && event.target.closest('[data-job-open]');
  if (!fromTitle && window.getSelection?.()?.type === 'Range') return;
  open();
}

function ApplyControl({ job, onOpen }: { job: JobSummary; onOpen: (id: string) => void }) {
  const eligibility = jobEligibility(job);
  if (!eligibility.canApply) {
    return (
      <span
        title={eligibility.reason}
        className="inline-flex h-8 shrink-0 items-center gap-1.5 px-2 text-[length:var(--fs-xs)] font-medium text-ink2"
      >
        <span className="jobs-dot jobs-dot--bad" aria-hidden />
        {eligibility.label}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={() => onOpen(job.id)}
      aria-label={`Apply for ${job.title}`}
      title={eligibility.reason || undefined}
      data-eligibility={eligibility.category}
      className={APPLY_CLASS}
    >
      Apply
    </button>
  );
}

function matchesAreEqual(a: JobMatch | null, b: JobMatch | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.score === b.score &&
    a.verdict === b.verdict &&
    a.matchedSkills.length === b.matchedSkills.length &&
    a.missingSkills.length === b.missingSkills.length &&
    a.matchedSkills.every((skill, index) => skill === b.matchedSkills[index]) &&
    a.missingSkills.every((skill, index) => skill === b.missingSkills[index])
  );
}

function applicationsAreEqual(a: Application | null, b: Application | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.id === b.id &&
    a.status === b.status &&
    a.updatedAt === b.updatedAt &&
    a.resumeVariantId === b.resumeVariantId &&
    Boolean(a.kitReady) === Boolean(b.kitReady)
  );
}

function signalVisibilityEqual(a: JobCardSignalVisibility, b: JobCardSignalVisibility): boolean {
  return (
    a.salary === b.salary &&
    a.match === b.match &&
    a.freshness === b.freshness &&
    a.ghostRisk === b.ghostRisk
  );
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
        {job.sponsorship ? <ShieldCheck className="h-3 w-3 text-good" aria-hidden /> : null}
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
                  <span
                    key="where"
                    className="inline-flex min-w-0 max-w-[16rem] items-center gap-1"
                  >
                    {hasLocation ? <LocationText job={job} /> : null}
                    {distance ? (
                      <span className="inline-flex shrink-0 items-center gap-0.5 text-ink2">
                        <Navigation className="h-3 w-3" aria-hidden />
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
                <Clock3 className="h-3 w-3 shrink-0" aria-hidden />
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
          {showMatch && matchScore >= FIT_FLOORS.promising ? (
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
                      <Navigation className="h-3 w-3" aria-hidden />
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
                <Check className="mr-0.5 h-3.5 w-3.5 shrink-0 text-good" aria-hidden />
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
