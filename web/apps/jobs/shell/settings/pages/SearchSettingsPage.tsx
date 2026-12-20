import { Link } from 'react-router-dom';
import { Banknote, Building2, Layers, Search, Target, X } from 'lucide-react';
import { chromeText, cn, FormItemLayout } from '@linearbits/sdk/ui';
import { JobSearchPreferencesSection } from '@/shell/jobsSettingsSeam';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { useWeeklyGoal } from '@jobs/shell/dashboard/useWeeklyGoal';
import { openRolesDialog } from '@jobs/shell/roles/rolesDialogStore';
import {
  JobsSettingsPageShell,
  SettingsPanel,
  type RelatedSettingsLink,
  type SectionJumpLink,
} from '../SettingsPrimitives';
import { useJobsSettingsEnvironment } from '../settingsContext';
import { JOBS_SETTINGS_SUBPATHS, jobsSettingsPath } from '../settingsPaths';

const SECTIONS: readonly SectionJumpLink[] = [
  { id: 'board-defaults', label: 'Job board defaults' },
  { id: 'workspace-prefs', label: 'Application target' },
  { id: 'saved-lists', label: 'Saved lists' },
];

const RELATED: readonly RelatedSettingsLink[] = [
  {
    to: JOBS_PATHS.search,
    label: 'Scout & Intake',
    description: 'Capture roles from any company careers page into your pipeline.',
    icon: Search,
  },
  {
    to: jobsSettingsPath(JOBS_SETTINGS_SUBPATHS.matching),
    label: 'Match preferences',
    description: 'Configure target titles, places, and pay floor.',
    icon: Target,
  },
  {
    to: JOBS_PATHS.companies,
    label: 'Company Radar',
    description: 'Explore employers and pin or hide companies directly.',
    icon: Building2,
  },
  {
    to: JOBS_PATHS.salaries,
    label: 'Offer Lab & pay target',
    description: 'Compare compensation ranges and set a target salary.',
    icon: Banknote,
  },
];

/**
 * `/jobs/settings/search`: Job board defaults & posting signals (editable inline
 * for both signed-in users and guests), weekly application target, role searches,
 * and saved lists (starred/hidden companies, watched skills, hidden postings).
 */
