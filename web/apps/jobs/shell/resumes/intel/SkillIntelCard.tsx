// The studio's skill card: what the shared insight card says about a term, plus
// what the job market says about it and how to write it well on a résumé.

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangleIcon,
  ArrowRightIcon,
  BanknoteIcon,
  BookOpenIcon,
  Building2Icon,
  CalendarPlusIcon,
  CheckIcon,
  CheckCircle2Icon,
  FileTextIcon,
  FlameIcon,
  ListChecksIcon,
  MessageSquareIcon,
  PlusIcon,
  SparklesIcon,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { rovingKeyDown } from '@/lib/utils/rovingFocus';
import { TechSkillIcon } from '@/shell/jobsTechSkillsSeam';
import {
  EncyclopediaLink,
  TermAbout,
  TermHeader,
  TermQuestions,
  TermUsage,
} from '@/shell/resume-insight/TermInsightCard';
import { termInsight } from '@/shell/resume-insight/termInsight';
import type { TermFinder } from '@/shell/resume-insight/terms';
import { SkillChip } from '@jobs/shell/hub/shared/hubUi';
import {
  skillDedupKey,
  skillEntryFor,
  skillLabel,
  type TechSkillDef,
} from '@jobs/shell/jobs/data/skillSpans';
import type { ResumeMapping } from '@jobs/shell/resumes/data/resumesApi';
import { AnalysisDebugFooter } from '@jobs/components/AnalysisDebugFooter';
import { searchPath } from '@jobs/jobsPaths';
import { useSkillIntel } from './intelCache';
import {
  IntelSectionLabel,
  IntelSkeleton,
  IntelSampleJobRow,
  IntelStatTile,
  formatCompRange,
  intelCtaClass,
} from './intelUi';

type Tab = 'overview' | 'interview' | 'writing' | 'stack';

const TABS: { id: Tab; label: string; icon: LucideIcon }[] = [
  { id: 'overview', label: 'Overview', icon: BookOpenIcon },
  { id: 'interview', label: 'Interview prep', icon: MessageSquareIcon },
  { id: 'writing', label: 'Writing it', icon: FileTextIcon },
  { id: 'stack', label: 'Stack', icon: SparklesIcon },
];

