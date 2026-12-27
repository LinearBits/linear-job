import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2Icon,
  CopyIcon,
  InboxIcon,
  KeyRoundIcon,
  Loader2Icon,
  PlusIcon,
} from 'lucide-react';
import { useToast } from '@linearbits/shared/ui/toast';
import { TextLink } from '@linearbits/sdk/ui';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import { useUnsavedGuard } from '@jobs/hooks/useUnsavedGuard';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { JOBS_SETTINGS_SUBPATHS, jobsSettingsPath } from '@jobs/shell/settings/settingsPaths';
import {
  createSiteAccount,
  getApplicationPortal,
  revealAIApplyDefaultPassword,
  revealSiteAccountPassword,
  type ApplicationPortalInfo,
} from '@jobs/shell/apply/ai-apply/aiApplyApi';
import { AIApplySecretValue } from '@jobs/shell/apply/ai-apply/AIApplySecretValue';
import {
  copyToClipboard,
  errorText,
  siteAccountStatusLabel,
} from '@jobs/shell/apply/ai-apply/aiApplyHelpers';
import { safeExternalUrl } from '@jobs/lib/utils/url';
import { APPLY_BTN_PRIMARY, APPLY_BTN_SOFT, APPLY_INPUT } from '@jobs/shell/apply/applyUi';

/** What the login form opens with. */
function portalStart(info: ApplicationPortalInfo | null) {
  const account = info?.portalAccount;
  const shared = info?.defaultCredentials;
  return {
    loginUrl: account?.loginUrl || info?.portalUrl || '',
    username: account?.username || shared?.username || shared?.email || '',
  };
}

/**
 * Surfaces the employer portal login card for a tracked application right
 * inside Application Detail and Inbox: direct portal URL, username/email,
 * encrypted password reveal (per-site or shared default), quick-save for a
 * per-site override, and a direct jump to linked employer emails.
 */
