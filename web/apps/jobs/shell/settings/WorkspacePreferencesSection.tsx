import { Layers } from 'lucide-react';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import { useWeeklyGoal } from '@jobs/shell/dashboard/useWeeklyGoal';
import { SettingsCard } from './SettingsCard';

/** Settings' search preferences: the weekly goal and the companies and skills followed or hidden. */
export function WorkspacePreferencesSection({ readOnly }: { readOnly: boolean }) {
  const { prefs, update } = useJobsUiPrefs();
  const [weeklyGoal, setWeeklyGoal] = useWeeklyGoal();
  return (
    <SettingsCard
      id="workspace-prefs"
      icon={<Layers />}
      title="Search preferences"
      lede="Your weekly goal and the companies and skills you follow or hide."
    >
      <div
        data-testid="settings-workspace-prefs"
        className="flex flex-col gap-2.5 text-[length:var(--fs-xs)]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="settings-weekly-goal" className="text-ink2">
            Weekly application target
          </label>
          <select
            id="settings-weekly-goal"
            aria-label="Weekly application target"
            disabled={readOnly || !setWeeklyGoal}
            value={weeklyGoal}
            onChange={(e) => setWeeklyGoal?.(Number(e.target.value) || 5)}
            className="rounded-lg border border-edge bg-panel px-2 py-1 tabular-nums text-ink"
          >
            {[...new Set([3, 5, 10, 15, 20, 30, weeklyGoal])]
              .sort((a, b) => a - b)
              .map((goal) => (
                <option key={goal} value={goal}>
                  {goal} applications / week
                </option>
              ))}
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-ink3">
          <span>
            Starred companies:{' '}
            <strong className="tabular-nums text-ink">{prefs.starredCompanies.length}</strong>
          </span>
          <span>
            Watched skills:{' '}
            <strong className="tabular-nums text-ink">{prefs.watchedSkills.length}</strong>
          </span>
          <span>
            Hidden companies:{' '}
            <strong className="tabular-nums text-ink">{prefs.hiddenCompanies.length}</strong>
          </span>
        </div>
        {prefs.hiddenCompanies.length > 0 ? (
          <div>
            <button
              type="button"
              disabled={readOnly}
              onClick={() => update((prev) => ({ ...prev, hiddenCompanies: [] }))}
              className="jobs-btn-soft"
            >
              Unhide all companies ({prefs.hiddenCompanies.length})
            </button>
          </div>
        ) : null}
      </div>
    </SettingsCard>
  );
}
