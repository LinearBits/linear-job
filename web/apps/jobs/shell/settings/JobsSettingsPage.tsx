import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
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
import { Admonition, ConfirmDialog, FormItemLayout } from '@linearbits/sdk/ui';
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
import { LearnLink } from '@jobs/shell/components/LearnLink';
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
import { CompanionSettingsCard } from './CompanionSettingsCard';
import { DeviceDataSection } from './DeviceDataSection';
import { WorkspacePreferencesSection } from './WorkspacePreferencesSection';
import { useScrollToHashCard } from '../apply/ApplyCard';
import { LoadingLine, SettingsCard } from './SettingsCard';
import { ConnectedAppsSection } from './ConnectedAppsSection';
import {
  createTelegramLinkCode,
  getTelegram,
  unlinkTelegram,
  updateTelegram,
  type TelegramStatus,
} from './settingsApi';

/** Plan and credits (on the account page) and the data exports, as one small section. */
function AccountSection({ mail, billing }: { mail: boolean; billing: boolean }) {
  const files = [
    { href: applicationsExportPath('csv'), name: 'applications.csv', label: 'Applications · CSV' },
    {
      href: applicationsExportPath('json'),
      name: 'applications.json',
      label: 'Applications · JSON',
    },
    { href: '/api/jobs/mail/export', name: 'apply-inbox.csv', label: 'Apply inbox mail · CSV' },
  ].filter((file) => mail || file.name !== 'apply-inbox.csv');
  return (
    <SettingsCard
      id="export"
      icon={<CreditCard />}
      title={billing ? 'Plan and data' : 'Your data'}
      lede={
        mail
          ? 'Download your applications or export your inbox as a CSV file.'
          : 'Download your applications in CSV or JSON format.'
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        {billing && (
          <LearnLink href={`${pagePath('profile')}#billing`} className="jobs-btn-soft">
            Manage plan and credits
          </LearnLink>
        )}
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

function TelegramSection({
  readOnly,
  onAvailability,
}: {
  readOnly: boolean;
  onAvailability: (available: boolean) => void;
}) {
  const { push: toast } = useToast();
  const sectionRef = useRef<HTMLElement>(null);
  const hourId = useId();
  const summaryId = useId();
  const [confirming, setConfirming] = useState(false);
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
        onAvailability(s.configured);
        setError(null);
        if (s.link.linked) setCode(null);
      })
      .catch(() => {
        if (request === requestVersion.current) setError('Could not load Telegram settings.');
      });
  }, [onAvailability]);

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
      sectionRef={sectionRef}
      icon={<MessageCircle />}
      title="Telegram"
      lede="Get a daily summary and review job matches in Telegram."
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="inline-flex items-center gap-2 font-medium text-ink">
              <span className="jobs-dot jobs-dot--good" aria-hidden />
              Linked{status.botUsername ? ` to @${status.botUsername}` : ''}.
            </p>
            <button
              type="button"
              className="jobs-btn-soft"
              disabled={readOnly || busy}
              onClick={() => setConfirming(true)}
            >
              Unlink Telegram
            </button>
          </div>
          <FormItemLayout
            layout="flex-row-reverse"
            label="Send a daily summary"
            htmlFor={summaryId}
          >
            <input
              id={summaryId}
              type="checkbox"
              checked={status.link.dailySummary}
              disabled={readOnly || busy}
              onChange={(e) => patch({ dailySummary: e.target.checked })}
              className="size-4 accent-[var(--accent)]"
            />
          </FormItemLayout>
          <FormItemLayout layout="horizontal" label="Send it at" htmlFor={hourId}>
            <select
              id={hourId}
              value={status.link.summaryHour}
              disabled={readOnly || busy || !status.link.dailySummary}
              onChange={(e) => patch({ summaryHour: Number(e.target.value) })}
              className="min-h-8 w-full rounded-[var(--radius)] border border-edge bg-panel px-2 py-1 text-ink pointer-coarse:min-h-11"
            >
              {HOURS.map((h) => (
                <option key={h} value={h}>
                  {utcHourLabel(h)}
                </option>
              ))}
            </select>
          </FormItemLayout>
          <ConfirmDialog
            restoreFocusTo={sectionRef}
            open={confirming && !readOnly}
            title="Unlink Telegram?"
            body="You’ll stop receiving daily summaries and approving matches from Telegram."
            tone="primary"
            confirmLabel="Unlink Telegram"
            onClose={() => setConfirming(false)}
            onConfirm={() => {
              setConfirming(false);
              run(async () => {
                await unlinkTelegram();
                await load();
                toast('Telegram is unlinked.', 'info');
              }, 'Could not unlink. Try again.');
            }}
          />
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
                rel="noopener noreferrer"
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

