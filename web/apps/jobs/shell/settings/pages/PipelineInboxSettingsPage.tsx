import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  BellRingIcon,
  InboxIcon,
  KanbanIcon,
  Loader2Icon,
  ScrollTextIcon,
  WorkflowIcon,
} from 'lucide-react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { JobsSegmented } from '@jobs/design/components/JobsCommandRow';
import { LIVE_READ } from '@jobs/platform/api/liveRead';
import { chromeText, cn } from '@linearbits/sdk/ui';
import { useToast } from '@linearbits/shared/ui/toast';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { useScrollToHashCard } from '@jobs/shell/apply/ApplyCard';
import { PipelineLifecycleForm } from '@jobs/shell/pipeline/applications/PipelineLifecycleForm';
import { MailForwardingFields } from '@jobs/shell/pipeline/inbox/MailForwardingMenu';
import {
  MAX_SIGNATURE_LENGTH,
  getMailSignature,
  saveMailSignature,
} from '@jobs/shell/pipeline/inbox/mailActionsApi';
import {
  UNDO_SECONDS_CHOICES,
  getUndoSeconds,
  setUndoSeconds,
} from '@jobs/shell/pipeline/inbox/mailOutbox';
import { MAIL_SIGNATURE_QUERY_KEY } from '@jobs/shell/pipeline/inbox/mailSignature';
import { SignatureFromProfile } from '@jobs/shell/pipeline/inbox/SignatureFromProfile';
import { ApplyInboxSection } from '../ApplyInboxSection';
import { PortalIdentitySettingsSection } from '../PortalIdentitySettingsSection';
import {
  GuestAccountNotice,
  JobsSettingsPageShell,
  ReadOnlyNote,
  SettingsPanel,
  SettingsSaveBar,
  type RelatedSettingsLink,
  type SectionJumpLink,
} from '../SettingsPrimitives';
import { useJobsSettingsDraftGuard, useJobsSettingsEnvironment } from '../settingsContext';
import { JOBS_SETTINGS_SUBPATHS, jobsSettingsPath } from '../settingsPaths';

const UNDO_OPTIONS = UNDO_SECONDS_CHOICES.map((seconds) => ({
  id: String(seconds),
  label: seconds === 0 ? 'Off' : `${seconds}s`,
}));

const RELATED: readonly RelatedSettingsLink[] = [
  {
    to: JOBS_PATHS.pipeline,
    label: 'Applications tracker',
    description: 'Review active applications and stages governed by these rules.',
    icon: KanbanIcon,
  },
  {
    to: JOBS_PATHS.inbox,
    label: 'Apply inbox',
    description: 'Read, triage, and reply to employer emails.',
    icon: InboxIcon,
  },
  {
    to: JOBS_PATHS.workSearch,
    label: 'Work search log',
    description: 'Record and export weekly job search activity.',
    icon: ScrollTextIcon,
  },
  {
    to: jobsSettingsPath(JOBS_SETTINGS_SUBPATHS.notifications),
    label: 'Notifications',
    description: 'Configure recruiter reply and stage-change alerts.',
    icon: BellRingIcon,
  },
];

