import { useState } from 'react';
import {
  CheckIcon,
  CheckCircle2Icon,
  CopyIcon,
  ExternalLinkIcon,
  FileTextIcon,
  MailIcon,
  SparklesIcon,
} from 'lucide-react';
import { useToast } from '@linearbits/shared/ui/toast';
import { cn } from '@/lib/utils/cn';
import { isSafeHttpUrl } from '@jobs/lib/utils/url';
import {
  companionCanOpenJob,
  isPlainPrimaryClick,
  openJobWithCompanion,
} from '@jobs/shell/hub/shared/companionCapabilities';
import { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';
import type { Answer, CoverLetter } from '../auto-apply/autoApplyApi';
import type { AtsInfo } from './atsTargeting';

interface JobManualApplyPanelProps {
  jobId?: string | undefined;
  applicationId?: string | undefined;
  applyUrl?: string | null | undefined;
  jobTitle: string;
  companyName: string;
  employmentType?: string | undefined;
  contractType?: string | undefined;
  resumeId?: string | undefined;
  detectedAts: AtsInfo | null;
  resumeText?: string;
  coverLetter?: CoverLetter | null;
  answers: Answer[];
  alreadyApplied: boolean;
  busy: boolean;
  onMarkApplied: () => void;
  onClose: () => void;
}

const ATS_TIPS: Record<string, string> = {
  greenhouse: 'Greenhouse parses PDF/DOCX cleanly and supports autofill.',
  lever: 'Lever uses a single-page form; keep your LinkedIn & portfolio URLs handy.',
  workday:
    'Workday often requires creating an account; copy-paste bullets if parsing misses dates.',
  ashby: 'Ashby highlights concise, metrics-driven answers to custom questions.',
  smartrecruiters: 'SmartRecruiters supports one-click résumé upload and manual field review.',
};

export function JobManualApplyPanel({
  jobId,
  applicationId,
  applyUrl,
  jobTitle,
  companyName,
  employmentType,
  contractType,
  resumeId,
  detectedAts,
  resumeText,
  coverLetter,
  answers,
  alreadyApplied,
  busy,
  onMarkApplied,
  onClose,
}: JobManualApplyPanelProps) {
  const companion = useCompanionBridge();
  const { push: toast } = useToast();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [openedExternal, setOpenedExternal] = useState(false);

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 1800);
    } catch {
      toast('Copy did not work. Your browser blocked the clipboard.', 'bad');
    }
  };

  const safeUrl = applyUrl && isSafeHttpUrl(applyUrl) ? applyUrl : null;
  const atsTip = detectedAts
    ? (ATS_TIPS[detectedAts.name.toLowerCase()] ?? detectedAts.tips[0])
    : undefined;

  return (
    <div
      className="mt-3 rounded-xl border border-edge bg-panel2/50 p-3.5"
      role="region"
      aria-label="Manual apply checklist"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[length:var(--fs-xs)] font-semibold text-ink">
            Apply manually · {jobTitle} at {companyName}
          </p>
          <p className="text-[length:var(--fs-2xs)] text-ink3">
            Open the employer portal, copy your materials in one click, then mark as applied.
          </p>
        </div>
        <button
          tabIndex={0}
          type="button"
          onClick={onClose}
          className="text-[length:var(--fs-2xs)] font-medium text-ink3 hover:text-ink"
        >
          Hide checklist
        </button>
      </div>

      {atsTip ? (
        <p className="mt-2 flex items-center gap-1.5 rounded-lg border border-edge bg-panel px-2.5 py-1.5 text-[length:var(--fs-2xs)] text-ink2">
          <SparklesIcon className="size-3.5 shrink-0 text-[var(--jh-ink)]" aria-hidden />
          <span>
            <strong>{detectedAts?.name}:</strong> {atsTip}
          </span>
        </p>
      ) : null}

      <ol className="mt-3 space-y-2.5 text-[length:var(--fs-xs)]">
        <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-edge bg-panel px-3 py-2">
          <span className="font-medium text-ink">
            1. Open employer application
            {openedExternal ? (
              <span className="ml-1.5 text-[length:var(--fs-2xs)] text-good">Opened</span>
            ) : null}
          </span>
          {safeUrl ? (
            <a
              href={safeUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => {
                setOpenedExternal(true);
                if (companionCanOpenJob(companion.state, safeUrl) && isPlainPrimaryClick(event)) {
                  event.preventDefault();
                  void openJobWithCompanion(companion.openJob, safeUrl, {
                    jobId,
                    applicationId,
                    title: jobTitle,
                    company: companyName,
                    employmentType,
                    contractType,
                    resumeId,
                    tab: 'apply',
                  });
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-md bg-[var(--jh-ink)] px-2.5 py-1 text-[length:var(--fs-2xs)] font-semibold text-panel transition hover:opacity-90"
            >
              Open posting
              <ExternalLinkIcon className="size-3" aria-hidden />
            </a>
          ) : (
            <span className="text-[length:var(--fs-2xs)] text-ink3">No external URL</span>
          )}
        </li>

        <li className="flex flex-col gap-2 rounded-lg border border-edge bg-panel px-3 py-2">
          <span className="font-medium text-ink">2. Copy your application materials</span>
          <div className="flex flex-wrap gap-1.5">
            {resumeText ? (
              <button
                tabIndex={0}
                type="button"
                onClick={() => void copyText('resume', resumeText)}
                className="inline-flex items-center gap-1 rounded-md border border-edge bg-panel2 px-2 py-1 text-[length:var(--fs-2xs)] font-medium text-ink2 hover:text-ink"
              >
                {copiedKey === 'resume' ? (
                  <CheckIcon className="size-3 text-good" aria-hidden />
                ) : (
                  <FileTextIcon className="size-3" aria-hidden />
                )}
                {copiedKey === 'resume' ? 'Copied résumé' : 'Copy résumé text'}
              </button>
            ) : null}
            {coverLetter?.body ? (
              <button
                tabIndex={0}
                type="button"
                onClick={() => void copyText('cover', coverLetter.body)}
                className="inline-flex items-center gap-1 rounded-md border border-edge bg-panel2 px-2 py-1 text-[length:var(--fs-2xs)] font-medium text-ink2 hover:text-ink"
              >
                {copiedKey === 'cover' ? (
                  <CheckIcon className="size-3 text-good" aria-hidden />
                ) : (
                  <MailIcon className="size-3" aria-hidden />
                )}
                {copiedKey === 'cover' ? 'Copied cover letter' : 'Copy cover letter'}
              </button>
            ) : null}
            {answers.slice(0, 3).map((ans) => (
              <button
                tabIndex={0}
                key={ans.id}
                type="button"
                onClick={() => void copyText(`ans-${ans.id}`, ans.answer)}
                title={ans.question}
                className="inline-flex max-w-[14rem] items-center gap-1 truncate rounded-md border border-edge bg-panel2 px-2 py-1 text-[length:var(--fs-2xs)] font-medium text-ink2 hover:text-ink"
              >
                {copiedKey === `ans-${ans.id}` ? (
                  <CheckIcon className="size-3 shrink-0 text-good" aria-hidden />
                ) : (
                  <CopyIcon className="size-3 shrink-0" aria-hidden />
                )}
                <span className="truncate">
                  {copiedKey === `ans-${ans.id}` ? 'Copied' : ans.question}
                </span>
              </button>
            ))}
            {!resumeText && !coverLetter?.body && answers.length === 0 ? (
              <span className="text-[length:var(--fs-2xs)] text-ink3">
                Link a résumé or cover letter in the kit above to copy them here.
              </span>
            ) : null}
          </div>
        </li>

        <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-edge bg-panel px-3 py-2">
          <span className="font-medium text-ink">3. Track it in your pipeline</span>
          <button
            tabIndex={alreadyApplied || busy ? -1 : 0}
            type="button"
            disabled={alreadyApplied || busy}
            onClick={onMarkApplied}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[length:var(--fs-2xs)] font-semibold transition',
              alreadyApplied
                ? 'border-good/30 bg-good/10 text-good'
                : 'border-edge bg-panel2 text-ink hover:border-ink',
            )}
          >
            <CheckCircle2Icon className="size-3.5" aria-hidden />
            {alreadyApplied ? 'Marked as applied' : 'Mark as applied'}
          </button>
        </li>
      </ol>
    </div>
  );
}
