import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Copy, ExternalLink, Inbox, KeyRound, Loader2, Plus } from 'lucide-react';
import { JOBS_PATHS } from '@jobs/jobsPaths';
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
  const [info, setInfo] = useState<ApplicationPortalInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [loginUrl, setLoginUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getApplicationPortal(applicationId);
      setInfo(data);
      setLoginUrl(data.portalAccount?.loginUrl || data.portalUrl || '');
      setUsername(
        data.portalAccount?.username ||
          data.defaultCredentials.username ||
          data.defaultCredentials.email ||
          '',
      );
    } catch {
      setInfo(null);
    } finally {
      setLoading(false);
    }
  }, [applicationId]);

  useEffect(() => {
    void load();
  }, [load]);

  const copyValue = (key: string, value: string) => {
    if (!value) return;
    void copyToClipboard(value).then((ok) => {
      if (!ok) return;
      setCopiedField(key);
      window.setTimeout(() => setCopiedField((prev) => (prev === key ? null : prev)), 1500);
    });
  };

  const handleSavePortal = async () => {
    if (saving || !username.trim() || password.length < 6) return;
    setSaving(true);
    setSaveError('');
    try {
      await createSiteAccount({
        ...(loginUrl.trim() ? { loginUrl: loginUrl.trim() } : {}),
        ...(info?.siteKey ? { siteKey: info.siteKey } : {}),
        ...(info?.siteLabel ? { siteLabel: info.siteLabel } : {}),
        username: username.trim(),
        password,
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
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
        Checking employer portal login…
      </div>
    );
  }
  if (!info) return null;

  const account = info.portalAccount;
  const href = safeExternalUrl(account?.loginUrl || info.portalUrl);
  const activeUsername =
    account?.username || info.defaultCredentials.username || info.defaultCredentials.email;
  const inboxEmail = account?.loginEmail || info.defaultCredentials.email;

  return (
    <div className="grid gap-2.5 rounded-xl border border-edge bg-panel2/40 p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <KeyRound className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden />
          <span className="truncate font-semibold text-ink">
            {info.siteLabel || 'Employer portal'}
          </span>
          {account ? (
            <span className="rounded-full bg-[var(--jobs-muted-fill)] px-2 py-0.5 text-[11px] font-medium text-ink2">
              {siteAccountStatusLabel(account)}
            </span>
          ) : (
            <span className="rounded-full bg-[var(--jobs-muted-fill)] px-2 py-0.5 text-[11px] font-medium text-ink3">
              {info.defaultCredentials.hasCustomPassword
                ? 'Shared credentials'
                : 'Auto credentials'}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {href ? (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
            >
              Open portal
              <ExternalLink className="h-3 w-3" aria-hidden />
            </a>
          ) : null}
          {!compact ? (
            <Link
              to={`${JOBS_PATHS.inbox}?app=${encodeURIComponent(applicationId)}`}
              className="inline-flex items-center gap-1 font-medium text-ink2 hover:text-ink hover:underline"
            >
              <Inbox className="h-3 w-3" aria-hidden />
              Portal emails
            </Link>
          ) : null}
        </div>
      </div>

      <div className="grid gap-1.5">
        {inboxEmail ? (
          <div className="flex items-center justify-between gap-2 rounded-md bg-panel px-2 py-1">
            <span className="text-[11px] text-ink3">Apply email</span>
            <span className="flex min-w-0 items-center gap-1.5">
              <code className="truncate font-mono text-[11px] text-ink">{inboxEmail}</code>
              <button
                type="button"
                className="text-ink3 hover:text-ink"
                aria-label="Copy apply email"
                onClick={() => copyValue('email', inboxEmail)}
              >
                {copiedField === 'email' ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-good" aria-hidden />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden />
                )}
              </button>
            </span>
          </div>
        ) : null}

        {activeUsername && activeUsername !== inboxEmail ? (
          <div className="flex items-center justify-between gap-2 rounded-md bg-panel px-2 py-1">
            <span className="text-[11px] text-ink3">Portal username</span>
            <span className="flex min-w-0 items-center gap-1.5">
              <code className="truncate font-mono text-[11px] text-ink">{activeUsername}</code>
              <button
                type="button"
                className="text-ink3 hover:text-ink"
                aria-label="Copy portal username"
                onClick={() => copyValue('username', activeUsername)}
              >
                {copiedField === 'username' ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-good" aria-hidden />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden />
                )}
              </button>
            </span>
          </div>
        ) : null}

        {account ? (
          <AIApplySecretValue
            key={`portal-pw:${account.id}:${account.updatedAt}`}
            label={`password for ${info.siteLabel || account.siteKey}`}
            load={() => revealSiteAccountPassword(account.id)}
          />
        ) : info.defaultCredentials.hasCustomPassword ? (
          <AIApplySecretValue
            key={`portal-shared:${applicationId}`}
            label="shared portal password"
            load={() => revealAIApplyDefaultPassword()}
          />
        ) : (
          <p className="text-[11px] text-ink3">
            No site-specific login saved yet. Configure your shared credentials in{' '}
            <Link
              to={`${JOBS_PATHS.applyAI}?view=setup`}
              className="font-medium text-ink2 underline"
            >
              AI Apply Setup
            </Link>{' '}
            or save a portal login below.
          </p>
        )}
      </div>

      {!adding ? (
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            className="inline-flex items-center gap-1 text-[11px] font-medium text-ink2 hover:text-ink hover:underline"
            onClick={() => {
              setSaveError('');
              setAdding(true);
            }}
          >
            <Plus className="h-3 w-3" aria-hidden />
            {account ? 'Update portal login' : 'Save portal login'}
          </button>
          <Link
            to={`${JOBS_PATHS.applyAI}?view=setup`}
            className="text-[11px] text-ink3 hover:text-ink hover:underline"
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
            <p role="alert" className="text-[11px] text-bad">
              {saveError}
            </p>
          ) : null}
          <label className="grid gap-1 text-[11px] text-ink2">
            Portal URL
            <input
              type="url"
              className={APPLY_INPUT}
              value={loginUrl}
              placeholder="https://company.wd5.myworkdayjobs.com/…"
              disabled={saving}
              onChange={(e) => setLoginUrl(e.target.value)}
            />
          </label>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="grid gap-1 text-[11px] text-ink2">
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
            <label className="grid gap-1 text-[11px] text-ink2">
              Password
              <input
                type="password"
                className={APPLY_INPUT}
                autoComplete="new-password"
                minLength={6}
                maxLength={200}
                value={password}
                required
                disabled={saving}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="submit"
              className={APPLY_BTN_PRIMARY}
              disabled={saving || !username.trim() || password.length < 6}
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
              Save login
            </button>
            <button
              type="button"
              className={APPLY_BTN_SOFT}
              disabled={saving}
              onClick={() => setAdding(false)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
