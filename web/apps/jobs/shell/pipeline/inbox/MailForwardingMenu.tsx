import { useEffect, useRef, useState } from 'react';
import { ForwardIcon } from 'lucide-react';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';
import { getMailForwarding, saveMailForwarding, type MailForwarding } from './mailActionsApi';
import { mailLabelText } from './mailUi';

export function MailForwardingMenu() {
  return (
    <FilterDropdown
      label="Forwarding"
      panelAriaLabel="Forward to your personal inbox"
      icon={ForwardIcon}
      align="end"
      width={320}
    >
      {() => (
        <div className="flex min-w-0 flex-col gap-2 p-3 text-xs">
          <h3 className="font-semibold text-ink">Forward to your personal inbox</h3>
          <p className="text-ink3">Choose which messages to send to your account email.</p>
          <MailForwardingFields focusOnLoad />
        </div>
      )}
    </FilterDropdown>
  );
}

export function MailForwardingFields({ focusOnLoad = false }: { focusOnLoad?: boolean }) {
  const [settings, setSettings] = useState<MailForwarding | null>(null);
  const [labels, setLabels] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const first = useRef<HTMLInputElement>(null);
  const loaded = settings !== null;
  useEffect(() => {
    if (focusOnLoad && loaded) first.current?.focus();
  }, [focusOnLoad, loaded]);

  useEffect(() => {
    const ctrl = new AbortController();
    getMailForwarding(ctrl.signal)
      .then((out) => {
        if (ctrl.signal.aborted) return;
        setSettings(out.forwarding);
        setLabels(out.labels);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setFailed(true);
      });
    return () => ctrl.abort();
  }, [attempt]);

  if (!settings) {
    return failed ? (
      <JobsInlineError
        message="Could not load forwarding settings."
        onRetry={() => {
          setFailed(false);
          setAttempt((value) => value + 1);
        }}
      />
    ) : (
      <p role="status" className="text-xs text-ink3">
        Loading forwarding settings…
      </p>
    );
  }

  const save = async (next: MailForwarding) => {
    if (saving) return;
    setSettings(next);
    setSaving(true);
    setFailed(false);
    try {
      setSettings(await saveMailForwarding(next));
    } catch {
      setSettings(settings);
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <fieldset className="grid min-w-0 gap-1.5 text-xs" disabled={saving} aria-busy={saving}>
      <legend className="sr-only">Categories to forward</legend>
      <label className="flex items-center gap-2 font-medium text-ink pointer-coarse:min-h-11">
        <input
          ref={first}
          type="checkbox"
          checked={settings.forwardAll}
          onChange={(e) =>
            void save({
              forwardAll: e.target.checked,
              labels:
                e.target.checked || settings.labels.length
                  ? settings.labels
                  : ['interview', 'offer'],
            })
          }
        />
        Forward everything
      </label>
      <div className="ms-1 grid grid-cols-[repeat(auto-fit,minmax(min(7rem,100%),1fr))] gap-x-2 gap-y-1 border-s border-edge ps-3">
        {labels.map((label) => (
          <label
            key={label}
            className="flex items-center gap-1.5 text-ink2 has-[:disabled]:opacity-60 pointer-coarse:min-h-11"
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
            <span className="min-w-0 [overflow-wrap:anywhere]">{mailLabelText(label)}</span>
          </label>
        ))}
      </div>
      {failed && (
        <JobsInlineError message="Could not save forwarding settings. Choose the categories again." />
      )}
    </fieldset>
  );
}
