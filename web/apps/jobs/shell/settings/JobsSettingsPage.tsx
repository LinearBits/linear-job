import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  Bot,
  CreditCard,
  Download,
  HelpCircle,
  Layers,
  Loader2,
  MessageCircle,
  Rocket,
  Settings,
  Workflow,
} from 'lucide-react';
import { apiUrl } from '@linearbits/shared/api/request';
import { ProductAuthGate } from '@/shell/auth/ProductAuthGate';
import { useFeatureFlag } from '@/platform/config/useSiteConfigFeatures';
import { useAuth } from '@/platform/session/authContext';
import { useToast } from '@linearbits/shared/ui/toast';
import { pagePath } from '@/lib/navigation/appRoute';
import { JobsNotificationPreferencesSection } from '@/surfaces/account/profile/JobsNotificationPreferencesSection';
import { JobsCommandRow } from '@jobs/design/components/JobsCommandRow';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { APPLY_CARDS, JOBS_PATHS } from '@jobs/jobsPaths';
import { formatShortDate } from '@jobs/lib/format';
import { JobsPageFallback } from '@jobs/shell/layout/JobsPageFallback';
import { JobsScrollFrame } from '@jobs/shell/layout/JobsSectionFrame';
import { applicationsExportPath } from '@jobs/shell/jobs/data/featuresApi';
import { PipelineLifecycleForm } from '@jobs/shell/pipeline/applications/PipelineLifecycleSettings';
import { openRolesDialog } from '@jobs/shell/roles/rolesDialogStore';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import { SettingsLayout, type SettingsNavigationGroup } from './SettingsLayout';
import { ApplyInboxSection } from './ApplyInboxSection';
import { JobsAIKeysSection } from './JobsAIKeysSection';
import { CompanionSettingsCard, useCompanionSettingsVisible } from './CompanionSettingsCard';
import { DeviceDataSection } from './DeviceDataSection';
import { WorkspacePreferencesSection } from './WorkspacePreferencesSection';
import { useScrollToHashCard } from '../apply/ApplyCard';
import { CopyField, LoadingLine, SettingsCard } from './SettingsCard';
import {
  createTelegramLinkCode,
  disconnectApp,
  getTelegram,
  listConnectedApps,
  unlinkTelegram,
  updateTelegram,
  type ConnectedApp,
  type TelegramStatus,
} from './settingsApi';

/** Plan and credits (on the account page) and the data exports, as one small section. */
function AccountSection({ readOnly }: { readOnly: boolean }) {
  const files = [
    { href: applicationsExportPath('csv'), name: 'applications.csv', label: 'Applications · CSV' },
    {
      href: applicationsExportPath('json'),
      name: 'applications.json',
      label: 'Applications · JSON',
    },
    { href: '/api/jobs/mail/export', name: 'apply-inbox.csv', label: 'Apply inbox mail · CSV' },
    // The member's mail stays private while impersonating.
  ].filter((file) => !readOnly || file.name !== 'apply-inbox.csv');
  return (
    <SettingsCard
      id="export"
      icon={<CreditCard />}
      title="Plan and data"
      lede="Plan, AI Apply credits and invoices live on your account page."
    >
      <div className="flex flex-wrap items-center gap-2">
        <a href={`${pagePath('profile')}#billing`} className="jobs-btn-soft">
          Manage plan and credits
        </a>
        <MoreMenu label="Download your data" icon={Download} hue="cyan" width={248}>
          {(close) =>
            files.map((file) => (
              <MenuItem
                key={file.name}
                icon={Download}
                label={file.label}
                href={apiUrl(file.href)}
                download={file.name}
                close={close}
              />
            ))
          }
        </MoreMenu>
      </div>
    </SettingsCard>
  );
}

/** Each assistant's connector settings, where a custom MCP server is added. */
const ASSISTANT_CONNECTORS: ReadonlyArray<{ id: string; label: string; url: string }> = [
  { id: 'claude', label: 'Claude', url: 'https://claude.ai/settings/connectors' },
  { id: 'chatgpt', label: 'ChatGPT', url: 'https://chatgpt.com/#settings/Connectors' },
];

