/**
 * Key facts for the sticky left rail: compensation with honest provenance, the
 * detected stack, and the posting's shape (work mode, employment type, level).
 *
 * Compensation only renders when the employer stated it or a user reported it.
 * Model-estimated bands are a separate, separately-labelled field — the two must
 * never share a slot, or "we guessed" becomes indistinguishable from "they said".
 */

import { useState } from 'react';
import {
  BriefcaseBusinessIcon,
  Building2Icon,
  CalendarIcon,
  LayersIcon,
  MapPinIcon,
  ShieldCheckIcon,
  SparklesIcon,
  UsersIcon,
  type LucideIcon,
} from 'lucide-react';
import type { JobDetail } from '@jobs/lib/types/jobTypes';
import {
  departmentLabel,
  employmentTypeLabel,
  seniorityLabel,
} from '@jobs/shell/jobs/data/jobLabels';
import {
  formatJobLocation,
  jobWorkMode,
  WORK_MODE_LABELS,
} from '@jobs/shell/jobs/data/jobLocation';
import { AnalysisDebugFooter } from '@jobs/components/AnalysisDebugFooter';
import { cn } from '@/lib/utils/cn';
import {
  formatHubDate,
  formatSalaryAmount,
  resolveSalary,
  type SalaryInput,
  type SalaryView,
} from '@jobs/lib/format';
import type { SkillsSource } from './jobIntel';
import { SkillChipMark } from './TechSkillHover';

export type CompensationView = SalaryView;

/** Stated pay for the rail and compare dialog; null when the posting gave none. */
export function resolveCompensation(job: SalaryInput): CompensationView | null {
  return resolveSalary(job);
}

type Provenance = {
  short: string;
  detail: string;
  icon: LucideIcon;
  /** Candidate-reported is less authoritative, so its badge reads in full ink. */
  tone: 'employer' | 'candidate' | 'unknown';
};

export function resolveCompProvenance(source?: string): Provenance {
  if (source === 'extension') {
    return {
      short: 'Candidate reported',
      detail: 'Submitted by someone who viewed the posting — not confirmed by the employer.',
      icon: UsersIcon,
      tone: 'candidate',
    };
  }
  if (source === 'posting') {
    return {
      short: 'Employer stated',
      detail: 'Pulled from the employer’s posting. This is disclosed pay, not an estimate.',
      icon: ShieldCheckIcon,
      tone: 'employer',
    };
  }
  return {
    short: 'From the posting',
    detail: 'Taken from the job listing. Source detail wasn’t recorded.',
    icon: Building2Icon,
    tone: 'unknown',
  };
}

