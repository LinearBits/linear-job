import { useEffect, useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { LIVE_READ } from '@jobs/platform/api/liveRead';
import { useUnsavedGuard } from '@jobs/hooks/useUnsavedGuard';
import { PanelLoading } from '../PanelLoading';
import {
  AlertTriangleIcon,
  BriefcaseIcon,
  CheckIcon,
  CrosshairIcon,
  Loader2Icon,
  MapPinIcon,
  SaveIcon,
} from 'lucide-react';
import { JobsDialog } from '@jobs/shell/components/JobsDialog';
import { cn } from '@/lib/utils/cn';
import {
  getApplyPreferences,
  saveApplyPreferences,
  type ApplyPreferences,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { PlacesEditor } from './PlacesEditor';
import {
  setActiveRole,
  useActiveRole,
  useRoleSwitchHold,
  type ActiveRole,
} from '@jobs/shell/roles/activeRole';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { useAuthOptional } from '@/platform/session/authContext';
import {
  APPLY_BTN_PRIMARY,
  APPLY_BTN_SECONDARY,
  APPLY_INPUT as INPUT_CLASS,
  APPLY_LABEL,
  ApplyErrorNotice,
  ApplyFormSection,
} from '../applyUi';
import { HelpTip } from '../ai-apply/AIApplySettingsUI';
import { ChipToggleGroup } from './ChipToggleGroup';
import {
  ApplyPreferencesPaySection,
  ApplyPreferencesQueueSection,
  ApplyPreferencesSourcesSection,
} from './ApplyPreferencesSections';
import {
  CONTRACT_TYPES,
  DEFAULT_PREFS,
  EXPERIENCE_LEVELS,
  JOB_TYPES,
  clampInt,
  fromCsv,
  toCsv,
  withDefaults,
  type CsvField,
} from './applyPreferencesModel';

/** Match preferences: the roles, places and pay the candidate wants. */
export function ApplyPreferencesPanel({
  onDirtyChange,
}: {
  onDirtyChange?: (dirty: boolean) => void;
} = {}) {
  const signedIn = useSignedIn();
  const { queryClient } = useAppRuntime();
  const [prefs, setPrefs] = useState<ApplyPreferences | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Bumped on every edit, so a save that lands after more typing doesn't
  // overwrite those edits with the saved copy and mark the form clean.
  const editRevRef = useRef(0);
  const lastSyncedRef = useRef('');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  /** True once the form diverges from the last loaded/saved state. */
  const [dirty, setDirty] = useState(false);
  /** Raw daily-cap text while the field is being edited; null when not editing. */
  const [dailyCapDraft, setDailyCapDraft] = useState<string | null>(null);
  /** Raw minimum-salary text while editing, so clearing the field reads as "none". */
  const [minSalaryDraft, setMinSalaryDraft] = useState<string | null>(null);
  const [minHourlyDraft, setMinHourlyDraft] = useState<string | null>(null);
  const [weeklyGoalDraft, setWeeklyGoalDraft] = useState<string | null>(null);
  /**
   * Raw text for the comma-separated list fields while they are being edited.
   * Parsing on every keystroke swallows the separator (typing "a," → ["a"] → "a")
   * and trims spaces mid-word, so we hold the raw string and only split into an
   * array on blur / save.
   */
  const [csvDrafts, setCsvDrafts] = useState<Partial<Record<CsvField, string>>>({});

  const userId = useAuthOptional()?.userId ?? null;
  // Each role search has its own targeting; the panel follows the sidebar.
  const activeRole = useActiveRole();
  const scopeKey = `${signedIn ? '1' : '0'}:${userId ?? ''}:${activeRole?.id ?? ''}`;
  const prefsQuery = useQuery(
    {
      queryKey: ['jobs', 'apply', 'preferences', userId, activeRole?.id ?? null],
      enabled: signedIn,
      ...LIVE_READ,
      queryFn: () => getApplyPreferences(),
    },
    queryClient,
  );
  const { refetch: refetchPrefs } = prefsQuery;
  const load = () => refetchPrefs();

  /** A role switch held while the candidate decides what happens to unsaved edits. */
  const [pendingRole, setPendingRole] = useState<{ next: ActiveRole | null } | null>(null);
  const pendingPromptRef = useRef<HTMLButtonElement>(null);
  const pendingTitleId = useId();
  // Switching roles reloads the form, so unsaved edits ask first: save, discard or stay.
  useRoleSwitchHold(
    dirty
      ? (next) => {
          setPendingRole({ next });
          return true;
        }
      : null,
  );
  useEffect(() => {
    if (!pendingRole) return;
    // After the role menu hands focus back to its pill, so the choice keeps it.
    const frame = requestAnimationFrame(() => pendingPromptRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [pendingRole]);

  useEffect(() => {
    setPendingRole(null);
  }, [scopeKey]);

  useEffect(() => {
    if (!signedIn) {
      if (lastSyncedRef.current === scopeKey) return;
      lastSyncedRef.current = scopeKey;
      setPrefs(DEFAULT_PREFS);
      setCsvDrafts({});
      setLoadError(null);
      setDirty(false);
      return;
    }
    if (prefsQuery.isFetching) return;
    if (prefsQuery.isError) {
      const marker = `${scopeKey}:err:${prefsQuery.errorUpdatedAt}`;
      if (lastSyncedRef.current === marker) return;
      lastSyncedRef.current = marker;
      setPrefs(DEFAULT_PREFS);
      setLoadError(
        prefsQuery.error instanceof Error
          ? prefsQuery.error.message
          : 'Could not load your preferences',
      );
      return;
    }
    if (prefsQuery.data) {
      const marker = `${scopeKey}:ok:${prefsQuery.dataUpdatedAt}`;
      if (lastSyncedRef.current === marker) return;
      lastSyncedRef.current = marker;
      setPrefs(withDefaults(prefsQuery.data));
      setCsvDrafts({});
      setLoadError(null);
      setDirty(false);
    }
  }, [
    signedIn,
    scopeKey,
    prefsQuery.isFetching,
    prefsQuery.isError,
    prefsQuery.error,
    prefsQuery.errorUpdatedAt,
    prefsQuery.data,
    prefsQuery.dataUpdatedAt,
  ]);

  const loading = signedIn && (prefsQuery.isPending || prefsQuery.isFetching);

  // "Saved" is a transient confirmation, not a lasting state — retire it on a
  // timer so it doesn't keep implying the form still matches what was persisted.
  useEffect(() => {
    if (savedAt == null) return;
    const id = window.setTimeout(() => setSavedAt(null), 3000);
    return () => window.clearTimeout(id);
  }, [savedAt]);

  useUnsavedGuard(dirty);
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);

  if (loading || !prefs) return <PanelLoading label="Loading preferences" />;

  const set = <K extends keyof ApplyPreferences>(key: K, value: ApplyPreferences[K]) => {
    // Any edit makes the "Saved" marker a lie — drop it until the next save.
    editRevRef.current += 1;
    setSavedAt(null);
    setDirty(true);
    setPrefs((prev) => (prev ? { ...prev, [key]: value } : prev));
  };

  // Comma-separated list fields: show the raw draft while editing, parse on blur.
  const csvValue = (field: CsvField) => csvDrafts[field] ?? toCsv(prefs[field]);
  const editCsv = (field: CsvField, raw: string) => {
    editRevRef.current += 1;
    setSavedAt(null);
    setDirty(true);
    setCsvDrafts((prev) => ({ ...prev, [field]: raw }));
  };
  const commitCsv = (field: CsvField) => {
    const raw = csvDrafts[field];
    if (raw == null) return;
    set(field, fromCsv(raw));
    setCsvDrafts((prev) => {
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };
  /** Effective array for a CSV field, honoring an un-blurred draft (used at save). */
  const resolveCsv = (field: CsvField): string[] => {
    const draft = csvDrafts[field];
    return draft != null ? fromCsv(draft) : prefs[field];
  };

  /** True when the form was saved and nothing was typed meanwhile. */
  const handleSave = async (): Promise<boolean> => {
    // A failed load seeds DEFAULT_PREFS; persisting those would clobber the
    // user's real server-side preferences. Block save until a load succeeds.
    if (loadError || saving) return false;
    const revAtSave = editRevRef.current;
    setSaving(true);
    setSaveError(null);
    try {
      // Re-validate numeric fields before persisting so a stray NaN/empty value
      // can never reach the server (min/max are enforced on change too). Fold in
      // any un-blurred CSV drafts so a value typed right before Save isn't lost.
      const sanitized: ApplyPreferences = {
        ...prefs,
        titles: resolveCsv('titles'),
        industries: resolveCsv('industries'),
        locations: prefs.locationPrefs.map((place) => place.name),
        excludedCompanies: resolveCsv('excludedCompanies'),
        matchFloor: clampInt(prefs.matchFloor, 0, 100, DEFAULT_PREFS.matchFloor),
        dailyCap: clampInt(prefs.dailyCap, 0, 50, DEFAULT_PREFS.dailyCap),
        weeklyGoal: clampInt(prefs.weeklyGoal ?? 10, 1, 200, 10),
        contractTypes: prefs.contractTypes ?? [],
        minHourlyRate: prefs.minHourlyRate ?? null,
      };
      const saved = await saveApplyPreferences(sanitized);
      if (editRevRef.current !== revAtSave) return false;
      setPrefs(withDefaults(saved));
      setCsvDrafts({});
      setSavedAt(Date.now());
      setDirty(false);
      return true;
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Save failed');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const resolvePendingRole = async (choice: 'save' | 'discard' | 'cancel') => {
    const pending = pendingRole;
    if (!pending) return;
    if (choice === 'save' && !(await handleSave())) {
      // The save error shows above; the candidate stays on this role.
      setPendingRole(null);
      return;
    }
    setPendingRole(null);
    if (choice === 'cancel') return;
    setDirty(false);
    setActiveRole(pending.next);
  };
  const currentRoleName = activeRole?.name ?? 'Main search';
  const nextRoleName = pendingRole ? (pendingRole.next?.name ?? 'Main search') : '';
  // Preferences that were never saved come back with Go's zero time, year 1.
  const everSaved = new Date(prefs.updatedAt ?? '').getUTCFullYear() > 1970;

  return (
    <div className="flex w-full min-w-0 flex-col gap-4">
      {activeRole ? (
        <p className="rounded-lg bg-[var(--jobs-muted-fill)] px-3 py-2 text-[length:var(--fs-xs)] text-ink2">
          Editing the <span className="font-semibold text-ink">{activeRole.name}</span> role search.
          Its titles, places, levels, job types, pay and match floor are its own; the daily cap,
          sources, excluded companies and daily matches are shared by every role.
        </p>
      ) : null}
      {pendingRole ? (
        <JobsDialog
          open
          role="alertdialog"
          size="small"
          hue="indigo"
          icon={AlertTriangleIcon}
          title={`Save your changes to ${currentRoleName} before switching to ${nextRoleName}?`}
          onClose={() => void resolvePendingRole('cancel')}
          busy={saving}
          footer={
            <>
              <button
                tabIndex={saving ? -1 : 0}
                type="button"
                className={cn(APPLY_BTN_SECONDARY, 'max-sm:h-10')}
                disabled={saving}
                onClick={() => void resolvePendingRole('cancel')}
              >
                Cancel
              </button>
              <button
                tabIndex={saving ? -1 : 0}
                type="button"
                className={cn(APPLY_BTN_SECONDARY, 'hover:text-bad max-sm:h-10')}
                disabled={saving}
                onClick={() => void resolvePendingRole('discard')}
              >
                Discard and switch
              </button>
              <button
                tabIndex={0}
                ref={pendingPromptRef}
                autoFocus
                type="button"
                className={cn(APPLY_BTN_PRIMARY, 'max-sm:h-10')}
                disabled={saving || Boolean(loadError)}
                onClick={() => void resolvePendingRole('save')}
              >
                {saving ? <Loader2Icon className="size-3.5 animate-spin" aria-hidden /> : null}
                Save and switch
              </button>
            </>
          }
        >
          <p id={pendingTitleId} className="text-[length:var(--fs-xs)] leading-relaxed text-ink2">
            Switching loads the saved settings for{' '}
            <span className="font-semibold text-ink">{nextRoleName}</span>, so your edits on{' '}
            <span className="font-semibold text-ink">{currentRoleName}</span> would be replaced.
          </p>
        </JobsDialog>
      ) : null}
      {loadError && (
        <ApplyErrorNotice
          title="Could not load your preferences"
          description={loadError}
          onRetry={() => void load()}
        />
      )}
      {saveError && <ApplyErrorNotice title="Save failed" description={saveError} />}

      <ApplyFormSection
        icon={CrosshairIcon}
        title="Targeting"
        actions={<HelpTip text="Which roles the queue looks for." />}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1 sm:col-span-2">
            <label htmlFor="apply-prefs-titles" className={APPLY_LABEL}>
              Target titles (comma separated)
            </label>
            <input
              id="apply-prefs-titles"
              className={INPUT_CLASS}
              placeholder="e.g. Software Engineer, Backend Engineer"
              value={csvValue('titles')}
              onChange={(e) => editCsv('titles', e.target.value)}
              onBlur={() => commitCsv('titles')}
            />
          </div>
          <div className="flex flex-col gap-1 sm:col-span-2">
            <label htmlFor="apply-prefs-excluded" className={APPLY_LABEL}>
              Excluded companies (comma separated)
            </label>
            <input
              id="apply-prefs-excluded"
              aria-describedby="apply-prefs-excluded-hint"
              className={INPUT_CLASS}
              value={csvValue('excludedCompanies')}
              onChange={(e) => editCsv('excludedCompanies', e.target.value)}
              onBlur={() => commitCsv('excludedCompanies')}
            />
            <p id="apply-prefs-excluded-hint" className="text-[length:var(--fs-xs)] text-ink3">
              Company lists and open roles in Linear Jobs leave these out, and Job Companion stops
              asking about them. Jobs in your pipeline stay.
            </p>
          </div>
        </div>
      </ApplyFormSection>

      <ApplyFormSection
        icon={BriefcaseIcon}
        title="Role and experience"
        actions={<HelpTip text="None picked means any. Jobs that do not say still show." />}
      >
        <div className="grid grid-cols-1 gap-3">
          <ChipToggleGroup
            label="Experience level"
            options={EXPERIENCE_LEVELS}
            value={prefs.experienceLevels}
            onChange={(next) => set('experienceLevels', next)}
          />
          <ChipToggleGroup
            label="Job type"
            options={JOB_TYPES}
            value={prefs.jobTypes}
            onChange={(next) => set('jobTypes', next)}
          />
          <ChipToggleGroup
            label="Contract & gig subtype"
            options={CONTRACT_TYPES}
            value={prefs.contractTypes ?? []}
            onChange={(next) => set('contractTypes', next)}
          />
          <div className="flex flex-col gap-1">
            <label htmlFor="apply-prefs-industries" className={APPLY_LABEL}>
              Industries (comma separated)
            </label>
            <input
              id="apply-prefs-industries"
              className={INPUT_CLASS}
              placeholder="e.g. Fintech, Healthcare"
              value={csvValue('industries')}
              onChange={(e) => editCsv('industries', e.target.value)}
              onBlur={() => commitCsv('industries')}
            />
          </div>
        </div>
      </ApplyFormSection>

      <ApplyFormSection
        icon={MapPinIcon}
        title="Where"
        actions={<HelpTip text="Up to ten places, each with the work modes you want there." />}
      >
        <PlacesEditor
          places={prefs.locationPrefs}
          radiusKm={prefs.radiusKm}
          onPlacesChange={(next) => set('locationPrefs', next)}
          onRadiusChange={(next) => set('radiusKm', next)}
        />
      </ApplyFormSection>

      <ApplyPreferencesPaySection
        prefs={prefs}
        minSalaryDraft={minSalaryDraft}
        minHourlyDraft={minHourlyDraft}
        setMinSalaryDraft={setMinSalaryDraft}
        setMinHourlyDraft={setMinHourlyDraft}
        set={set}
      />

      <ApplyPreferencesQueueSection
        prefs={prefs}
        dailyCapDraft={dailyCapDraft}
        weeklyGoalDraft={weeklyGoalDraft}
        setDailyCapDraft={setDailyCapDraft}
        setWeeklyGoalDraft={setWeeklyGoalDraft}
        set={set}
      />

      <ApplyPreferencesSourcesSection
        sources={prefs.sources}
        onChange={(next) => set('sources', next)}
      />

      <div className="flex items-center gap-3 border-t border-[var(--jobs-hairline)] pt-3">
        <button
          tabIndex={0}
          type="button"
          onClick={() => void handleSave()}
          // Until the first save, the suggested preferences can be saved as they are.
          disabled={saving || Boolean(loadError) || (!dirty && everSaved)}
          title={loadError ? 'Resolve the load error before saving.' : undefined}
          className={APPLY_BTN_PRIMARY}
        >
          {saving ? (
            <Loader2Icon className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <SaveIcon className="h-3.5 w-3.5" />
          )}
          Save preferences
        </button>
        {savedAt ? (
          <span
            role="status"
            className="inline-flex items-center gap-1 text-[length:var(--fs-2xs)] font-medium text-good"
          >
            <CheckIcon className="h-3.5 w-3.5" aria-hidden />
            Saved
          </span>
        ) : dirty && !saving ? (
          <span className="text-[length:var(--fs-2xs)] font-medium text-ink3">Unsaved changes</span>
        ) : null}
      </div>
    </div>
  );
}