export function SearchSettingsPage() {
  const { signedIn, readOnly } = useJobsSettingsEnvironment();
  const { prefs, update, clearHiddenJobs } = useJobsUiPrefs();
  const [weeklyGoal, setWeeklyGoal] = useWeeklyGoal();

  const removeStarred = (company: string) =>
    update((prev) => ({
      ...prev,
      starredCompanies: prev.starredCompanies.filter((item) => item !== company),
    }));

  const removeSkill = (skill: string) =>
    update((prev) => ({
      ...prev,
      watchedSkills: prev.watchedSkills.filter((item) => item !== skill),
    }));

  const unhideCompany = (company: string) =>
    update((prev) => ({
      ...prev,
      hiddenCompanies: prev.hiddenCompanies.filter((item) => item !== company),
    }));

  return (
    <JobsSettingsPageShell
      icon={Search}
      title="Search & board"
      description="Configure your weekly application target, saved lists, and role capture defaults for Scout & Intake."
      sections={SECTIONS}
      relatedLinks={RELATED}
      actions={
        signedIn ? (
          <button
            tabIndex={0}
            type="button"
            className="jobs-btn-soft"
            onClick={() => openRolesDialog(false)}
          >
            <Layers className="size-3.5" aria-hidden />
            <span>Role searches</span>
          </button>
        ) : (
          <Link to={JOBS_PATHS.search} className="jobs-btn-soft">
            Open Scout &amp; Intake
          </Link>
        )
      }
    >
      <section
        id="board-defaults"
        tabIndex={-1}
        aria-label="Job board defaults"
        className="profile-app min-w-0 scroll-mt-6"
        data-hue="sky"
      >
        <JobSearchPreferencesSection readOnly={readOnly} />
      </section>

      <SettingsPanel
        id="workspace-prefs"
        title="Application target"
        description="Track weekly progress on Jobs Home and switch between role tracks."
        padded
      >
        <div
          data-testid="settings-workspace-prefs"
          className="flex flex-col gap-3 text-[length:var(--fs-xs)]"
        >
          <FormItemLayout
            layout="horizontal"
            htmlFor="settings-weekly-goal"
            label="Weekly application target"
            description={
              signedIn
                ? 'Synced between Jobs Home and Job Companion.'
                : 'Saved on this device. Sign in to sync across devices.'
            }
          >
            <select
              id="settings-weekly-goal"
              disabled={readOnly || !setWeeklyGoal}
              value={weeklyGoal}
              onChange={(event) => setWeeklyGoal?.(Number(event.target.value) || 5)}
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

          {signedIn ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-edge pt-3">
              <div className="min-w-[min(100%,14rem)] flex-1">
                <p className={cn(chromeText.sm, 'm-0 font-medium text-ink')}>Role searches</p>
                <p className={cn(chromeText.xs, 'm-0 text-ink3')}>
                  Create separate role tracks with their own titles, places, pay, and match floors.
                </p>
              </div>
              <button
                tabIndex={0}
                type="button"
                className="jobs-btn-soft"
                onClick={() => openRolesDialog(false)}
              >
                <Layers className="size-3.5" aria-hidden />
                Manage role searches
              </button>
            </div>
          ) : null}
        </div>
      </SettingsPanel>

      <SettingsPanel
        id="saved-lists"
        title="Saved lists"
        description="Companies, skills, and postings saved or muted on Find jobs."
        padded
      >
        <div className="flex flex-col divide-y divide-edge text-[length:var(--fs-xs)]">
          <div className="flex flex-col gap-2 pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-ink">
                Starred companies{' '}
                <span className="font-normal tabular-nums text-ink3">
                  ({prefs.starredCompanies.length})
                </span>
              </span>
              {prefs.starredCompanies.length > 0 ? (
                <button
                  tabIndex={0}
                  type="button"
                  disabled={readOnly}
                  className="jobs-btn-soft"
                  onClick={() => update({ starredCompanies: [] })}
                >
                  Clear starred
                </button>
              ) : null}
            </div>
            {prefs.starredCompanies.length > 0 ? (
              <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
                {prefs.starredCompanies.map((company) => (
                  <li key={company}>
                    <span className="inline-flex items-center gap-1 rounded-full border border-edge bg-panel2 px-2.5 py-0.5 text-ink2">
                      {company}
                      <button
                        tabIndex={0}
                        type="button"
                        disabled={readOnly}
                        aria-label={`Remove ${company} from starred companies`}
                        onClick={() => removeStarred(company)}
                        className="text-ink3 hover:text-ink disabled:opacity-40"
                      >
                        <X className="size-3" aria-hidden />
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="m-0 text-ink3">No starred companies yet.</p>
            )}
          </div>

          <div className="flex flex-col gap-2 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-ink">
                Watched skills{' '}
                <span className="font-normal tabular-nums text-ink3">
                  ({prefs.watchedSkills.length})
                </span>
              </span>
              {prefs.watchedSkills.length > 0 ? (
                <button
                  tabIndex={0}
                  type="button"
                  disabled={readOnly}
                  className="jobs-btn-soft"
                  onClick={() => update({ watchedSkills: [] })}
                >
                  Clear watched
                </button>
              ) : null}
            </div>
            {prefs.watchedSkills.length > 0 ? (
              <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
                {prefs.watchedSkills.map((skill) => (
                  <li key={skill}>
                    <span className="inline-flex items-center gap-1 rounded-full border border-edge bg-panel2 px-2.5 py-0.5 text-ink2">
                      {skill}
                      <button
                        tabIndex={0}
                        type="button"
                        disabled={readOnly}
                        aria-label={`Stop watching ${skill}`}
                        onClick={() => removeSkill(skill)}
                        className="text-ink3 hover:text-ink disabled:opacity-40"
                      >
                        <X className="size-3" aria-hidden />
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="m-0 text-ink3">No watched skills yet.</p>
            )}
          </div>

          <div className="flex flex-col gap-2 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-ink">
                Hidden companies{' '}
                <span className="font-normal tabular-nums text-ink3">
                  ({prefs.hiddenCompanies.length})
                </span>
              </span>
              {prefs.hiddenCompanies.length > 0 ? (
                <button
                  tabIndex={0}
                  type="button"
                  disabled={readOnly}
                  className="jobs-btn-soft"
                  onClick={() => update((prev) => ({ ...prev, hiddenCompanies: [] }))}
                >
                  Unhide all companies ({prefs.hiddenCompanies.length})
                </button>
              ) : null}
            </div>
            {prefs.hiddenCompanies.length > 0 ? (
              <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
                {prefs.hiddenCompanies.map((company) => (
                  <li key={company}>
                    <span className="inline-flex items-center gap-1 rounded-full border border-edge bg-panel2 px-2.5 py-0.5 text-ink2">
                      {company}
                      <button
                        tabIndex={0}
                        type="button"
                        disabled={readOnly}
                        aria-label={`Unhide ${company}`}
                        onClick={() => unhideCompany(company)}
                        className="text-ink3 hover:text-ink disabled:opacity-40"
                      >
                        <X className="size-3" aria-hidden />
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="m-0 text-ink3">No hidden companies.</p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-3">
            <div>
              <p className="m-0 font-medium text-ink">
                Hidden postings{' '}
                <span className="font-normal tabular-nums text-ink3">
                  ({prefs.hiddenJobIds.length})
                </span>
              </p>
              <p className="m-0 text-ink3">
                Individual job listings you dismissed on Find jobs.
                {prefs.payTarget
                  ? ` Pay target: ${prefs.payTarget.currency} ${prefs.payTarget.amount.toLocaleString()}.`
                  : ''}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {prefs.payTarget ? (
                <button
                  tabIndex={0}
                  type="button"
                  disabled={readOnly}
                  className="jobs-btn-soft"
                  onClick={() => update({ payTarget: null })}
                >
                  Clear pay target
                </button>
              ) : null}
              {prefs.hiddenJobIds.length > 0 ? (
                <button
                  tabIndex={0}
                  type="button"
                  disabled={readOnly}
                  className="jobs-btn-soft"
                  onClick={() => clearHiddenJobs()}
                >
                  Restore hidden postings ({prefs.hiddenJobIds.length})
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </SettingsPanel>
    </JobsSettingsPageShell>
  );
}
