import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2Icon, CopyIcon, Loader2Icon } from 'lucide-react';
import { useToast } from '@linearbits/shared/ui/toast';
import { APPLY_CARDS, JOBS_PATHS } from '@jobs/jobsPaths';
import { JOBS_SETTINGS_SUBPATHS, jobsSettingsPath } from '@jobs/shell/settings/settingsPaths';
import { APPLY_BTN_PRIMARY, APPLY_BTN_SOFT, APPLY_ICON_BTN, APPLY_INPUT } from '../applyUi';
import {
  revealAIApplyDefaultPassword,
  updateAIApplyCredentials,
  type AIApplyOverview,
} from './aiApplyApi';
import { copyToClipboard, errorText } from './aiApplyHelpers';
import { AIApplySecretValue } from './AIApplySecretValue';
import { SettingsBlock, SettingsRow, SettingsSection } from './AIApplySettingsUI';

function CopyField({
  label,
  value,
  disabled = false,
}: {
  label: string;
  value: string;
  disabled?: boolean;
}) {
  const { push: toast } = useToast();
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex min-w-0 max-w-full items-center gap-1">
      <code className="min-w-0 truncate rounded-md bg-[var(--jobs-muted-fill)] px-2 py-1 font-mono text-[length:var(--fs-2xs)] text-ink">
        {value || 'Being set up…'}
      </code>
      <button
        tabIndex={disabled || !value ? -1 : 0}
        type="button"
        className={APPLY_ICON_BTN}
        aria-label={`Copy ${label.toLowerCase()}`}
        disabled={disabled || !value}
        onClick={() => {
          void copyToClipboard(value).then((ok) => {
            if (!ok) {
              toast(`Could not copy. Your ${label.toLowerCase()} is ${value}`, 'bad');
              return;
            }
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? (
          <CheckCircle2Icon className="h-3.5 w-3.5 text-good" aria-hidden />
        ) : (
          <CopyIcon className="h-3.5 w-3.5" aria-hidden />
        )}
      </button>
    </div>
  );
}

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
  const [savingCreds, setSavingCreds] = useState(false);
  const [credError, setCredError] = useState('');
  const [credSuccess, setCredSuccess] = useState('');
  const [credRevision, setCredRevision] = useState(0);
  const sites = `${accountSites.slice(0, 4).join(', ')}${accountSites.length > 4 ? ', …' : ''}`;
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

  const saveUsername = async () => {
    if (savingCreds) return;
    const trimmedUser = usernameInput.trim();
    if (!trimmedUser) return;
    if (
      trimmedUser &&
      (trimmedUser.length < 3 || trimmedUser.length > 80 || /\s/.test(trimmedUser))
    ) {
      setCredError('Username must be 3–80 non-space characters.');
      return;
    }
    setSavingCreds(true);
    setCredError('');
    setCredSuccess('');
    try {
      await updateAIApplyCredentials({ username: trimmedUser });
      setEditingCreds(false);
      setCredSuccess('Username saved for new accounts.');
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
      help="Use one application email and username across employer sites. Each new account gets its own password."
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
        {!editingCreds ? (
          <button
            type="button"
            tabIndex={0}
            className={APPLY_BTN_SOFT}
            onClick={() => {
              setUsernameInput(identity.username || '');
              setCredError('');
              setCredSuccess('');
              setEditingCreds(true);
            }}
          >
            Edit username
          </button>
        ) : null}
      </SettingsRow>
      <SettingsRow
        label="Site passwords"
        description={
          identity.secretsReady
            ? `Linear Job generates and encrypts a unique password for each new account, including on ${sites || 'employer sites'}. Manage saved logins below.`
            : 'Encrypted storage is unavailable. Account creation will resume when it returns.'
        }
      />
      {identity.hasCustomPassword && !editingCreds ? (
        <SettingsRow
          label="Previous shared password"
          description="Keep this password for older logins or remove it when you no longer need it."
        >
          <button
            type="button"
            className={APPLY_BTN_SOFT}
            tabIndex={savingCreds ? -1 : 0}
            disabled={savingCreds}
            onClick={() => void clearSharedPassword()}
          >
            Clear it
          </button>
        </SettingsRow>
      ) : null}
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
              className="grid gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void saveUsername();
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
              <div className="flex flex-wrap justify-end gap-1.5 sm:col-span-2">
                <button
                  tabIndex={savingCreds ? -1 : 0}
                  type="button"
                  className={APPLY_BTN_SOFT}
                  disabled={savingCreds}
                  onClick={() => {
                    setEditingCreds(false);
                    setCredError('');
                  }}
                >
                  Cancel
                </button>
                <button
                  tabIndex={0}
                  type="submit"
                  className={APPLY_BTN_PRIMARY}
                  disabled={
                    savingCreds ||
                    !usernameInput.trim() ||
                    usernameInput.trim() === (identity.username || '')
                  }
                >
                  {savingCreds ? (
                    <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                  ) : null}
                  Save username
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
          <Link to={JOBS_PATHS.resumes} className="jobs-touch-link hover:text-ink hover:underline">
            Résumés
          </Link>
          <Link
            to={JOBS_PATHS.applyCoverLetters}
            className="jobs-touch-link hover:text-ink hover:underline"
          >
            Cover letters
          </Link>
          <Link
            to={APPLY_CARDS.answers.to}
            className="jobs-touch-link hover:text-ink hover:underline"
          >
            Answers
          </Link>
        </nav>
      </SettingsRow>
    </SettingsSection>
  );
}
