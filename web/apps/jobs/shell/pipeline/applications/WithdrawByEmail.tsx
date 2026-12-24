import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { Loader2Icon, MailXIcon } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { Notice } from '@linearbits/design/components';
import { useToast } from '@linearbits/shared/ui/toast';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { MenuItem } from '@jobs/shell/hub/shared/JobsCondense';
import { PipelineDialog, PipelineDialogCancel } from '../PipelineDialog';
import { getUndoSeconds, queueMailSend } from '../inbox/mailOutbox';

/** A withdrawal always gets an undo window, even when mail sends at once. */
export const WITHDRAWAL_MIN_UNDO_MS = 5_000;
import { applicationCompany, applicationTitle } from './applicationText';
import {
  WITHDRAWAL_MESSAGE_MAX,
  canWithdrawByEmail,
  previewWithdrawalEmail,
  withdrawApplicationByEmail,
  type WithdrawalPreview,
} from './withdrawByEmailApi';

const FIELD =
  'w-full rounded-theme border border-edge bg-panel p-2.5 text-sm font-normal text-ink placeholder:text-ink3 focus:border-edge2 focus:outline-none focus:ring-2 focus:ring-[var(--jh-glow)]';

/**
 * Queues a withdrawal that the server sends at once, behind the mail outbox's
 * undo window: the outbox bar counts it down with Undo. `message` empty sends
 * the standard letter.
 */
export function queueWithdrawal(input: {
  app: Application;
  to: string;
  message: string;
  onSent: (to: string) => void;
  onUndo: () => void;
  runtime?: AppRuntime;
}): string {
  const company = applicationCompany(input.app);
  return queueMailSend(
    {
      label: `Withdrawal to ${company || input.to}`,
      run: async () => {
        const result = await withdrawApplicationByEmail(input.app.id, input.message);
        if (!result.ok) throw Object.assign(new Error(result.error), { status: result.status });
        return result;
      },
      onSent: (result) => input.onSent(result.to || input.to),
      onUndo: input.onUndo,
      delayMs: Math.max(WITHDRAWAL_MIN_UNDO_MS, getUndoSeconds() * 1000),
    },
    input.runtime,
  );
}

/**
 * Confirms a withdrawal by email from the server's own preview: who it goes
 * to, from which address, and the letter, which the candidate may rewrite.
 */
export function WithdrawByEmailDialog({
  app,
  onClose,
  onQueued,
}: {
  app: Application;
  onClose: () => void;
  /** The candidate confirmed: send `message` ('' = the standard letter) to `to`. */
  onQueued: (to: string, message: string) => void;
}) {
  const runtime = useAppRuntime();
  const [editedBody, setEditedBody] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const title = applicationTitle(app);
  const company = applicationCompany(app);

  const previewQuery = useQuery(
    {
      queryKey: ['jobs', 'withdraw-preview', app.id],
      queryFn: async () => {
        const result = await previewWithdrawalEmail(app.id);
        if (!result.ok) throw new Error(result.error);
        return result.preview;
      },
      staleTime: 0,
    },
    runtime.queryClient,
  );
  const preview: WithdrawalPreview | null = previewQuery.data ?? null;
  const loading = previewQuery.isPending;
  const body = editedBody ?? preview?.body ?? '';
  const error =
    submitError ?? (previewQuery.error instanceof Error ? previewQuery.error.message : null);
  const edited = preview !== null && body.trim() !== preview.body.trim();
  const tooLong = body.trim().length > WITHDRAWAL_MESSAGE_MAX;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!preview || busy || tooLong || !body.trim()) return;
    setSubmitError(null);
    if (!edited) {
      onQueued(preview.to, '');
      return;
    }
    // A rewritten letter is checked first (placeholders, length) so it is not refused after Undo ran out.
    setBusy(true);
    const checked = await previewWithdrawalEmail(app.id, body);
    setBusy(false);
    if (!checked.ok) {
      setSubmitError(checked.error);
      return;
    }
    onQueued(checked.preview.to, body);
  };

  return (
    <PipelineDialog
      title="Withdraw by email"
      description={`Tell ${company || 'the employer'} you are withdrawing from ${title}.`}
      icon={MailXIcon}
      onClose={onClose}
      dirty={edited}
      discardBody="Your changes to this email have not been sent."
      busy={busy}
    >
      <form onSubmit={(event) => void submit(event)} className="grid">
        <div className="jobs-dialog__body grid gap-2.5">
          {loading ? (
            <p className="flex items-center gap-2 text-xs text-ink3" role="status">
              <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
              Preparing the email…
            </p>
          ) : preview ? (
            <>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                <dt className="text-ink3">To</dt>
                <dd className="min-w-0 truncate font-medium text-ink">{preview.to}</dd>
                <dt className="text-ink3">From</dt>
                <dd className="min-w-0 truncate text-ink2">{preview.from}</dd>
                <dt className="text-ink3">Subject</dt>
                <dd className="min-w-0 truncate text-ink2">{preview.subject}</dd>
              </dl>
              <label className="grid gap-1 text-xs font-medium text-ink2">
                Message
                <textarea
                  rows={8}
                  value={body}
                  disabled={busy}
                  maxLength={WITHDRAWAL_MESSAGE_MAX + 200}
                  onChange={(event) => {
                    setEditedBody(event.target.value);
                    if (submitError) setSubmitError(null);
                  }}
                  className={FIELD}
                />
              </label>
              <p className="text-xs text-ink3">
                This application moves to Withdrawn and any AI Apply run still open for it is
                canceled. You can undo for a few seconds after you send; after that the email is
                gone.
              </p>
            </>
          ) : null}
          {tooLong ? (
            <p className="text-xs text-bad" role="alert">
              Keep the message under {WITHDRAWAL_MESSAGE_MAX.toLocaleString()} characters.
            </p>
          ) : null}
          {error ? <Notice compact badge="Not sent" badgeTone="warning" title={error} /> : null}
        </div>
        <div className="jobs-dialog__foot">
          <PipelineDialogCancel />
          <Button
            type="submit"
            variant="danger"
            size="sm"
            disabled={!preview || busy || tooLong || !body.trim()}
          >
            {busy ? (
              <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <MailXIcon className="h-3.5 w-3.5" aria-hidden />
            )}
            Send withdrawal
          </Button>
        </div>
      </form>
    </PipelineDialog>
  );
}

/**
 * "Withdraw by email" for an application's More menu: the menu item (only
 * where the employer already has the application) and its confirm dialog.
 */
export function useWithdrawByEmail(app: Application, enabled: boolean, onWithdrawn?: () => void) {
  const runtime = useAppRuntime();
  const { push } = useToast();
  const [open, setOpen] = useState(false);
  const offered = enabled && canWithdrawByEmail(app);
  return {
    menuItem: (close: () => void) =>
      offered ? (
        <MenuItem
          icon={MailXIcon}
          label="Withdraw by email…"
          hint="Tell the employer from your apply inbox"
          opensDialog
          close={close}
          onClick={() => setOpen(true)}
        />
      ) : null,
    dialog:
      open && offered ? (
        <WithdrawByEmailDialog
          app={app}
          onClose={() => setOpen(false)}
          onQueued={(to, message) => {
            setOpen(false);
            queueWithdrawal({
              app,
              to,
              message,
              onSent: (sentTo) => {
                push(`Withdrawal sent to ${sentTo}. Marked withdrawn.`, 'good');
                onWithdrawn?.();
              },
              onUndo: () => push('Withdrawal not sent.', 'info'),
              runtime,
            });
          }}
        />
      ) : null,
  };
}
