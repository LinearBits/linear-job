import { useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { FlagIcon } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { PipelineDialog, PipelineDialogCancel } from '@jobs/shell/pipeline/PipelineDialog';
import {
  JOB_REPORT_REASONS,
  reportJobPosting,
  type JobReportReason,
} from '@jobs/shell/jobs/data/jobReportsApi';

const MAX_DETAILS = 1000;

/** "Report posting": tells Linear Jobs a posting is closed, a ghost, a scam or wrong. */
export function ReportPostingDialog({
  jobId,
  company,
  onClose,
}: {
  jobId: string;
  company: string;
  onClose: () => void;
}) {
  const [reason, setReason] = useState<JobReportReason | ''>('');
  const [details, setDetails] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);
  const detailsId = useId();

  async function submit() {
    if (!reason || state === 'sending') return;
    setState('sending');
    setError(null);
    const result = await reportJobPosting(jobId, reason, details);
    if (result.ok) {
      setState('sent');
      return;
    }
    setState('idle');
    setError(
      result.status === 429
        ? 'You have sent a lot of reports. Try again later.'
        : result.error || 'The report could not be sent.',
    );
  }

  return createPortal(
    <PipelineDialog
      title="Report posting"
      description={`What is wrong with this ${company} posting?`}
      icon={FlagIcon}
      className="max-w-lg"
      onClose={onClose}
      dirty={state !== 'sent' && Boolean(details.trim())}
      discardBody="Your report has not been sent."
      busy={state === 'sending'}
    >
      {state === 'sent' ? (
        <>
          <div className="jobs-dialog__body">
            <p role="status" className="text-sm text-ink">
              Thanks. Reports lower a posting’s credibility for everyone, and we check it again with
              its source.
            </p>
          </div>
          <div className="jobs-dialog__foot">
            <Button type="button" variant="primary" size="sm" onClick={onClose}>
              Done
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className="jobs-dialog__body grid gap-3">
            <fieldset className="grid gap-1.5">
              <legend className="sr-only">Reason</legend>
              {JOB_REPORT_REASONS.map((option) => (
                <label key={option.value} className="flex items-center gap-2 text-sm text-ink">
                  <input
                    type="radio"
                    name="report-reason"
                    value={option.value}
                    checked={reason === option.value}
                    onChange={() => setReason(option.value)}
                  />
                  {option.label}
                </label>
              ))}
            </fieldset>
            <label htmlFor={detailsId} className="grid gap-1 text-[length:var(--fs-xs)] text-ink3">
              Details (optional)
              <textarea
                id={detailsId}
                value={details}
                maxLength={MAX_DETAILS}
                rows={3}
                onChange={(event) => setDetails(event.target.value)}
                className="rounded-md border border-edge bg-panel p-2 text-sm text-ink"
              />
            </label>
            {error ? (
              <p role="alert" className="text-[length:var(--fs-xs)] text-bad">
                {error}
              </p>
            ) : null}
          </div>
          <div className="jobs-dialog__foot">
            <PipelineDialogCancel />
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={!reason || state === 'sending'}
              onClick={() => void submit()}
            >
              {state === 'sending' ? 'Sending…' : 'Send report'}
            </Button>
          </div>
        </>
      )}
    </PipelineDialog>,
    document.body,
  );
}
