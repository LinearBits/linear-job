import { useId } from 'react';
import { CheckIcon } from 'lucide-react';
import { chromeText, cn, countOf, PageStack } from '@linearbits/sdk/ui';
import type { ParserResult } from '../lib/types';
import { TemplatePicker } from './TemplatePicker';

function SectionsFound({ sections }: { readonly sections: readonly string[] }) {
  const headingId = useId();
  return (
    <PageStack as="section" tight aria-labelledby={headingId}>
      <h3 id={headingId} className={cn(chromeText.sm, 'font-semibold text-ink')}>
        {sections.length > 0 ? `${countOf(sections.length, 'section')} found` : 'No sections found'}
      </h3>
      <ul aria-label="Sections found" className="flex flex-wrap gap-1">
        {sections.map((section) => (
          <li
            key={section}
            className={cn(
              chromeText.tight,
              'inline-flex items-center gap-0.5 rounded-full bg-panel2 px-1.5 py-0.5 text-ink2 capitalize',
            )}
          >
            <CheckIcon aria-hidden="true" className="size-3 text-good" />
            {section}
          </li>
        ))}
      </ul>
    </PageStack>
  );
}

/** The result's side panel: what was found, and the CV template downloads use. */
export function ResultInspector({ result }: { readonly result: ParserResult }) {
  return (
    <div className="flex flex-col divide-y divide-border-default bg-surface-100">
      <div className="p-[var(--erp-panel-pad,0.75rem)]">
        <SectionsFound sections={result.diagnostics.recognizedSections} />
      </div>
      <div className="p-[var(--erp-panel-pad,0.75rem)]">
        <TemplatePicker />
      </div>
    </div>
  );
}
