import { useId, useRef, useState, type FormEvent } from 'react';
import { AwardIcon, CheckCircle2Icon, Loader2Icon } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { Notice } from '@linearbits/design/components';
import { DialogShortcutHint } from '@linearbits/design/ui/DialogStudio';
import { PipelineDialog, PipelineDialogCancel } from '../PipelineDialog';
import {
  acceptApplicationOffer,
  type AcceptOfferResponse,
} from '@jobs/shell/apply/ai-apply/aiApplyApi';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { TextTemplateTools } from '@jobs/shell/hub/templates/TextTemplateTools';
import { ACCEPT_NOTE_TEMPLATES } from './applicationNoteTemplates';
import {
  applicationCompany,
  applicationTemplateContext,
  applicationTitle,
} from './applicationText';

/** The server cuts notes past this length without saying so. */
const NOTES_MAX_LENGTH = 20_000;

export function AcceptOfferDialog({
  app,
  otherOpenCount,
  onAccepted,
  onClose,
}: {
  app: Application;
  otherOpenCount: number;
  onAccepted: (result: AcceptOfferResponse) => void;
  onClose: () => void;
}) {
  const [pauseAIApply, setPauseAIApply] = useState(true);
  const [withdrawOtherOpen, setWithdrawOtherOpen] = useState(false);
  const [notes, setNotes] = useState(app.notes || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);

  const title = applicationTitle(app);
  const company = applicationCompany(app);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await acceptApplicationOffer(app.id, {
        pauseAIApply,
        withdrawOtherOpen,
        ...(notes.trim() !== (app.notes || '').trim() ? { notes: notes.trim() } : {}),
      });
      onAccepted(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record offer acceptance.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <PipelineDialog
      title="Accept offer"
      description={`${title} at ${company} will be marked hired.`}
      icon={AwardIcon}
      hue="amber"
      loading={busy}
      onClose={onClose}
      dirty={notes !== (app.notes || '')}
      discardBody="Your notes on this offer have not been saved."
      busy={busy}
      onSubmitShortcut={() => formRef.current?.requestSubmit()}
      shortcutHint={<DialogShortcutHint label="to accept" className="hidden sm:inline-flex" />}
      footer={
        <>
          <PipelineDialogCancel />
          <Button type="submit" form={formId} variant="primary" size="sm" disabled={busy}>
            {busy ? (
              <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <CheckCircle2Icon className="h-3.5 w-3.5" aria-hidden />
            )}
            Accept offer
          </Button>
        </>
      }
    >
      <form
        ref={formRef}
        id={formId}
        onSubmit={(event) => void handleSubmit(event)}
        className="grid gap-2.5"
      >
          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-edge bg-panel2/40 p-3">
            <input
              type="checkbox"
              checked={pauseAIApply}
              disabled={busy}
              onChange={(e) => setPauseAIApply(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
            />
            <span className="grid gap-0.5 text-xs">
              <span className="font-medium text-ink">
                Pause AI Apply &amp; cancel pending queue
              </span>
              <span className="text-ink3">No more applications go out automatically.</span>
            </span>
          </label>

          {otherOpenCount > 0 ? (
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-edge bg-panel2/40 p-3">
              <input
                type="checkbox"
                checked={withdrawOtherOpen}
                disabled={busy}
                onChange={(e) => setWithdrawOtherOpen(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
              />
              <span className="grid gap-0.5 text-xs">
                <span className="font-medium text-ink">
                  Withdraw {otherOpenCount} other open application{otherOpenCount === 1 ? '' : 's'}
                </span>
                <span className="text-ink3">
                  Other roles in Saved, In progress, Applied, Interviewing and Offer move to Withdrawn.
                </span>
              </span>
            </label>
          ) : null}

          <label className="grid gap-1 text-xs font-medium text-ink2">
            Notes (optional)
            <textarea
              name="offerNotes"
              rows={3}
              value={notes}
              disabled={busy}
              maxLength={NOTES_MAX_LENGTH}
              placeholder="Pay: $124,000 a year. Start: March 2. Pay review promised after six months."
              onChange={(e) => setNotes(e.target.value)}
              className="w-full rounded-theme border border-edge bg-panel p-2.5 text-sm font-normal text-ink placeholder:text-ink3 focus:border-edge2 focus:outline-none focus:ring-2 focus:ring-[var(--jh-glow)]"
            />
          </label>
          <TextTemplateTools
            surface="offer-accept-notes"
            templates={ACCEPT_NOTE_TEMPLATES}
            context={applicationTemplateContext(app)}
            noun="notes"
            value={notes}
            onChange={setNotes}
            maxLength={NOTES_MAX_LENGTH}
            disabled={busy}
            label="Note templates"
          />

          {error ? <Notice compact badge="Not saved" badgeTone="warning" title={error} /> : null}
      </form>
    </PipelineDialog>
  );
}
