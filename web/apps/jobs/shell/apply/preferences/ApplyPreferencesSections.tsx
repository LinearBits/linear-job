import { CheckIcon, GaugeIcon, ShieldCheckIcon, WalletIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { ApplyPreferences, RemotePref } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { SOURCE_LABELS } from '@jobs/shell/jobs/data/jobLabels';
import { APPLY_INPUT as INPUT_CLASS, APPLY_LABEL, ApplyFormSection } from '../applyUi';
import { HelpTip } from '../ai-apply/AIApplySettingsUI';
import {
  APPLY_SOURCE_KEYS,
  DEFAULT_PREFS,
  PAY_CURRENCIES,
  clampInt,
} from './applyPreferencesModel';

export function ApplyPreferencesPaySection({
  prefs,
  minSalaryDraft,
  minHourlyDraft,
  setMinSalaryDraft,
  setMinHourlyDraft,
  set,
}: {
  prefs: ApplyPreferences;
  minSalaryDraft: string | null;
  minHourlyDraft: string | null;
  setMinSalaryDraft: (val: string | null) => void;
  setMinHourlyDraft: (val: string | null) => void;
  set: <K extends keyof ApplyPreferences>(key: K, value: ApplyPreferences[K]) => void;
}) {
  return (
    <ApplyFormSection
      icon={WalletIcon}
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
  );
}

export function ApplyPreferencesQueueSection({
  prefs,
  dailyCapDraft,
  weeklyGoalDraft,
  setDailyCapDraft,
  setWeeklyGoalDraft,
  set,
}: {
  prefs: ApplyPreferences;
  dailyCapDraft: string | null;
  weeklyGoalDraft: string | null;
  setDailyCapDraft: (val: string | null) => void;
  setWeeklyGoalDraft: (val: string | null) => void;
  set: <K extends keyof ApplyPreferences>(key: K, value: ApplyPreferences[K]) => void;
}) {
  return (
    <ApplyFormSection
      icon={GaugeIcon}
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
          <span id="apply-prefs-weeklygoal-hint" className="text-[length:var(--fs-2xs)] text-ink3">
            Shared between Home Battle Plan &amp; Job Companion.
          </span>
        </div>
      </div>
    </ApplyFormSection>
  );
}

export function ApplyPreferencesSourcesSection({
  sources,
  onChange,
}: {
  sources: string[];
  onChange: (next: string[]) => void;
}) {
  return (
    <ApplyFormSection
      icon={ShieldCheckIcon}
      title="Trusted sources"
      actions={
        <HelpTip text="Scope recommendations to these job sources. Leave all unchecked to include every source." />
      }
    >
      <details className="group">
        <summary className="cursor-pointer list-none text-[12px] font-medium text-ink2 hover:text-ink [&::-webkit-details-marker]:hidden">
          {sources.length === 0
            ? 'Every source · choose sources'
            : `${sources.length} source${sources.length === 1 ? '' : 's'} · change`}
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
          {[...APPLY_SOURCE_KEYS, ...sources.filter((key) => !APPLY_SOURCE_KEYS.includes(key))].map(
            (key) => {
              const active = sources.includes(key);
              return (
                <button
                  tabIndex={0}
                  key={key}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    onChange(active ? sources.filter((s) => s !== key) : [...sources, key])
                  }
                  className={cn(
                    'inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-medium ring-1 ring-inset ring-[var(--jobs-hairline)] max-sm:h-10 max-sm:px-3 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]',
                    active
                      ? 'bg-[var(--jobs-muted-fill)] text-ink'
                      : 'text-ink3 hover:bg-[var(--jobs-muted-fill)] hover:text-ink',
                  )}
                >
                  {active ? <CheckIcon className="size-3" aria-hidden /> : null}
                  {SOURCE_LABELS[key] ?? key}
                </button>
              );
            },
          )}
        </div>
      </details>
    </ApplyFormSection>
  );
}
