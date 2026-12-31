import { useJobSearchPrefs, updateJobSearchPrefs } from '../../../store/user-prefs/jobSearchPrefs';

export function JobSearchPreferencesSection() {
  const prefs = useJobSearchPrefs();

  return (
    <div className="space-y-3 rounded-lg border border-border-default bg-surface-100 p-4 text-xs">
      <div className="font-semibold text-foreground">Job discovery defaults</div>
      <div className="flex flex-wrap gap-4">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={prefs.signals.salary}
            onChange={(e) =>
              updateJobSearchPrefs({ signals: { ...prefs.signals, salary: e.target.checked } })
            }
          />
          <span>Show salary ranges</span>
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={prefs.signals.match}
            onChange={(e) =>
              updateJobSearchPrefs({ signals: { ...prefs.signals, match: e.target.checked } })
            }
          />
          <span>Show match score</span>
        </label>
      </div>
    </div>
  );
}
