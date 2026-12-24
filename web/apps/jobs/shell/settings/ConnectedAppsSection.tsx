import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRightIcon, BotIcon, Loader2Icon } from 'lucide-react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { ConfirmDialog } from '@linearbits/sdk/ui';
import { useToast } from '@linearbits/shared/ui/toast';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import { formatShortDate } from '@jobs/lib/format';
import { CopyField, LoadingLine, SettingsCard } from './SettingsCard';
import { ASSISTANT_CONNECTORS, permissionSummary } from './assistantPermissions';
import { disconnectApp, listConnectedApps, type ConnectedApp } from './settingsApi';

export function ConnectedAppsSection({ readOnly }: { readOnly: boolean }) {
  const { queryClient } = useAppRuntime();
  const { push: toast } = useToast();
  const sectionRef = useRef<HTMLElement>(null);
  const appsQuery = useQuery(
    {
      queryKey: ['jobs', 'connectedApps'],
      staleTime: 0,
      queryFn: () => listConnectedApps(),
    },
    queryClient,
  );
  const state = appsQuery.data ?? null;
  const error = appsQuery.isError ? 'Could not load your connected assistants.' : null;
  const [selected, setSelected] = useState<ConnectedApp | null>(null);
  const [disconnecting, setDisconnecting] = useState<ReadonlySet<string>>(() => new Set());
  const [blockedAssistant, setBlockedAssistant] = useState<
    (typeof ASSISTANT_CONNECTORS)[number] | null
  >(null);

  const disconnect = (app: ConnectedApp) => {
    setSelected(null);
    if (readOnly || disconnecting.has(app.clientId)) return;
    setDisconnecting((pending) => new Set(pending).add(app.clientId));
    disconnectApp(app.clientId)
      .then(() => {
        queryClient.setQueryData<{ apps: ConnectedApp[]; mcpUrl: string }>(
          ['jobs', 'connectedApps'],
          (s) => (s ? { ...s, apps: s.apps.filter((a) => a.clientId !== app.clientId) } : s),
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
          tabIndex={readOnly ? -1 : 0}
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
          <ArrowUpRightIcon className="size-3.5" aria-hidden />
        </button>
      ))}
    </>
  ) : null;

  return (
    <SettingsCard
      id="connected-apps"
      sectionRef={sectionRef}
      icon={<BotIcon />}
      title="AI assistants"
      lede="Review what each assistant can read and do across LinearBits."
    >
      {state?.mcpUrl && !readOnly ? (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-medium text-ink">MCP server address</h3>
            <div className="flex flex-wrap gap-1.5">{addButtons}</div>
          </div>
          {blockedAssistant ? (
            <p role="status" className="text-[length:var(--fs-xs)] text-ink2">
              Your browser blocked the settings tab.{' '}
              <a
                href={blockedAssistant.url}
                target="_blank"
                rel="noopener noreferrer"
                className="underline"
              >
                Open {blockedAssistant.label} settings
              </a>
            </p>
          ) : null}
          <CopyField label="MCP server address" value={state.mcpUrl} />
          <p className="text-[length:var(--fs-xs)] text-ink2">
            Choose an assistant to copy the address and open its settings. Paste it as a custom
            connector, then sign in to choose permissions. Jobs actions require separate approval.{' '}
            <a href="/profile#integrations" className="underline hover:text-ink">
              Manage Personal Access Tokens, external servers &amp; Playground
            </a>
            .
          </p>
        </div>
      ) : null}
      {error ? (
        <JobsInlineError
          message={error}
          onRetry={() => {
            void appsQuery.refetch();
          }}
        />
      ) : null}
      {state === null ? (
        error ? null : (
          <LoadingLine>Loading connected assistants…</LoadingLine>
        )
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
                tabIndex={0}
                type="button"
                className="jobs-btn-soft"
                disabled={readOnly || disconnecting.has(app.clientId)}
                onClick={() => setSelected(app)}
                aria-label={`Disconnect ${app.clientName}`}
              >
                {disconnecting.has(app.clientId) ? (
                  <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                ) : null}
                Disconnect
              </button>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        restoreFocusTo={sectionRef}
        open={selected !== null && !readOnly}
        title={`Disconnect ${selected?.clientName}?`}
        body="This assistant loses access to your LinearBits data until you connect it again."
        confirmLabel="Disconnect"
        tone="primary"
        onConfirm={() => selected && disconnect(selected)}
        onClose={() => setSelected(null)}
      />
    </SettingsCard>
  );
}
