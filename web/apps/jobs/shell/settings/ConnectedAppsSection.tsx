import { useEffect, useState } from 'react';
import { ArrowUpRight, Bot, Loader2 } from 'lucide-react';
import { useToast } from '@linearbits/shared/ui/toast';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import { formatShortDate } from '@jobs/lib/format';
import { CopyField, LoadingLine, SettingsCard } from './SettingsCard';
import { ASSISTANT_CONNECTORS, permissionSummary } from './assistantPermissions';
import { disconnectApp, listConnectedApps, type ConnectedApp } from './settingsApi';

export function ConnectedAppsSection({ readOnly }: { readOnly: boolean }) {
  const { push: toast } = useToast();
  const [state, setState] = useState<{ apps: ConnectedApp[]; mcpUrl: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState<ReadonlySet<string>>(() => new Set());
  const [blockedAssistant, setBlockedAssistant] = useState<
    (typeof ASSISTANT_CONNECTORS)[number] | null
  >(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setError(null);
    listConnectedApps()
      .then((res) => alive && setState(res))
      .catch(() => alive && setError('Could not load your connected assistants.'));
    return () => {
      alive = false;
    };
  }, [attempt]);

  const disconnect = (app: ConnectedApp) => {
    if (disconnecting.has(app.clientId)) return;
    if (
      !window.confirm(
        `Disconnect ${app.clientName}? It loses access to LinearBits until you connect it again.`,
      )
    ) {
      return;
    }
    setDisconnecting((pending) => new Set(pending).add(app.clientId));
    disconnectApp(app.clientId)
      .then(() => {
        setState((s) =>
          s ? { ...s, apps: s.apps.filter((a) => a.clientId !== app.clientId) } : s,
        );
        toast(`${app.clientName} is disconnected.`, 'info');
      })
      .catch(() => toast('Could not disconnect. Try again.', 'bad'))
      .finally(() =>
        setDisconnecting((pending) => {
          const remaining = new Set(pending);
          remaining.delete(app.clientId);
          return remaining;
        }),
      );
  };

  const mcpUrl = state?.mcpUrl ?? '';
  const addButtons = mcpUrl ? (
    <>
      {ASSISTANT_CONNECTORS.map((assistant) => (
        <button
          key={assistant.id}
          type="button"
          className="jobs-btn-soft"
          disabled={readOnly}
          onClick={() => {
            const win = window.open(assistant.url, `linearbits_mcp_${assistant.id}`);
            setBlockedAssistant(win ? null : assistant);
            try {
              win?.focus();
            } catch {
              // Cross-origin focus can be refused; the tab is still open.
            }
            const done = () =>
              toast(
                win
                  ? `Address copied. In ${assistant.label}, add a custom connector and paste it.`
                  : 'Address copied. Use the settings link to continue.',
                'info',
              );
            if (!navigator.clipboard?.writeText) {
              toast('Copy the server address below, then paste it as a connector.', 'info');
              return;
            }
            void navigator.clipboard
              .writeText(mcpUrl)
              .then(done, () =>
                toast('Copy the server address below, then paste it as a connector.', 'info'),
              );
          }}
        >
          Add to {assistant.label}
          <ArrowUpRight className="size-3.5" aria-hidden />
        </button>
      ))}
    </>
  ) : null;

  return (
    <SettingsCard
      id="connected-apps"
      icon={<Bot />}
      title="AI assistants"
      lede="Add LinearBits as a custom MCP server. Choose an assistant to copy the address and open its settings, or paste the address into another client."
      action={addButtons}
    >
      {state?.mcpUrl ? (
        <>
          {blockedAssistant ? (
            <p role="status" className="text-[length:var(--fs-xs)] text-ink2">
              Your browser blocked the settings tab.{' '}
              <a href={blockedAssistant.url} target="_blank" rel="noreferrer" className="underline">
                Open {blockedAssistant.label} settings
              </a>
            </p>
          ) : null}
          <CopyField label="MCP server address" value={state.mcpUrl} />
          <p className="text-[length:var(--fs-xs)] text-ink2">
            Sign in to LinearBits and choose what to share. You can opt in to Jobs actions
            separately.
          </p>
        </>
      ) : null}
      {error ? (
        <JobsInlineError message={error} onRetry={() => setAttempt((n) => n + 1)} />
      ) : state === null ? (
        <LoadingLine>Loading connected assistants…</LoadingLine>
      ) : state.apps.length === 0 ? (
        <p className="text-[length:var(--fs-xs)] text-ink3">No assistants connected yet.</p>
      ) : (
        <ul
          aria-label="Connected assistants"
          className="flex flex-col divide-y divide-edge rounded-md border border-edge"
        >
          {state.apps.map((app) => (
            <li
              key={app.clientId}
              className="flex flex-wrap items-center gap-2 px-3 py-2 text-[length:var(--fs-xs)]"
            >
              <span className="min-w-[min(12rem,100%)] flex-1">
                <span
                  title={app.clientName}
                  className="block font-medium text-ink [overflow-wrap:anywhere]"
                >
                  {app.clientName}
                </span>
                <span className="block text-ink2 [overflow-wrap:anywhere]">
                  {permissionSummary(app.scopes)}
                </span>
                <span className="block text-ink3">
                  {[
                    app.connectedAt && formatShortDate(app.connectedAt, { invalid: '' })
                      ? `connected ${formatShortDate(app.connectedAt)}`
                      : '',
                    app.lastUsedAt && formatShortDate(app.lastUsedAt, { invalid: '' })
                      ? `last used ${formatShortDate(app.lastUsedAt)}`
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
              <button
                type="button"
                className="jobs-btn-danger"
                disabled={readOnly || disconnecting.has(app.clientId)}
                onClick={() => disconnect(app)}
                aria-label={`Disconnect ${app.clientName}`}
              >
                {disconnecting.has(app.clientId) ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                ) : null}
                Disconnect
              </button>
            </li>
          ))}
        </ul>
      )}
    </SettingsCard>
  );
}
