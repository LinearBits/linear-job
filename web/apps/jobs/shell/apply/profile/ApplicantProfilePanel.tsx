import { useEffect, useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { LIVE_READ } from '@jobs/platform/api/liveRead';
import { Loader2Icon, LockIcon } from 'lucide-react';
import { useToast } from '@linearbits/shared/ui/toast';
import { AuthButton } from '@/shell/auth/AuthButton';
import { useAuth } from '@/platform/session/authContext';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import {
  getApplicantProfile,
  getApplyInboxHealth,
  listAnswers,
  listCoverLetters,
  saveApplicantProfile,
  type ApplicantProfile,
  type ApplyInboxHealth,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import {
  assembleApplicantKit,
  downloadApplicantKit,
} from '@jobs/shell/hub/resume-lab/applicantKitExport';
import { useUnsavedGuard } from '@jobs/hooks/useUnsavedGuard';
import { PanelLoading } from '../PanelLoading';
import { useInWritingKit } from '../writing-kit/WritingKitToolbar';
import { ApplyErrorNotice } from '../applyUi';
import { ResumeImportBar } from './ResumeImportBar';
import {
  ADVISORY_WHEN_STORED,
  CHECKED_FIELDS,
  DECLINE,
  EEO_DECLINE_KEYS,
  EMPTY,
  profileFieldErrors,
  revealField,
  storedContact,
  type CoreKey,
  type StoredContact,
} from './applicantProfileModel';
import type { ProfileFieldBindings } from './ProfileFieldControls';
import { ApplicationEmailBar } from './ApplicationEmailBar';
import { ProfileFooterActions, ProfileTopBar } from './ProfileActionsBar';
import { ApplicantProfileSections } from './ApplicantProfileSections';

export { profileFieldErrors };

/** Applicant Profile Vault — autofill data used to assemble application kits. */
export function ApplicantProfilePanel() {
  const { loading: authLoading, impersonating } = useAuth();
  const signedIn = useSignedIn();
  const { queryClient } = useAppRuntime();
  const [profile, setProfile] = useState<ApplicantProfile>(EMPTY);
  const [inboxHealth, setInboxHealth] = useState<ApplyInboxHealth | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [synced, setSynced] = useState(false);
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);
  const [kitError, setKitError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  /** True once the form diverges from the last loaded/saved vault. */
  const [dirty, setDirty] = useState(false);
  /** Fields left at least once, so a check waits until the learner has finished typing. */
  const [touched, setTouched] = useState<ReadonlySet<keyof ApplicantProfile>>(() => new Set());
  // Edit revision prevents an in-flight save response from overwriting newer typing.
  const editRevRef = useRef(0);
  const lastSyncedRef = useRef('');
  const fieldIdBase = useId().replace(/:/g, '');
  const fieldId = (key: keyof ApplicantProfile) => `${fieldIdBase}-${key}`;
  // Inside the Writing Kit, completeness and Save ride in the page's command row.
  const inKit = useInWritingKit();
  const { push: toast } = useToast();
  /** The start date as loaded or last saved; the server does not re-check it. */
  const loadedStartDate = useRef('');
  /** The email and links as loaded or last saved; the server does not re-check them either. */
  const loadedContact = useRef<StoredContact>(storedContact(null));

  // Never fetch another user's PII while impersonating — the vault stays hidden.
  // Guests also skip: the vault endpoint requires a non-anonymous session.
  const canLoadProfile = !impersonating && !authLoading && signedIn;
  const profileQuery = useQuery(
    {
      queryKey: ['jobs', 'apply', 'applicant-profile'],
      enabled: canLoadProfile,
      ...LIVE_READ,
      queryFn: async () => {
        const [p, health] = await Promise.all([
          getApplicantProfile(),
          getApplyInboxHealth().catch(() => null),
        ]);
        return { profile: p, health };
      },
    },
    queryClient,
  );
  const { refetch: refetchProfile } = profileQuery;

  const retryLoad = () => {
    setRetrying(true);
    void refetchProfile().finally(() => setRetrying(false));
  };

  useEffect(() => {
    if (!canLoadProfile) return;
    if (profileQuery.isFetching) return;
    if (profileQuery.isError) {
      const marker = `err:${profileQuery.errorUpdatedAt}`;
      if (lastSyncedRef.current === marker) return;
      lastSyncedRef.current = marker;
      setLoadError(
        profileQuery.error instanceof Error
          ? profileQuery.error.message
          : 'Could not load your applicant profile',
      );
      setSynced(true);
      return;
    }
    if (profileQuery.data) {
      const marker = `ok:${profileQuery.dataUpdatedAt}`;
      if (lastSyncedRef.current === marker) return;
      lastSyncedRef.current = marker;
      const { profile: p, health } = profileQuery.data;
      setProfile(p ?? EMPTY);
      loadedStartDate.current = p?.startDate ?? '';
      loadedContact.current = storedContact(p);
      setInboxHealth(health);
      setLoadError(null);
      setDirty(false);
      setSynced(true);
    }
  }, [
    canLoadProfile,
    profileQuery.isFetching,
    profileQuery.isError,
    profileQuery.error,
    profileQuery.errorUpdatedAt,
    profileQuery.data,
    profileQuery.dataUpdatedAt,
  ]);

  const loading = canLoadProfile && (profileQuery.isPending || !synced);

  useUnsavedGuard(dirty);

  if (authLoading || loading) return <PanelLoading label="Loading applicant details" />;

  if (impersonating) {
    return (
      <JobsEmptyState
        compact
        art="lock"
        title="Applicant profile hidden"
        hint="Contact, salary, and equal-opportunity details are hidden while you’re impersonating this account."
      />
    );
  }

  if (!signedIn) {
    return (
      <div className="flex flex-col gap-3 text-[length:var(--fs-xs)] text-ink3 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 font-semibold text-ink">
            <LockIcon className="size-3.5 shrink-0 text-ink3" aria-hidden />
            Sign in to save your applicant profile
          </p>
          <p className="mt-1 leading-5">
            Contact, work authorization, and equal-opportunity answers sync after you sign in so
            autofill can reuse them across applications.
          </p>
        </div>
        <AuthButton
          compact
          signInLabel="Sign in to continue"
          className="w-full shrink-0 [&>button]:w-full [&>button]:justify-center sm:w-auto sm:[&>button]:w-auto"
        />
      </div>
    );
  }

  // Blank defaults stand in for a vault that never loaded; saving them would
  // wipe the stored profile, so the form waits for a successful load.
  if (loadError) {
    return (
      <ApplyErrorNotice
        title="Could not load your applicant profile"
        description={loadError}
        actions={
          <button
            tabIndex={retrying ? -1 : 0}
            type="button"
            onClick={retryLoad}
            disabled={retrying}
            className="inline-flex items-center gap-1 text-[length:var(--fs-xs)] font-medium text-accent hover:underline disabled:opacity-50"
          >
            {retrying ? <Loader2Icon className="h-3 w-3 animate-spin" aria-hidden /> : null}
            Retry
          </button>
        }
      />
    );
  }

  const set = <K extends keyof ApplicantProfile>(key: K, value: ApplicantProfile[K]) => {
    editRevRef.current += 1;
    // Any edit makes the "Saved" marker a lie — drop it until the next save.
    setSavedAt(null);
    setDirty(true);
    setProfile((prev) => ({ ...prev, [key]: value }));
  };

  const fieldErrors = profileFieldErrors(profile, { loadedStartDate: loadedStartDate.current });
  /** A stored email or link the checks reject still saves as it is: shown as advice only. */
  const isAdvisory = (key: keyof ApplicantProfile) =>
    (ADVISORY_WHEN_STORED as readonly string[]).includes(key) &&
    (profile[key as keyof StoredContact] ?? '').trim() ===
      loadedContact.current[key as keyof StoredContact].trim();
  const blockingKeys = (Object.keys(fieldErrors) as (keyof ApplicantProfile)[]).filter(
    (key) => !isAdvisory(key),
  );
  const visibleInvalid = blockingKeys.filter((key) => touched.has(key)).length;
  const touch = (key: keyof ApplicantProfile) =>
    setTouched((prev) => (prev.has(key) ? prev : new Set(prev).add(key)));
  const shownError = (key: keyof ApplicantProfile) =>
    touched.has(key) ? fieldErrors[key] : undefined;

  const handleSave = async () => {
    if (saving || importing || loadError) return;
    // Show every check at save time, including fields the learner never left.
    setTouched(
      (prev) => new Set([...prev, ...(Object.keys(fieldErrors) as (keyof ApplicantProfile)[])]),
    );
    // Autofill would paste these as typed (or the server would refuse them):
    // keep the edits, point at the first one, and save nothing yet.
    const firstInvalid = CHECKED_FIELDS.find((key) => blockingKeys.includes(key));
    if (firstInvalid) {
      setSaveError(null);
      const field = document.getElementById(fieldId(firstInvalid));
      revealField(field);
      field?.focus();
      return;
    }
    const revAtSave = editRevRef.current;
    setSaving(true);
    setSaveError(null);
    try {
      const saved = await saveApplicantProfile({
        ...profile,
        currentSalary: profile.currentSalary == null ? null : Math.round(profile.currentSalary),
        expectedBonus: profile.expectedBonus == null ? null : Math.round(profile.expectedBonus),
      });
      if (editRevRef.current === revAtSave) {
        setProfile(saved);
        loadedStartDate.current = saved.startDate ?? '';
        loadedContact.current = storedContact(saved);
        setDirty(false);
      }
      setInboxHealth(await getApplyInboxHealth().catch(() => null));
      // Typing during the save left newer edits unsaved: no "Saved" over them.
      if (editRevRef.current === revAtSave) setSavedAt(Date.now());
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const jumpToField = (key: CoreKey) => {
    const field = document.getElementById(fieldId(key));
    revealField(field);
    const target =
      field?.getAttribute('role') === 'radiogroup'
        ? field.querySelector<HTMLElement>('[role="radio"][tabindex="0"]')
        : field;
    target?.focus();
  };

  const handleDownloadKit = async () => {
    setExporting(true);
    setKitError(null);
    try {
      const [answers, coverLetters] = await Promise.all([listAnswers(), listCoverLetters()]);
      downloadApplicantKit(
        assembleApplicantKit({
          profile: profile.profileId ? profile : null,
          answers,
          coverLetters,
        }),
      );
    } catch (err) {
      setKitError(err instanceof Error ? err.message : 'Could not build the download kit');
    } finally {
      setExporting(false);
    }
  };

  const copyInboxAddress = (address: string) => {
    const failed = () => toast('Copy blocked. Select the address and copy it instead.', 'info');
    if (!navigator.clipboard?.writeText) {
      failed();
      return;
    }
    void navigator.clipboard
      .writeText(address)
      .then(() => toast('Application email copied.', 'good'), failed);
  };

  const copyContactBlock = () => {
    const block = [
      profile.fullName,
      profile.email,
      profile.phone,
      profile.location,
      profile.linkedinUrl,
      profile.githubUrl,
      profile.portfolioUrl,
    ]
      .map((v) => v?.trim())
      .filter(Boolean)
      .join(' · ');
    if (!block) {
      toast('Add your contact details first.', 'info');
      return;
    }
    if (!navigator.clipboard?.writeText) {
      toast('Clipboard copy unavailable.', 'info');
      return;
    }
    void navigator.clipboard.writeText(block).then(
      () => toast('Contact summary copied.', 'good'),
      () => toast('Clipboard copy unavailable.', 'info'),
    );
  };

  const handleDeclineEmptyEeo = () => {
    editRevRef.current += 1;
    setSavedAt(null);
    setDirty(true);
    setProfile((prev) => {
      const next = { ...prev };
      for (const key of EEO_DECLINE_KEYS) {
        if (!next[key]?.trim()) next[key] = DECLINE;
      }
      return next;
    });
  };

  const bindings: ProfileFieldBindings = {
    profile,
    set,
    touch,
    fieldId,
    shownError,
    isAdvisory,
  };
  const inboxAddress = profile.applyInboxAddress || inboxHealth?.address || '';
  const revisionAtImport = editRevRef.current;

  return (
    <div className="flex w-full min-w-0 flex-col gap-3.5">
      {saveError && <ApplyErrorNotice title="Save failed" description={saveError} />}
      {kitError && (
        <ApplyErrorNotice title="Could not build the download kit" description={kitError} />
      )}

      <ApplicationEmailBar
        inboxAddress={inboxAddress}
        inboxHealth={inboxHealth}
        onCopyAddress={copyInboxAddress}
      />

      <ProfileTopBar
        inKit={inKit}
        profile={profile}
        savedAt={savedAt}
        exporting={exporting}
        saving={saving}
        importing={importing}
        onJump={jumpToField}
        onCopyContactBlock={copyContactBlock}
        onDownloadKit={() => void handleDownloadKit()}
        onSave={() => void handleSave()}
      />

      <ResumeImportBar
        profile={profile}
        dirty={dirty}
        saving={saving}
        importing={importing}
        setImporting={setImporting}
        onImported={(saved) => {
          const editedDuringImport = revisionAtImport !== editRevRef.current;
          editRevRef.current += 1;
          loadedContact.current = storedContact(saved);
          loadedStartDate.current = saved.startDate ?? '';
          setSavedAt(null);
          setProfile((current) => {
            if (!editedDuringImport) return saved;
            const edits = Object.entries(current).filter(
              ([key, value]) => value !== profile[key as keyof ApplicantProfile],
            );
            return { ...saved, ...Object.fromEntries(edits) };
          });
          setDirty(editedDuringImport);
          setSaveError(null);
        }}
      />

      <ApplicantProfileSections
        bindings={bindings}
        inKit={inKit}
        onCopyContactBlock={copyContactBlock}
        onPhotoChange={(hasPhoto) => setProfile((prev) => ({ ...prev, hasPhoto }))}
        onDeclineEmptyEeo={handleDeclineEmptyEeo}
      />

      <ProfileFooterActions
        inKit={inKit}
        dirty={dirty}
        visibleInvalid={visibleInvalid}
        saving={saving}
        importing={importing}
        exporting={exporting}
        savedAt={savedAt}
        onSave={() => void handleSave()}
        onDownloadKit={() => void handleDownloadKit()}
      />
    </div>
  );
}
