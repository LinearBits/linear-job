import { FileCheck2Icon } from 'lucide-react';
import { chromeText, cn } from '@linearbits/sdk/ui';
import { formatDuration } from '../lib/resumeUtils';
import type { ParserResult } from '../lib/types';

/** The résumé on screen: its name and how it was read. */
export function SourceSummary({
  fileName,
  result,
  edited,
}: {
  readonly fileName: string;
  readonly result: ParserResult;
  readonly edited: boolean;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span aria-hidden="true" className="erp-chip size-8">
        <FileCheck2Icon className="size-4" />
      </span>
      <span className="flex min-w-0 flex-col leading-tight">
        <strong className={cn(chromeText.sm, 'truncate font-semibold text-ink')}>{fileName}</strong>
        <small className={cn(chromeText.xs, 'truncate text-ink3 tabular-nums')}>
          {result.durationMs > 0
            ? `${result.parser.name} · ${formatDuration(result.durationMs)}`
            : result.parser.name}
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