function InboxSignatureAndSendSection({
  readOnly,
  onDirtyChange,
}: {
  readonly readOnly: boolean;
  readonly onDirtyChange: (dirty: boolean) => void;
}) {
  const { queryClient } = useAppRuntime();
  const { push: toast } = useToast();
  const ids = useId();
  const [savedSignature, setSavedSignature] = useState<string | null>(null);
  const [signature, setSignature] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [undoSeconds, setUndo] = useState(() => String(getUndoSeconds()));

  const signatureQuery = useQuery(
    {
      queryKey: MAIL_SIGNATURE_QUERY_KEY,
      ...LIVE_READ,
      queryFn: ({ signal }) => getMailSignature(signal),
    },
    queryClient,
  );
  const loadFailed = signatureQuery.isError;

  useEffect(() => {
    if (signatureQuery.data === undefined) return;
    setSavedSignature(signatureQuery.data);
    setSignature(signatureQuery.data);
  }, [signatureQuery.data]);

  const dirty = savedSignature !== null && signature !== savedSignature;

  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);

  const submitSignature = async (event?: FormEvent) => {
    event?.preventDefault();
    if (readOnly || saving || !dirty) return;
    setSaving(true);
    setSaveError(false);
    try {
      const next = await saveMailSignature(signature);
      setSavedSignature(next);
      setSignature(next);
      queryClient.setQueryData(MAIL_SIGNATURE_QUERY_KEY, next);
      toast('Email signature saved.', 'good');
    } catch {
      setSaveError(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsPanel
      id="inbox-signature"
      title="Signature & send"
      description="Appended to new messages and replies from your Apply inbox, plus the undo-send window."
      padded
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-edge pb-4">
          <div className="min-w-0 flex-1">
            <p className={cn(chromeText.sm, 'm-0 font-medium text-ink')}>Undo send</p>
            <p className={cn(chromeText.xs, 'm-0 text-ink3')}>
              How long a sent email waits before leaving so you can take it back. Applies at once on
              this browser.
            </p>
          </div>
          <JobsSegmented
            label="Undo send"
            options={UNDO_OPTIONS}
            value={undoSeconds}
            disabled={readOnly}
            onChange={(value) => {
              const seconds = Number(value);
              setUndoSeconds(seconds);
              setUndo(value);
              toast(
                seconds === 0 ? 'Undo send turned off.' : `Undo send set to ${seconds} seconds.`,
                'info',
              );
            }}
          />
        </div>

        <form onSubmit={(event) => void submitSignature(event)} className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between gap-2">
            <label htmlFor={`${ids}-sig`} className={cn(chromeText.sm, 'font-medium text-ink')}>
              Email signature
            </label>
            {savedSignature !== null ? (
              <span className={cn(chromeText.xs, 'tabular-nums text-ink3')}>
                {signature.length}/{MAX_SIGNATURE_LENGTH}
              </span>
            ) : null}
          </div>

          {loadFailed ? (
            <JobsInlineError
              message="Could not load your signature."
              onRetry={() => {
                void signatureQuery.refetch();
              }}
            />
          ) : savedSignature === null ? (
            <p role="status" className="inline-flex items-center gap-2 text-xs text-ink3">
              <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
              Loading signature…
            </p>
          ) : (
            <>
              <textarea
                id={`${ids}-sig`}
                rows={4}
                maxLength={MAX_SIGNATURE_LENGTH}
                disabled={readOnly || saving}
                value={signature}
                placeholder={'Priya Shah\nSenior Engineer · linkedin.com/in/priya'}
                onChange={(event) => {
                  setSignature(event.target.value);
                  setSaveError(false);
                }}
                className="w-full resize-y rounded-[var(--radius)] border border-edge bg-panel px-3 py-2 text-sm leading-snug text-ink outline-none focus:border-edge2 disabled:opacity-60"
              />
              {!readOnly ? (
                <SignatureFromProfile
                  value={signature}
                  maxLength={MAX_SIGNATURE_LENGTH}
                  disabled={saving}
                  onChange={(next) => {
                    setSignature(next);
                    setSaveError(false);
                  }}
                />
              ) : null}
              {saveError ? (
                <JobsInlineError message="Could not save your signature. Try saving again." />
              ) : null}
              {!readOnly ? (
                <SettingsSaveBar
                  dirty={dirty}
                  saving={saving}
                  saveLabel="Save signature"
                  onDiscard={() => {
                    setSignature(savedSignature);
                    setSaveError(false);
                  }}
                />
              ) : null}
            </>
          )}
        </form>
      </div>
    </SettingsPanel>
  );
}

/**
 * `/jobs/settings/pipeline`: Pipeline lifecycle rules + full Apply inbox
 * configuration (address, health, signature, undo-send, personal forwarding).
 */
export function PipelineInboxSettingsPage() {
  const { signedIn, readOnly, flags } = useJobsSettingsEnvironment();
  const [policyDirty, setPolicyDirty] = useState(false);
  const [sigDirty, setSigDirty] = useState(false);
  const [portalReady, setPortalReady] = useState(false);
  const markPortalReady = useCallback(() => setPortalReady(true), []);
  useScrollToHashCard(!signedIn || readOnly || portalReady);
  const prompt = useJobsSettingsDraftGuard(
    policyDirty || sigDirty,
    'Your changes to pipeline or inbox settings have not been saved.',
  );

  const sections: SectionJumpLink[] = [
    ...(!readOnly ? [{ id: 'pipeline-rules', label: 'Pipeline rules' }] : []),
    ...(flags.inbox ? [{ id: 'mailbox', label: 'Apply inbox' }] : []),
    ...(!readOnly
      ? [
          { id: 'apply-identity', label: 'Portal login' },
          { id: 'site-accounts', label: 'Site accounts' },
        ]
      : []),
    ...(flags.inbox && !readOnly
      ? [
          { id: 'inbox-signature', label: 'Signature & send' },
          { id: 'inbox-forwarding', label: 'Forwarding' },
        ]
      : []),
  ];

  return (
    <JobsSettingsPageShell
      icon={WorkflowIcon}
      title="Pipeline & inbox"
      description={
        flags.inbox
          ? 'Your dedicated Apply email, shared employer-portal login & password, saved site accounts, inbox signature, forwarding, and pipeline rules.'
          : 'Your shared employer-portal login & password, saved site accounts, and automatic closing rules.'
      }
      sections={signedIn ? sections : undefined}
      relatedLinks={RELATED}
      actions={
        signedIn ? (
          <>
            <Link to={JOBS_PATHS.pipeline} className="jobs-btn-soft">
              <KanbanIcon className="size-3.5" aria-hidden />
              <span>Open pipeline</span>
            </Link>
            {flags.inbox && !readOnly ? (
              <Link to={JOBS_PATHS.inbox} className="jobs-btn-soft">
                <InboxIcon className="size-3.5" aria-hidden />
                <span>Open inbox</span>
              </Link>
            ) : null}
          </>
        ) : undefined
      }
    >
      {!signedIn ? (
        <GuestAccountNotice
          icon={<WorkflowIcon className="h-6 w-6" strokeWidth={1.5} />}
          title="Sign in to configure pipeline & inbox"
          lede="Lifecycle rules, your dedicated Apply inbox address, signature, and forwarding belong to your account."
        />
      ) : (
        <>
          {readOnly ? (
            <ReadOnlyNote>
              Pipeline rules and private Apply inbox controls cannot be edited while viewing another
              account.
            </ReadOnlyNote>
          ) : (
            <SettingsPanel
              id="pipeline-rules"
              title="Pipeline rules"
              description="Choose how long to wait for a reply before moving an application to No response."
              padded
            >
              <PipelineLifecycleForm useSaveBar onDirtyChange={setPolicyDirty} />
            </SettingsPanel>
          )}

          {flags.inbox ? <ApplyInboxSection readOnly={readOnly} /> : null}

          {!readOnly ? <PortalIdentitySettingsSection onSettled={markPortalReady} /> : null}

          {flags.inbox && !readOnly ? (
            <>
              <InboxSignatureAndSendSection readOnly={readOnly} onDirtyChange={setSigDirty} />
              <SettingsPanel
                id="inbox-forwarding"
                title="Forwarding"
                description="Choose which employer replies from your Apply inbox also forward to your personal account email. Changes save immediately."
                padded
              >
                <MailForwardingFields />
              </SettingsPanel>
            </>
          ) : null}
        </>
      )}
      {prompt}
    </JobsSettingsPageShell>
  );
}
