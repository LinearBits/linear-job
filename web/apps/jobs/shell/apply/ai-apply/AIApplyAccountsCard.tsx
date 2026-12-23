import { useMemo, useState } from 'react';
import { Loader2Icon, PlusIcon, Trash2Icon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { APPLY_BTN_PRIMARY, APPLY_BTN_SOFT, APPLY_ICON_BTN, APPLY_INPUT } from '../applyUi';
import {
  createSiteAccount,
  deleteSiteAccount,
  revealSiteAccountPassword,
  updateSiteAccountPassword,
  type SiteAccount,
} from './aiApplyApi';
import { errorText, siteAccountStatusLabel, timeAgo } from './aiApplyHelpers';
import { safeExternalUrl } from '@jobs/lib/utils/url';
import { AIApplySecretValue } from './AIApplySecretValue';
import { SettingsBlock, SettingsSection } from './AIApplySettingsUI';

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
      ? accounts.filter((a) =>
          `${a.siteLabel} ${a.siteKey} ${a.username} ${a.loginEmail ?? ''}`
            .toLocaleLowerCase()
            .includes(needle),
        )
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
      setAccountSuccess(
        'Site password updated. Job Companion and AI Apply will use it on the next sign-in.',
      );
      onChanged();
    } catch (err) {
      setAccountError(errorText(err, 'Could not update the site password.'));
    } finally {
      setSaving(false);
    }
  };

  const addPortalAccount = async () => {
    const useShared = hasSharedPassword && newUseShared;
    if (
      !secretsReady ||
      saving ||
      !newLoginUrl.trim() ||
      !newUsername.trim() ||
      (!useShared && newPassword.length < 6)
    )
      return;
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
      setNewLoginUrl('');
      setNewSiteLabel('');
      setNewUsername('');
      setNewPassword('');
      setAddingAccount(false);
      setAccountSuccess(
        'Portal login saved. Available in Job Companion, Application Detail, and AI Apply.',
      );
      onChanged();
    } catch (err) {
      setAccountError(errorText(err, 'Could not save the portal login.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsSection
      id="site-accounts"
      title="Site accounts"
      help="Employer portal logins saved from Job Companion or Linear Jobs, or created by AI Apply."
      actions={
        secretsReady && !addingAccount ? (
          <button
            tabIndex={0}
            type="button"
            className={APPLY_BTN_SOFT}
            onClick={() => {
              setAddingAccount(true);
              setNewUseShared(hasSharedPassword);
              setAccountError('');
              setAccountSuccess('');
            }}
          >
            <PlusIcon className="size-3.5" aria-hidden />
            Add portal login
          </button>
        ) : null
      }
    >
      {!secretsReady ? (
        <SettingsBlock>
          <p className="text-[length:var(--fs-2xs)] text-warn">
            Encrypted password storage is unavailable right now. You can view and forget saved
            sites, but adding, revealing, or updating passwords is turned off.
          </p>
        </SettingsBlock>
      ) : null}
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
                placeholder={
                  hasSharedPassword && newUseShared ? 'Using your shared password' : undefined
                }
                required={!(hasSharedPassword && newUseShared)}
                disabled={saving || (hasSharedPassword && newUseShared)}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </label>
            {hasSharedPassword ? (
              <label className="flex items-center gap-1.5 text-[length:var(--fs-2xs)] text-ink2 sm:col-span-2">
                <input
                  type="checkbox"
                  checked={newUseShared}
                  disabled={saving}
                  onChange={(e) => setNewUseShared(e.target.checked)}
                />
                Use my shared Linear Jobs portal password
              </label>
            ) : null}
            <div className="flex flex-wrap justify-end gap-1.5 sm:col-span-2">
              <button
                tabIndex={saving ? -1 : 0}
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
                tabIndex={0}
                type="submit"
                className={APPLY_BTN_PRIMARY}
                disabled={
                  saving ||
                  !newLoginUrl.trim() ||
                  !newUsername.trim() ||
                  (!(hasSharedPassword && newUseShared) && newPassword.length < 6)
                }
              >
                {saving ? <Loader2Icon className="size-3.5 animate-spin" aria-hidden /> : null}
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
                    {account.username}
                    {account.loginEmail && account.loginEmail !== account.username
                      ? ` (${account.loginEmail})`
                      : ''}{' '}
                    · {siteAccountStatusLabel(account)}
                    {account.lastUsedAt ? ` · used ${timeAgo(account.lastUsedAt)}` : ''}
                  </p>
                </div>
                {secretsReady && editing !== account.id ? (
                  <button
                    tabIndex={0}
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
                      tabIndex={deleting === account.id ? -1 : 0}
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
                      tabIndex={deleting === account.id ? -1 : 0}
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
                    tabIndex={0}
                    type="button"
                    className={APPLY_ICON_BTN}
                    aria-label={`Forget ${account.siteLabel || account.siteKey}`}
                    onClick={() => setConfirming(account.id)}
                  >
                    <Trash2Icon className="h-3.5 w-3.5" aria-hidden />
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
                    tabIndex={saving ? -1 : 0}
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
                    tabIndex={0}
                    type="submit"
                    className={APPLY_BTN_PRIMARY}
                    disabled={saving || password.length < 6 || password.length > 200}
                  >
                    {saving ? <Loader2Icon className="size-3.5 animate-spin" aria-hidden /> : null}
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
            tabIndex={0}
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
