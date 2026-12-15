// Body of the skill hover popover: encyclopedia icon header, 2×2 stat grid,
// then a two-column companies | paired-with layout. Always useful: the
// résumé's own category renders even when live demand intel is unavailable,
// and the Tech Encyclopedia adds what the skill is while it is on.

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Banknote,
  BookOpen,
  Building2,
  CalendarPlus,
  Check,
  CheckCircle2,
  Flame,
  ListChecks,
  MessageSquare,
  Plus,
  Sparkles,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { TechSkillIcon } from '@/surfaces/learning/learn/tech/TechSkillIcon';
import { LearnLink } from '@jobs/shell/components/LearnLink';
import { SkillChip } from '@jobs/shell/hub/shared/hubUi';
import {
  skillDedupKey,
  skillEntryFor,
  skillIdFor,
  skillLabel,
} from '@jobs/shell/jobs/data/skillSpans';
import { encyclopediaHref, useSkillVocabulary } from '@jobs/shell/jobs/detail/TechSkillHover';
import type { ResumeMapping } from '@jobs/shell/resumes/data/resumesApi';
import { useSkillIntel } from './intelCache';
import { AnalysisDebugFooter } from '@jobs/components/AnalysisDebugFooter';
import {
  IntelSectionLabel,
  IntelSkeleton,
  IntelSampleJobRow,
  IntelStatTile,
  formatCompRange,
  intelCtaClass,
} from './intelUi';
import { searchPath } from '@jobs/jobsPaths';

type SkillIntelTab = 'overview' | 'interview' | 'stack';

