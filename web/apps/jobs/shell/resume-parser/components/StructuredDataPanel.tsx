import { BracesIcon } from 'lucide-react';
import { chromeText, cn, focusRing, PageSection } from '@linearbits/sdk/ui';

/** The portable JSON of the result, exactly what "Copy data" puts on the clipboard. */
export function StructuredDataPanel({
  json,
  candidate,
}: {
  readonly json: string;
  readonly candidate: string;
}) {
  return (
    <PageSection
      id="structured-data"
      icon={BracesIcon}
      title="Portable résumé data"
      description="Exactly what Copy data puts on the clipboard: the parser, the résumé, and its diagnostics."
      collapsible={false}
      landmark
      resetKeys={[json]}
      actions={<span className={cn(chromeText.xs, 'text-ink3')}>{candidate || 'Candidate'}</span>}
    >
      <pre
        tabIndex={0}
        className={cn(
          focusRing,
          'max-h-[36rem] overflow-auto p-[var(--erp-panel-pad,0.75rem)] font-mono text-[12px] leading-relaxed text-ink2 print:max-h-none print:overflow-visible print:whitespace-pre-wrap',
        )}
      >
        {json}
      </pre>
    </PageSection>
  );
}
