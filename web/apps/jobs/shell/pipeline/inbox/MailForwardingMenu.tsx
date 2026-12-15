import { useEffect, useId, useRef, useState } from 'react';
import { Forward, Loader2 } from 'lucide-react';
import {
  getMailForwarding,
  MAIL_LABEL_TEXT,
  saveMailForwarding,
  type MailForwarding,
} from './mailActionsApi';

/**
 * Which apply-inbox mail is copied to the candidate's personal inbox:
 * everything (the default) or only the categories they tick.
 */
export function MailForwardingMenu() {
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState<MailForwarding | null>(null);
  const [labels, setLabels] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (open) {
      panelRef.current?.focus();
    } else if (wasOpen.current) {
      triggerRef.current?.focus();
    }
    wasOpen.current = open;
  }, [open]);

  // Once the settings load, the first checkbox takes focus.
  const loaded = settings !== null;
  useEffect(() => {
    if (open && loaded) panelRef.current?.querySelector<HTMLElement>('input')?.focus();
  }, [open, loaded]);

  useEffect(() => {
    if (!open || settings) return;
    const ctrl = new AbortController();
    getMailForwarding(ctrl.signal)
      .then((out) => {
        if (ctrl.signal.aborted) return;
        setSettings(out.forwarding);
        setLabels(out.labels);
      })
      .catch((err: unknown) => {
        if (!ctrl.signal.aborted)
          setError(err instanceof Error ? err.message : 'Could not load forwarding');
      });
    return () => ctrl.abort();
  }, [open, settings]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClick);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClick);
    };
  }, [open]);

  const save = async (next: MailForwarding) => {
    const previous = settings;
    setSettings(next);
    setSaving(true);
    setError(null);
    try {
      setSettings(await saveMailForwarding(next));
    } catch (err) {
      setSettings(previous);
      setError(err instanceof Error ? err.message : 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        className="jobs-btn-soft shrink-0"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
      >
        <Forward className="h-3.5 w-3.5" aria-hidden />
        Forwarding
      </button>
      {open ? (
        <div
          ref={panelRef}
          tabIndex={-1}
          id={panelId}
          role="dialog"
          aria-label="Forward to your personal inbox"
          className="absolute right-0 z-30 mt-1.5 w-72 rounded-xl border border-[var(--jobs-hairline)] bg-panel p-3 shadow-theme-md"
        >
          <p className="text-[length:var(--fs-xs)] font-semibold text-ink">
            Forward to your personal inbox
          </p>
          <p className="mb-2 text-[length:var(--fs-2xs)] text-ink3">
            Choose which mail also reaches the email on your account.
          </p>
          {!settings ? (
            error ? (
              <p role="alert" className="text-[length:var(--fs-2xs)] text-bad">
                {error}
              </p>
            ) : (
              <p className="flex items-center gap-1.5 text-[length:var(--fs-2xs)] text-ink3">
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                Loading…
              </p>
            )
          ) : (
            <fieldset className="flex flex-col gap-1.5" disabled={saving}>
              <legend className="sr-only">Categories to forward</legend>
              <label className="flex items-center gap-2 text-[length:var(--fs-xs)] font-medium text-ink">
                <input
                  type="checkbox"
                  checked={settings.forwardAll}
                  onChange={(e) =>
                    void save({
                      forwardAll: e.target.checked,
                      labels: e.target.checked
                        ? settings.labels
                        : settings.labels.length
                          ? settings.labels
                          : ['interview', 'offer'],
                    })
                  }
                />
                Forward everything
              </label>
              <div className="ml-1 grid gap-1 border-l border-[var(--jobs-hairline)] pl-3">
                {labels.map((label) => (
                  <label
                    key={label}
                    className="flex items-center gap-2 text-[length:var(--fs-xs)] text-ink2 has-[:disabled]:opacity-50"
                  >
                    <input
                      type="checkbox"
                      disabled={settings.forwardAll}
                      checked={settings.forwardAll || settings.labels.includes(label)}
                      onChange={(e) =>
                        void save({
                          forwardAll: false,
                          labels: e.target.checked
                            ? [...settings.labels, label]
                            : settings.labels.filter((l) => l !== label),
                        })
                      }
                    />
                    {MAIL_LABEL_TEXT[label] ?? label}
                  </label>
                ))}
              </div>
              {error ? (
                <p role="alert" className="text-[length:var(--fs-2xs)] text-bad">
                  {error}
                </p>
              ) : null}
            </fieldset>
          )}
        </div>
      ) : null}
    </div>
  );
}
