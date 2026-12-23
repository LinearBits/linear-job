/**
 * Structured description sections — the replacement for dumping the raw
 * posting text into a single paragraph. Presentational only. Skill mentions
 * are wrapped in encyclopedia-backed marks when `highlightSkills` is on.
 */

import { useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  FileTextIcon,
  ListChecksIcon,
  SparklesIcon,
  TargetIcon,
} from 'lucide-react';
import { AnalysisDebugFooter } from '@jobs/components/AnalysisDebugFooter';
import { cn } from '@/lib/utils/cn';
import { htmlToPlainText } from '@jobs/shell/jobs/data/jobDigest';
import { highlightJobSkills } from './TechSkillHover';

export function SectionHeading({
  children,
  icon: Icon,
  count,
}: {
  children: React.ReactNode;
  icon?: LucideIcon;
  count?: number;
}) {
  return (
    <h3 className="jobs-detail-section-heading mb-2 flex min-w-0 items-center gap-1.5 text-sm font-semibold tracking-[-0.01em] text-ink">
      {Icon ? (
        <Icon className="size-3.5 shrink-0 text-ink3" aria-hidden />
      ) : (
        <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-ink3" />
      )}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {typeof count === 'number' && count > 0 && (
        <span className="shrink-0 text-[length:var(--fs-xs)] font-normal tabular-nums text-ink3">
          {count}
          <span className="sr-only"> {count === 1 ? 'item' : 'items'}</span>
        </span>
      )}
    </h3>
  );
}

function SkillAwareText({ text, highlightSkills }: { text: string; highlightSkills: boolean }) {
  return <>{highlightSkills ? highlightJobSkills(text) : text}</>;
}

function BulletList({
  items,
  tone = 'accent',
  marker = 'dot',
  highlightSkills = false,
}: {
  items: string[];
  tone?: 'accent' | 'good' | 'muted';
  marker?: 'dot' | 'check' | 'index';
  highlightSkills?: boolean;
}) {
  if (items.length === 0) return null;
  return (
    <ul className="space-y-1">
      {items.map((item, index) => (
        <li
          key={`${index}:${item}`}
          className="flex gap-2 text-[length:var(--fs-sm)] leading-relaxed text-ink2"
        >
          {marker === 'check' ? (
            <CheckIcon
              aria-hidden
              className={cn(
                'mt-0.5 size-3 shrink-0',
                tone === 'good' && 'text-good',
                (tone === 'accent' || tone === 'muted') && 'text-ink3',
              )}
            />
          ) : marker === 'index' ? (
            <span
              aria-hidden
              className={cn(
                'w-3.5 shrink-0 text-right text-[length:var(--fs-xs)] tabular-nums leading-[inherit]',
                tone === 'good' ? 'text-good' : 'text-ink3',
              )}
            >
              {index + 1}
            </span>
          ) : (
            <span
              aria-hidden
              className={cn(
                'mt-2 h-1 w-1 shrink-0 rounded-full',
                tone === 'good' ? 'bg-good' : 'bg-ink3',
              )}
            />
          )}
          <span className="min-w-0">
            <SkillAwareText text={item} highlightSkills={highlightSkills} />
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The parsed body of a posting. `rawFallback` renders only when the parser found
 * no structure at all — the last link in the precedence chain, never the first.
 */
export function JobSectionList({
  summary,
  responsibilities,
  requirements,
  niceToHave,
  rawFallback,
  className,
  highlightSkills = false,
}: {
  summary?: string | undefined;
  responsibilities: string[];
  requirements: string[];
  niceToHave: string[];
  rawFallback?: string;
  className?: string;
  /** Wrap lexicon/encyclopedia skill mentions in hover marks. */
  highlightSkills?: boolean;
}) {
  const [showFullText, setShowFullText] = useState(false);
  const hasStructure =
    responsibilities.length > 0 || requirements.length > 0 || niceToHave.length > 0;
  const fullPlainText = htmlToPlainText(rawFallback ?? '');

  if (!hasStructure) {
    if (!fullPlainText) return null;
    return (
      <section className={cn('jobs-card p-4', className)}>
        <SectionHeading icon={FileTextIcon}>Description</SectionHeading>
        <p className="whitespace-pre-wrap text-[length:var(--fs-sm)] leading-relaxed text-ink2">
          <SkillAwareText text={fullPlainText} highlightSkills={highlightSkills} />
        </p>
        <AnalysisDebugFooter
          method="Fallback · plain text"
          detail="No parseable section headings found (or posting under ~400 chars). Showing cleaned HTML→text instead of inventing fake structure."
        />
      </section>
    );
  }

  return (
    <div className={cn('jobs-card space-y-5 p-4', className)}>
      {summary && (
        <section>
          <SectionHeading icon={FileTextIcon}>Overview</SectionHeading>
          <p className="text-[length:var(--fs-sm)] leading-relaxed text-ink2">
            <SkillAwareText text={summary} highlightSkills={highlightSkills} />
          </p>
        </section>
      )}
      {responsibilities.length > 0 && (
        <section>
          <SectionHeading icon={ListChecksIcon} count={responsibilities.length}>
            What you&rsquo;ll do
          </SectionHeading>
          <BulletList
            items={responsibilities}
            tone="accent"
            marker="index"
            highlightSkills={highlightSkills}
          />
        </section>
      )}
      {requirements.length > 0 && (
        <section>
          <SectionHeading icon={TargetIcon} count={requirements.length}>
            What they&rsquo;re looking for
          </SectionHeading>
          <BulletList
            items={requirements}
            tone="muted"
            marker="check"
            highlightSkills={highlightSkills}
          />
        </section>
      )}
      {niceToHave.length > 0 && (
        <section>
          <SectionHeading icon={SparklesIcon} count={niceToHave.length}>
            Nice to have
          </SectionHeading>
          <BulletList
            items={niceToHave}
            tone="muted"
            marker="check"
            highlightSkills={highlightSkills}
          />
        </section>
      )}
      {fullPlainText && (
        <section className="border-t border-[var(--jobs-hairline)] pt-3">
          <button
            tabIndex={0}
            type="button"
            aria-expanded={showFullText}
            onClick={() => setShowFullText((open) => !open)}
            className="inline-flex items-center gap-1.5 text-[length:var(--fs-xs)] font-medium text-ink2 transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
          >
            {showFullText ? (
              <ChevronUpIcon className="size-3.5" aria-hidden />
            ) : (
              <ChevronDownIcon className="size-3.5" aria-hidden />
            )}
            {showFullText ? 'Hide full posting text' : 'View full posting text'}
          </button>
          {showFullText && (
            <p className="mt-2.5 whitespace-pre-wrap text-[length:var(--fs-sm)] leading-relaxed text-ink2">
              <SkillAwareText text={fullPlainText} highlightSkills={highlightSkills} />
            </p>
          )}
        </section>
      )}
      <AnalysisDebugFooter
        method="Heuristic · buildJobDigest"
        detail="Sections come from heading/regex chunking over the posting (responsibilities, requirements, nice-to-have). Client parser stands in when server intel is missing; thin aggregator stubs stay unstructured."
      />
    </div>
  );
}
