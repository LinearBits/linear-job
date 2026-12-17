import { useId } from 'react';
import { Check, Clock3, Sparkles } from 'lucide-react';
import { chromeText, cn, countOf, formatPercent, Meter, PageStack } from '@linearbits/sdk/ui';
import { confidencePercent, formatDuration } from '../lib/resumeUtils';
import type { ParserResult } from '../lib/types';
import { TemplatePicker } from './TemplatePicker';

function ParseDiagnostics({ result }: { readonly result: ParserResult }) {
  const { diagnostics, parser, durationMs } = result;
  const headingId = useId();
  const confidence = confidencePercent(diagnostics.confidence);
  const confidenceText = formatPercent(confidence, 0);
  const recognizedSections = Array.from(
    new Set(diagnostics.recognizedSections.map((section) => section.trim()).filter(Boolean)),
  );
  return (
    <PageStack as="section" tight aria-labelledby={headingId}>
      <h3 id={headingId} className={cn(chromeText.sm, 'font-semibold text-ink')}>
        Parse diagnostics
      </h3>
      <div className="flex items-baseline gap-1.5">
        <strong className="text-[1.375rem] leading-none font-semibold text-ink tabular-nums">
          {confidenceText}
        </strong>
        <span className={cn(chromeText.xs, 'text-ink3')}>confidence</span>
      </div>
      <Meter
        value={confidence}
        max={100}
        tone={confidence >= 80 ? 'good' : confidence >= 50 ? 'warn' : 'bad'}
        label={`Parse confidence ${confidenceText}`}
      />
      <div className={cn(chromeText.xs, 'flex items-center gap-1.5 font-semibold text-ink')}>
        <Sparkles aria-hidden="true" className="size-3.5 text-[var(--eh-ink)]" />
        {countOf(recognizedSections.length, 'section')} recognized
      </div>
      {recognizedSections.length > 0 ? (
        <ul aria-label="Recognized sections" className="flex flex-wrap gap-1">
          {recognizedSections.map((section) => (
            <li
              key={section}
              className={cn(
                chromeText.tight,
                'inline-flex items-center gap-0.5 rounded-full bg-panel2 px-1.5 py-0.5 text-ink2 capitalize',
              )}
            >
              <Check aria-hidden="true" className="size-3 text-good" />
              {section}
            </li>
          ))}
        </ul>
      ) : (
        <p className={cn(chromeText.xs, 'text-ink3')}>No sections reported</p>
      )}
      <div
        role="group"
        aria-label="Parser details"
        className={cn(chromeText.xs, 'flex items-center justify-between gap-2 text-ink3')}
      >
        <span className="truncate">{parser.name}</span>
        <span className="inline-flex items-center gap-1 tabular-nums">
          <Clock3 aria-hidden="true" className="size-3.5" />
          <span className="sr-only">Parsed in</span>
          {formatDuration(durationMs)}
        </span>
      </div>
    </PageStack>
  );
}

/** The parser result's side panel: how well it parsed, and the CV template downloads use. */
export function ResultInspector({ result }: { readonly result: ParserResult }) {
  return (
    <div className="flex flex-col divide-y divide-border-default bg-surface-100">
      <div className="p-[var(--erp-panel-pad,0.75rem)]">
        <ParseDiagnostics result={result} />
      </div>
      <div className="p-[var(--erp-panel-pad,0.75rem)]">
        <TemplatePicker />
      </div>
    </div>
  );
}
