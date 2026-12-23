import { useEffect, useRef, useState } from 'react';
import { CheckIcon, CopyIcon, FileTextIcon, MailIcon, SendIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import type { FollowUpDraft, Kit } from './kitsApi';

/** The Writing Kit's kits view with one kit open. */
export function kitPath(applicationId: string): string {
  return `${JOBS_PATHS.applyKits}?kit=${encodeURIComponent(applicationId)}`;
}

/** The tracker with the kit's application open in its detail. */
export function applicationPath(applicationId: string): string {
  return `${JOBS_PATHS.pipeline}?app=${encodeURIComponent(applicationId)}`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const resetTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(resetTimer.current), []);
  return (
    <button
      tabIndex={0}
      type="button"
      className="jobs-btn-soft ml-auto shrink-0"
      aria-label={
        state === 'copied'
          ? `${label}: copied`
          : state === 'failed'
            ? `${label}: copy blocked, select the text instead`
            : label
      }
      onClick={() =>
        void copyText(text).then((ok) => {
          setState(ok ? 'copied' : 'failed');
          window.clearTimeout(resetTimer.current);
          resetTimer.current = window.setTimeout(() => setState('idle'), 2000);
        })
      }
    >
      {state === 'copied' ? (
        <CheckIcon className="size-3.5" aria-hidden />
      ) : (
        <CopyIcon className="size-3.5" aria-hidden />
      )}
      {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy blocked' : 'Copy'}
    </button>
  );
}

function DocumentCard({
  icon: Icon,
  title,
  meta,
  copy,
  copyLabel,
  children,
}: {
  icon: typeof MailIcon;
  title: string;
  meta?: string;
  copy: string;
  copyLabel: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-2 rounded-xl border border-[var(--jobs-hairline)] bg-panel p-3">
      <header className="flex min-w-0 items-center gap-2">
        <Icon className="size-3.5 shrink-0 text-ink3" aria-hidden />
        <h4 className="shrink-0 text-[length:var(--fs-xs)] font-semibold text-ink">{title}</h4>
        {meta ? (
          <span
            className="min-w-0 flex-1 truncate text-[length:var(--fs-2xs)] text-ink3"
            title={meta}
          >
            {meta}
          </span>
        ) : null}
        <CopyButton text={copy} label={copyLabel} />
      </header>
      {children}
    </section>
  );
}

/** "Data Analyst · Globex", without a dangling separator when one part is missing. */
export function kitHeading(kit: Pick<Kit, 'jobTitle' | 'company'>): string {
  return [kit.jobTitle?.trim(), kit.company?.trim()].filter(Boolean).join(' · ') || 'Untitled kit';
}

function followUpText(draft: FollowUpDraft): string {
  return `Subject: ${draft.subject}\n\n${draft.body}`;
}

/**
 * A kit's documents: the résumé it attached, the cover letter and the
 * follow-up, each ready to copy. `columns` sets the letter and the follow-up
 * side by side on a wide screen.
 */
export function KitDocuments({
  kit,
  columns = false,
  className,
}: {
  kit: Kit;
  columns?: boolean;
  className?: string;
}) {
  const letter = kit.coverLetter;
  return (
    <div className={cn('grid min-w-0 gap-3', className)}>
      <p className="flex min-w-0 items-center gap-2 rounded-lg bg-[var(--jobs-muted-fill)] px-3 py-2 text-[length:var(--fs-xs)] text-ink2">
        <FileTextIcon className="size-3.5 shrink-0 text-ink3" aria-hidden />
        {kit.resumeVariantId
          ? 'A tailored copy of your résumé is attached to this application.'
          : 'Your résumé is attached to this application as it is.'}
      </p>
      <div className={cn('grid min-w-0 items-start gap-3', columns && 'md:grid-cols-2')}>
        {letter ? (
          <DocumentCard
            icon={MailIcon}
            title="Cover letter"
            meta={
              letter.source === 'ai'
                ? 'Written for this job'
                : letter.model
                  ? 'Edited by you'
                  : 'Template, edit before sending'
            }
            copy={letter.body}
            copyLabel="Copy the cover letter"
          >
            <p className="max-h-80 overflow-y-auto whitespace-pre-wrap text-[length:var(--fs-xs)] leading-relaxed text-ink [overflow-wrap:anywhere]">
              {letter.body}
            </p>
          </DocumentCard>
        ) : null}
        {kit.followUp ? (
          <DocumentCard
            icon={SendIcon}
            title="Follow-up email"
            meta={
              kit.followUp.usedAi
                ? 'Send about a week after applying'
                : 'Template, edit before sending'
            }
            copy={followUpText(kit.followUp)}
            copyLabel="Copy the follow-up email"
          >
            <p className="text-[length:var(--fs-xs)] font-medium text-ink [overflow-wrap:anywhere]">
              {kit.followUp.subject}
            </p>
            <p className="max-h-80 overflow-y-auto whitespace-pre-wrap text-[length:var(--fs-xs)] leading-relaxed text-ink [overflow-wrap:anywhere]">
              {kit.followUp.body}
            </p>
          </DocumentCard>
        ) : null}
      </div>
    </div>
  );
}
