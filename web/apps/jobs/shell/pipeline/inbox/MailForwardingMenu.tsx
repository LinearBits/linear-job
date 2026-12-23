import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { LIVE_READ } from '@jobs/platform/api/liveRead';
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
  const runtime = useAppRuntime();
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const first = useRef<HTMLInputElement>(null);

  const forwardingQuery = useQuery(
    {
      queryKey: ['jobs', 'mail-forwarding'],
      queryFn: ({ signal }) => getMailForwarding(signal),
      ...LIVE_READ,
    },
    runtime.queryClient,
  );
  const settings = forwardingQuery.data?.forwarding ?? null;
  const labels = forwardingQuery.data?.labels ?? [];
  const failed =
    saveFailed || (!settings && forwardingQuery.isError && !forwardingQuery.isFetching);
  const loaded = settings !== null;
  useEffect(() => {
    if (focusOnLoad && loaded) first.current?.focus();
  }, [focusOnLoad, loaded]);

  if (!settings) {
    return failed ? (
      <JobsInlineError
        message="Could not load forwarding settings."
        onRetry={() => {
          void forwardingQuery.refetch();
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
    const previous = forwardingQuery.data;
    runtime.queryClient.setQueryData(['jobs', 'mail-forwarding'], {
      forwarding: next,
      labels,
    });
    setSaving(true);
    setSaveFailed(false);
    try {
      const saved = await saveMailForwarding(next);
      runtime.queryClient.setQueryData(['jobs', 'mail-forwarding'], {
        forwarding: saved,
        labels,
      });
    } catch {
      if (previous) runtime.queryClient.setQueryData(['jobs', 'mail-forwarding'], previous);
      setSaveFailed(true);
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
