import { BriefcaseBusinessIcon, RotateCcwIcon } from 'lucide-react';
import { Btn } from '@linearbits/sdk/ui';
import type { ParserResult } from '../lib/types';
import { DownloadMenu } from './DownloadMenu';

/**
 * The parser's header actions: the Linear Jobs library always; with a result,
 * a fresh start and the download menu. The library button keeps its place as a
 * result comes and goes, so focus returns to it when its sheet closes.
 */
export function ParserActions({
  result,
  busy,
  onNewResume,
  onOpenJobsLibrary,
}: {
  readonly result: ParserResult | null;
  readonly busy: boolean;
  readonly onNewResume: () => void;
  readonly onOpenJobsLibrary: () => void;
}) {
  return (
    <>
      {result && (
        <Btn
          className="max-sm:min-h-11"
          icon={<RotateCcwIcon className="size-3.5" />}
          onClick={onNewResume}
        >
          New résumé
        </Btn>
      )}
      <Btn
        className="max-sm:min-h-11"
        icon={<BriefcaseBusinessIcon className="size-3.5" />}
        disabled={busy}
        onClick={onOpenJobsLibrary}
      >
        Linear Jobs library
      </Btn>
      {result && <DownloadMenu result={result} disabled={busy} />}
    </>
  );
}
