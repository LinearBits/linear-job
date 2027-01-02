import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { requestConfirm } from '@/lib/chrome/confirmDialogStore';
import { CheckIcon } from 'lucide-react';
import { useAuthOptional } from '@/platform/session/authContext';
import {
  claimEmployerOrganization,
  requestManualEmployerVerification,
  updateEmployerOrganization,
  verifyEmployerDomain,
  type EmployerOrganization,
  type EmployerClaimChallenge,
} from '@jobs/platform/api/employerApi';
import { isDiscarding } from '@jobs/hooks/confirmDiscard';
import { useUnsavedGuard } from '@jobs/hooks/useUnsavedGuard';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';
import { writeSessionDraft } from '@jobs/lib/persistence/sessionDraft';
import { EmployerPageHeader, compactError } from './employerUi';
import { normalizeWebsite, validateWebsite } from './OrganizationOnboarding';
import { EmployerErpLinkCard } from './EmployerErpLinkCard';
import {
  isValidDomain,
  ORGANIZATION_SAVING_KEYS,
  readStoredEmployerSettingsDraft,
} from './employerSettingsHelpers';
import { useEmployerNotifications } from './useEmployerNotifications';
import { useEmployerTeam } from './useEmployerTeam';
import { EmployerOrganizationPanel } from './EmployerOrganizationPanel';
import { EmployerTeamPanel } from './EmployerTeamPanel';
import { EmployerNotificationsPanel } from './EmployerNotificationsPanel';

