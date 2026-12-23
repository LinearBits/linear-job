import { useState } from 'react';
import { Link } from 'react-router-dom';
import { BotIcon, FileTextIcon, LayersIcon, SearchIcon, TargetIcon } from 'lucide-react';
import { APPLY_CARDS, JOBS_PATHS } from '@jobs/jobsPaths';
import { ApplyPreferencesPanel } from '@jobs/shell/apply/preferences/ApplyPreferencesPanel';
import { openRolesDialog } from '@jobs/shell/roles/rolesDialogStore';
import {
  GuestAccountNotice,
  JobsSettingsPageShell,
  SettingsPanel,
  type RelatedSettingsLink,
} from '../SettingsPrimitives';
import { useJobsSettingsDraftGuard, useJobsSettingsEnvironment } from '../settingsContext';
import { JOBS_SETTINGS_SUBPATHS, jobsSettingsPath } from '../settingsPaths';

const RELATED: readonly RelatedSettingsLink[] = [
  {
    to: JOBS_PATHS.applyAI,
    label: 'AI Apply cockpit',
    description: 'Review matches generated from these preferences.',
    icon: BotIcon,
  },
  {
    to: jobsSettingsPath(JOBS_SETTINGS_SUBPATHS.aiApply),
    label: 'AI Apply settings',
    description: 'Automation mode, daily pacing, portal credentials, and skip rules.',
    icon: BotIcon,
  },
  {
    to: JOBS_PATHS.search,
    label: 'Companies & Jobs',
    description: 'See who is hiring and save roles to your pipeline.',
    icon: SearchIcon,
  },
  {
    to: JOBS_PATHS.resumes,
    label: 'Résumé Studio',
    description: 'Your active résumé sets the skill baseline for match scoring.',
    icon: FileTextIcon,
  },
];

/**
 * `/jobs/settings/matching`: role-scoped targeting for AI Apply
 * (titles, excluded companies, experience, places, pay floor, match floor, sources).
 */
export function MatchingSettingsPage() {
  const { signedIn, flags } = useJobsSettingsEnvironment();
  const [dirty, setDirty] = useState(false);
  const prompt = useJobsSettingsDraftGuard(
    dirty,
    'Your changes to match preferences have not been saved.',
  );

  return (
    <JobsSettingsPageShell
      icon={TargetIcon}
      title="Match preferences"
      description="Target titles, places, work modes, pay floors, match threshold, daily review cap, and trusted job sources."
      relatedLinks={RELATED}
      actions={
        signedIn ? (
          <>
            <button
              tabIndex={0}
              type="button"
              className="jobs-btn-soft"
              onClick={() => openRolesDialog(false)}
            >
              <LayersIcon className="size-3.5" aria-hidden />
              <span>Role searches</span>
            </button>
            {flags.aiApply ? (
              <Link to={JOBS_PATHS.applyAI} className="jobs-btn-soft">
                <BotIcon className="size-3.5" aria-hidden />
                <span>AI Apply</span>
              </Link>
            ) : null}
          </>
        ) : undefined
      }
    >
      {signedIn ? (
        <SettingsPanel
          id={APPLY_CARDS.preferences.id}
          title="Targeting & queue rules"
          description="Applies to the active role search in the sidebar. Daily cap, sources, and excluded companies are shared across roles."
          padded
        >
          <ApplyPreferencesPanel onDirtyChange={setDirty} />
        </SettingsPanel>
      ) : (
        <GuestAccountNotice
          icon={<TargetIcon className="h-6 w-6" strokeWidth={1.5} />}
          title="Sign in to save match preferences"
          lede="Target roles, locations, and pay floors are saved to your account."
        />
      )}
      {prompt}
    </JobsSettingsPageShell>
  );
}
