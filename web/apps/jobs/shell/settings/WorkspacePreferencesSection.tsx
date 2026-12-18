import { ArrowUpRight, Layers } from 'lucide-react';
import { FormItemLayout } from '@linearbits/sdk/ui';
import { profilePathForMode } from '@/lib/navigation/productMode';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import { LearnLink } from '@jobs/shell/components/LearnLink';
import { useWeeklyGoal } from '@jobs/shell/dashboard/useWeeklyGoal';
import { SettingsCard } from './SettingsCard';

export function WorkspacePreferencesSection({ readOnly }: { readOnly: boolean }) {
  const { prefs, update } = useJobsUiPrefs();
  const [weeklyGoal, setWeeklyGoal] = useWeeklyGoal();
  return (
    <SettingsCard
      id="workspace-prefs"
      icon={<Layers />}
      title="Search preferences"
      lede="Set your application goal and choose how the job board opens."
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
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-edge pt-3">
          <div className="min-w-[min(100%,12rem)] flex-1">
            <h3 className="font-medium text-ink">Job board defaults</h3>
            <p className="leading-relaxed text-ink3">
              Your profile saves the sort order, work mode and posting filters.
            </p>
          </div>
          <LearnLink href={`${profilePathForMode('jobs')}#jobs`} className="jobs-btn-soft">
            Board preferences
            <ArrowUpRight aria-hidden className="size-3.5" />
          </LearnLink>
        </div>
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
