import { lazy, Suspense, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Copy, Loader2, Plus, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { APPLY_CARDS, JOBS_PATHS } from '@jobs/jobsPaths';
import { SettingsLayout, type SettingsNavigationGroup } from '@jobs/shell/settings/SettingsLayout';
import { JOBS_SETTINGS_SUBPATHS, jobsSettingsPath } from '@jobs/shell/settings/settingsPaths';
import { useScrollToHashCard } from '../ApplyCard';
import { APPLY_BTN_PRIMARY, APPLY_BTN_SOFT, APPLY_ICON_BTN, APPLY_INPUT } from '../applyUi';
import {
  createSiteAccount,
  deleteSiteAccount,
  revealAIApplyDefaultPassword,
  revealSiteAccountPassword,
  updateAIApplyCredentials,
  updateSiteAccountPassword,
  type AIApplyOverview,
  type SiteAccount,
} from './aiApplyApi';
import { copyToClipboard, errorText, siteAccountStatusLabel, timeAgo } from './aiApplyHelpers';
import { safeExternalUrl } from '@jobs/lib/utils/url';
import { AIApplySecretValue } from './AIApplySecretValue';
import { RejectionPatternsCard } from './RejectionPatternsCard';
import { SettingsBlock, SettingsRow, SettingsSection } from './AIApplySettingsUI';

const AIApplyProvidersCard = lazy(() =>
  import('./AIApplyProvidersCard').then((module) => ({ default: module.AIApplyProvidersCard })),
);

/**
 * AI Apply › Setup: one settings column on narrow screens, two columns of
 * sections from 1280px — how AI Apply runs (automation, the extension, who it
 * applies as, site accounts) beside what it uses and avoids (AI connections,
 * match preferences, skip rules, board reliability). The page passes the
 * sections that need its live state; the rest load here.
 */
export function AIApplySetupPanel({
  overview,
  onReload,
  automation,
  extension,
  preferences,
  reliability,
}: {
  overview: AIApplyOverview;
  onReload: () => void;
  automation?: ReactNode;
  extension?: ReactNode;
  preferences?: ReactNode;
  /** Board reliability, read from its own endpoint. */
  reliability?: ReactNode;
}) {
  useScrollToHashCard();
  const groups: readonly SettingsNavigationGroup[] = [
    {
      title: 'Automation',
      sections: [
        ...(automation ? [['automation', 'Automation', 'pause enable mode'] as const] : []),
        ...(extension
          ? [[APPLY_CARDS.extension.id, 'Job Companion', 'browser extension pairing'] as const]
          : []),
        ['apply-identity', 'Applies as', 'identity email username password'],
        ['site-accounts', 'Site accounts', 'credentials login'],
      ],
    },
    {
      title: 'Matching',
      sections: [
        ['ai-connections', 'AI connections', 'keys models'],
        ...(preferences
          ? [
              [
                APPLY_CARDS.preferences.id,
                'Match preferences',
                'roles locations daily cap',
              ] as const,
            ]
          : []),
        ['skip-rules', 'Skip rules', 'declines muted blocked jobs'],
      ],
    },
  ];

  return (
    <SettingsLayout groups={groups} wide>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius)] border border-edge bg-panel2/50 px-3 py-1.5 text-[length:var(--fs-xs)]"><span className="text-ink2">Synced with Jobs Settings.</span><Link to={jobsSettingsPath(JOBS_SETTINGS_SUBPATHS.aiApply)} className="font-medium text-[var(--jh-ink)] underline">Open in Jobs Settings</Link></div>
      <div className="grid w-full min-w-0 items-start gap-6 pb-6 2xl:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-6">
          {automation}
          {extension}
          <IdentityCard overview={overview} onChanged={onReload} />
          <AccountsCard accounts={overview.accounts} hasSharedPassword={Boolean(overview.identity.hasCustomPassword && !overview.identity.sharedPasswordWeak)} secretsReady={overview.identity.secretsReady} onChanged={onReload} />
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <div
            id="ai-connections"
            tabIndex={-1}
            className="min-w-0 scroll-mt-24 @4xl/settings:scroll-mt-3"
          >
            <Suspense
              fallback={
                <p role="status" className="px-0.5 text-[length:var(--fs-xs)] text-ink3">
                  Loading AI connections…
                </p>
              }
            >
              <AIApplyProvidersCard aiAvailable={overview.aiAvailable} />
            </Suspense>
          </div>
          {preferences}
          <SettingsSection
            id="skip-rules"
            title="Skip rules"
            help="Review recurring reasons for declining a role. Add or remove patterns as your preferences change."
          >
            <RejectionPatternsCard />
          </SettingsSection>
          {reliability}
        </div>
      </div>
    </SettingsLayout>
  );
}