export function EmployerSettings({
  organization,
  onOrganizationUpdated,
  refreshVersion = 0,
  onDirtyChange,
}: {
  organization: EmployerOrganization;
  onOrganizationUpdated: (
    organization: Partial<EmployerOrganization> & Pick<EmployerOrganization, 'id'>,
  ) => void;
  refreshVersion?: number;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [name, setName] = useState(organization.name);
  const [domain, setDomain] = useState(organization.domain ?? '');
  const [website, setWebsite] = useState(organization.website ?? '');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [saving, setSaving] = useState('');
  const [claimChallenge, setClaimChallenge] = useState<EmployerClaimChallenge | null>(null);
  const [settingsDirty, setSettingsDirty] = useState(false);
  // A verified company keeps its domain locked; changing it is a deliberate step.
  const [changingDomain, setChangingDomain] = useState(false);
  const [draftRestored, setDraftRestored] = useState(false);
  const successRef = useRef<HTMLParagraphElement>(null);
  // A role picked from a member's select keeps focus there; the status still announces it.
  const focusSuccessRef = useRef(true);
  const preferencesDirtyRef = useRef(false);
  const domainActionInFlightRef = useRef(false);
  const savingRef = useRef(saving);
  savingRef.current = saving;
  const organizationEditRevisionRef = useRef(0);
  const domainEditRevisionRef = useRef(0);
  const organizationDirtyRef = useRef({
    name: false,
    website: false,
    domain: false,
  });

  function syncSettingsDirty() {
    setSettingsDirty(
      preferencesDirtyRef.current ||
        organizationDirtyRef.current.name ||
        organizationDirtyRef.current.website ||
        organizationDirtyRef.current.domain,
    );
  }

  const selfProfileId = useAuthOptional()?.userId ?? null;
  const {
    membersLoading,
    membersRefreshing,
    membersLoadError,
    inviteEmail,
    setInviteEmail,
    inviteRole,
    setInviteRole,
    inviteWarning,
    setInviteWarning,
    isSelf,
    loadMembers,
    invite,
    resendInvite,
    changeRole,
    removeMember,
    membersByRole,
  } = useEmployerTeam({
    organization,
    selfProfileId,
    saving,
    setSaving,
    setError,
    setSuccess,
    focusSuccessRef,
  });

  const {
    preferences,
    setPreferences,
    preferencesLoading,
    setPreferencesLoading,
    preferencesRefreshing,
    preferencesLoadError,
    preferencesChanged,
    setPreferencesChanged,
    notificationsBusy,
    loadPreferences,
    preferenceFor,
    togglePreference,
    setCadence,
    savePreferences,
  } = useEmployerNotifications({
    organizationId: organization.id,
    saving,
    preferencesDirtyRef,
    setSaving,
    setError,
    setSuccess,
    setSettingsDirty,
    syncSettingsDirty,
  });

  const canManageTeam =
    organization.currentUserRole === 'owner' || organization.currentUserRole === 'admin';
  const verified =
    organization.verificationStatus === 'verified' ||
    organization.verificationStatus === 'manual_verified';
  const organizationChanged =
    name.trim() !== organization.name.trim() ||
    website.trim() !== (organization.website ?? '').trim();
  const showDomainActions = !verified || changingDomain;
  const organizationBusy = ORGANIZATION_SAVING_KEYS.includes(saving);
  const websiteError = validateWebsite(website);

  useLayoutEffect(() => {
    organizationDirtyRef.current = { name: false, website: false, domain: false };
    preferencesDirtyRef.current = false;
    setSettingsDirty(false);
    setDraftRestored(false);
    const stored = readStoredEmployerSettingsDraft(organization.id);
    if (stored) {
      organizationDirtyRef.current = stored.organizationDirty;
      preferencesDirtyRef.current = stored.preferencesDirty;
      setName(stored.name);
      setDomain(stored.domain);
      setWebsite(stored.website);
      if (stored.preferencesDirty) {
        setPreferences(stored.preferences);
        setPreferencesLoading(false);
        setPreferencesChanged(true);
      }
      setSettingsDirty(
        stored.preferencesDirty ||
          stored.organizationDirty.name ||
          stored.organizationDirty.website ||
          stored.organizationDirty.domain,
      );
    }
    setDraftRestored(true);
  }, [organization.id]);

  useEffect(() => {
    if (!organizationDirtyRef.current.name) setName(organization.name);
    if (!organizationDirtyRef.current.domain) setDomain(organization.domain ?? '');
    if (!organizationDirtyRef.current.website) setWebsite(organization.website ?? '');
  }, [organization]);

  useEffect(() => {
    void loadMembers();
    if (!preferencesDirtyRef.current) void loadPreferences();
  }, [loadMembers, loadPreferences, refreshVersion]);

  useEffect(() => {
    onDirtyChange?.(settingsDirty);
  }, [onDirtyChange, settingsDirty]);

  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  useUnsavedGuard(settingsDirty);

  useEffect(() => {
    if (!success) return;
    if (focusSuccessRef.current) successRef.current?.focus({ preventScroll: true });
    focusSuccessRef.current = true;
    const timer = window.setTimeout(() => setSuccess(''), 6000);
    return () => window.clearTimeout(timer);
  }, [success]);

  // Discarded on the way to another page: nothing comes back with this one.
  useEffect(
    () => () => {
      const key = STORAGE_KEYS.EMPLOYER_SETTINGS_DRAFT(organization.id);
      if (isDiscarding()) writeSessionDraft(key, false, null);
    },
    [organization.id],
  );

  useEffect(() => {
    if (!draftRestored) return;
    writeSessionDraft(STORAGE_KEYS.EMPLOYER_SETTINGS_DRAFT(organization.id), settingsDirty, {
      name,
      domain,
      website,
      preferences,
      organizationDirty: organizationDirtyRef.current,
      preferencesDirty: preferencesDirtyRef.current,
    });
  }, [domain, draftRestored, name, organization.id, preferences, settingsDirty, website]);

  async function saveOrganization(event: FormEvent) {
    event.preventDefault();
    if (
      organizationBusy ||
      ORGANIZATION_SAVING_KEYS.includes(savingRef.current) ||
      !name.trim() ||
      Boolean(websiteError)
    )
      return;
    const editRevision = organizationEditRevisionRef.current;
    savingRef.current = 'organization';
    setSaving('organization');
    setError('');
    setSuccess('');
    try {
      const updated = await updateEmployerOrganization(organization.id, {
        name: name.trim(),
        // "" clears the site; null reads as "not sent" and kept the old one.
        website: normalizeWebsite(website),
      });
      if (editRevision === organizationEditRevisionRef.current) {
        organizationDirtyRef.current.name = false;
        organizationDirtyRef.current.website = false;
      }
      syncSettingsDirty();
      onOrganizationUpdated(updated);
      const domainPending =
        domain.trim().toLowerCase() !== (organization.domain ?? '').trim().toLowerCase();
      const baseMessage =
        editRevision === organizationEditRevisionRef.current
          ? 'Organization details saved.'
          : 'Organization details saved. Your newer edits are still unsaved.';
      setSuccess(
        domainPending
          ? `${baseMessage} Company domain changes apply through Claim domain, not Save.`
          : baseMessage,
      );
    } catch (nextError) {
      setError(compactError(nextError));
    } finally {
      savingRef.current = '';
      setSaving('');
    }
  }

  /** Moving a verified company to a new domain takes its live roles down until it is verified again. */
  async function confirmDomainChange(): Promise<boolean> {
    return (
      !verified ||
      requestConfirm({
        title: 'Change verified company domain?',
        body: 'Changing the domain un-verifies your company. Your published roles come off LinearBits until the new domain is verified. Continue?',
        confirmLabel: 'Change domain',
      })
    );
  }

  async function claimDomain() {
    const domainValue = domain.trim().toLowerCase();
    if (!domainValue || organizationBusy || domainActionInFlightRef.current) return;
    if (!isValidDomain(domainValue)) {
      setSuccess('');
      setError('Enter a valid company domain, for example company.com.');
      return;
    }
    domainActionInFlightRef.current = true;
    let started = false;
    try {
      if (!(await confirmDomainChange())) return;
      if (ORGANIZATION_SAVING_KEYS.includes(savingRef.current)) return;
      const editRevision = domainEditRevisionRef.current;
      started = true;
      savingRef.current = 'claim';
      setSaving('claim');
      setError('');
      setSuccess('');
      const challenge = await claimEmployerOrganization(organization.id, {
        domain: domainValue,
      });
      setClaimChallenge(challenge);
      if (editRevision === domainEditRevisionRef.current) {
        organizationDirtyRef.current.domain = false;
      }
      syncSettingsDirty();
      onOrganizationUpdated({
        id: organization.id,
        domain: challenge.domain,
        verificationStatus: 'pending',
      });
      setChangingDomain(false);
      setSuccess('Domain claimed. Add the TXT record below, then choose Check verification.');
    } catch (nextError) {
      setError(compactError(nextError));
    } finally {
      domainActionInFlightRef.current = false;
      if (started) {
        savingRef.current = '';
        setSaving('');
      }
    }
  }

  async function verifyDomain() {
    const claimedDomain = organization.domain?.trim().toLowerCase() ?? '';
    if (
      !claimedDomain ||
      organizationBusy ||
      ORGANIZATION_SAVING_KEYS.includes(savingRef.current)
    ) {
      return;
    }
    savingRef.current = 'verify';
    setSaving('verify');
    setError('');
    setSuccess('');
    try {
      const result = await verifyEmployerDomain(organization.id);
      if (domain.trim().toLowerCase() === claimedDomain) {
        organizationDirtyRef.current.domain = false;
      }
      syncSettingsDirty();
      onOrganizationUpdated({
        id: organization.id,
        domain: claimedDomain,
        verificationStatus: result.status,
      });
      setSuccess(
        result.status === 'verified' || result.status === 'manual_verified'
          ? 'Domain verified. Job publishing is now available.'
          : 'Verification check completed. Follow the requested domain steps and try again.',
      );
    } catch (nextError) {
      setError(compactError(nextError));
    } finally {
      savingRef.current = '';
      setSaving('');
    }
  }

  async function requestManualVerification() {
    const domainValue = domain.trim().toLowerCase();
    if (!domainValue || organizationBusy || domainActionInFlightRef.current) return;
    if (!isValidDomain(domainValue)) {
      setSuccess('');
      setError('Enter a valid company domain, for example company.com.');
      return;
    }
    domainActionInFlightRef.current = true;
    let started = false;
    try {
      if (!(await confirmDomainChange())) return;
      if (ORGANIZATION_SAVING_KEYS.includes(savingRef.current)) return;
      const editRevision = domainEditRevisionRef.current;
      started = true;
      savingRef.current = 'manual-verify';
      setSaving('manual-verify');
      setError('');
      setSuccess('');
      const result = await requestManualEmployerVerification(organization.id, domainValue);
      setClaimChallenge(null);
      if (editRevision === domainEditRevisionRef.current) {
        organizationDirtyRef.current.domain = false;
      }
      syncSettingsDirty();
      onOrganizationUpdated({
        id: organization.id,
        domain: domainValue,
        verificationStatus: result.status,
      });
      setChangingDomain(false);
      setSuccess(
        'Review requested. We check the company and email you, usually within two working days.',
      );
    } catch (nextError) {
      setError(compactError(nextError));
    } finally {
      domainActionInFlightRef.current = false;
      if (started) {
        savingRef.current = '';
        setSaving('');
      }
    }
  }

  return (
    <div className="grid gap-3">
      <EmployerPageHeader title="Settings" />
      <nav className="flex flex-wrap gap-2" aria-label="Hiring settings sections">
        <a href="#company-settings" className="jobs-btn-soft">
          Company settings
        </a>
        <a href="#personal-settings" className="jobs-btn-soft">
          Personal settings
        </a>
      </nav>
      {error ? (
        <p
          role="alert"
          className="rounded-theme border border-bad/30 bg-panel px-3 py-2 text-xs text-bad"
        >
          {error}
        </p>
      ) : null}
      {success ? (
        <p
          ref={successRef}
          role="status"
          tabIndex={-1}
          className="flex items-center gap-2 rounded-theme border border-good/30 bg-panel px-3 py-2 text-xs text-good outline-none"
        >
          <CheckIcon className="size-4" aria-hidden />
          {success}
        </p>
      ) : null}

      <div className="grid items-start gap-3 lg:grid-cols-2">
        <section
          id="company-settings"
          tabIndex={-1}
          aria-labelledby="company-settings-title"
          className="grid min-w-0 gap-3"
        >
          <h2 id="company-settings-title" className="text-xs font-semibold text-ink2">
            Company settings
          </h2>
          <EmployerOrganizationPanel
            organization={organization}
            name={name}
            website={website}
            websiteError={websiteError}
            domain={domain}
            canManageTeam={canManageTeam}
            verified={verified}
            showDomainActions={showDomainActions}
            organizationBusy={organizationBusy}
            organizationChanged={organizationChanged}
            saving={saving}
            claimChallenge={claimChallenge}
            onNameChange={(value) => {
              organizationEditRevisionRef.current += 1;
              organizationDirtyRef.current.name = true;
              setSettingsDirty(true);
              setName(value);
            }}
            onWebsiteChange={(value) => {
              organizationEditRevisionRef.current += 1;
              organizationDirtyRef.current.website = true;
              setSettingsDirty(true);
              setWebsite(value);
            }}
            onDomainChange={(value) => {
              domainEditRevisionRef.current += 1;
              organizationDirtyRef.current.domain = true;
              setSettingsDirty(true);
              setClaimChallenge(null);
              setDomain(value);
            }}
            onCancelDomainChange={() => {
              setChangingDomain(false);
              setDomain(organization.domain ?? '');
              organizationDirtyRef.current.domain = false;
              syncSettingsDirty();
            }}
            onStartDomainChange={() => setChangingDomain(true)}
            onSaveOrganization={(event) => void saveOrganization(event)}
            onClaimDomain={() => void claimDomain()}
            onVerifyDomain={() => void verifyDomain()}
            onRequestManualVerification={() => void requestManualVerification()}
          />

          <EmployerTeamPanel
            members={membersByRole}
            membersLoading={membersLoading}
            membersRefreshing={membersRefreshing}
            membersLoadError={membersLoadError}
            inviteWarning={inviteWarning}
            canManageTeam={canManageTeam}
            inviteEmail={inviteEmail}
            inviteRole={inviteRole}
            saving={saving}
            isSelf={isSelf}
            onRetryMembers={() => void loadMembers()}
            onDismissInviteWarning={() => setInviteWarning('')}
            onInviteEmailChange={setInviteEmail}
            onInviteRoleChange={setInviteRole}
            onInvite={(event) => void invite(event)}
            onResendInvite={(member) => void resendInvite(member)}
            onChangeRole={(member, role) => void changeRole(member, role)}
            onRemoveMember={(member) => void removeMember(member)}
          />
          <EmployerErpLinkCard organization={organization} />
        </section>

        <section
          id="personal-settings"
          tabIndex={-1}
          aria-labelledby="personal-settings-title"
          className="grid min-w-0 gap-3"
        >
          <h2 id="personal-settings-title" className="text-xs font-semibold text-ink2">
            Personal settings
          </h2>
          <EmployerNotificationsPanel
            hasPreferences={preferences.length > 0}
            preferencesLoading={preferencesLoading}
            preferencesRefreshing={preferencesRefreshing}
            preferencesLoadError={preferencesLoadError}
            notificationsBusy={notificationsBusy}
            preferencesChanged={preferencesChanged}
            savingNotifications={saving === 'notifications'}
            preferenceFor={preferenceFor}
            onRetryPreferences={() => void loadPreferences()}
            onTogglePreference={togglePreference}
            onSetCadence={setCadence}
            onSavePreferences={() => void savePreferences()}
          />
        </section>
      </div>
    </div>
  );
}
