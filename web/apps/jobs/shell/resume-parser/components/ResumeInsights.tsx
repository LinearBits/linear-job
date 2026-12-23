import { useId, useMemo } from 'react';
import {
  CheckCircle2Icon,
  ChevronDownIcon,
  GaugeIcon,
  LightbulbIcon,
  TargetIcon,
} from 'lucide-react';
import {
  chromeText,
  cn,
  focusRing,
  formatCount,
  Meter,
  PageColumns,
  PageGrid,
  PageSection,
  RADIUS_CTRL,
} from '@linearbits/sdk/ui';
import { analyzeResume, type ResumeInsightStatus } from '../lib/resumeInsights';
import type { ParsedResume } from '../lib/types';

const STATUS: Readonly<Record<ResumeInsightStatus, { label: string; className: string }>> = {
  complete: { label: 'Complete', className: 'bg-goodbg text-good' },
  partial: { label: 'In progress', className: 'bg-warnbg text-warn' },
  missing: { label: 'Missing', className: 'bg-badbg text-bad' },
};

/** A transparent readiness score with what works, what to fix first, and how it adds up. */
export function ResumeInsights({ resume }: { readonly resume: ParsedResume }) {
  const strengthsId = useId();
  const suggestionsId = useId();
  const insights = useMemo(() => analyzeResume(resume), [resume]);
  const focusedSuggestions = insights.suggestions.slice(0, 4);
  const tone = insights.score >= 85 ? 'good' : insights.score >= 50 ? 'warn' : 'bad';
  const score = formatCount(insights.score);

  return (
    <PageSection
      id="readiness"
      icon={GaugeIcon}
      title="Make every section count"
      description="Résumé readiness: a transparent content and ATS-readiness check based only on this résumé, not a hiring prediction."
      landmark
      resetKeys={[resume]}
      actions={
        <span className="inline-flex items-baseline gap-1">
          <span className="sr-only">
            Résumé readiness score {score} out of 100, {insights.label}
          </span>
          <strong
            aria-hidden="true"
            className="erp-num text-[1.25rem] leading-none font-semibold text-ink"
          >
            {score}
          </strong>
          <span aria-hidden="true" className={cn(chromeText.xs, 'text-ink3')}>
            /100
          </span>
        </span>
      }
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-edge px-[var(--erp-panel-pad,0.75rem)] py-2">
        <span className={cn(chromeText.sm, 'font-semibold text-ink')}>{insights.label}</span>
        <Meter
          value={insights.score}
          max={100}
          tone={tone}
          label={`Readiness ${score} out of 100`}
          className="min-w-[10rem] flex-1"
        />
      </div>
      <PageColumns align="stretch" className="gap-px bg-edge">
        <section
          aria-labelledby={strengthsId}
          className="bg-panel p-[var(--erp-panel-pad,0.75rem)]"
        >
          <h3
            id={strengthsId}
            className={cn(chromeText.sm, 'flex items-center gap-1.5 font-semibold text-ink')}
          >
            <CheckCircle2Icon aria-hidden="true" className="size-4 text-good" />
            What is working
          </h3>
          {insights.strengths.length > 0 ? (
            <ul className="mt-2 flex flex-col gap-2">
              {insights.strengths.map((strength) => (
                <li key={strength.id}>
                  <strong className={cn(chromeText.sm, 'font-semibold text-ink')}>
                    {strength.title}
                  </strong>
                  <p className={cn(chromeText.xs, 'text-ink2')}>{strength.detail}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className={cn(chromeText.xs, 'mt-2 text-ink3')}>
              Complete the core details below to establish your first strength.
            </p>
          )}
        </section>

        <section
          aria-labelledby={suggestionsId}
          className="bg-panel p-[var(--erp-panel-pad,0.75rem)]"
        >
          <h3
            id={suggestionsId}
            className={cn(chromeText.sm, 'flex items-center gap-1.5 font-semibold text-ink')}
          >
            <LightbulbIcon aria-hidden="true" className="size-4 text-warn" />
            Highest-impact improvements
          </h3>
          {focusedSuggestions.length > 0 ? (
            <ol className="mt-2 flex flex-col gap-2">
              {focusedSuggestions.map((suggestion) => (
                <li key={suggestion.id}>
                  <div className="flex items-baseline justify-between gap-2">
                    <strong className={cn(chromeText.sm, 'font-semibold text-ink')}>
                      {suggestion.title}
                    </strong>
                    <span
                      className={cn(
                        chromeText.tight,
                        'erp-num shrink-0 rounded-full bg-[var(--eh-soft-2)] px-1.5 py-0.5 font-semibold text-[var(--eh-ink)]',
                      )}
                    >
                      Up to +{formatCount(suggestion.impact)}
                    </span>
                  </div>
                  <p className={cn(chromeText.xs, 'text-ink2')}>{suggestion.detail}</p>
                </li>
              ))}
            </ol>
          ) : (
            <p className={cn(chromeText.xs, 'mt-2 text-ink3')}>
              Every readiness check is complete. Tailor keywords to each role before applying.
            </p>
          )}
        </section>
      </PageColumns>

      <details className="group border-t border-edge">
        <summary
          className={cn(
            chromeText.sm,
            focusRing,
            RADIUS_CTRL,
            'flex cursor-pointer list-none items-center gap-1.5 px-[var(--erp-panel-pad,0.75rem)] py-2 font-semibold text-ink2 hover:text-ink [&::-webkit-details-marker]:hidden',
          )}
        >
          <TargetIcon aria-hidden="true" className="size-4" />
          How the score is calculated
          <ChevronDownIcon
            aria-hidden="true"
            className="ms-auto size-4 transition-transform group-open:rotate-180 motion-reduce:transition-none"
          />
        </summary>
        <PageGrid
          as="ul"
          min="15rem"
          className="px-[var(--erp-panel-pad,0.75rem)] pb-[var(--erp-panel-pad,0.75rem)]"
        >
          {insights.checks.map((check) => (
            <li
              key={check.id}
              className="rounded-[var(--radius)] border border-edge bg-panel2/40 px-2.5 py-2"
            >
              <div className="flex items-baseline justify-between gap-2">
                <strong className={cn(chromeText.xs, 'font-semibold text-ink')}>
                  {check.label}
                </strong>
                <span className={cn(chromeText.xs, 'erp-num text-ink2')}>
                  {formatCount(check.score)}/{formatCount(check.maxScore)}
                </span>
              </div>
              <p className={cn(chromeText.xs, 'mt-0.5 text-ink3')}>{check.detail}</p>
              <span
                className={cn(
                  chromeText.tight,
                  'mt-1 inline-block rounded-full px-1.5 py-0.5 font-semibold',
                  STATUS[check.status].className,
                )}
              >
                {STATUS[check.status].label}
              </span>
            </li>
          ))}
        </PageGrid>
      </details>
    </PageSection>
  );
}
