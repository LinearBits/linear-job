import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import {
  CheckIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  Loader2Icon,
  MailIcon,
  ReceiptTextIcon,
  UserCheckIcon,
  type LucideIcon,
} from 'lucide-react';
import { useToast } from '@linearbits/shared/ui/toast';
import { cn } from '@/lib/utils/cn';
import { PipelineDialog } from '@jobs/shell/pipeline/PipelineDialog';
import { APPLY_BTN_PRIMARY, APPLY_BTN_SECONDARY, APPLY_CHIP, ApplyErrorNotice } from '../applyUi';
import { getAIApplySubmissionProof, type SubmissionProofResponse } from './aiApplyApi';
import { atsProviderLabel, copyToClipboard, errorText } from './aiApplyHelpers';
import { triggerDownload } from '@jobs/shell/hub/resume-lab/applicantKitExport';
import { countLabel } from '@/lib/utils/plural';

interface AIApplyProofModalProps {
  runId: string;
  isOpen: boolean;
  onClose: () => void;
}

/**
 * Only the employer's own confirmation (captured by the runner) is shown as
 * verified; the hash and token make the receipt tamper-evident, nothing more.
 */
function proofBadge(data: SubmissionProofResponse): {
  label: string;
  icon: LucideIcon;
  className: string;
} {
  if (data.verified) {
    return {
      label: 'Confirmed by employer',
      icon: CircleCheckIcon,
      className: 'bg-goodbg text-good',
    };
  }
  switch (data.evidence) {
    case 'email_sent':
      return { label: 'Sent by email', icon: MailIcon, className: '' };
    case 'self_reported':
      return { label: 'You marked it applied', icon: UserCheckIcon, className: '' };
    default:
      return { label: 'Recorded', icon: CheckIcon, className: '' };
  }
}

function channelLabel(data: SubmissionProofResponse): string {
  if (data.channel === 'email' || data.atsProvider === 'email') return 'By email';
  return atsProviderLabel(data.atsProvider) || 'Application form';
}

function Field({
  label,
  hint,
  wide,
  children,
}: {
  label: string;
  hint?: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cn('min-w-0', wide && 'sm:col-span-2')}>
      <dt className="text-[12px] font-medium text-ink3">{label}</dt>
      <dd className="mt-0.5 min-w-0 text-[length:var(--fs-xs)] text-ink">{children}</dd>
      {hint ? <p className="mt-1 text-[12px] text-ink3">{hint}</p> : null}
    </div>
  );
}

