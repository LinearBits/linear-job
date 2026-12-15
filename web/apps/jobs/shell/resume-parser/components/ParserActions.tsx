import { BriefcaseBusiness, RotateCcw, UserPlus } from 'lucide-react';
import { Btn } from '@linearbits/sdk/ui';
import type { ParserResult } from '../lib/types';
import { DownloadMenu } from './DownloadMenu';

/**
 * The parser's header actions: the Linear Jobs library always; with a result,
 * a fresh start, handing it to ERP Recruitment as an applicant (when the ERP
 * is on; Recruitment checks the viewer's access), and the
 * download menu. The library button keeps its place as a result comes and
 * goes, so focus returns to it when its sheet closes.
 */
export function ParserActions({
  result,
  busy,
  canAddApplicant,
  onNewResume,
  onOpenJobsLibrary,
  onAddApplicant,
}: {
  readonly result: ParserResult | null;
  readonly busy: boolean;
  readonly canAddApplicant: boolean;
  readonly onNewResume: () => void;
  readonly onOpenJobsLibrary: () => void;
  readonly onAddApplicant: () => void;
}) {
  return (
    <>
      {result && (
        <Btn icon={<RotateCcw className="size-3.5" />} onClick={onNewResume}>
          New résumé
        </Btn>
      )}
      <Btn
        icon={<BriefcaseBusiness className="size-3.5" />}
        disabled={busy}
        onClick={onOpenJobsLibrary}
      >
        Linear Jobs library
      </Btn>
      {result && canAddApplicant && (
        <Btn icon={<UserPlus className="size-3.5" />} disabled={busy} onClick={onAddApplicant}>
          Add as applicant
        </Btn>
      )}
      {result && <DownloadMenu result={result} disabled={busy} />}
    </>
  );
}
