import { useState, type MouseEvent, type ReactNode } from 'react';
import { BookmarkPlusIcon, EyeIcon, Loader2Icon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { daysSince } from '@jobs/lib/format';
import type { Application, JobMatch, JobSummary } from '@jobs/shell/jobs/data/jobsApi';
import {
  contractTypeLabel,
  employmentTypeLabel,
  seniorityLabel,
} from '@jobs/shell/jobs/data/jobLabels';
import { formatJobLocation, primaryCountry } from '@jobs/shell/jobs/data/jobLocation';
import { roleLabel } from '@jobs/shell/jobs/data/roleTaxonomy';
import { ROLE_VISUALS } from '@jobs/design/roleVisuals';
import { jobEligibility } from '../../jobs/data/jobEligibility';
import { stageOf, statusLabel } from '../applications/pipelineMeta';
import { CompanyAvatar, ghostLabel } from '../shared/hubUi';
import { CompanyHoverTrigger } from '@jobs/shell/jobs/company/CompanyPopover';
import { jobLogoUrl } from './jobLogo';
import { jobAvailabilityNote } from './jobAvailability';

export interface JobCardSignalVisibility {
  salary: boolean;
  match: boolean;
  freshness: boolean;
  ghostRisk: boolean;
}

export const DEFAULT_SIGNAL_VISIBILITY: JobCardSignalVisibility = {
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

export function relativeAge(days: number): string {
  return days === 0 ? 'today' : `${compactAge(days)} ago`;
}

export function freshnessSignal(job: JobSummary): {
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

export function ViewedMark({ id }: { id?: string }) {
  return (
    <span
      id={id}
      title="You opened this role before"
      className="inline-flex shrink-0 items-center gap-0.5 text-[length:var(--fs-2xs)] font-medium text-ink3"
    >
      <EyeIcon className="h-3 w-3" aria-hidden />
      Viewed
    </span>
  );
}

/** Only medium/high ghost risk earns a badge; low risk is the quiet default. */
export function GhostPill({ score }: { score: number }) {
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
export function StaleDot({ score }: { score: number }) {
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

function levelInTitle(level: string, title: string): boolean {
  const key = level.trim().toLowerCase();
  if (!key) return false;
  const known = LEVEL_IN_TITLE[key];
  if (known) return known.test(title);
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\b${escaped}\\b`, 'i').test(title);
}

/**
 * The facts a wide row lists beside the title: work mode, then a job type
 * other than full-time, then the level, skipping what the title already says.
 * At most two, so the column stays one calm line.
 */
export function rowFacts(job: JobSummary, mode: string | null): string[] {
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
export function LocationText({ job, className }: { job: JobSummary; className?: string }) {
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
export function RoleLabel({ job, className }: { job: JobSummary; className?: string }) {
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
export function MetaLine({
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

export function useSaveHandler(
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

export function SelectBox({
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
export function CompanyMark({ job, size = 'md' }: { job: JobSummary; size?: 'sm' | 'md' }) {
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

export function SaveControl({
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
          <Loader2Icon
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
        tabIndex={saving ? -1 : 0}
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
      tabIndex={saving || !canSave ? -1 : 0}
      {...(iconOnly ? { 'data-icon-only': '' } : {})}
      className="jobs-btn-soft shrink-0"
    >
      {saving ? (
        <Loader2Icon className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
      ) : (
        <BookmarkPlusIcon className="h-3.5 w-3.5" aria-hidden />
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
export function ResultTitleButton({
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
      tabIndex={0}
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
export function openFromCardArea(event: MouseEvent<HTMLElement>, open: () => void) {
  const fromTitle = event.target instanceof Element && event.target.closest('[data-job-open]');
  if (!fromTitle && window.getSelection?.()?.type === 'Range') return;
  open();
}

export function ApplyControl({ job, onOpen }: { job: JobSummary; onOpen: (id: string) => void }) {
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
      tabIndex={0}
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

export function matchesAreEqual(a: JobMatch | null, b: JobMatch | null): boolean {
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

export function applicationsAreEqual(a: Application | null, b: Application | null): boolean {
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

export function signalVisibilityEqual(
  a: JobCardSignalVisibility,
  b: JobCardSignalVisibility,
): boolean {
  return (
    a.salary === b.salary &&
    a.match === b.match &&
    a.freshness === b.freshness &&
    a.ghostRisk === b.ghostRisk
  );
}