export function AIApplyProofModal({ runId, isOpen, onClose }: AIApplyProofModalProps) {
  const { queryClient } = useAppRuntime();
  const { push: toast } = useToast();
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null);
  const [attempt, setAttempt] = useState(0);

  const query = useQuery(
    {
      queryKey: ['jobs', 'ai-apply', 'submission-proof', runId, attempt],
      enabled: isOpen && Boolean(runId),
      staleTime: 0,
      queryFn: () => getAIApplySubmissionProof(runId),
    },
    queryClient,
  );
  const data = query.data ?? null;
  const loading = query.isPending || (query.isFetching && !data);
  const error = query.error
    ? errorText(query.error, 'Could not load the receipt. Try again.')
    : null;

  // "Copied" only once the clipboard took it; a blocked clipboard says so.
  const handleCopy = () => {
    if (!data) return;
    void copyToClipboard(JSON.stringify(data, null, 2)).then((ok) => {
      setCopied(ok ? 'ok' : 'failed');
      window.setTimeout(() => setCopied(null), 2000);
    });
  };

  const handleDownload = () => {
    if (!data) return;
    try {
      triggerDownload(
        new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
        `submission-proof-${data.runId.slice(0, 8)}.json`,
      );
    } catch {
      toast('Could not download the receipt. Try again.', 'bad');
    }
  };

  if (!isOpen) return null;

  const badge = data ? proofBadge(data) : null;

  return (
    <PipelineDialog
      title="Submission proof"
      description={
        data ? `${data.roleTitle} · ${data.company}` : 'Your receipt for this application.'
      }
      icon={ReceiptTextIcon}
      hue="indigo"
      loading={loading}
      onClose={onClose}
      className="max-w-xl"
    >
      <div className="jobs-dialog__body grid max-h-[min(70dvh,40rem)] gap-3 overflow-y-auto">
        {loading ? (
          <div
            role="status"
            className="flex items-center justify-center gap-2 py-10 text-[length:var(--fs-xs)] text-ink3"
          >
            <Loader2Icon className="size-4 animate-spin" aria-hidden />
            Loading receipt…
          </div>
        ) : error ? (
          <ApplyErrorNotice
            title="Receipt unavailable"
            description={error}
            onRetry={() => setAttempt((value) => value + 1)}
          />
        ) : data && badge ? (
          <>
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-ink3">
              <span className={cn(APPLY_CHIP, 'shrink-0', badge.className)}>
                <badge.icon className="size-3" aria-hidden />
                {badge.label}
              </span>
              <span>{channelLabel(data)}</span>
            </p>

            <dl className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
              <Field label="Confirmation">
                {data.confirmationCode ? (
                  <span className="font-semibold">{data.confirmationCode}</span>
                ) : (
                  <span className="text-ink3">None captured</span>
                )}
              </Field>
              <Field label="Submitted">
                {data.submittedAt && Number.isFinite(Date.parse(data.submittedAt))
                  ? new Date(data.submittedAt).toLocaleString([], {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })
                  : 'Recorded'}
              </Field>
              {(data.stepCount !== undefined || data.answeredCount !== undefined) && (
                <Field label="Steps and answers">
                  {countLabel(data.stepCount ?? 0, 'step')} ·{' '}
                  {countLabel(data.answeredCount ?? 0, 'answer')}
                </Field>
              )}
              {data.confirmationUrl && (
                <Field label="Confirmation page" wide>
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span title={data.confirmationUrl} className="truncate text-ink2">
                      {data.confirmationUrl}
                    </span>
                    {data.confirmationUrl.startsWith('https://') && (
                      <a
                        href={data.confirmationUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="shrink-0 rounded-sm text-accent hover:brightness-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
                        aria-label="Open confirmation page"
                      >
                        <ExternalLinkIcon className="size-3.5" aria-hidden />
                      </a>
                    )}
                  </span>
                </Field>
              )}
              {/* The runner often saves the same sentence as both; show it once. */}
              {data.confirmationSnippet &&
                data.confirmationSnippet.trim() !== (data.confirmationCode ?? '').trim() && (
                  <Field label="What the employer showed" wide>
                    <p className="rounded-md bg-[var(--jobs-muted-fill)] px-2.5 py-2 text-ink2">
                      {data.confirmationSnippet}
                    </p>
                  </Field>
                )}
            </dl>

            {/* The tamper-evidence fields matter only when someone checks the receipt. */}
            <details className="group border-t border-[var(--jobs-hairline)] pt-2.5">
              <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-[12px] font-medium text-ink3 hover:text-ink [&::-webkit-details-marker]:hidden">
                <ChevronRightIcon
                  className="size-3.5 transition-transform group-open:rotate-90"
                  aria-hidden
                />
                Receipt ID and fingerprint
              </summary>
              <dl className="mt-2 grid gap-3">
                <Field label="Receipt ID">
                  <span
                    title={data.verificationToken}
                    className="block truncate font-mono text-[12px] text-ink2"
                  >
                    {data.verificationToken}
                  </span>
                </Field>
                <Field
                  label="Receipt fingerprint"
                  hint="Changes if any detail of this receipt is edited."
                >
                  <span className="block break-all rounded-md bg-[var(--jobs-muted-fill)] px-2.5 py-1.5 font-mono text-[12px] text-ink2">
                    {data.proofHash}
                  </span>
                </Field>
              </dl>
            </details>
          </>
        ) : null}
      </div>

      <div className="jobs-dialog__foot">
        <button
          tabIndex={!data ? -1 : 0}
          type="button"
          onClick={handleCopy}
          disabled={!data}
          className={APPLY_BTN_SECONDARY}
        >
          {copied === 'ok' ? (
            <CheckIcon className="size-3.5 text-good" aria-hidden />
          ) : (
            <CopyIcon className="size-3.5" aria-hidden />
          )}
          <span aria-live="polite">
            {copied === 'ok' ? 'Copied' : copied === 'failed' ? "Couldn't copy" : 'Copy proof'}
          </span>
        </button>
        <button
          tabIndex={!data ? -1 : 0}
          type="button"
          onClick={handleDownload}
          disabled={!data}
          className={APPLY_BTN_SECONDARY}
        >
          <DownloadIcon className="size-3.5" aria-hidden />
          Download
        </button>
        <button tabIndex={0} type="button" onClick={onClose} className={APPLY_BTN_PRIMARY}>
          Done
        </button>
      </div>
    </PipelineDialog>
  );
}
