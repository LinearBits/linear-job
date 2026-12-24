import { useEffect, useId, useState } from 'react';
import { Loader2Icon, MailCheckIcon } from 'lucide-react';
import { requestConfirm } from '@/lib/chrome/confirmDialogStore';
import { cn } from '@linearbits/shared/ui/cn';
import { Dialog, btnCls, Field, inputCls, primaryBtnCls } from './host';
import type { EmailApplyResolution, OutboxItem } from './jobsAdminApi';

const NOTE_MAX = 2000;

const CHOICES: readonly { value: EmailApplyResolution; label: string; detail: string }[] = [
  {
    value: 'confirmed_sent',
    label: 'It was sent',
    detail:
      'The provider log shows the email went out. The application stays applied and the credit stays spent.',
  },
  {
    value: 'confirmed_not_sent',
    label: 'It was not sent',
    detail:
      'Nothing left the provider. The application goes back to saved so the member can apply again, and their Jobs credit is refunded.',
  },
];

/**
 * Settles an email application whose delivery is unknown. Retrying is refused
 * for these — a second send would apply twice — so the operator records what
 * actually happened, with a note the resolution audit keeps.
 */
export function ResolveEmailApplyDialog({
  item,
  onClose,
  onResolve,
}: {
  item: OutboxItem | null;
  onClose: () => void;
  onResolve: (
    item: OutboxItem,
    input: { resolution: EmailApplyResolution; providerId: string; note: string },
  ) => Promise<string | null>;
}) {
  const [resolution, setResolution] = useState<EmailApplyResolution | ''>('');
  const [providerId, setProviderId] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const groupId = useId();

  useEffect(() => {
    if (!item) return;
    setResolution('');
    setProviderId('');
    setNote('');
    setBusy(false);
    setError('');
  }, [item]);

  const ready = resolution !== '' && note.trim() !== '';

  const close = async () => {
    if (busy) return;
    if (note.trim() || providerId.trim()) {
      const discard = await requestConfirm({
        title: 'Discard changes?',
        body: 'This resolution has not been recorded.',
        confirmLabel: 'Discard changes',
        cancelLabel: 'Keep editing',
      });
      if (!discard) return;
    }
    onClose();
  };

  const submit = async () => {
    if (!item || !resolution) {
      setError('Choose what happened to the email.');
      return;
    }
    if (!note.trim()) {
      setError('Add a note: what you checked and what it showed.');
      return;
    }
    setBusy(true);
    setError('');
    // The provider id field only shows under "sent"; one typed there before
    // switching to "not sent" must not land in that resolution's audit row.
    const failure = await onResolve(item, {
      resolution,
      providerId: resolution === 'confirmed_sent' ? providerId : '',
      note,
    });
    setBusy(false);
    if (failure) setError(failure);
    else onClose();
  };

  return (
    <Dialog
      open={item !== null}
      onClose={() => void close()}
      icon={MailCheckIcon}
      title="Resolve email application"
      description={item ? `${item.subject || 'Application email'} → ${item.toAddress}` : ''}
      width="max-w-lg"
      footer={
        <>
          <button
            tabIndex={busy ? -1 : 0}
            type="button"
            className={btnCls}
            disabled={busy}
            onClick={() => void close()}
          >
            Cancel
          </button>
          <button
            tabIndex={busy || !ready ? -1 : 0}
            type="button"
            className={primaryBtnCls}
            disabled={busy || !ready}
            onClick={() => void submit()}
          >
            {busy ? <Loader2Icon className="h-3.5 w-3.5 animate-spin" /> : null}
            Record resolution
          </button>
        </>
      }
    >
      <div className="space-y-3">
        {item?.lastError ? (
          <p className="rounded-lg border border-edge bg-[color:color-mix(in_srgb,var(--surface-2)_40%,transparent)] px-2.5 py-1.5 text-[11px] text-ink2">
            <span className="font-semibold text-ink3">Last error: </span>
            {item.lastError}
          </p>
        ) : null}
        <fieldset className="space-y-1.5">
          <legend id={groupId} className="mb-1 text-[11px] font-semibold text-ink3">
            What happened to the email?
          </legend>
          {CHOICES.map((choice) => (
            <label
              key={choice.value}
              className={cn(
                'flex cursor-pointer gap-2 rounded-lg border px-2.5 py-2 text-xs transition',
                resolution === choice.value
                  ? 'border-[color:color-mix(in_srgb,var(--accent)_55%,transparent)] bg-[color:color-mix(in_srgb,var(--accent)_8%,transparent)]'
                  : 'border-edge hover:border-[color:color-mix(in_srgb,var(--accent)_35%,transparent)]',
              )}
            >
              <input
                type="radio"
                name={groupId}
                value={choice.value}
                checked={resolution === choice.value}
                onChange={() => setResolution(choice.value)}
                className="mt-0.5"
              />
              <span>
                <span className="block font-semibold text-ink">{choice.label}</span>
                <span className="block text-[11px] leading-4 text-ink3">{choice.detail}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {resolution === 'confirmed_sent' ? (
          <Field label="Provider message id" hint="Optional. From the email provider’s log.">
            <input
              className={cn(inputCls, 'font-mono')}
              value={providerId}
              onChange={(event) => setProviderId(event.target.value)}
              maxLength={500}
              autoComplete="off"
              spellCheck={false}
            />
          </Field>
        ) : null}
        <Field
          label="Note"
          required
          hint="Kept with the resolution: what you checked and what it showed."
        >
          <textarea
            className={cn(inputCls, 'min-h-20')}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            maxLength={NOTE_MAX}
            rows={3}
          />
        </Field>
        {error ? (
          <p role="alert" className="text-xs text-bad">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
