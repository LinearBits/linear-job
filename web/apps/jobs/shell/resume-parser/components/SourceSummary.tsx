import { FileCheck2 } from 'lucide-react';
import { chromeText, cn } from '@linearbits/sdk/ui';
import { formatExtractionMetric, preferredExtractionMetrics } from '../lib/fileIntake';
import type { ExtractResponse } from '../lib/types';

/** The résumé on screen: its name, the model that read it, and what was extracted. */
export function SourceSummary({
  fileName,
  parserName,
  sourceFile,
  edited,
}: {
  readonly fileName: string;
  readonly parserName: string;
  readonly sourceFile: ExtractResponse | null;
  readonly edited: boolean;
}) {
  const sourceFacts = sourceFile
    ? preferredExtractionMetrics(sourceFile.metrics)
        .map(([key, value]) => formatExtractionMetric(key, value))
        .join(' · ')
    : '';
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span aria-hidden="true" className="erp-chip size-8">
        <FileCheck2 className="size-4" />
      </span>
      <span className="flex min-w-0 flex-col leading-tight">
        <strong className={cn(chromeText.sm, 'truncate font-semibold text-ink')}>{fileName}</strong>
        <small className={cn(chromeText.xs, 'truncate text-ink3 tabular-nums')}>
          {[parserName, sourceFacts].filter(Boolean).join(' · ')}
        </small>
      </span>
      {edited && (
        <span
          className={cn(
            chromeText.tight,
            'shrink-0 rounded-full bg-warnbg px-1.5 py-0.5 font-semibold text-warn',
          )}
        >
          Edited
        </span>
      )}
    </div>
  );
}