function SettingsQuestions({ telegram }: { telegram: boolean }) {
  const questions = [
    {
      q: 'What can an assistant see?',
      a: 'You choose which information to share from Jobs, Learn and ERP. Check the permissions listed under each connected assistant.',
    },
    {
      q: 'What does approving a match cost?',
      a: 'Approving a match starts an application and uses one credit.',
    },
    {
      q: 'How do I stop sharing?',
      a: telegram
        ? 'Disconnect each assistant under AI assistants. To stop daily summaries and chat approvals, unlink Telegram too.'
        : 'Disconnect each assistant under AI assistants to revoke its access.',
    },
  ];
  return (
    <FilterDropdown
      label="Questions"
      ariaLabel="Questions about assistant access and credits"
      icon={HelpCircle}
      variant="quiet"
      align="end"
      width={360}
    >
      {() => (
        <div className="grid gap-1 p-2 text-[length:var(--fs-xs)]">
          {questions.map((item) => (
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
  const companion = useFeatureFlag('jobs_extension');
  const connectors = useFeatureFlag('jobs_connectors');
  const inbox = useFeatureFlag('jobs_inbox');
  const billing = useFeatureFlag('billing');
  const [telegram, setTelegram] = useState<boolean | null>(null);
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
          title="Job search settings"
          lede="Sign in to manage your search preferences, choose notifications and download your applications."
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
          'weekly application target starred hidden companies watched skills board defaults filters sort work mode profile',
        ],
        ['notifications', 'Notifications', 'email alerts reminders'],
        ...(inbox ? [['mailbox', 'Apply inbox', 'mail address forwarding'] as const] : []),
        ...(!readOnly
          ? [
              [
                'pipeline-rules',
                'Pipeline rules',
                'automatically close no response quiet days',
              ] as const,
            ]
          : []),
      ],
    },
    {
      title: 'Connections',
      sections: [
        ['ai-keys', 'AI providers', 'key model profile account integrations'],
        ...(companion
          ? [[APPLY_CARDS.extension.id, 'Job Companion', 'browser extension'] as const]
          : []),
        ...(connectors
          ? [
              [
                'connected-apps',
                'AI assistants',
                'claude chatgpt mcp learn workspace erp permissions',
              ] as const,
            ]
          : []),
        ...(connectors && telegram !== false
          ? [['telegram', 'Telegram', 'daily summary bot'] as const]
          : []),
      ],
    },
    {
      title: 'Account and data',
      sections: [
        ['device-data', 'This device', 'local storage privacy'],
        billing
          ? ['export', 'Plan and data', 'credits invoices billing download export']
          : ['export', 'Your data', 'download export'],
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
            {connectors && <SettingsQuestions telegram={telegram === true} />}
          </>
        }
      />
      <SettingsLayout groups={groups}>
        {readOnly && (
          <Admonition
            type="note"
            title="Viewing another account"
            description="Switch back to your account to edit settings or manage connections."
          />
        )}
        <WorkspacePreferencesSection readOnly={readOnly} />
        {/* Profile styles are scoped to .profile-app; this section is shared with the profile page. */}
        <section
          id="notifications"
          tabIndex={-1}
          aria-label="Notifications"
          className="profile-app min-w-0 scroll-mt-3"
          data-hue="sky"
        >
          <JobsNotificationPreferencesSection readOnly={readOnly} compact />
        </section>
        {inbox && <ApplyInboxSection readOnly={readOnly} />}
        {!readOnly && (
          <SettingsCard
            id="pipeline-rules"
            icon={<Workflow />}
            title="Pipeline rules"
            lede="Choose how long to wait for a reply before closing an application."
          >
            <PipelineLifecycleForm />
          </SettingsCard>
        )}
        <JobsAIKeysSection readOnly={readOnly} />
        {companion && <CompanionSettingsCard aiApply={aiApply} />}
        {connectors && (
          <>
            <ConnectedAppsSection readOnly={readOnly} />
            <TelegramSection readOnly={readOnly} onAvailability={setTelegram} />
          </>
        )}
        <DeviceDataSection readOnly={readOnly} />
        <AccountSection mail={inbox && !readOnly} billing={billing} />
      </SettingsLayout>
    </JobsScrollFrame>
  );
}