/** The server refuses shorter (or common) shared portal passwords. */
const SHARED_PASSWORD_MIN = 12;

export function IdentityCard({
  overview,
  onChanged,
}: {
  overview: Pick<AIApplyOverview, 'identity' | 'accountSites'>;
  onChanged: () => void;
}) {
  const { identity, accountSites } = overview;
  const [editingCreds, setEditingCreds] = useState(false);
  const [usernameInput, setUsernameInput] = useState(identity.username || '');
  const [passwordInput, setPasswordInput] = useState('');
  const [savingCreds, setSavingCreds] = useState(false);
  const [credError, setCredError] = useState('');
  const [credSuccess, setCredSuccess] = useState('');
  const [credRevision, setCredRevision] = useState(0);
  const sites = `${accountSites.slice(0, 4).join(', ')}${accountSites.length > 4 ? ', …' : ''}`;
  const weakPassword = Boolean(identity.hasCustomPassword && identity.sharedPasswordWeak);

  const clearSharedPassword = async () => {
    if (savingCreds) return;
    setSavingCreds(true);
    setCredError('');
    setCredSuccess('');
    try {
      await updateAIApplyCredentials({ clearPassword: true });
      setCredRevision((v) => v + 1);
      setCredSuccess('Cleared. New employer portal accounts get their own random password.');
      onChanged();
    } catch (err) {
      setCredError(errorText(err, 'Could not clear the shared password.'));
    } finally {
      setSavingCreds(false);
    }
  };

  const saveSharedCredentials = async () => {
    if (savingCreds) return;
    const trimmedUser = usernameInput.trim();
    const hasPw = passwordInput.length > 0;
    if (!trimmedUser && !hasPw) return;
    if (
      trimmedUser &&
      (trimmedUser.length < 3 || trimmedUser.length > 80 || /\s/.test(trimmedUser))
    ) {
      setCredError('Username must be 3–80 non-space characters.');
      return;
    }
    if (hasPw && (passwordInput.length < SHARED_PASSWORD_MIN || passwordInput.length > 200)) {
      setCredError(`Password must be ${SHARED_PASSWORD_MIN}–200 characters.`);
      return;
    }
    setSavingCreds(true);
    setCredError('');
    setCredSuccess('');
    try {
      await updateAIApplyCredentials({
        ...(trimmedUser && trimmedUser !== identity.username ? { username: trimmedUser } : {}),
        ...(hasPw ? { password: passwordInput } : {}),
      });
      setPasswordInput('');
      setEditingCreds(false);
      setCredRevision((v) => v + 1);
      setCredSuccess('Saved. Used in Job Companion and AI Apply (per-site if a portal refuses them).');
      onChanged();
    } catch (err) {
      setCredError(errorText(err, 'Could not save portal credentials.'));
    } finally {
      setSavingCreds(false);
    }
  };

  return (
    <SettingsSection
      id="apply-identity"
      title="Applies as"
      help="Your shared sign-up email, username, and portal password for employer sites — used in Job Companion and AI Apply."
    >
      <SettingsRow
        label="Apply email"
        description={
          identity.inboxStatus === 'active' ? (
            <>
              Replies land in your{' '}
              <Link
                to={JOBS_PATHS.inbox}
                className="font-medium text-ink2 hover:text-ink hover:underline"
              >
                Jobs inbox
              </Link>
              {identity.forwardsTo ? (
                <>
                  {' '}
                  and{' '}
                  <Link
                    to={`${jobsSettingsPath(JOBS_SETTINGS_SUBPATHS.pipeline)}#inbox-forwarding`}
                    className="font-medium text-ink2 hover:text-ink hover:underline"
                  >
                    forward to {identity.forwardsTo}
                  </Link>
                </>
              ) : null}
              .
            </>
          ) : (
            'Mail delivery is unavailable for this address.'
          )
        }
        help="Employer forms and application emails use this address. The résumé you attach keeps its own contact details."
      >
        <CopyField
          label="Apply email"
          value={identity.email}
          disabled={identity.inboxStatus !== 'active'}
        />
      </SettingsRow>
      <SettingsRow
        label="Username"
        help="Used where a sign-up form asks for a username as well as the email."
      >
        <CopyField label="Username" value={identity.username} />
      </SettingsRow>
      <SettingsRow
        label="Shared portal password"
        description={
          !identity.secretsReady ? (
            <span className="text-warn">
              Encrypted password storage is unavailable right now. You can still use your apply email and username.
            </span>
          ) : weakPassword ? (
            <span className="text-warn">
              This password is too short or too common. Set one of at least {SHARED_PASSWORD_MIN}{' '}
              characters, or clear it so each site gets its own random password.
            </span>
          ) : identity.hasCustomPassword ? (
            `Used to sign up and sign in on employer portals (${sites}).`
          ) : (
            `When a site needs an account (${sites}), you can use this email and username with a new random password for that site alone.`
          )
        }
      >
        {identity.secretsReady && !editingCreds ? (
          <button
            type="button"
            className={APPLY_BTN_SOFT}
            onClick={() => {
              setUsernameInput(identity.username || '');
              setPasswordInput('');
              setCredError('');
              setCredSuccess('');
              setEditingCreds(true);
            }}
          >
            {weakPassword
              ? 'Set a stronger password'
              : identity.hasCustomPassword
                ? 'Edit username & password'
                : 'Set my username & password'}
          </button>
        ) : null}
        {weakPassword && !editingCreds ? (
          <button
            type="button"
            className={APPLY_BTN_SOFT}
            disabled={savingCreds}
            onClick={() => void clearSharedPassword()}
          >
            Clear it
          </button>
        ) : null}
      </SettingsRow>
      {identity.secretsReady && identity.hasCustomPassword && !editingCreds ? (
        <SettingsBlock className="pt-0">
          <AIApplySecretValue
            key={`shared-pw:${identity.passwordSetAt ?? ''}:${credRevision}`}
            label="shared portal password"
            load={() => revealAIApplyDefaultPassword()}
          />
        </SettingsBlock>
      ) : null}
      {editingCreds || credError || credSuccess ? (
        <SettingsBlock>
          {credError ? (
            <p role="alert" className="text-[length:var(--fs-2xs)] text-bad">
              {credError}
            </p>
          ) : null}
          {credSuccess ? (
            <p role="status" className="text-[length:var(--fs-2xs)] text-good">
              {credSuccess}
            </p>
          ) : null}
          {editingCreds ? (
            <form
              className="grid gap-2 sm:grid-cols-2"
              onSubmit={(event) => {
                event.preventDefault();
                void saveSharedCredentials();
              }}
            >
              <label className="flex flex-col gap-1 text-[length:var(--fs-2xs)] text-ink2">
                Preferred portal username
                <input
                  type="text"
                  className={APPLY_INPUT}
                  value={usernameInput}
                  minLength={3}
                  maxLength={80}
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="e.g. alex.senior.swe"
                  disabled={savingCreds}
                  onChange={(e) => setUsernameInput(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-[length:var(--fs-2xs)] text-ink2">
                Shared portal password (encrypted at rest)
                <input
                  type="password"
                  className={APPLY_INPUT}
                  value={passwordInput}
                  minLength={SHARED_PASSWORD_MIN}
                  maxLength={200}
                  autoComplete="new-password"
                  placeholder={
                    identity.hasCustomPassword && !weakPassword
                      ? 'Leave blank to keep current'
                      : `At least ${SHARED_PASSWORD_MIN} characters`
                  }
                  disabled={savingCreds}
                  onChange={(e) => setPasswordInput(e.target.value)}
                />
              </label>
              <div className="flex flex-wrap justify-end gap-1.5 sm:col-span-2">
                <button
                  type="button"
                  className={APPLY_BTN_SOFT}
                  disabled={savingCreds}
                  onClick={() => {
                    setEditingCreds(false);
                    setPasswordInput('');
                    setCredError('');
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={APPLY_BTN_PRIMARY}
                  disabled={
                    savingCreds ||
                    (!passwordInput && usernameInput.trim() === (identity.username || ''))
                  }
                >
                  {savingCreds ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
                  Save credentials
                </button>
              </div>
            </form>
          ) : null}
        </SettingsBlock>
      ) : null}
      <SettingsRow
        label="What it sends"
        help="AI Apply attaches your résumé and letter and answers screening questions from your library."
      >
        <nav
          aria-label="Application kit"
          className="flex flex-wrap gap-x-3 gap-y-1 text-[12px] font-medium text-ink2"
        >
          <Link to={JOBS_PATHS.resumes} className="hover:text-ink hover:underline">
            Résumés
          </Link>
          <Link to={JOBS_PATHS.applyCoverLetters} className="hover:text-ink hover:underline">
            Cover letters
          </Link>
          <Link to={APPLY_CARDS.answers.to} className="hover:text-ink hover:underline">
            Answers
          </Link>
        </nav>
      </SettingsRow>
    </SettingsSection>
  );
}

function CopyField({
  label,
  value,
  disabled = false,
}: {
  label: string;
  value: string;
  disabled?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex min-w-0 max-w-full items-center gap-1">
      <code className="min-w-0 truncate rounded-md bg-[var(--jobs-muted-fill)] px-2 py-1 font-mono text-[length:var(--fs-2xs)] text-ink">
        {value || 'Being set up…'}
      </code>
      <button
        type="button"
        className={APPLY_ICON_BTN}
        aria-label={`Copy ${label.toLowerCase()}`}
        disabled={disabled || !value}
        onClick={() => {
          void copyToClipboard(value).then((ok) => {
            if (!ok) return;
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? (
          <CheckCircle2 className="h-3.5 w-3.5 text-good" aria-hidden />
        ) : (
          <Copy className="h-3.5 w-3.5" aria-hidden />
        )}
      </button>
    </div>
  );
}

export function AccountsCard({
  accounts,
  hasSharedPassword = false,
  secretsReady = true,
  onChanged,
}: {
  accounts: SiteAccount[];
  hasSharedPassword?: boolean;
  secretsReady?: boolean;
  onChanged: () => void;
}) {
  const [confirming, setConfirming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [addingAccount, setAddingAccount] = useState(false);
  const [newLoginUrl, setNewLoginUrl] = useState('');
  const [newSiteLabel, setNewSiteLabel] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newUseShared, setNewUseShared] = useState(hasSharedPassword);
  const [accountQuery, setAccountQuery] = useState('');
  const [visibleAccountCount, setVisibleAccountCount] = useState(20);
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [passwordRevision, setPasswordRevision] = useState(0);
  const [accountError, setAccountError] = useState('');
  const [accountSuccess, setAccountSuccess] = useState('');
  const filteredAccounts = useMemo(() => {
    const needle = accountQuery.trim().toLocaleLowerCase();
    return needle
      ? accounts.filter((a) => `${a.siteLabel} ${a.siteKey} ${a.username} ${a.loginEmail ?? ''}`.toLocaleLowerCase().includes(needle))
      : accounts;
  }, [accountQuery, accounts]);
  const visibleAccounts = filteredAccounts.slice(0, visibleAccountCount);

  const savePassword = async (id: string) => {
    const hasPw = password.length >= 6 && password.length <= 200;
    if (!secretsReady || !hasPw || saving) return;
    setSaving(true);
    setAccountError('');
    try {
      await updateSiteAccountPassword(id, password);
      setPassword('');
      setEditing(null);
      setPasswordRevision((value) => value + 1);
      setAccountSuccess('Site password updated. Job Companion and AI Apply will use it on the next sign-in.');
      onChanged();
    } catch (err) {
      setAccountError(errorText(err, 'Could not update the site password.'));
    } finally {
      setSaving(false);
    }
  };

  const addPortalAccount = async () => {
    const useShared = hasSharedPassword && newUseShared;
    if (!secretsReady || saving || !newLoginUrl.trim() || !newUsername.trim() || (!useShared && newPassword.length < 6)) return;
    setSaving(true);
    setAccountError('');
    setAccountSuccess('');
    try {
      await createSiteAccount({
        loginUrl: newLoginUrl.trim(),
        ...(newSiteLabel.trim() ? { siteLabel: newSiteLabel.trim() } : {}),
        username: newUsername.trim(),
        ...(useShared ? { useSharedPassword: true } : { password: newPassword }),
      });
      setNewLoginUrl(''); setNewSiteLabel(''); setNewUsername(''); setNewPassword('');
      setAddingAccount(false);
      setAccountSuccess('Portal login saved. Available in Job Companion, Application Detail, and AI Apply.');
      onChanged();
    } catch (err) { setAccountError(errorText(err, 'Could not save the portal login.')); } finally { setSaving(false); }
  };

  return (
    <SettingsSection
      id="site-accounts"
      title="Site accounts"
      help="Employer portal logins saved from Job Companion or Linear Jobs, or created by AI Apply."
      actions={
        secretsReady && !addingAccount ? (
          <button
            type="button"
            className={APPLY_BTN_SOFT}
            onClick={() => {
              setAddingAccount(true); setNewUseShared(hasSharedPassword);
              setAccountError(''); setAccountSuccess('');
            }}
          >
            <Plus className="size-3.5" aria-hidden />
            Add portal login
          </button>
        ) : null
      }
    >
      {!secretsReady ? <SettingsBlock><p className="text-[length:var(--fs-2xs)] text-warn">Encrypted password storage is unavailable right now. You can view and forget saved sites, but adding, revealing, or updating passwords is turned off.</p></SettingsBlock> : null}
      {secretsReady && addingAccount ? (
        <SettingsBlock>
          <form
            className="grid gap-2 sm:grid-cols-2"
            onSubmit={(event) => {
              event.preventDefault();
              void addPortalAccount();
            }}
          >
            <label className="flex flex-col gap-1 text-[length:var(--fs-2xs)] text-ink2">
              Employer portal URL
              <input
                type="url"
                className={APPLY_INPUT}
                placeholder="https://company.wd5.myworkdayjobs.com/…"
                value={newLoginUrl}
                required
                disabled={saving}
                onChange={(e) => setNewLoginUrl(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1 text-[length:var(--fs-2xs)] text-ink2">
              Portal label (optional)
              <input
                type="text"
                className={APPLY_INPUT}
                placeholder="e.g. Stripe (Workday)"
                value={newSiteLabel}
                disabled={saving}
                onChange={(e) => setNewSiteLabel(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1 text-[length:var(--fs-2xs)] text-ink2">
              Username or email
              <input
                type="text"
                className={APPLY_INPUT}
                placeholder="username or email"
                value={newUsername}
                required
                disabled={saving}
                onChange={(e) => setNewUsername(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1 text-[length:var(--fs-2xs)] text-ink2">
              Password
              <input
                type="password"
                className={APPLY_INPUT}
                autoComplete="new-password"
                minLength={hasSharedPassword && newUseShared ? undefined : 6}
                maxLength={200}
                value={newPassword}
                placeholder={hasSharedPassword && newUseShared ? 'Using your shared password' : undefined}
                required={!(hasSharedPassword && newUseShared)}
                disabled={saving || (hasSharedPassword && newUseShared)}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </label>
            {hasSharedPassword ? (
              <label className="flex items-center gap-1.5 text-[length:var(--fs-2xs)] text-ink2 sm:col-span-2"><input type="checkbox" checked={newUseShared} disabled={saving} onChange={(e) => setNewUseShared(e.target.checked)} />Use my shared Linear Jobs portal password</label>
            ) : null}
            <div className="flex flex-wrap justify-end gap-1.5 sm:col-span-2">
              <button
                type="button"
                className={APPLY_BTN_SOFT}
                disabled={saving}
                onClick={() => {
                  setAddingAccount(false);
                  setNewPassword('');
                  setAccountError('');
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                className={APPLY_BTN_PRIMARY}
                disabled={saving || !newLoginUrl.trim() || !newUsername.trim() || (!(hasSharedPassword && newUseShared) && newPassword.length < 6)}
              >
                {saving ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
                Save portal login
              </button>
            </div>
          </form>
        </SettingsBlock>
      ) : null}
      {accountError || accountSuccess || accounts.length > 12 ? (
        <SettingsBlock>
          {accountError ? (
            <p role="alert" className="text-[length:var(--fs-2xs)] text-bad">
              {accountError}
            </p>
          ) : null}
          {accountSuccess ? (
            <p role="status" className="text-[length:var(--fs-2xs)] text-good">
              {accountSuccess}
            </p>
          ) : null}
          {accounts.length > 12 ? (
            <input
              type="search"
              aria-label="Search site accounts"
              className={cn(APPLY_INPUT, 'h-8')}
              placeholder="Search employer accounts"
              value={accountQuery}
              onChange={(event) => {
                setAccountQuery(event.target.value);
                setVisibleAccountCount(20);
              }}
            />
          ) : null}
        </SettingsBlock>
      ) : null}
      {accounts.length === 0 ? (
        <p className="px-3.5 py-2.5 text-[12px] text-ink3">
          None yet. They appear the first time Workday, iCIMS, Taleo or a similar site asks for an
          account.
        </p>
      ) : filteredAccounts.length === 0 ? (
        <p className="px-3.5 py-2.5 text-[12px] text-ink3">No matching site accounts.</p>
      ) : (
        <ul className="flex max-h-[28rem] flex-col divide-y divide-[var(--jobs-hairline)] overflow-y-auto">
          {visibleAccounts.map((account) => (
            <li key={account.id} className="flex flex-col gap-1.5 px-3.5 py-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[length:var(--fs-xs)] font-medium text-ink">
                    {safeExternalUrl(account.loginUrl) ? (
                      <a
                        href={safeExternalUrl(account.loginUrl) ?? undefined}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="hover:underline"
                      >
                        {account.siteLabel || account.siteKey}
                      </a>
                    ) : (
                      account.siteLabel || account.siteKey
                    )}
                  </p>
                  <p className="truncate text-[12px] text-ink3">
                    {account.username}{account.loginEmail && account.loginEmail !== account.username ? ` (${account.loginEmail})` : ''} · {siteAccountStatusLabel(account)}
                    {account.lastUsedAt ? ` · used ${timeAgo(account.lastUsedAt)}` : ''}
                  </p>
                </div>
                {secretsReady && editing !== account.id ? (
                  <button
                    type="button"
                    className="shrink-0 text-[12px] font-medium text-ink2 hover:text-ink hover:underline"
                    onClick={() => {
                      setEditing(account.id);
                      setPassword('');
                      setAccountError('');
                      setAccountSuccess('');
                    }}
                  >
                    Update password
                  </button>
                ) : null}
                {confirming === account.id ? (
                  <span className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      className="text-[12px] font-semibold text-bad hover:underline"
                      disabled={deleting === account.id}
                      onClick={() => {
                        setDeleting(account.id);
                        setAccountError('');
                        setAccountSuccess('');
                        void deleteSiteAccount(account.id)
                          .then(() => {
                            setConfirming(null);
                            setAccountSuccess(
                              `Forgot ${account.siteLabel || account.siteKey}. A fresh login can be saved the next time that site asks.`,
                            );
                            onChanged();
                          })
                          .catch((err) => {
                            setAccountError(errorText(err, 'Could not forget the site account.'));
                          })
                          .finally(() => setDeleting(null));
                      }}
                    >
                      {deleting === account.id ? 'Forgetting…' : 'Forget it'}
                    </button>
                    <button
                      type="button"
                      className="text-[12px] text-ink3 hover:text-ink"
                      disabled={deleting === account.id}
                      onClick={() => setConfirming(null)}
                    >
                      Cancel
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className={APPLY_ICON_BTN}
                    aria-label={`Forget ${account.siteLabel || account.siteKey}`}
                    onClick={() => setConfirming(account.id)}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden />
                  </button>
                )}
              </div>
              {secretsReady ? (
                <AIApplySecretValue
                  key={`${account.id}:${account.updatedAt}:${passwordRevision}`}
                  label={`password for ${account.siteLabel || account.siteKey}`}
                  load={() => revealSiteAccountPassword(account.id)}
                />
              ) : null}
              {secretsReady && editing === account.id ? (
                <form
                  className="flex flex-wrap items-end gap-1.5"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void savePassword(account.id);
                  }}
                >
                  <label className="min-w-44 flex-1 text-[length:var(--fs-2xs)] text-ink2">
                    New password from this site
                    <input
                      type="password"
                      className={APPLY_INPUT}
                      autoComplete="new-password"
                      autoCapitalize="none"
                      spellCheck={false}
                      minLength={6}
                      maxLength={200}
                      value={password}
                      disabled={saving}
                      onChange={(event) => setPassword(event.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className={APPLY_BTN_SOFT}
                    disabled={saving}
                    onClick={() => {
                      setEditing(null);
                      setPassword('');
                      setAccountError('');
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className={APPLY_BTN_PRIMARY}
                    disabled={saving || password.length < 6 || password.length > 200}
                  >
                    {saving ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
                    Save
                  </button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {visibleAccountCount < filteredAccounts.length ? (
        <div className="px-3.5 py-2">
          <button
            type="button"
            className={APPLY_BTN_SOFT}
            onClick={() => setVisibleAccountCount((count) => count + 20)}
          >
            Show {Math.min(20, filteredAccounts.length - visibleAccountCount)} more accounts
          </button>
        </div>
      ) : null}
    </SettingsSection>
  );
}
