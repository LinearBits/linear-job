/**
 * Per-requirement ✓/✗ against the signed-in user's résumé.
 *
 * This deliberately does not show a percentage. The match ring already carries a
 * score, and a second number derived from a different denominator would visibly
 * contradict it. The checklist answers a different question — which specific
 * asks are evidenced — and reports a plain count.
 *
 * Requirements the posting states but a résumé cannot literally evidence ("8+
 * years of experience") are rendered as neither met nor missing. Calling them
 * gaps would be a claim the data does not support.
 */

import { CheckIcon, ListChecksIcon, MinusIcon, XIcon } from 'lucide-react';
import type { JobRequirementVerdict } from '@jobs/lib/types/jobTypes';
import { AnalysisDebugFooter } from '@jobs/components/AnalysisDebugFooter';
import { cn } from '@/lib/utils/cn';
import { SectionHeading } from './JobSectionList';
import { SkillTextMark } from './TechSkillHover';

const KIND_LABEL: Record<JobRequirementVerdict['kind'], string> = {
  skill: 'Skill',
  experience: 'Experience',
  education: 'Education',
  certification: 'Certification',
  domain: 'Domain',
  leadership: 'Leadership',
  clearance: 'Eligibility',
  other: 'Other',
};

function RequirementRow({ verdict }: { verdict: JobRequirementVerdict }) {
  const unevaluable = verdict.basis === 'unevaluable';
  const met = verdict.covered && !unevaluable;

  return (
    <li className="flex items-start gap-2 py-1.5">
      <span
        aria-hidden
        className={cn(
          'mt-1 grid size-3.5 shrink-0 place-items-center',
          met && 'text-good',
          !met && !unevaluable && 'text-bad',
          unevaluable && 'text-ink3',
        )}
      >
        {met ? (
          <CheckIcon className="size-3.5" />
        ) : unevaluable ? (
          <MinusIcon className="size-3" />
        ) : (
          <XIcon className="size-3.5" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="text-[length:var(--fs-sm)] leading-snug text-ink2">
          {unevaluable ? null : <span className="sr-only">{met ? 'Met: ' : 'Missing: '}</span>}
          {verdict.kind === 'skill' ? (
            <SkillTextMark phrase={verdict.label} skillKey={verdict.label} />
          ) : (
            verdict.label
          )}
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[length:var(--fs-xs)] text-ink3">
          <span>{KIND_LABEL[verdict.kind] ?? 'Other'}</span>
          {verdict.required && <span className="font-medium text-ink2">· Must have</span>}
          {met && verdict.evidence && (
            <span className="truncate">
              matched{' '}
              <span className="font-medium text-ink2">
                {verdict.kind === 'skill' ? (
                  <SkillTextMark phrase={verdict.evidence} skillKey={verdict.evidence} />
                ) : (
                  verdict.evidence
                )}
              </span>
            </span>
          )}
          {unevaluable && <span>can&rsquo;t be checked from a résumé</span>}
        </span>
      </span>
    </li>
  );
}

export function RequirementChecklist({
  verdicts,
  className,
}: {
  verdicts: JobRequirementVerdict[];
  className?: string;
}) {
  if (verdicts.length === 0) return null;

  const evaluable = verdicts.filter((v) => v.basis !== 'unevaluable');
  const met = evaluable.filter((v) => v.covered).length;

  // Must-haves lead: the requirements that actually block a candidate matter
  // more than the ones that merely help.
  const ordered = [...verdicts].sort((a, b) => {
    if (a.required !== b.required) return a.required ? -1 : 1;
    const aRank = a.basis === 'unevaluable' ? 2 : a.covered ? 0 : 1;
    const bRank = b.basis === 'unevaluable' ? 2 : b.covered ? 0 : 1;
    return aRank - bRank;
  });

  return (
    <section className={cn('jobs-card p-4', className)}>
      <div className="mb-1 flex items-center justify-between gap-3">
        <SectionHeading icon={ListChecksIcon}>Requirements</SectionHeading>
        {evaluable.length > 0 && (
          <span className="mb-2 shrink-0 text-[length:var(--fs-xs)] tabular-nums text-ink3">
            {met} of {evaluable.length} evidenced
          </span>
        )}
      </div>
      <ul className="divide-y divide-[color:var(--jobs-hairline)]">
        {ordered.map((verdict) => (
          <RequirementRow key={`${verdict.kind}:${verdict.label}`} verdict={verdict} />
        ))}
      </ul>
      <AnalysisDebugFooter
        method="Matcher · résumé evidence"
        detail="Each ask is checked for literal / alias skill evidence on the active résumé. Experience/education lines marked unevaluable are neither met nor missing — a résumé cannot prove years-of-experience claims."
      />
    </section>
  );
}
