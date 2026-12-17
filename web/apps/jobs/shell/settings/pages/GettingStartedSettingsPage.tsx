import { Link } from 'react-router-dom';
import { Bot, Compass, FileText, PackagePlus, Search, Target } from 'lucide-react';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { GetStartedPage } from '@jobs/shell/onboarding/GetStartedPage';
import {
  GuestAccountNotice,
  JobsSettingsPageShell,
  type RelatedSettingsLink,
} from '../SettingsPrimitives';
import { useJobsSettingsEnvironment } from '../settingsContext';
import { JOBS_SETTINGS_SUBPATHS, jobsSettingsPath } from '../settingsPaths';

const RELATED: readonly RelatedSettingsLink[] = [
  {
    to: jobsSettingsPath(JOBS_SETTINGS_SUBPATHS.search),
    label: 'Search & board',
    description: 'Set your weekly target, default board view, sort order, and signals.',
    icon: Search,
  },
  {
    to: jobsSettingsPath(JOBS_SETTINGS_SUBPATHS.matching),
    label: 'Match preferences',
    description: 'Fine-tune target titles, places, pay floors, and daily cap.',
    icon: Target,
  },
  {
    to: JOBS_PATHS.resumes,
    label: 'Résumé Studio',
    description: 'Upload, edit, and tailor your résumés.',
    icon: FileText,
  },
  {
    to: JOBS_PATHS.applyAI,
    label: 'AI Apply',
    description: 'Review matches and queued applications.',
    icon: Bot,
  },
  {
    to: JOBS_PATHS.applyKits,
    label: 'Application kits',
    description: 'Bundle résumés, cover letters, and answers for specific roles.',
    icon: PackagePlus,
  },
];

/** `/jobs/settings/getting-started`: guided setup checklist embedded inside Settings. */
export function GettingStartedSettingsPage() {
  const { signedIn } = useJobsSettingsEnvironment();

  return (
    <JobsSettingsPageShell
      icon={Compass}
      title="Getting started"
      description="Complete these steps in order to set up your résumé, targets, form basics, AI Apply, and first kit."
      wide
      relatedLinks={RELATED}
      actions={
        <Link to={JOBS_PATHS.getStarted} className="jobs-btn-soft">
          Open full-page guide
        </Link>
      }
    >
      {signedIn ? (
        <GetStartedPage embedded />
      ) : (
        <GuestAccountNotice
          icon={<Compass className="h-6 w-6" strokeWidth={1.5} />}
          title="Sign in to track your guided setup"
          lede="Your résumé, target roles, application basics, and kits sync to your LinearBits account."
        />
      )}
    </JobsSettingsPageShell>
  );
}