export function SkillIntelCard({
  skillKey,
  mapping,
  country = '',
  onAddSkill,
}: {
  skillKey: string;
  mapping: ResumeMapping;
  country?: string | undefined;
  onAddSkill?: ((skillName: string) => void) | undefined;
}) {
  const [pivotedKey, setPivotedKey] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<SkillIntelTab>('overview');

  useEffect(() => {
    setPivotedKey(null);
    setActiveTab('overview');
  }, [skillKey]);

  const effectiveKey = pivotedKey ?? skillKey;
  const entry = useSkillIntel(effectiveKey, country);
  const { encyclopediaOn } = useSkillVocabulary();
  const kb = encyclopediaOn ? skillEntryFor(effectiveKey) : null;
  const label = kb?.name || skillLabel(effectiveKey);
  const key = skillDedupKey(effectiveKey);
  const resumeSkillEntry = mapping.skills?.find((s) => skillDedupKey(s.name) === key);
  const category = resumeSkillEntry?.category;
  const isListedInSkills = Boolean(resumeSkillEntry);

  const hasInterviewData = Boolean(
    (kb?.interviewAngles && kb.interviewAngles.length > 0) ||
    (kb?.pitfalls && kb.pitfalls.length > 0),
  );
  const hasStackData = Boolean(
    (kb?.cheatSheet && kb.cheatSheet.length > 0) || (kb?.related && kb.related.length > 0),
  );

  return (
    <div className="w-full">
      {/* Header */}
      <div className="flex items-start gap-2.5 border-b border-edge px-3.5 py-2.5">
        <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-edge bg-panel">
          <TechSkillIcon
            skillId={skillIdFor(effectiveKey) ?? kb?.id ?? undefined}
            lucideName={kb?.icon}
            size="md"
          />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <p className="truncate text-[length:var(--fs-sm)] font-semibold tracking-[-0.01em] text-ink">
              {label}
            </p>
            <span className="rounded-md bg-[var(--jobs-muted-fill)] px-1.5 py-0.5 text-[length:var(--fs-2xs)] font-medium text-ink2">
              {category || kb?.kind || 'Skill'}
            </span>
            {isListedInSkills ? (
              <span className="inline-flex items-center gap-0.5 rounded-md bg-[var(--jobs-muted-fill)] px-1.5 py-0.5 text-[length:var(--fs-2xs)] font-medium text-ink2">
                <Check className="h-2.5 w-2.5 text-good" aria-hidden />
                In CV Skills
              </span>
            ) : onAddSkill ? (
              <button
                type="button"
                onClick={() => onAddSkill(label)}
                className="inline-flex items-center gap-0.5 rounded-md bg-accent px-1.5 py-0.5 text-[length:var(--fs-2xs)] font-medium text-[var(--accent-contrast)] transition hover:brightness-95"
              >
                <Plus className="h-2.5 w-2.5" aria-hidden />
                Add to CV
              </button>
            ) : null}
          </div>
          {pivotedKey ? (
            <button
              type="button"
              onClick={() => {
                setPivotedKey(null);
                setActiveTab('overview');
              }}
              className="mt-0.5 text-[length:var(--fs-2xs)] font-medium text-ink2 hover:text-ink hover:underline"
            >
              ← Back to {skillLabel(skillKey)}
            </button>
          ) : kb?.categoryIds && kb.categoryIds.length > 0 ? (
            <p className="mt-0.5 text-[10px] text-ink3 truncate">{kb.categoryIds.join(' · ')}</p>
          ) : null}
        </div>
      </div>

      {/* Micro-Tabs */}
      {kb && (hasInterviewData || hasStackData) ? (
        <div className="flex items-center gap-0.5 border-b border-edge px-2.5 py-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('overview')}
            className={cn(
              'inline-flex flex-1 items-center justify-center gap-1 rounded-md px-2 py-1 text-[length:var(--fs-2xs)] font-medium transition-colors',
              activeTab === 'overview'
                ? 'bg-[var(--jobs-muted-fill)] text-ink'
                : 'text-ink3 hover:text-ink',
            )}
          >
            <BookOpen className="h-3 w-3" aria-hidden />
            Overview & Pay
          </button>
          {hasInterviewData ? (
            <button
              type="button"
              onClick={() => setActiveTab('interview')}
              className={cn(
                'inline-flex flex-1 items-center justify-center gap-1 rounded-md px-2 py-1 text-[length:var(--fs-2xs)] font-medium transition-colors',
                activeTab === 'interview'
                  ? 'bg-[var(--jobs-muted-fill)] text-ink'
                  : 'text-ink3 hover:text-ink',
              )}
            >
              <MessageSquare className="h-3 w-3" aria-hidden />
              Interview Prep
            </button>
          ) : null}
          {hasStackData ? (
            <button
              type="button"
              onClick={() => setActiveTab('stack')}
              className={cn(
                'inline-flex flex-1 items-center justify-center gap-1 rounded-md px-2 py-1 text-[length:var(--fs-2xs)] font-medium transition-colors',
                activeTab === 'stack'
                  ? 'bg-[var(--jobs-muted-fill)] text-ink'
                  : 'text-ink3 hover:text-ink',
              )}
            >
              <Sparkles className="h-3 w-3" aria-hidden />
              Stack & Terms
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="space-y-2.5 px-3 py-2.5">
        {activeTab === 'overview' ? (
          <>
            {kb?.summary ? (
              <p className="text-[length:var(--fs-2xs)] leading-4 text-ink2">{kb.summary}</p>
            ) : null}

            {kb?.whenToUse && kb.whenToUse.length > 0 && (
              <div className="space-y-1">
                <IntelSectionLabel icon={CheckCircle2} title="When to highlight" />
                <ul className="space-y-1">
                  {kb.whenToUse.slice(0, 2).map((w) => (
                    <li
                      key={w}
                      className="text-[length:var(--fs-2xs)] leading-4 text-ink2 flex items-start gap-1.5"
                    >
                      <span className="mt-1.5 h-1 w-1 rounded-full bg-[var(--text-3)] shrink-0" />
                      <span>{w}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {kb?.reviewPoints && kb.reviewPoints.length > 0 && (
              <div className="space-y-1">
                <IntelSectionLabel icon={ListChecks} title="Points to remember" />
                <ul className="space-y-1">
                  {kb.reviewPoints.slice(0, 3).map((rp) => (
                    <li key={rp.point} className="text-[length:var(--fs-2xs)] leading-4 text-ink2">
                      <span className="font-medium text-ink">{rp.point}</span>
                      {rp.detail ? <span className="text-ink3"> — {rp.detail}</span> : null}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {entry.status === 'loading' && <IntelSkeleton />}

            {entry.status === 'unavailable' && (
              <p className="text-[length:var(--fs-2xs)] text-ink3">
                Live demand data is unavailable right now.
              </p>
            )}

            {entry.status === 'ready' && (
              <>
                <div className="grid grid-cols-2 gap-1.5">
                  <IntelStatTile
                    icon={Flame}
                    label="Open roles"
                    value={entry.data.activeJobs.toLocaleString()}
                  />
                  <IntelStatTile
                    icon={CalendarPlus}
                    label="New this month"
                    value={entry.data.newJobs30d.toLocaleString()}
                  />
                  <IntelStatTile
                    icon={Building2}
                    label="Companies"
                    value={entry.data.companyCount.toLocaleString()}
                  />
                  <IntelStatTile
                    icon={Banknote}
                    label="Typical pay"
                    value={formatCompRange(entry.data.comp) ?? '—'}
                  />
                </div>

                {(entry.data.topCompanies.length > 0 || entry.data.coSkills.length > 0) && (
                  <div className="grid grid-cols-2 gap-x-2.5 gap-y-1.5">
                    {entry.data.topCompanies.length > 0 && (
                      <div className="min-w-0 space-y-1">
                        <IntelSectionLabel icon={Building2} title="Hiring most" />
                        {entry.data.topCompanies.map((c) => (
                          <p
                            key={c.id}
                            className="flex items-center justify-between gap-1 rounded-md px-1.5 py-0.5 text-[length:var(--fs-2xs)] text-ink2"
                          >
                            <span className="truncate">{c.name}</span>
                            <span className="shrink-0 tabular-nums text-ink3">{c.jobCount}</span>
                          </p>
                        ))}
                      </div>
                    )}
                    {entry.data.coSkills.length > 0 && (
                      <div className="min-w-0 space-y-1">
                        <IntelSectionLabel icon={Flame} title="Paired with" />
                        <div className="flex flex-wrap gap-1">
                          {entry.data.coSkills.slice(0, 6).map((s) => (
                            <SkillChip key={s.skill} name={s.skill} />
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {entry.data.sampleJobs.length > 0 && (
                  <div className="space-y-1">
                    <IntelSectionLabel icon={ArrowRight} title="Open now" />
                    {entry.data.sampleJobs.slice(0, 3).map((job) => (
                      <IntelSampleJobRow key={job.id} job={job} />
                    ))}
                  </div>
                )}
              </>
            )}
          </>
        ) : null}

        {activeTab === 'interview' && kb ? (
          <div className="space-y-2.5">
            {kb.interviewAngles && kb.interviewAngles.length > 0 && (
              <div className="space-y-1.5">
                <IntelSectionLabel icon={MessageSquare} title="High-signal interview angles" />
                {kb.interviewAngles.map((ia) => (
                  <div key={ia.prompt} className="py-0.5 text-[length:var(--fs-2xs)] leading-4">
                    <p className="font-medium text-ink">{ia.prompt}</p>
                    {ia.notes ? <p className="mt-1 text-ink3">{ia.notes}</p> : null}
                  </div>
                ))}
              </div>
            )}
            {kb.pitfalls && kb.pitfalls.length > 0 && (
              <div className="space-y-1.5">
                <IntelSectionLabel icon={AlertTriangle} title="Production pitfalls to avoid" />
                {kb.pitfalls.map((pf) => (
                  <div
                    key={pf.title}
                    className="border-l-2 border-[color-mix(in_oklab,var(--warn)_60%,transparent)] py-0.5 pl-2 text-[length:var(--fs-2xs)] leading-4"
                  >
                    <p className="font-semibold text-ink">{pf.title}</p>
                    {pf.detail ? <p className="mt-0.5 text-ink2">{pf.detail}</p> : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}

        {activeTab === 'stack' && kb ? (
          <div className="space-y-2.5">
            {kb.cheatSheet && kb.cheatSheet.length > 0 && (
              <div className="space-y-1.5">
                <IntelSectionLabel icon={Sparkles} title="Quick vocabulary & terms" />
                {kb.cheatSheet.map((cs) => (
                  <div key={cs.term} className="py-0.5 text-[length:var(--fs-2xs)] leading-4">
                    <code className="font-mono font-semibold text-ink">{cs.term}</code>
                    <p className="mt-0.5 text-ink2">{cs.meaning}</p>
                  </div>
                ))}
              </div>
            )}
            {kb.related && kb.related.length > 0 && (
              <div className="space-y-1.5">
                <IntelSectionLabel icon={ListChecks} title="Connected Encyclopedia skills" />
                <div className="flex flex-wrap gap-1.5">
                  {kb.related.map((rel) => {
                    const relLabel = skillLabel(rel.toId);
                    const hasRel = mapping.skills?.some(
                      (s) => skillDedupKey(s.name) === skillDedupKey(rel.toId),
                    );
                    return (
                      <div
                        key={`${rel.kind}-${rel.toId}`}
                        className="inline-flex items-center gap-1 rounded-md bg-[var(--jobs-muted-fill)] px-1.5 py-0.5 text-[length:var(--fs-2xs)]"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setPivotedKey(rel.toId);
                            setActiveTab('overview');
                          }}
                          className="inline-flex items-center gap-1 font-medium text-ink hover:underline"
                        >
                          <TechSkillIcon skillId={rel.toId} size="2xs" />
                          <span>{relLabel}</span>
                        </button>
                        {!hasRel && onAddSkill ? (
                          <button
                            type="button"
                            onClick={() => onAddSkill(relLabel)}
                            title={`Add ${relLabel} to CV`}
                            className="ml-0.5 rounded px-1 py-0.5 text-[length:var(--fs-2xs)] font-medium text-ink3 hover:text-ink hover:underline"
                          >
                            +CV
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Link
            to={searchPath(`?skills=${encodeURIComponent(effectiveKey.toLowerCase())}`)}
            className={intelCtaClass}
          >
            Browse {label} jobs
            <ArrowRight className="h-3 w-3" aria-hidden />
          </Link>
          {kb ? (
            <LearnLink href={encyclopediaHref(kb.id)} className={intelCtaClass}>
              Open in encyclopedia
              <ArrowUpRight className="h-3 w-3" aria-hidden />
            </LearnLink>
          ) : null}
        </div>

        <AnalysisDebugFooter
          method="Board intel · skill aggregates + Encyclopedia"
          detail="Demand / comp / sample jobs are rolled up from active board postings that carry this skill token, enriched with the 125-skill Tech Encyclopedia."
        />
      </div>
    </div>
  );
}
