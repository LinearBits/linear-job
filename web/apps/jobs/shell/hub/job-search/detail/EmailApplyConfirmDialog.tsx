import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MailIcon, PaperclipIcon } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { PipelineDialog } from '@jobs/shell/pipeline/PipelineDialog';
import { getUndoSeconds } from '@jobs/shell/pipeline/inbox/mailOutbox';
import type { EmailApplyPreview } from './emailApply';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-baseline gap-2 text-[length:var(--fs-xs)]">
      <dt className="font-semibold text-ink3">{label}</dt>
      <dd className="min-w-0 break-words text-ink">{children}</dd>
    </div>
  );
}

/**
 * The confirm step before "Apply by email" sends: the email as the server
 * writes it, its attachment and its cost. Nothing goes out until Send.
 */
export function EmailApplyConfirmDialog({
  preview,
  company,
  creditNote,
  onConfirm,
  onCancel,
}: {
  preview: EmailApplyPreview;
  company: string;
  /** "Uses 1 application credit", or null on an unlimited plan. */
  creditNote: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const undoSeconds = getUndoSeconds();
  return createPortal(
    <PipelineDialog
      title="Send your application by email?"
      description={`Check the email before it goes to ${company}.`}
      icon={MailIcon}
      hue="sky"
      className="max-w-2xl"
      onClose={onCancel}
    >
      <div className="jobs-dialog__body grid gap-3">
        <dl className="grid gap-1.5">
          <Field label="To">{preview.to || 'The employer’s apply address'}</Field>
          <Field label="Replies to">{preview.replyTo || 'Your apply inbox address'}</Field>
          <Field label="Subject">{preview.subject}</Field>
          <Field label="Attachment">
            <span className="inline-flex items-center gap-1">
              <PaperclipIcon className="size-3.5 text-ink3" aria-hidden />
              {preview.attachment}
            </span>
          </Field>
          {preview.coverLetterTitle ? (
            <Field label="Cover letter">{preview.coverLetterTitle} (in the email body)</Field>
          ) : null}
        </dl>
        <pre
          role="region"
          aria-label="Email body"
          tabIndex={0}
          className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md border border-edge bg-panel2/40 p-3 font-sans text-[length:var(--fs-xs)] leading-relaxed text-ink"
        >
          {preview.body}
        </pre>
        <p className="text-[length:var(--fs-xs)] text-ink3">
          {[
            creditNote,
            undoSeconds > 0
              ? `You can undo for ${undoSeconds} seconds after you press Send.`
              : 'It goes out as soon as you press Send.',
            'To change the wording, edit your Vault or the cover letter linked in the kit.',
          ]
            .filter(Boolean)
            .join(' ')}
        </p>
      </div>
      <div className="jobs-dialog__foot">
        <Button type="button" variant="quiet" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" variant="primary" size="sm" onClick={onConfirm}>
          Send application
        </Button>
      </div>
    </PipelineDialog>,
    document.body,
  );
}
