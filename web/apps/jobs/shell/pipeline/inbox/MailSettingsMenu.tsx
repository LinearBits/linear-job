import { useEffect, useId, useState } from 'react';
import { Loader2, Settings2 } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import {
  MAX_SIGNATURE_LENGTH,
  getMailForwarding,
  getMailSignature,
  saveMailForwarding,
  saveMailSignature,
  type MailForwarding,
} from './mailActionsApi';
import { MailPopover } from './MailPopover';
import { UNDO_SECONDS_CHOICES, getUndoSeconds, setUndoSeconds } from './mailOutbox';
import { mailLabelText } from './mailUi';

const SECTION =
  'grid gap-1.5 border-t border-[var(--jobs-hairline)] px-1.5 pt-2.5 first:border-t-0 first:pt-1';
const TITLE = 'text-[12px] font-semibold text-ink';
const HINT = 'text-[11px] leading-snug text-ink3';

/**
 * Inbox settings in one popover: which mail is copied to the personal inbox,
 * the signature added to new mail and replies, and the undo-send window.
 */
export function MailSettingsMenu({
  onSignatureSaved,
}: {
  onSignatureSaved?: (signature: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <MailPopover
      open={open}
      onClose={() => setOpen(false)}
      label="Inbox settings"
      align="right"
      className="w-[20rem]"
      trigger={(props) => (
        <button
          type="button"
          {...props}
          className="jobs-btn-soft shrink-0"
          aria-label="Inbox settings"
          title="Inbox settings"
          onClick={() => setOpen((value) => !value)}
        >
          <Settings2 className="h-3.5 w-3.5" aria-hidden />
          <span className="max-xl:sr-only">Settings</span>
        </button>
      )}
    >
      {open ? <SettingsBody {...(onSignatureSaved ? { onSignatureSaved } : {})} /> : null}
    </MailPopover>
  );
}

function SettingsBody({ onSignatureSaved }: { onSignatureSaved?: (signature: string) => void }) {
  const ids = useId();
  const [forwarding, setForwarding] = useState<MailForwarding | null>(null);
  const [labels, setLabels] = useState<string[]>([]);
  const [forwardError, setForwardError] = useState<string | null>(null);
  const [savingForward, setSavingForward] = useState(false);
  const [signature, setSignature] = useState<string | null>(null);
  const [savedSignature, setSavedSignature] = useState('');
  const [signatureState, setSignatureState] = useState<'idle' | 'saving' | 'saved' | 'error'>(
    'idle',
  );
  const [undoSeconds, setUndo] = useState(getUndoSeconds);

  useEffect(() => {
    const ctrl = new AbortController();
    getMailForwarding(ctrl.signal)
      .then((out) => {
        if (ctrl.signal.aborted) return;
        setForwarding(out.forwarding);
        setLabels(out.labels);
      })
      .catch((err: unknown) => {
        if (!ctrl.signal.aborted)
          setForwardError(err instanceof Error ? err.message : 'Could not load forwarding');
      });
    getMailSignature(ctrl.signal)
      .then((value) => {
        if (ctrl.signal.aborted) return;
        setSignature(value);
        setSavedSignature(value);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setSignature('');
      });
    return () => ctrl.abort();
  }, []);

  const saveForward = async (next: MailForwarding) => {
    const previous = forwarding;
    setForwarding(next);
    setSavingForward(true);
    setForwardError(null);
    try {
      setForwarding(await saveMailForwarding(next));
    } catch (err) {
      setForwarding(previous);
      setForwardError(err instanceof Error ? err.message : 'Could not save');
    } finally {
      setSavingForward(false);
    }
  };

  const saveSignature = async () => {
    if (signature === null) return;
    setSignatureState('saving');
    try {
      const saved = await saveMailSignature(signature);
      setSignature(saved);
      setSavedSignature(saved);
      setSignatureState('saved');
      onSignatureSaved?.(saved);
    } catch {
      setSignatureState('error');
    }
  };

  return (
    <div className="grid max-h-[70vh] gap-2.5 overflow-y-auto">
      <section className={SECTION} aria-labelledby={`${ids}-sig`}>
        <h3 id={`${ids}-sig`} className={TITLE}>
          Signature
        </h3>
        <p className={HINT}>Added to new mail and replies. You can edit it in each draft.</p>
        {signature === null ? (
          <p className="flex items-center gap-1.5 text-[11.5px] text-ink3">
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> Loading…
          </p>
        ) : (
          <>
            <label htmlFor={`${ids}-sig-input`} className="sr-only">
              Signature
            </label>
            <textarea
              id={`${ids}-sig-input`}
              value={signature}
              maxLength={MAX_SIGNATURE_LENGTH}
              rows={3}
              placeholder={'Priya Shah\nSenior Engineer · linkedin.com/in/priya'}
              onChange={(e) => {
                setSignature(e.target.value);
                setSignatureState('idle');
              }}
              className="w-full resize-y rounded-lg border border-[var(--jobs-hairline)] bg-panel px-2.5 py-1.5 text-[12.5px] leading-snug text-ink outline-none focus:border-edge2"
            />
            <div className="flex items-center justify-between gap-2">
              <span
                className={cn('text-[11px]', signatureState === 'error' ? 'text-bad' : 'text-ink3')}
                role={signatureState === 'error' ? 'alert' : undefined}
              >
                {signatureState === 'saved'
                  ? 'Saved'
                  : signatureState === 'error'
                    ? 'Could not save'
                    : `${signature.length}/${MAX_SIGNATURE_LENGTH}`}
              </span>
              <span className="sr-only" role="status">
                {signatureState === 'saved' ? 'Signature saved' : ''}
              </span>
              <button
                type="button"
                className="jobs-btn-soft"
                disabled={signatureState === 'saving' || signature === savedSignature}
                onClick={() => void saveSignature()}
              >
                {signatureState === 'saving' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                ) : null}
                Save signature
              </button>
            </div>
          </>
        )}
      </section>

      <section className={SECTION} aria-labelledby={`${ids}-undo`}>
        <h3 id={`${ids}-undo`} className={TITLE}>
          Undo send
        </h3>
        <p className={HINT}>How long a sent mail waits so you can take it back.</p>
        <div role="radiogroup" aria-labelledby={`${ids}-undo`} className="flex flex-wrap gap-1">
          {UNDO_SECONDS_CHOICES.map((seconds) => (
            <button
              key={seconds}
              type="button"
              role="radio"
              aria-checked={undoSeconds === seconds}
              onClick={() => {
                setUndoSeconds(seconds);
                setUndo(seconds);
              }}
              className="mx-chip"
              data-hue={undoSeconds === seconds ? 'sky' : undefined}
            >
              {seconds === 0 ? 'Off' : `${seconds}s`}
            </button>
          ))}
        </div>
      </section>

      <section className={SECTION} aria-labelledby={`${ids}-fwd`}>
        <h3 id={`${ids}-fwd`} className={TITLE}>
          Forward to your personal inbox
        </h3>
        <p className={HINT}>Choose which mail also reaches the email on your account.</p>
        {!forwarding ? (
          forwardError ? (
            <p role="alert" className="text-[11.5px] text-bad">
              {forwardError}
            </p>
          ) : (
            <p className="flex items-center gap-1.5 text-[11.5px] text-ink3">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> Loading…
            </p>
          )
        ) : (
          <fieldset className="grid gap-1" disabled={savingForward}>
            <legend className="sr-only">Categories to forward</legend>
            <label className="flex items-center gap-2 text-[12.5px] font-medium text-ink">
              <input
                type="checkbox"
                checked={forwarding.forwardAll}
                onChange={(e) =>
                  void saveForward({
                    forwardAll: e.target.checked,
                    labels: e.target.checked
                      ? forwarding.labels
                      : forwarding.labels.length
                        ? forwarding.labels
                        : ['interview', 'offer'],
                  })
                }
              />
              Forward everything
            </label>
            <div className="ml-1 grid grid-cols-2 gap-x-2 gap-y-1 border-l border-[var(--jobs-hairline)] pl-3">
              {labels.map((label) => (
                <label
                  key={label}
                  className="flex items-center gap-1.5 text-[12px] text-ink2 has-[:disabled]:opacity-50"
                >
                  <input
                    type="checkbox"
                    disabled={forwarding.forwardAll}
                    checked={forwarding.forwardAll || forwarding.labels.includes(label)}
                    onChange={(e) =>
                      void saveForward({
                        forwardAll: false,
                        labels: e.target.checked
                          ? [...forwarding.labels, label]
                          : forwarding.labels.filter((l) => l !== label),
                      })
                    }
                  />
                  <span className="truncate">{mailLabelText(label)}</span>
                </label>
              ))}
            </div>
            {forwardError ? (
              <p role="alert" className="text-[11.5px] text-bad">
                {forwardError}
              </p>
            ) : null}
          </fieldset>
        )}
      </section>
    </div>
  );
}
