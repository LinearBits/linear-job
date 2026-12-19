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
  FileText,
  Flame,
  ListChecks,
  MessageSquare,
  Plus,
  Sparkles,
} from 'lucide-react';
import { navigateToAppUrl, pagePath } from '@/lib/navigation/appRoute';
import { cn } from '@/lib/utils/cn';
import { TechSkillIcon } from '@/surfaces/learning/learn/tech/TechSkillIcon';
import { SkillChip } from '@jobs/shell/hub/shared/hubUi';
import {
  skillDedupKey,
  skillEntryFor,
  skillIdFor,
  skillLabel,
  useLiveTechSkills,
} from '@jobs/shell/jobs/data/skillSpans';
import { useSkillVocabulary } from '@jobs/shell/jobs/detail/TechSkillHover';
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

type SkillIntelTab = 'overview' | 'signals' | 'interview' | 'stack';

function openEncyclopediaLink(event: React.MouseEvent<HTMLAnchorElement>, href: string) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return;
  }
  event.preventDefault();
  navigateToAppUrl(href);
}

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
  const { skills: liveSkills } = useLiveTechSkills();
  const kb = encyclopediaOn ? skillEntryFor(effectiveKey) : null;
  const label = kb?.name || skillLabel(effectiveKey);
  const key = skillDedupKey(effectiveKey);
  const resumeSkillEntry = mapping.skills?.find((s) => skillDedupKey(s.name) === key);
  const category = resumeSkillEntry?.category;
  const isListedInSkills = Boolean(resumeSkillEntry);
  const signals = kb?.resumeSignals ?? null;
  const interviewQuestions = kb?.interviewQuestions?.slice(0, 4) ?? [];

  const hasSignalsData = Boolean(
    signals &&
      (signals.expertiseLevels.length > 0 ||
        signals.strongBulletPatterns.length > 0 ||
        signals.weakBulletFlags.length > 0),
  );
  const hasInterviewData = Boolean(
    interviewQuestions.length > 0 ||
      (kb?.interviewAngles && kb.interviewAngles.length > 0) ||
      (kb?.pitfalls && kb.pitfalls.length > 0),
  );
  const hasStackData = Boolean(
    (kb?.cheatSheet && kb.cheatSheet.length > 0) || (kb?.related && kb.related.length > 0),
  );
  const techHref = kb ? `${pagePath('tech')}/${encodeURIComponent(kb.id)}` : null;
  const practiceHref = techHref ? `${techHref}?tab=theory` : null;
  const catalogLabel =
    liveSkills.length > 0 ? `${liveSkills.length}-skill Tech Encyclopedia` : 'Tech Encyclopedia';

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
            <p className="mt-0.5 text-[11px] text-ink3 truncate">{kb.categoryIds.join(' · ')}</p>
          ) : encyclopediaOn && !kb ? (
            <p className="mt-0.5 text-[11px] text-ink3">Not in Encyclopedia yet</p>
          ) : null}
        </div>
      </div>

      {/* Micro-Tabs */}
      {kb && (hasSignalsData || hasInterviewData || hasStackData) ? (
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
            Overview
          </button>
          {hasSignalsData ? (
            <button
              type="button"
              onClick={() => setActiveTab('signals')}
              className={cn(
                'inline-flex flex-1 items-center justify-center gap-1 rounded-md px-2 py-1 text-[length:var(--fs-2xs)] font-medium transition-colors',
                activeTab === 'signals'
                  ? 'bg-[var(--jobs-muted-fill)] text-ink'
                  : 'text-ink3 hover:text-ink',
              )}
            >
              <FileText className="h-3 w-3" aria-hidden />
              Resume Signals
            </button>
          ) : null}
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
              Stack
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

        {activeTab === 'signals' && signals ? (
          <div className="space-y-2.5">
            {signals.typicalRoles.length > 0 ? (
              <div className="flex flex-wrap gap-1">
                {signals.typicalRoles.map((role) => (
                  <span
                    key={role}
                    className="rounded-md bg-[var(--jobs-muted-fill)] px-1.5 py-0.5 text-[11px] text-ink2"
                  >
                    {role}
                  </span>
                ))}
              </div>
            ) : null}
            {signals.expertiseLevels.length > 0 ? (
              <div className="space-y-1">
                <IntelSectionLabel icon={ListChecks} title="Expertise tiers" />
                {signals.expertiseLevels.map((tier) => (
                  <div
                    key={tier.level}
                    className="rounded-md border border-edge bg-panel px-2 py-1.5 text-[length:var(--fs-2xs)] leading-4"
                  >
                    <p className="font-semibold capitalize text-ink">{tier.level}</p>
                    <p className="mt-0.5 text-ink2">{tier.signals.join('; ')}</p>
                  </div>
                ))}
              </div>
            ) : null}
            {signals.strongBulletPatterns.length > 0 ? (
              <div className="space-y-1">
                <IntelSectionLabel icon={CheckCircle2} title="Strong bullet patterns" />
                <ul className="space-y-1 text-[length:var(--fs-2xs)] leading-4 text-ink2">
                  {signals.strongBulletPatterns.slice(0, 3).map((pat) => (
                    <li key={pat} className="flex items-start gap-1.5">
                      <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-good" aria-hidden />
                      <span>{pat}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {signals.weakBulletFlags.length > 0 ? (
              <div className="space-y-1">
                <IntelSectionLabel icon={AlertTriangle} title="Weak bullet flags" />
                <ul className="space-y-1 text-[length:var(--fs-2xs)] leading-4 text-ink3">
                  {signals.weakBulletFlags.slice(0, 3).map((flag) => (
                    <li key={flag} className="flex items-start gap-1.5">
                      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-warn" aria-hidden />
                      <span>{flag}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {signals.verificationHints.length > 0 ? (
              <div className="space-y-1">
                <IntelSectionLabel icon={Sparkles} title="How interviewers verify it" />
                <ul className="space-y-0.5 text-[length:var(--fs-2xs)] leading-4 text-ink2">
                  {signals.verificationHints.slice(0, 3).map((hint) => (
                    <li key={hint}>• {hint}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}

        {activeTab === 'interview' && kb ? (
          <div className="space-y-2.5">
            {interviewQuestions.length > 0 ? (
              <div className="space-y-1.5">
                <IntelSectionLabel icon={MessageSquare} title="Interview questions" />
                {interviewQuestions.map((q) => (
                  <div
                    key={q.id}
                    className="rounded-md border border-edge bg-panel px-2 py-1.5 text-[length:var(--fs-2xs)] leading-4"
                  >
                    <div className="mb-0.5 flex flex-wrap items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-ink3">
                      <span>{q.kind}</span>
                      <span aria-hidden>·</span>
                      <span>{q.difficulty}</span>
                      {q.source === 'curated' ? (
                        <span className="rounded bg-[var(--jobs-muted-fill)] px-1 text-accent">
                          Curated
                        </span>
                      ) : null}
                    </div>
                    <p className="font-semibold text-ink">{q.question}</p>
                    {q.conciseAnswer ? <p className="mt-0.5 text-ink2">{q.conciseAnswer}</p> : null}
                    {q.redFlags[0] ? (
                      <p className="mt-0.5 text-ink3">
                        <strong className="text-warn">Red flag:</strong> {q.redFlags[0]}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : kb.interviewAngles && kb.interviewAngles.length > 0 ? (
              <div className="space-y-1.5">
                <IntelSectionLabel icon={MessageSquare} title="High-signal interview angles" />
                {kb.interviewAngles.map((ia) => (
                  <div key={ia.prompt} className="py-0.5 text-[length:var(--fs-2xs)] leading-4">
                    <p className="font-medium text-ink">{ia.prompt}</p>
                    {ia.notes ? <p className="mt-1 text-ink3">{ia.notes}</p> : null}
                  </div>
                ))}
              </div>
            ) : null}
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
          {encyclopediaOn && techHref && practiceHref ? (
            <>
              <a
                href={techHref}
                onClick={(e) => openEncyclopediaLink(e, techHref)}
                className="inline-flex items-center gap-0.5 text-[length:var(--fs-2xs)] font-medium text-ink2 hover:text-ink hover:underline"
              >
                Open in Encyclopedia
                <ArrowUpRight className="h-3 w-3" aria-hidden />
              </a>
              <a
                href={practiceHref}
                onClick={(e) => openEncyclopediaLink(e, practiceHref)}
                className="inline-flex items-center gap-0.5 text-[length:var(--fs-2xs)] font-medium text-accent hover:underline"
              >
                Practice Qs
                <ArrowUpRight className="h-3 w-3" aria-hidden />
              </a>
            </>
          ) : null}
        </div>

        <AnalysisDebugFooter
          method="Board intel · skill aggregates + Encyclopedia"
          detail={`Demand / comp / sample jobs are rolled up from active board postings that carry this skill token, enriched with the ${catalogLabel}.`}
        />
      </div>
    </div>
  );
}
