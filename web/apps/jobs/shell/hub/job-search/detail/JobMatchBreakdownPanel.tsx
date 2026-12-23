import { LightbulbIcon, ShieldCheckIcon, SparklesIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { JobMatch } from '@jobs/shell/jobs/data/jobsApi';
import { AnalysisDebugFooter } from '@jobs/components/AnalysisDebugFooter';
import { SkillChipMark } from '@jobs/shell/jobs/detail';
import { explainMatchScore } from '../matchExplain';
import { MatchRing, SkillChip } from '../../shared/hubUi';
import { CARD_SECTION, GROUP_LABEL } from './jobDetailHelpers';

export interface JobMatchBreakdownPanelProps {
  match: JobMatch;
  fitScore: number | null;
  hasSkillBreakdown: boolean;
  onOpenResumeStudio: () => void;
}

/** Renders the explainable skill/role/semantic match scorecard for a role. */
export function JobMatchBreakdownPanel({
  match,
  fitScore,
  hasSkillBreakdown,
  onOpenResumeStudio,
}: JobMatchBreakdownPanelProps) {
  const why = explainMatchScore(match);

  return (
    <div className="jobs-card mb-4 p-4">
      <div className="flex items-center gap-3">
        {fitScore != null ? <MatchRing score={fitScore} size={44} /> : null}
        <div className="min-w-0 flex-1">
          <p className="text-[length:var(--fs-xs)] font-medium text-ink3">Résumé fit</p>
          <p className="text-sm font-semibold tracking-[-0.01em] text-ink">
            {match.verdict ?? `${match.score}% skill match`}
          </p>
        </div>
        <button
          tabIndex={0}
          type="button"
          onClick={onOpenResumeStudio}
          className="jobs-card__link ml-auto"
        >
          <SparklesIcon className="h-3 w-3" aria-hidden />
          Resume Studio
        </button>
      </div>
      {match.summary && (
        <p className="mt-3 text-[length:var(--fs-xs)] leading-relaxed text-ink3">{match.summary}</p>
      )}
      <div className={CARD_SECTION}>
        <p className={GROUP_LABEL}>{why.title}</p>
        <ul className="space-y-1">
          {why.lines.map((line) => (
            <li
              key={line}
              className="flex gap-2 text-[length:var(--fs-xs)] leading-relaxed text-ink2"
            >
              <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-ink3" />
              {line}
            </li>
          ))}
        </ul>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-[var(--jobs-hairline)] pt-3 sm:grid-cols-4">
        {[
          {
            label: 'skills detected',
            value:
              match.requirementCount ??
              (hasSkillBreakdown ? match.matchedSkills.length + match.missingSkills.length : '—'),
          },
          {
            label: 'direct similarities',
            value: hasSkillBreakdown ? match.matchedSkills.length : '—',
            tone: 'text-good',
          },
          {
            label: 'role alignment',
            value: match.roleScore === undefined ? '—' : `${match.roleScore}%`,
          },
          {
            label: 'evaluation confidence',
            value: match.confidence ?? 'Not loaded',
            tone: 'capitalize',
          },
        ].map((stat) => (
          <div key={stat.label} className="flex flex-col-reverse">
            <dt className="text-[length:var(--fs-xs)] text-ink3">{stat.label}</dt>
            <dd className={cn('text-sm font-semibold tabular-nums text-ink', stat.tone)}>
              {stat.value}
            </dd>
          </div>
        ))}
      </dl>
      {match.vectorScore !== undefined && (
        <p
          className="mt-2 text-[length:var(--fs-xs)] text-ink3"
          title="Cosine similarity between your résumé and this posting's embedding, blended into the score alongside literal skill overlap."
        >
          Semantic similarity{' '}
          <span className="font-semibold tabular-nums text-ink2">{match.vectorScore}%</span> —
          measured on meaning, so it credits experience your résumé words differently.
        </p>
      )}
      {match.matchedSkills.length > 0 && (
        <div className="mt-3">
          <p className={cn(GROUP_LABEL, 'flex items-center gap-1.5')}>
            <span className="jobs-dot jobs-dot--good" aria-hidden />
            Similarities
          </p>
          <div className="flex flex-wrap gap-1">
            {match.matchedSkills.map((s) => (
              <SkillChip key={s} name={s} />
            ))}
          </div>
        </div>
      )}
      {(match.matchedRoleTerms?.length ?? 0) > 0 && (
        <div className="mt-3">
          <p className={GROUP_LABEL}>Role alignment</p>
          <div className="flex flex-wrap gap-1">
            {match.matchedRoleTerms!.map((term) => (
              <span key={term} className="jobs-tag">
                {term}
              </span>
            ))}
          </div>
        </div>
      )}
      {match.missingSkills.length > 0 && (
        <div className="mt-3">
          <p className={cn(GROUP_LABEL, 'flex items-center gap-1.5')}>
            <span className="jobs-dot jobs-dot--bad" aria-hidden />
            Differences to address
          </p>
          <div className="flex flex-wrap gap-1">
            {match.missingSkills.map((s) => (
              <SkillChip key={s} name={s} missing />
            ))}
          </div>
        </div>
      )}
      {(match.resumeOnlySkills?.length ?? 0) > 0 && (
        <div className="mt-3">
          <p className={cn(GROUP_LABEL, 'flex items-center gap-1.5')}>
            <ShieldCheckIcon className="h-3 w-3" aria-hidden /> Your differentiators
          </p>
          <div className="flex flex-wrap gap-1">
            {match.resumeOnlySkills!.map((s) => (
              <SkillChipMark key={s} name={s} showInfo={false} />
            ))}
          </div>
        </div>
      )}
      {(match.recommendations?.length ?? 0) > 0 && (
        <div className={CARD_SECTION}>
          <p className={cn(GROUP_LABEL, 'flex items-center gap-1.5')}>
            <LightbulbIcon className="h-3.5 w-3.5" aria-hidden /> Application plan
          </p>
          <ul className="space-y-1.5">
            {match.recommendations!.map((recommendation) => (
              <li
                key={recommendation}
                className="flex gap-2 text-[length:var(--fs-xs)] leading-relaxed text-ink2"
              >
                <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-ink3" />
                {recommendation}
              </li>
            ))}
          </ul>
        </div>
      )}
      <AnalysisDebugFooter
        method={
          match.vectorScore !== undefined
            ? 'Hybrid · lexicon 55% + embedding 45%'
            : 'Lexicon · skill / role overlap'
        }
        detail={
          match.vectorScore !== undefined
            ? `Score blends literal skill-lexicon overlap (55%) with résumé↔job embedding cosine similarity (45%, vectorScore ${match.vectorScore}%). Role terms and must-have gaps still come from the curated lexicon; “Needs review” is preserved when the posting has no detectable asks.`
            : 'Score is skill-lexicon overlap plus role-term alignment against the active résumé. Embedding blend is absent for this pair (no job/resume vector, or ANN path skipped).'
        }
      />
    </div>
  );
}
