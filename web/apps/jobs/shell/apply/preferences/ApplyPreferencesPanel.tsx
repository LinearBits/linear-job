import { useEffect, useId, useRef, useState } from 'react';
import { useReportUnsavedEdits } from '@jobs/hooks/useUnsavedEdits';
import { PanelLoading } from '../PanelLoading';
import {
  Bot,
  Briefcase,
  Check,
  Crosshair,
  Gauge,
  Loader2,
  MapPin,
  Save,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import {
  getApplyPreferences,
  saveApplyPreferences,
  type ApplyPreferences,
  type RemotePref,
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
import { SOURCE_LABELS } from '@jobs/shell/jobs/data/jobLabels';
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
  APPLY_SOURCE_KEYS,
  CONTRACT_TYPES,
  DEFAULT_PREFS,
  EXPERIENCE_LEVELS,
  JOB_TYPES,
  PAY_CURRENCIES,
  clampInt,
  fromCsv,
  toCsv,
  withDefaults,
  type CsvField,
} from './applyPreferencesModel';

/** AI Apply preferences — targeting for the match deck. */
export function ApplyPreferencesPanel({
  onDirtyChange,
}: {
  onDirtyChange?: (dirty: boolean) => void;
} = {}) {
  const signedIn = useSignedIn();
  const [prefs, setPrefs] = useState<ApplyPreferences | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Bumped on every edit, so a save that lands after more typing doesn't
  // overwrite those edits with the saved copy and mark the form clean.
  const editRevRef = useRef(0);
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

  const load = () =>
    getApplyPreferences()
      .then((p) => {
        setPrefs(withDefaults(p));
        setCsvDrafts({});
        setLoadError(null);
        setDirty(false);
      })
      .catch((err) => {
        setPrefs(DEFAULT_PREFS);
        setLoadError(err instanceof Error ? err.message : 'Could not load your preferences');
      });

  const userId = useAuthOptional()?.userId ?? null;
  // Each role search has its own targeting; the panel follows the sidebar.
  const activeRole = useActiveRole();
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
    if (!signedIn) {
      setPrefs(DEFAULT_PREFS);
      setLoadError(null);
      setDirty(false);
      setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    void getApplyPreferences()
      .then((p) => {
        if (!alive) return;
        setPrefs(withDefaults(p));
        setCsvDrafts({});
        setLoadError(null);
        setDirty(false);
      })
      .catch((err) => {
        if (!alive) return;
        setPrefs(DEFAULT_PREFS);
        setLoadError(err instanceof Error ? err.message : 'Could not load your preferences');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [signedIn, userId, activeRole?.id]);

  // "Saved" is a transient confirmation, not a lasting state — retire it on a
  // timer so it doesn't keep implying the form still matches what was persisted.
  useEffect(() => {
    if (savedAt == null) return;
    const id = window.setTimeout(() => setSavedAt(null), 3000);
    return () => window.clearTimeout(id);
  }, [savedAt]);

  useReportUnsavedEdits(dirty);
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);
  // Guard against a reload/close silently discarding unsaved edits.
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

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
        <div
          role="alertdialog"
          aria-labelledby={pendingTitleId}
          onKeyDown={(event) => {
            if (event.key === 'Escape') void resolvePendingRole('cancel');
          }}
          className="flex flex-wrap items-center gap-2 rounded-lg border border-warn/40 bg-panel px-3 py-2"
        >
          <p
            id={pendingTitleId}
            className="min-w-0 flex-1 basis-56 text-[length:var(--fs-xs)] text-ink2"
          >
            Save your changes to <span className="font-semibold text-ink">{currentRoleName}</span>{' '}
            before switching to <span className="font-semibold text-ink">{nextRoleName}</span>?
          </p>
          <button
            ref={pendingPromptRef}
            type="button"
            className={cn(APPLY_BTN_PRIMARY, 'max-sm:h-10')}
            disabled={saving || Boolean(loadError)}
            onClick={() => void resolvePendingRole('save')}
          >
            {saving ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
            Save and switch
          </button>
          <button
            type="button"
            className={cn(APPLY_BTN_SECONDARY, 'hover:text-bad max-sm:h-10')}
            disabled={saving}
            onClick={() => void resolvePendingRole('discard')}
          >
            Discard and switch
          </button>
          <button
            type="button"
            className={cn(APPLY_BTN_SECONDARY, 'max-sm:h-10')}
            disabled={saving}
            onClick={() => void resolvePendingRole('cancel')}
          >
            Cancel
          </button>
        </div>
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
        icon={Crosshair}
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
              className={INPUT_CLASS}
              value={csvValue('excludedCompanies')}
              onChange={(e) => editCsv('excludedCompanies', e.target.value)}
              onBlur={() => commitCsv('excludedCompanies')}
            />
          </div>
        </div>
      </ApplyFormSection>

      <ApplyFormSection
        icon={Briefcase}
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
        icon={MapPin}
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

      <ApplyFormSection
        icon={Wallet}
        title="Pay"
        actions={
          <HelpTip text="Jobs whose posted top of range is lower, in the same currency, are skipped. Jobs with no pay listed still show." />
        }
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_8rem]">
          <div className="flex flex-col gap-1">
            <label htmlFor="apply-prefs-minsalary" className={APPLY_LABEL}>
              Minimum yearly salary
            </label>
            <input
              id="apply-prefs-minsalary"
              type="number"
              min={0}
              step={1000}
              inputMode="numeric"
              placeholder="No minimum"
              className={cn(INPUT_CLASS, 'tabular-nums')}
              value={minSalaryDraft ?? (prefs.minSalary == null ? '' : String(prefs.minSalary))}
              onChange={(e) => {
                setMinSalaryDraft(e.target.value);
                const raw = e.target.value.trim();
                set('minSalary', raw === '' ? null : clampInt(raw, 0, 10_000_000, 0));
              }}
              onBlur={() => setMinSalaryDraft(null)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="apply-prefs-minhourly" className={APPLY_LABEL}>
              Minimum hourly rate (/hr)
            </label>
            <input
              id="apply-prefs-minhourly"
              type="number"
              min={0}
              step={5}
              inputMode="numeric"
              placeholder="e.g. 75"
              className={cn(INPUT_CLASS, 'tabular-nums')}
              value={
                minHourlyDraft ?? (prefs.minHourlyRate == null ? '' : String(prefs.minHourlyRate))
              }
              onChange={(e) => {
                setMinHourlyDraft(e.target.value);
                const raw = e.target.value.trim();
                set('minHourlyRate', raw === '' ? null : clampInt(raw, 0, 5000, 0));
              }}
              onBlur={() => setMinHourlyDraft(null)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="apply-prefs-currency" className={APPLY_LABEL}>
              Currency
            </label>
            <select
              id="apply-prefs-currency"
              className={INPUT_CLASS}
              value={prefs.salaryCurrency}
              onChange={(e) => set('salaryCurrency', e.target.value)}
            >
              {PAY_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>
      </ApplyFormSection>

      <ApplyFormSection
        icon={Gauge}
        title="Queue rules"
        actions={<HelpTip text="How strict and how busy the queue is." />}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-1">
            <label htmlFor="apply-prefs-remote" className={APPLY_LABEL}>
              Remote preference
            </label>
            <select
              id="apply-prefs-remote"
              className={INPUT_CLASS}
              value={prefs.remotePref}
              onChange={(e) => set('remotePref', e.target.value as RemotePref)}
            >
              <option value="any">Any</option>
              <option value="remote">Remote only</option>
              <option value="hybrid">Hybrid only</option>
              <option value="onsite">On-site only</option>
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label
              htmlFor="apply-prefs-matchfloor"
              className={cn(APPLY_LABEL, 'flex items-center justify-between gap-2')}
            >
              <span>Match floor: {prefs.matchFloor}%</span>
            </label>
            <div className="flex h-9 items-center rounded-lg border border-edge bg-panel px-3">
              <input
                id="apply-prefs-matchfloor"
                type="range"
                min={0}
                max={100}
                step={5}
                value={prefs.matchFloor}
                aria-valuetext={`${prefs.matchFloor}% match or better`}
                onChange={(e) =>
                  set('matchFloor', clampInt(e.target.value, 0, 100, DEFAULT_PREFS.matchFloor))
                }
                className="w-full accent-[var(--accent)]"
              />
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="apply-prefs-dailycap" className={APPLY_LABEL}>
              Daily review cap
            </label>
            <input
              id="apply-prefs-dailycap"
              type="number"
              min={0}
              max={50}
              aria-describedby="apply-prefs-dailycap-hint"
              className={cn(INPUT_CLASS, 'tabular-nums')}
              // Held as raw text while focused: coercing an emptied field straight to
              // the fallback re-renders a digit under the caret, so the next keystroke
              // appends to it ("" -> "5" -> "58") instead of replacing it.
              value={dailyCapDraft ?? String(prefs.dailyCap)}
              onChange={(e) => {
                setDailyCapDraft(e.target.value);
                if (e.target.value.trim() !== '') {
                  set('dailyCap', clampInt(e.target.value, 0, 50, DEFAULT_PREFS.dailyCap));
                }
              }}
              onBlur={() => {
                set(
                  'dailyCap',
                  clampInt(dailyCapDraft ?? prefs.dailyCap, 0, 50, DEFAULT_PREFS.dailyCap),
                );
                setDailyCapDraft(null);
              }}
            />
            <span id="apply-prefs-dailycap-hint" className="text-[length:var(--fs-2xs)] text-ink3">
              Between 0 and 50 per day.
            </span>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="apply-prefs-weeklygoal" className={APPLY_LABEL}>
              Weekly application goal (synced)
            </label>
            <input
              id="apply-prefs-weeklygoal"
              type="number"
              min={1}
              max={200}
              aria-describedby="apply-prefs-weeklygoal-hint"
              className={cn(INPUT_CLASS, 'tabular-nums')}
              value={weeklyGoalDraft ?? String(prefs.weeklyGoal ?? 10)}
              onChange={(e) => {
                setWeeklyGoalDraft(e.target.value);
                if (e.target.value.trim() !== '') {
                  set('weeklyGoal', clampInt(e.target.value, 1, 200, 10));
                }
              }}
              onBlur={() => {
                set('weeklyGoal', clampInt(weeklyGoalDraft ?? prefs.weeklyGoal ?? 10, 1, 200, 10));
                setWeeklyGoalDraft(null);
              }}
            />
            <span
              id="apply-prefs-weeklygoal-hint"
              className="text-[length:var(--fs-2xs)] text-ink3"
            >
              Shared between Home Battle Plan &amp; Job Companion.
            </span>
          </div>
        </div>
      </ApplyFormSection>

      <ApplyFormSection
        icon={ShieldCheck}
        title="Trusted sources"
        actions={
          <HelpTip text="Scope recommendations to these job sources. Leave all unchecked to include every source." />
        }
      >
        <details className="group">
          <summary className="cursor-pointer list-none text-[12px] font-medium text-ink2 hover:text-ink [&::-webkit-details-marker]:hidden">
            {prefs.sources.length === 0
              ? 'Every source · choose sources'
              : `${prefs.sources.length} source${prefs.sources.length === 1 ? '' : 's'} · change`}
          </summary>
          <span id="apply-prefs-sources-label" className="sr-only">
            Trusted sources
          </span>
          <div
            role="group"
            aria-labelledby="apply-prefs-sources-label"
            className="mt-2 flex flex-wrap gap-1"
          >
            {/* A saved source no job can carry (an old LinkedIn chip) stays listed so it can be cleared. */}
            {[
              ...APPLY_SOURCE_KEYS,
              ...prefs.sources.filter((key) => !APPLY_SOURCE_KEYS.includes(key)),
            ].map((key) => {
              const active = prefs.sources.includes(key);
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    set(
                      'sources',
                      active ? prefs.sources.filter((s) => s !== key) : [...prefs.sources, key],
                    )
                  }
                  className={cn(
                    'inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-medium ring-1 ring-inset ring-[var(--jobs-hairline)] max-sm:h-10 max-sm:px-3 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]',
                    active
                      ? 'bg-[var(--jobs-muted-fill)] text-ink'
                      : 'text-ink3 hover:bg-[var(--jobs-muted-fill)] hover:text-ink',
                  )}
                >
                  {active ? <Check className="size-3" aria-hidden /> : null}
                  {SOURCE_LABELS[key] ?? key}
                </button>
              );
            })}
          </div>
        </details>
      </ApplyFormSection>

      <label className="flex cursor-pointer items-start gap-2 border-t border-[var(--jobs-hairline)] pt-3">
        <Bot className="mt-0.5 size-3.5 shrink-0 text-ink3" aria-hidden />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span
            id="apply-prefs-autopilot-label"
            className="text-[length:var(--fs-xs)] font-semibold tracking-[-0.01em] text-ink"
          >
            Daily matches
          </span>
          <span id="apply-prefs-autopilot-hint" className="text-[12px] leading-4 text-ink3">
            Adds new matches to your deck each day, up to the daily cap. Nothing is sent until you
            review it.
          </span>
        </span>
        <input
          type="checkbox"
          aria-labelledby="apply-prefs-autopilot-label"
          aria-describedby="apply-prefs-autopilot-hint"
          checked={prefs.autopilotEnabled}
          onChange={(e) => set('autopilotEnabled', e.target.checked)}
          className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]"
        />
      </label>

      <div className="flex items-center gap-3 border-t border-[var(--jobs-hairline)] pt-3">
        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={saving || Boolean(loadError)}
          title={loadError ? 'Resolve the load error before saving.' : undefined}
          className={APPLY_BTN_PRIMARY}
        >
          {saving ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Save className="h-3.5 w-3.5" />
          )}
          Save preferences
        </button>
        {savedAt ? (
          <span
            role="status"
            className="inline-flex items-center gap-1 text-[length:var(--fs-2xs)] font-medium text-good"
          >
            <Check className="h-3.5 w-3.5" aria-hidden />
            Saved
          </span>
        ) : dirty && !saving ? (
          <span className="text-[length:var(--fs-2xs)] font-medium text-ink3">Unsaved changes</span>
        ) : null}
      </div>
    </div>
  );
}