function SkillMarket({ skill, country }: { skill: string; country: string }) {
  const entry = useSkillIntel(skill, country);
  if (entry.status === 'loading') return <IntelSkeleton />;
  if (entry.status === 'unavailable') {
    return (
      <p className="text-[length:var(--fs-2xs)] text-ink3">
        Live job-board demand data is disabled in Zero-Crawl mode.
      </p>
    );
  }
  return (
    <>
      <div className="grid grid-cols-2 gap-1.5">
        <IntelStatTile
          icon={FlameIcon}
          label="Open roles"
          value={entry.data.activeJobs.toLocaleString()}
        />
        <IntelStatTile
          icon={CalendarPlusIcon}
          label="New this month"
          value={entry.data.newJobs30d.toLocaleString()}
        />
        <IntelStatTile
          icon={Building2Icon}
          label="Companies"
          value={entry.data.companyCount.toLocaleString()}
        />
        <IntelStatTile
          icon={BanknoteIcon}
          label="Typical pay"
          value={formatCompRange(entry.data.comp) ?? '—'}
        />
      </div>

      {(entry.data.topCompanies.length > 0 || entry.data.coSkills.length > 0) && (
        <div className="grid grid-cols-2 gap-x-2.5 gap-y-1.5">
          {entry.data.topCompanies.length > 0 && (
            <div className="min-w-0 space-y-1">
              <IntelSectionLabel icon={Building2Icon} title="Hiring most" />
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
              <IntelSectionLabel icon={FlameIcon} title="Paired with" />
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
          <IntelSectionLabel icon={ArrowRightIcon} title="Open now" />
          {entry.data.sampleJobs.slice(0, 3).map((job) => (
            <IntelSampleJobRow key={job.id} job={job} />
          ))}
        </div>
      )}
    </>
  );
}

function SkillWriting({ signals }: { signals: NonNullable<TechSkillDef['resumeSignals']> }) {
  return (
    <div className="space-y-2.5">
      {signals.typicalRoles.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {signals.typicalRoles.map((role) => (
            <span
              key={role}
              className="rounded-md bg-[var(--jobs-muted-fill)] px-1.5 py-0.5 text-[12px] text-ink2"
            >
              {role}
            </span>
          ))}
        </div>
      ) : null}
      {signals.expertiseLevels.length > 0 ? (
        <div className="space-y-1">
          <IntelSectionLabel icon={ListChecksIcon} title="Expertise tiers" />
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
          <IntelSectionLabel icon={CheckCircle2Icon} title="Strong bullet patterns" />
          <ul className="space-y-1 text-[length:var(--fs-2xs)] leading-4 text-ink2">
            {signals.strongBulletPatterns.slice(0, 3).map((pat) => (
              <li key={pat} className="flex items-start gap-1.5">
                <CheckCircle2Icon className="mt-0.5 h-3 w-3 shrink-0 text-good" aria-hidden />
                <span>{pat}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {signals.weakBulletFlags.length > 0 ? (
        <div className="space-y-1">
          <IntelSectionLabel icon={AlertTriangleIcon} title="Weak bullet flags" />
          <ul className="space-y-1 text-[length:var(--fs-2xs)] leading-4 text-ink3">
            {signals.weakBulletFlags.slice(0, 3).map((flag) => (
              <li key={flag} className="flex items-start gap-1.5">
                <AlertTriangleIcon className="mt-0.5 h-3 w-3 shrink-0 text-warn" aria-hidden />
                <span>{flag}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {signals.verificationHints.length > 0 ? (
        <div className="space-y-1">
          <IntelSectionLabel icon={SparklesIcon} title="How interviewers verify it" />
          <ul className="space-y-0.5 text-[length:var(--fs-2xs)] leading-4 text-ink2">
            {signals.verificationHints.slice(0, 3).map((hint) => (
              <li key={hint}>• {hint}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function SkillPitfalls({ pitfalls }: { pitfalls: NonNullable<TechSkillDef['pitfalls']> }) {
  return (
    <div className="space-y-1.5">
      <IntelSectionLabel icon={AlertTriangleIcon} title="Production pitfalls to avoid" />
      {pitfalls.map((pf) => (
        <div
          key={pf.title}
          className="border-l-2 border-[color-mix(in_oklab,var(--warn)_60%,transparent)] py-0.5 pl-2 text-[length:var(--fs-2xs)] leading-4"
        >
          <p className="font-semibold text-ink">{pf.title}</p>
          {pf.detail ? <p className="mt-0.5 text-ink2">{pf.detail}</p> : null}
        </div>
      ))}
    </div>
  );
}

function SkillStack({
  kb,
  mapping,
  onPivot,
  onAddSkill,
}: {
  kb: TechSkillDef;
  mapping: ResumeMapping;
  onPivot: (skill: string) => void;
  onAddSkill?: ((skillName: string) => void) | undefined;
}) {
  return (
    <div className="space-y-2.5">
      {kb.cheatSheet && kb.cheatSheet.length > 0 && (
        <div className="space-y-1.5">
          <IntelSectionLabel icon={SparklesIcon} title="Quick vocabulary & terms" />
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
          <IntelSectionLabel icon={ListChecksIcon} title="Connected Encyclopedia skills" />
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
                    tabIndex={0}
                    type="button"
                    onClick={() => onPivot(rel.toId)}
                    className="inline-flex items-center gap-1 font-medium text-ink hover:underline"
                  >
                    <TechSkillIcon skillId={rel.toId} size="2xs" />
                    <span>{relLabel}</span>
                  </button>
                  {!hasRel && onAddSkill ? (
                    <button
                      tabIndex={0}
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
  );
}

export function SkillIntelCard({
  skillKey,
  finder,
  mapping,
  country = '',
  onAddSkill,
}: {
  skillKey: string;
  finder: TermFinder;
  mapping: ResumeMapping;
  country?: string | undefined;
  onAddSkill?: ((skillName: string) => void) | undefined;
}) {
  const [pivotedKey, setPivotedKey] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const show = (skill: string | null) => {
    setPivotedKey(skill);
    setTab('overview');
  };
  useEffect(() => {
    setPivotedKey(null);
    setTab('overview');
  }, [skillKey]);

  const key = pivotedKey ?? skillKey;
  const insight = termInsight(key, mapping, finder);
  const kb = skillEntryFor(key);
  const signals = kb?.resumeSignals;
  const available: Record<Tab, boolean> = {
    overview: true,
    interview: insight.questions.length > 0 || Boolean(kb?.pitfalls?.length),
    writing: Boolean(
      signals?.expertiseLevels.length ||
      signals?.strongBulletPatterns.length ||
      signals?.weakBulletFlags.length,
    ),
    stack: Boolean(kb?.cheatSheet?.length || kb?.related?.length),
  };
  const tabs = TABS.filter(({ id }) => available[id]);

  return (
    <div className="term-card">
      <TermHeader insight={insight}>
        {insight.listed ? (
          <span className="inline-flex items-center gap-1 text-ink3">
            <CheckIcon className="size-3.5 text-good" aria-hidden />
            In your skills
          </span>
        ) : onAddSkill ? (
          <button
            tabIndex={0}
            type="button"
            onClick={() => onAddSkill(insight.name)}
            className="inline-flex items-center gap-1 rounded-md bg-accent px-2 py-1 font-medium text-[var(--accent-contrast)] transition hover:brightness-95"
          >
            <PlusIcon className="size-3.5" aria-hidden />
            Add to skills
          </button>
        ) : null}
      </TermHeader>

      {tabs.length > 1 ? (
        <div
          role="tablist"
          aria-label={`About ${insight.name}`}
          onKeyDown={(event) => rovingKeyDown(event, '[role="tab"]', { orientation: 'horizontal' })}
          className="flex items-center gap-0.5 border-b border-edge px-2.5 py-1.5"
        >
          {tabs.map(({ id, label, icon: Icon }) => (
            <button
              tabIndex={tab === id ? 0 : -1}
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cn(
                'inline-flex flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-md px-1.5 py-1 font-medium transition-colors',
                tab === id ? 'bg-[var(--jobs-muted-fill)] text-ink' : 'text-ink3 hover:text-ink',
              )}
            >
              <Icon className="size-3.5 shrink-0" aria-hidden />
              {label}
            </button>
          ))}
        </div>
      ) : null}

      <div className="term-card__body">
        {pivotedKey ? (
          <button tabIndex={0} type="button" onClick={() => show(null)} className="term-card__more">
            Back to {skillLabel(skillKey)}
          </button>
        ) : null}
        {tab === 'overview' ? (
          <>
            <TermAbout insight={insight} />
            <TermUsage insight={insight} />
            <SkillMarket skill={key} country={country} />
          </>
        ) : null}
        {tab === 'interview' ? (
          <>
            <TermQuestions insight={insight} audience="candidate" />
            {kb?.pitfalls?.length ? <SkillPitfalls pitfalls={kb.pitfalls} /> : null}
          </>
        ) : null}
        {tab === 'writing' && signals ? <SkillWriting signals={signals} /> : null}
        {tab === 'stack' && kb ? (
          <SkillStack kb={kb} mapping={mapping} onPivot={show} onAddSkill={onAddSkill} />
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link
            to={searchPath(`?skills=${encodeURIComponent(key.toLowerCase())}`)}
            className={intelCtaClass}
          >
            Browse {insight.name} jobs
            <ArrowRightIcon className="size-3.5" aria-hidden />
          </Link>
          <EncyclopediaLink insight={insight} />
        </div>

        <AnalysisDebugFooter
          method="Résumé evidence + Tech Encyclopedia + board aggregates"
          detail="Demand, pay and sample jobs are rolled up from active postings that carry this skill."
        />
      </div>
    </div>
  );
}