function ConnectedAppsSection({ readOnly }: { readOnly: boolean }) {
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
        `Disconnect ${app.clientName}? It loses access to your jobs until you connect it again.`,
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
      lede="Use your jobs from Claude or ChatGPT. We copy the address and open their connector settings."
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
              <span className="min-w-0 flex-1">
                <span
                  title={app.clientName}
                  className="block font-medium text-ink [overflow-wrap:anywhere]"
                >
                  {app.clientName}
                </span>
                <span className="block truncate text-ink3">
                  {[
                    app.scopes.includes('jobs:write') ? 'Can read and act' : 'Can read',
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

const HOURS = Array.from({ length: 24 }, (_, h) => h);

/** "08:00 UTC (9:00 AM your time)": the summary runs on UTC, people think in local time. */
function utcHourLabel(hour: number): string {
  const utc = `${String(hour).padStart(2, '0')}:00 UTC`;
  const at = new Date();
  at.setUTCHours(hour, 0, 0, 0);
  if (at.getTimezoneOffset() === 0) return utc;
  const local = at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return `${utc} (${local} your time)`;
}

function TelegramSection({ readOnly }: { readOnly: boolean }) {
  const { push: toast } = useToast();
  const hourId = useId();
  const [status, setStatus] = useState<TelegramStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState<{
    code: string;
    deepLink?: string | undefined;
    expires: number;
  } | null>(null);
  const [codeExpired, setCodeExpired] = useState(false);
  const [busy, setBusy] = useState(false);
  const requestVersion = useRef(0);
  const currentCode = code && code.expires > Date.now() ? code : null;
  const previousCodeExpired = codeExpired || (code !== null && currentCode === null);

  const load = useCallback(() => {
    const request = ++requestVersion.current;
    return getTelegram()
      .then((s) => {
        if (request !== requestVersion.current) return;
        setStatus(s);
        setError(null);
        if (s.link.linked) setCode(null);
      })
      .catch(() => {
        if (request === requestVersion.current) setError('Could not load Telegram settings.');
      });
  }, []);

  useEffect(() => {
    void load();
    return () => {
      requestVersion.current += 1;
    };
  }, [load]);

  useEffect(() => {
    if (!code) return;
    const expiresIn = code.expires - Date.now();
    const expiry = window.setTimeout(
      () => {
        setCode(null);
        setCodeExpired(true);
      },
      Math.max(0, expiresIn),
    );
    return () => window.clearTimeout(expiry);
  }, [code]);

  const run = (task: () => Promise<unknown>, failure: string) => {
    requestVersion.current += 1;
    setBusy(true);
    task()
      .catch(() => toast(failure, 'bad'))
      .finally(() => setBusy(false));
  };

  const patch = (change: { dailySummary?: boolean; summaryHour?: number }) =>
    run(async () => {
      const link = await updateTelegram(change);
      setStatus((s) => (s ? { ...s, link } : s));
      toast(
        change.summaryHour !== undefined
          ? `Daily summary moves to ${utcHourLabel(link.summaryHour)}.`
          : link.dailySummary
            ? 'Daily summary on.'
            : 'Daily summary off.',
        'good',
      );
    }, 'Could not save. Try again.');

  // A card that can only say "not available" is noise: hide it until the bot is set up.
  if (status && !status.configured) return null;

  return (
    <SettingsCard
      id="telegram"
      icon={<MessageCircle />}
      title="Telegram"
      lede="A daily summary, and approve matches from the chat."
    >
      {error ? (
        <JobsInlineError
          message={error}
          onRetry={() => {
            setError(null);
            setStatus(null);
            void load();
          }}
        />
      ) : status === null ? (
        <LoadingLine>Loading Telegram…</LoadingLine>
      ) : status.link.linked ? (
        <div className="flex flex-col gap-2 text-[length:var(--fs-xs)]">
          <p className="font-medium text-ink">
            Linked{status.botUsername ? ` to @${status.botUsername}` : ''}.
          </p>
          <label className="flex items-center gap-2 text-ink">
            <input
              type="checkbox"
              checked={status.link.dailySummary}
              disabled={readOnly || busy}
              onChange={(e) => patch({ dailySummary: e.target.checked })}
            />
            Send a daily summary
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={hourId} className="text-ink2">
              Send it at
            </label>
            <select
              id={hourId}
              value={status.link.summaryHour}
              disabled={readOnly || busy || !status.link.dailySummary}
              onChange={(e) => patch({ summaryHour: Number(e.target.value) })}
              className="rounded-lg border border-edge bg-panel px-2 py-1 text-ink"
            >
              {HOURS.map((h) => (
                <option key={h} value={h}>
                  {utcHourLabel(h)}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="jobs-btn-danger"
              disabled={readOnly || busy}
              onClick={() => {
                if (!window.confirm('Unlink Telegram? The daily summary and chat approvals stop.'))
                  return;
                run(async () => {
                  await unlinkTelegram();
                  await load();
                  toast('Telegram is unlinked.', 'info');
                }, 'Could not unlink. Try again.');
              }}
            >
              Unlink
            </button>
          </div>
        </div>
      ) : currentCode ? (
        <div className="flex flex-col gap-2 text-[length:var(--fs-xs)]">
          <p className="text-ink2">
            Open the bot and press Start, or send it{' '}
            <code className="font-mono text-ink">/start {currentCode.code}</code>. The code works
            for 15 minutes.
          </p>
          <div className="flex flex-wrap gap-2">
            {currentCode.deepLink ? (
              <a
                href={currentCode.deepLink}
                target="_blank"
                rel="noreferrer"
                className="jobs-btn-hue"
              >
                Open Telegram
              </a>
            ) : null}
            <button type="button" className="jobs-btn-soft" onClick={() => void load()}>
              I’ve linked it
            </button>
          </div>
        </div>
      ) : (
        <div>
          {previousCodeExpired ? (
            <p role="status" className="mb-2 text-[length:var(--fs-xs)] text-ink3">
              Your previous code expired.
            </p>
          ) : null}
          <button
            type="button"
            className="jobs-btn-hue"
            disabled={readOnly || busy}
            onClick={() => {
              // Opened inside the click so the browser allows it; pointed at the bot once the code exists.
              const win = window.open('', 'linearbits_telegram');
              run(async () => {
                try {
                  const next = await createTelegramLinkCode();
                  setCodeExpired(false);
                  setCode({
                    code: next.code,
                    deepLink: next.deepLink,
                    expires:
                      next.expiresInSeconds === undefined
                        ? Date.parse(next.expiresAt)
                        : Date.now() + next.expiresInSeconds * 1000,
                  });
                  if (win && next.deepLink) win.location.href = next.deepLink;
                  else win?.close();
                } catch (err) {
                  win?.close();
                  throw err;
                }
              }, 'Could not make a link code. Try again.');
            }}
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
            {previousCodeExpired ? 'Get a new code' : 'Link Telegram'}
          </button>
        </div>
      )}
    </SettingsCard>
  );
}

const FAQ: ReadonlyArray<{ q: string; a: string }> = [
  {
    q: 'What does an AI assistant see when I connect it?',
    a: 'Only what you allow: “read” lets it search jobs and see your matches, applications, preferences, credits and unread mail. “Act” also lets it save jobs, approve or decline matches, and pause matching. It never sees your passwords or site accounts.',
  },
  {
    q: 'Does approving a match from Telegram or an assistant spend a credit?',
    a: 'Yes, the same as approving it here: AI Apply applies for you and uses one credit.',
  },
  {
    q: 'How do I stop everything at once?',
    a: 'Pause matching in AI Apply, unlink Telegram, and disconnect each assistant here. Deleting your account erases all of it.',
  },
];

/** The privacy questions, one tap away in the page row instead of a card of accordions. */
function SettingsQuestions() {
  return (
    <FilterDropdown
      label="Questions"
      ariaLabel="Questions about assistants, Telegram and credits"
      icon={HelpCircle}
      variant="quiet"
      align="end"
      width={360}
    >
      {() => (
        <div className="grid gap-1 p-2 text-[length:var(--fs-xs)]">
          {FAQ.map((item) => (
            <details key={item.q} className="group rounded-lg px-2 py-1.5 open:bg-panel2/60">
              <summary className="cursor-pointer font-medium text-ink">{item.q}</summary>
              <p className="mt-1 text-ink2">{item.a}</p>
            </details>
          ))}
        </div>
      )}
    </FilterDropdown>
  );
}

/** `/jobs/settings`: everything about how Jobs reaches you and what it shares. */
export function JobsSettingsPage() {
  const signedIn = useSignedIn();
  const { loading, impersonating } = useAuth();
  const companion = useCompanionSettingsVisible();
  const aiApply = useFeatureFlag('jobs_ai_apply');
  const readOnly = Boolean(impersonating);
  useScrollToHashCard(!loading && signedIn);

  if (loading) return <JobsPageFallback label="Loading settings…" />;
  if (!signedIn) {
    return (
      <>
        <ProductAuthGate
          headingLevel="h1"
          variant="pipeline"
          icon={<Settings className="h-6 w-6" strokeWidth={1.5} />}
          eyebrow="Settings"
          title="Your job search, your way"
          lede="Sign in to choose notifications, link Telegram, connect an AI assistant and download your data."
        />
        <div className="mx-auto w-full max-w-xl px-4 pb-6">
          <DeviceDataSection />
        </div>
      </>
    );
  }

  const groups: readonly SettingsNavigationGroup[] = [
    {
      title: 'General',
      sections: [
        [
          'workspace-prefs',
          'Search preferences',
          'weekly application target starred hidden companies watched skills',
        ],
        ['notifications', 'Notifications', 'email alerts reminders'],
        ['mailbox', 'Apply inbox', 'mail address forwarding'],
        ...(!readOnly
          ? [['pipeline-rules', 'Pipeline rules', 'automatically close no response quiet days'] as const]
          : []),
      ],
    },
    {
      title: 'Connections',
      sections: [
        ['ai-keys', 'AI providers', 'key model'],
        ...(companion
          ? [[APPLY_CARDS.extension.id, 'Job Companion', 'browser extension'] as const]
          : []),
        ['connected-apps', 'AI assistants', 'claude chatgpt mcp'],
        ['telegram', 'Telegram', 'daily summary bot'],
      ],
    },
    {
      title: 'Account and data',
      sections: [
        ['device-data', 'This device', 'local storage privacy'],
        ['export', 'Plan and data', 'credits invoices download export'],
      ],
    },
  ];

  return (
    <JobsScrollFrame width="wide">
      <JobsCommandRow
        title="Settings"
        hue="cyan"
        headingLevel={1}
        subtitle="Search preferences, connections and account data"
        actions={
          <>
            <Link to={JOBS_PATHS.getStarted} className="jobs-btn-soft">
              <Rocket className="size-3.5" aria-hidden />
              <span className="max-sm:sr-only">Guided setup</span>
            </Link>
            {aiApply && (
              <Link to={`${JOBS_PATHS.applyAI}?view=setup`} className="jobs-btn-soft">
                <Bot className="size-3.5" aria-hidden />
                <span className="max-sm:sr-only">AI Apply setup</span>
              </Link>
            )}
            <button type="button" className="jobs-btn-soft" onClick={() => openRolesDialog(false)}>
              <Layers className="size-3.5" aria-hidden />
              <span className="max-sm:sr-only">Role searches</span>
            </button>
            <SettingsQuestions />
          </>
        }
      />
      <SettingsLayout groups={groups}>
        <WorkspacePreferencesSection readOnly={readOnly} />
        {/* Profile styles are scoped to .profile-app; this section is shared with the profile page. */}
        <section
          id="notifications"
          tabIndex={-1}
          aria-label="Notifications"
          className="profile-app min-w-0 scroll-mt-20"
          data-hue="sky"
        >
          <JobsNotificationPreferencesSection readOnly={readOnly} compact />
        </section>
        <ApplyInboxSection readOnly={readOnly} />
        {!readOnly && (
          <SettingsCard
            id="pipeline-rules"
            icon={<Workflow />}
            title="Pipeline rules"
            lede="Choose when quiet applications close automatically."
          >
            <PipelineLifecycleForm />
          </SettingsCard>
        )}
        <JobsAIKeysSection readOnly={readOnly} />
        <CompanionSettingsCard />
        <ConnectedAppsSection readOnly={readOnly} />
        <TelegramSection readOnly={readOnly} />
        <DeviceDataSection />
        <AccountSection readOnly={readOnly} />
      </SettingsLayout>
    </JobsScrollFrame>
  );
}