export function ApplicationPortalCard({
  applicationId,
  compact = false,
}: {
  applicationId: string;
  compact?: boolean;
}) {
  const { push: toast } = useToast();
  const [info, setInfo] = useState<ApplicationPortalInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [loginUrl, setLoginUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [useSharedPassword, setUseSharedPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const requestIdRef = useRef(0);
  const start = portalStart(info);
  useUnsavedGuard(
    adding && (Boolean(password) || loginUrl !== start.loginUrl || username !== start.username),
  );

  const load = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setLoadError('');
    try {
      const data = await getApplicationPortal(applicationId);
      if (requestId !== requestIdRef.current) return;
      setInfo(data);
      const loaded = portalStart(data);
      setLoginUrl(loaded.loginUrl);
      setUsername(loaded.username);
      setUseSharedPassword(
        !data.portalAccount &&
          data.defaultCredentials.hasCustomPassword &&
          !data.defaultCredentials.sharedPasswordWeak,
      );
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      setInfo(null);
      setLoadError(errorText(err, 'Could not load employer portal login details.'));
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, [applicationId]);

  useEffect(() => {
    void load();
    return () => {
      requestIdRef.current += 1;
    };
  }, [load]);

  const copyValue = (key: string, value: string) => {
    if (!value) return;
    void copyToClipboard(value).then((ok) => {
      if (!ok) {
        toast('Copy did not work. Select the text and copy it instead.', 'bad');
        return;
      }
      setCopiedField(key);
      window.setTimeout(() => setCopiedField((prev) => (prev === key ? null : prev)), 1500);
    });
  };

  const urlRequired = !info?.siteKey;

  const handleSavePortal = async () => {
    if (
      saving ||
      !info?.defaultCredentials.secretsReady ||
      (urlRequired && !loginUrl.trim()) ||
      !username.trim() ||
      (!useSharedPassword && password.length < 6)
    )
      return;
    setSaving(true);
    setSaveError('');
    try {
      await createSiteAccount({
        ...(loginUrl.trim() ? { loginUrl: loginUrl.trim() } : {}),
        ...(info?.siteKey ? { siteKey: info.siteKey } : {}),
        ...(info?.siteLabel ? { siteLabel: info.siteLabel } : {}),
        username: username.trim(),
        ...(useSharedPassword ? { useSharedPassword: true } : { password }),
      });
      setPassword('');
      setAdding(false);
      await load();
    } catch (err) {
      setSaveError(errorText(err, 'Could not save portal login.'));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-edge bg-panel2/40 p-3 text-xs text-ink3">
        <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
        Checking employer portal login…
      </div>
    );
  }
  if (loadError) {
    return <JobsInlineError message={loadError} onRetry={() => void load()} />;
  }
  if (!info) return null;

  const account = info.portalAccount;
  const href = safeExternalUrl(account?.loginUrl || info.portalUrl);
  const activeUsername =
    account?.username || info.defaultCredentials.username || info.defaultCredentials.email;
  const inboxEmail = account?.loginEmail || info.defaultCredentials.email;
  const weakSharedPassword = Boolean(
    !account &&
    info.defaultCredentials.secretsReady &&
    info.defaultCredentials.hasCustomPassword &&
    info.defaultCredentials.sharedPasswordWeak,
  );

  return (
    <div className="grid gap-2.5 rounded-xl border border-edge bg-panel2/40 p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <KeyRoundIcon className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden />
          <span className="truncate font-semibold text-ink">
            {info.siteLabel || 'Employer portal'}
          </span>
          {!info.defaultCredentials.secretsReady ? (
            <span className="rounded-full bg-[var(--jobs-muted-fill)] px-2 py-0.5 text-[12px] font-medium text-warn">
              Email only
            </span>
          ) : account ? (
            <span className="rounded-full bg-[var(--jobs-muted-fill)] px-2 py-0.5 text-[12px] font-medium text-ink2">
              {siteAccountStatusLabel(account)}
            </span>
          ) : weakSharedPassword ? (
            <span className="rounded-full bg-[var(--jobs-muted-fill)] px-2 py-0.5 text-[12px] font-medium text-warn">
              Weak password
            </span>
          ) : (
            <span className="rounded-full bg-[var(--jobs-muted-fill)] px-2 py-0.5 text-[12px] font-medium text-ink3">
              {info.defaultCredentials.hasCustomPassword
                ? 'Shared credentials'
                : 'Auto credentials'}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {href ? <TextLink href={href}>Open portal</TextLink> : null}
          {!compact ? (
            <Link
              to={`${JOBS_PATHS.inbox}?app=${encodeURIComponent(applicationId)}`}
              className="inline-flex items-center gap-1 font-medium text-ink2 hover:text-ink hover:underline"
            >
              <InboxIcon className="h-3 w-3" aria-hidden />
              Portal emails
            </Link>
          ) : null}
        </div>
      </div>

      <div className="grid gap-1.5">
        {inboxEmail ? (
          <div className="flex items-center justify-between gap-2 rounded-md bg-panel px-2 py-1">
            <span className="text-[12px] text-ink3">Apply email</span>
            <span className="flex min-w-0 items-center gap-1.5">
              <code className="truncate font-mono text-[12px] text-ink">{inboxEmail}</code>
              <button
                tabIndex={0}
                type="button"
                className="text-ink3 hover:text-ink"
                aria-label="Copy apply email"
                onClick={() => copyValue('email', inboxEmail)}
              >
                {copiedField === 'email' ? (
                  <CheckCircle2Icon className="h-3.5 w-3.5 text-good" aria-hidden />
                ) : (
                  <CopyIcon className="h-3.5 w-3.5" aria-hidden />
                )}
              </button>
            </span>
          </div>
        ) : null}

        {activeUsername && activeUsername !== inboxEmail ? (
          <div className="flex items-center justify-between gap-2 rounded-md bg-panel px-2 py-1">
            <span className="text-[12px] text-ink3">Portal username</span>
            <span className="flex min-w-0 items-center gap-1.5">
              <code className="truncate font-mono text-[12px] text-ink">{activeUsername}</code>
              <button
                tabIndex={0}
                type="button"
                className="text-ink3 hover:text-ink"
                aria-label="Copy portal username"
                onClick={() => copyValue('username', activeUsername)}
              >
                {copiedField === 'username' ? (
                  <CheckCircle2Icon className="h-3.5 w-3.5 text-good" aria-hidden />
                ) : (
                  <CopyIcon className="h-3.5 w-3.5" aria-hidden />
                )}
              </button>
            </span>
          </div>
        ) : null}

        {!info.defaultCredentials.secretsReady ? (
          <p className="text-[12px] text-warn">
            Encrypted portal password storage is unavailable right now. You can still use your apply
            email and username above.
          </p>
        ) : account ? (
          <AIApplySecretValue
            key={`portal-pw:${account.id}:${account.updatedAt}`}
            label={`password for ${info.siteLabel || account.siteKey}`}
            load={() => revealSiteAccountPassword(account.id)}
          />
        ) : info.defaultCredentials.hasCustomPassword ? (
          <>
            {weakSharedPassword ? (
              <p className="text-[12px] text-warn">
                This shared password is too short or too common. Update it in{' '}
                <Link
                  to={`${jobsSettingsPath(JOBS_SETTINGS_SUBPATHS.pipeline)}#apply-identity`}
                  className="font-medium underline"
                >
                  Pipeline &amp; inbox settings
                </Link>{' '}
                or save a stronger login for this site.
              </p>
            ) : null}
            <AIApplySecretValue
              key={`portal-shared:${applicationId}`}
              label="shared portal password"
              load={() => revealAIApplyDefaultPassword()}
            />
          </>
        ) : (
          <p className="text-[12px] text-ink3">
            No site-specific login saved yet. Set your shared email &amp; password in{' '}
            <Link
              to={`${jobsSettingsPath(JOBS_SETTINGS_SUBPATHS.pipeline)}#apply-identity`}
              className="font-medium text-ink2 underline"
            >
              Pipeline &amp; inbox settings
            </Link>{' '}
            or save a portal login below.
          </p>
        )}
      </div>

      {!adding ? (
        <div className="flex items-center justify-between gap-2">
          {info.defaultCredentials.secretsReady ? (
            <button
              tabIndex={0}
              type="button"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-ink2 hover:text-ink hover:underline"
              onClick={() => {
                setSaveError('');
                setAdding(true);
              }}
            >
              <PlusIcon className="h-3 w-3" aria-hidden />
              {account ? 'Update portal login' : 'Save portal login'}
            </button>
          ) : (
            <span />
          )}
          <Link
            to={`${jobsSettingsPath(JOBS_SETTINGS_SUBPATHS.pipeline)}#site-accounts`}
            className="text-[12px] text-ink3 hover:text-ink hover:underline"
          >
            Manage all portals
          </Link>
        </div>
      ) : (
        <form
          className="grid gap-2 rounded-lg border border-edge bg-panel p-2.5"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSavePortal();
          }}
        >
          {saveError ? (
            <p role="alert" className="text-[12px] text-bad">
              {saveError}
            </p>
          ) : null}
          <label className="grid gap-1 text-[12px] text-ink2">
            Portal URL
            <input
              type="url"
              className={APPLY_INPUT}
              value={loginUrl}
              required={urlRequired}
              placeholder="https://company.wd5.myworkdayjobs.com/…"
              disabled={saving}
              onChange={(e) => setLoginUrl(e.target.value)}
            />
          </label>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="grid gap-1 text-[12px] text-ink2">
              Username or email
              <input
                type="text"
                className={APPLY_INPUT}
                value={username}
                required
                disabled={saving}
                onChange={(e) => setUsername(e.target.value)}
              />
            </label>
            <label className="grid gap-1 text-[12px] text-ink2">
              Password
              <input
                type="password"
                className={APPLY_INPUT}
                autoComplete="new-password"
                minLength={useSharedPassword ? undefined : 6}
                maxLength={200}
                value={password}
                placeholder={useSharedPassword ? 'Using your shared password' : undefined}
                required={!useSharedPassword}
                disabled={saving || useSharedPassword}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
          </div>
          {info.defaultCredentials.hasCustomPassword &&
          !info.defaultCredentials.sharedPasswordWeak ? (
            <label className="flex items-center gap-1.5 text-[12px] text-ink2">
              <input
                type="checkbox"
                checked={useSharedPassword}
                disabled={saving}
                onChange={(e) => setUseSharedPassword(e.target.checked)}
              />
              Use my shared Linear Jobs portal password
            </label>
          ) : null}
          <div className="flex items-center gap-1.5">
            <button
              tabIndex={0}
              type="submit"
              className={APPLY_BTN_PRIMARY}
              disabled={
                saving ||
                (urlRequired && !loginUrl.trim()) ||
                !username.trim() ||
                (!useSharedPassword && password.length < 6)
              }
            >
              {saving ? <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
              Save login
            </button>
            <button
              tabIndex={saving ? -1 : 0}
              type="button"
              className={APPLY_BTN_SOFT}
              disabled={saving}
              onClick={() => {
                setAdding(false);
                setLoginUrl(start.loginUrl);
                setUsername(start.username);
                setPassword('');
                setSaveError('');
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