function CompensationBlock({
  job,
  divided,
}: {
  job: SalaryInput & Pick<JobDetail, 'compSource'>;
  /** More facts follow, so a hairline closes the block. */
  divided: boolean;
}) {
  const comp = resolveCompensation(job);
  if (!comp) return null;

  const provenance = resolveCompProvenance(job.compSource);
  const ProvenanceIcon = provenance.icon;

  return (
    <div
      role="group"
      aria-label={comp.ariaLabel}
      className={cn(divided && 'mb-3 border-b border-border-muted pb-3')}
    >
      <div>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="heading-meta text-foreground-lighter">Compensation</p>
            <p className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5">
              <span className="whitespace-nowrap text-lg font-semibold tabular-nums tracking-[-0.02em] text-ink">
                {comp.headline}
              </span>
              <span className="text-[length:var(--fs-xs)] text-ink3">{comp.unitShort}</span>
            </p>
          </div>

          <span
            className={cn(
              'inline-flex shrink-0 items-center gap-1 rounded-md bg-[var(--jobs-muted-fill)] px-1.5 py-0.5 text-[11px] font-medium',
              provenance.tone === 'candidate' ? 'text-ink' : 'text-ink2',
            )}
            title={provenance.detail}
            aria-label={`${provenance.short}. ${provenance.detail}`}
          >
            <ProvenanceIcon className="size-2.5 shrink-0 opacity-80" aria-hidden />
            {provenance.short}
          </span>
        </div>

        {comp.hasRange && comp.min != null && comp.max != null && comp.mid != null && (
          <div className="relative mt-2.5">
            <div className="relative h-1 rounded-full bg-panel2" aria-hidden>
              <span
                className="absolute top-1/2 h-2.5 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink2"
                style={{ left: '50%' }}
              />
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-2 text-[length:var(--fs-xs)] tabular-nums text-ink3">
              <span>{formatSalaryAmount(comp, comp.min)}</span>
              <span className="font-medium text-ink2">
                Mid {formatSalaryAmount(comp, comp.mid)}
              </span>
              <span>{formatSalaryAmount(comp, comp.max)}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Fact({
  label,
  icon: Icon,
  children,
}: {
  label: string;
  icon: LucideIcon;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0">
      <dt className="flex items-center gap-1 text-[length:var(--fs-xs)] text-ink3">
        <Icon className="size-3 shrink-0" aria-hidden />
        {label}
      </dt>
      <dd className="mt-0.5 text-[length:var(--fs-sm)] font-medium leading-snug text-ink">
        {children}
      </dd>
    </div>
  );
}

const STACK_SHOW = 24;

function formatTeamSize(raw: string): string {
  const range = raw.trim().match(/^(\d+)-(\d+)$/);
  if (range) {
    return `${Number(range[1]).toLocaleString()}–${Number(range[2]).toLocaleString()} people`;
  }
  const minOnly = raw.trim().match(/^(\d+)\+$/);
  return minOnly ? `${Number(minOnly[1]).toLocaleString()}+ people` : raw.trim();
}

const FACT_ICONS: Record<string, LucideIcon> = {
  'Work mode': MapPinIcon,
  Employment: BriefcaseBusinessIcon,
  Level: LayersIcon,
  Industry: Building2Icon,
  Department: LayersIcon,
  'Team size': UsersIcon,
  Posted: CalendarIcon,
};

function skillsDebugCopy(source: SkillsSource): { method: string; detail: string } {
  if (source === 'server+client') {
    return {
      method: 'Lexicon · server ∪ client ∪ encyclopedia',
      detail:
        'Stack merges ingest tokens with in-browser lexicon hits and Tech Skills KB aliases over title + description.',
    };
  }
  if (source === 'server') {
    return {
      method: 'Lexicon · server tokens',
      detail:
        'Stack tokens were normalized at ingest (aliases like golang→go, ci/cd→ci cd) from the full posting text via the Go skill lexicon.',
    };
  }
  return {
    method: 'Lexicon · client + encyclopedia',
    detail:
      'Stack tokens were matched in-browser with the shared skill lexicon and Tech Skills KB catalog over title + description (row had no skills[]).',
  };
}

export function JobFactsRail({
  job,
  skills,
  skillsSource = 'client',
  className,
}: {
  job: JobDetail;
  /** Canonical skills — union of server tokens, client lexicon, and encyclopedia. */
  skills: string[];
  /** Where the stack tokens came from — used only by the analysis debug footer. */
  skillsSource?: SkillsSource;
  className?: string;
}) {
  const hasComp = resolveCompensation(job) != null;
  const workMode = jobWorkMode(job);
  const postedLabel = job.postedAt ? formatHubDate(job.postedAt, '') : '';
  const dept = job.department?.trim() ? departmentLabel(job.department) : '';
  const teamSize = job.companySize?.trim() ? formatTeamSize(job.companySize) : '';
  const benefits = (job.benefits ?? []).map((b) => b.trim()).filter(Boolean);
  const places = formatJobLocation(job.location).places;
  const facts = [
    workMode ? { label: 'Work mode', value: WORK_MODE_LABELS[workMode] } : null,
    job.employmentType
      ? { label: 'Employment', value: employmentTypeLabel(job.employmentType) }
      : null,
    job.seniority ? { label: 'Level', value: seniorityLabel(job.seniority) } : null,
    dept ? { label: 'Department', value: dept } : null,
    job.industry ? { label: 'Industry', value: job.industry } : null,
    teamSize ? { label: 'Team size', value: teamSize } : null,
    postedLabel ? { label: 'Posted', value: postedLabel } : null,
  ].filter((f): f is { label: string; value: string } => f !== null);

  const [allSkills, setAllSkills] = useState(false);
  const [allPlaces, setAllPlaces] = useState(false);
  const shownSkills = allSkills ? skills : skills.slice(0, STACK_SHOW);
  const overflow = Math.max(0, skills.length - Math.min(skills.length, STACK_SHOW));

  if (
    !hasComp &&
    facts.length === 0 &&
    skills.length === 0 &&
    benefits.length === 0 &&
    places.length <= 1
  ) {
    return null;
  }

  const debug = skillsDebugCopy(skillsSource);

  return (
    <section className={cn('jobs-card p-4', className)}>
      <h3 className="mb-3 text-sm font-semibold tracking-[-0.01em] text-ink">Key facts</h3>

      <CompensationBlock
        job={job}
        divided={
          facts.length > 0 || places.length > 1 || benefits.length > 0 || shownSkills.length > 0
        }
      />

      {facts.length > 0 && (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5">
          {facts.map((fact) => (
            <Fact key={fact.label} label={fact.label} icon={FACT_ICONS[fact.label] ?? LayersIcon}>
              {fact.value}
            </Fact>
          ))}
        </dl>
      )}

      {places.length > 1 && (
        <div className={cn(facts.length > 0 && 'mt-3 border-t border-[var(--jobs-hairline)] pt-3')}>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <p className="flex items-center gap-1 text-[length:var(--fs-xs)] font-medium text-ink3">
              <MapPinIcon className="size-3" aria-hidden />
              Locations
            </p>
            <span className="text-[length:var(--fs-xs)] tabular-nums text-ink3">
              {places.length}
            </span>
          </div>
          <ul className="flex flex-wrap gap-1">
            {(allPlaces ? places : places.slice(0, 6)).map((place) => (
              <li
                key={place}
                className="rounded border border-[var(--jobs-border)] bg-[var(--jobs-muted-fill)] px-1.5 py-0.5 text-[11px] text-ink2"
              >
                {place}
              </li>
            ))}
          </ul>
          {places.length > 6 && (
            <button
              tabIndex={0}
              type="button"
              onClick={() => setAllPlaces((v) => !v)}
              className="mt-1 text-[11px] font-medium text-ink3 hover:text-ink"
            >
              {allPlaces ? 'Show fewer locations' : `+${places.length - 6} more locations`}
            </button>
          )}
        </div>
      )}

      {benefits.length > 0 && (
        <div
          className={cn(
            (facts.length > 0 || places.length > 1) &&
              'mt-3 border-t border-[var(--jobs-hairline)] pt-3',
          )}
        >
          <p className="mb-1.5 flex items-center gap-1 text-[length:var(--fs-xs)] font-medium text-ink3">
            <SparklesIcon className="size-3" aria-hidden />
            Benefits
          </p>
          <div className="flex flex-wrap gap-1">
            {benefits.map((benefit) => (
              <span
                key={benefit}
                className="rounded border border-[var(--jobs-border)] bg-[var(--jobs-muted-fill)] px-1.5 py-0.5 text-[11px] text-ink2"
              >
                {benefit}
              </span>
            ))}
          </div>
        </div>
      )}

      {shownSkills.length > 0 && (
        <div
          className={cn(
            (facts.length > 0 || places.length > 1 || benefits.length > 0) &&
              'mt-3 border-t border-[var(--jobs-hairline)] pt-3',
          )}
        >
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <p className="text-[length:var(--fs-xs)] font-medium text-ink3">Stack</p>
            <span className="text-[length:var(--fs-xs)] tabular-nums text-ink3">
              {skills.length}
              <span className="sr-only"> {skills.length === 1 ? 'skill' : 'skills'}</span>
            </span>
          </div>
          <div className="flex flex-wrap gap-1">
            {shownSkills.map((skill) => (
              <SkillChipMark key={skill} name={skill} withIcon />
            ))}
            {overflow > 0 && (
              <button
                tabIndex={0}
                type="button"
                aria-expanded={allSkills}
                onClick={() => setAllSkills((value) => !value)}
                className="inline-flex h-5 items-center rounded px-1 text-[11px] font-medium text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
              >
                {allSkills ? 'Show fewer' : `+${overflow} more`}
              </button>
            )}
          </div>
        </div>
      )}

      {skills.length > 0 && <AnalysisDebugFooter method={debug.method} detail={debug.detail} />}
    </section>
  );
}
