import { LayersIcon } from 'lucide-react';
import { FormItemLayout } from '@linearbits/sdk/ui';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import { useWeeklyGoal } from '@jobs/shell/dashboard/useWeeklyGoal';
import { SettingsCard } from './SettingsCard';

export function WorkspacePreferencesSection({ readOnly }: { readOnly: boolean }) {
  const { prefs, update } = useJobsUiPrefs();
  const [weeklyGoal, setWeeklyGoal] = useWeeklyGoal();
  return (
    <SettingsCard
      id="workspace-prefs"
      icon={<LayersIcon />}
      title="Search preferences"
      lede="Set your application goal and review your saved lists."
    >
      <div
        data-testid="settings-workspace-prefs"
        className="flex flex-col gap-3 text-[length:var(--fs-xs)]"
      >
        <FormItemLayout
          layout="horizontal"
          htmlFor="settings-weekly-goal"
          label="Weekly application target"
          description="Track progress on Jobs Home."
        >
          <select
            id="settings-weekly-goal"
            disabled={readOnly || !setWeeklyGoal}
            value={weeklyGoal}
            onChange={(e) => setWeeklyGoal?.(Number(e.target.value) || 5)}
            className="min-h-8 w-full rounded-[var(--radius)] border border-edge bg-panel px-2 py-1 tabular-nums text-ink pointer-coarse:min-h-11"
          >
            {[...new Set([3, 5, 10, 15, 20, 30, weeklyGoal])]
              .sort((a, b) => a - b)
              .map((goal) => (
                <option key={goal} value={goal}>
                  {goal} applications / week
                </option>
              ))}
          </select>
        </FormItemLayout>
        <div className="flex flex-wrap items-center gap-3 border-t border-edge pt-3">
          <dl className="flex flex-1 flex-wrap gap-x-5 gap-y-2">
            {[
              ['Starred companies', prefs.starredCompanies.length],
              ['Watched skills', prefs.watchedSkills.length],
              ['Hidden companies', prefs.hiddenCompanies.length],
            ].map(([label, count]) => (
              <div key={label} className="flex items-baseline gap-1.5">
                <dt className="text-ink3">{label}</dt>
                <dd className="m-0 font-medium tabular-nums text-ink">{count}</dd>
              </div>
            ))}
          </dl>
          {prefs.hiddenCompanies.length > 0 && (
            <button
              tabIndex={readOnly ? -1 : 0}
              type="button"
              disabled={readOnly}
              onClick={() => update((prev) => ({ ...prev, hiddenCompanies: [] }))}
              className="jobs-btn-soft"
            >
              Unhide all companies ({prefs.hiddenCompanies.length})
            </button>
          )}
        </div>
      </div>
    </SettingsCard>
  );
}
