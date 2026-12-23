import { useState } from 'react';
import { BellRingIcon, BriefcaseIcon, InboxIcon, UserCircleIcon } from 'lucide-react';
import { profilePathForMode } from '@/lib/navigation/productMode';
import { JobsNotificationPreferencesSection } from '@/shell/jobsSettingsSeam';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { LearnLink } from '@jobs/shell/components/LearnLink';
import {
  GuestAccountNotice,
  JobsSettingsPageShell,
  type RelatedSettingsLink,
  type SectionJumpLink,
} from '../SettingsPrimitives';
import { TelegramSection } from '../TelegramSection';
import { useJobsSettingsDraftGuard, useJobsSettingsEnvironment } from '../settingsContext';
import { JOBS_SETTINGS_SUBPATHS, jobsSettingsPath } from '../settingsPaths';

const RELATED: readonly RelatedSettingsLink[] = [
  {
    to: `${jobsSettingsPath(JOBS_SETTINGS_SUBPATHS.pipeline)}#inbox-forwarding`,
    label: 'Apply inbox forwarding',
    description: 'Forward employer replies directly to your personal email.',
    icon: InboxIcon,
  },
  {
    to: `${JOBS_PATHS.employer}/settings#personal-settings`,
    label: 'Employer hiring notifications',
    description: 'Configure per-organization applicant and interview alerts.',
    icon: BriefcaseIcon,
  },
];

/**
 * `/jobs/settings/notifications`: Job-search alert cadence, timezone, quiet
 * hours, and Telegram daily summary & chat approvals.
 */
export function NotificationsSettingsPage() {
  const { signedIn, readOnly, flags } = useJobsSettingsEnvironment();
  const [notifyDirty, setNotifyDirty] = useState(false);
  const [telegramAvailable, setTelegramAvailable] = useState<boolean | null>(null);
  const prompt = useJobsSettingsDraftGuard(
    notifyDirty,
    'Your changes to job-search notifications have not been saved.',
  );

  const sections: SectionJumpLink[] = [
    { id: 'notifications', label: 'Job-search notifications' },
    ...(flags.connectors && telegramAvailable !== false
      ? [{ id: 'telegram', label: 'Telegram' }]
      : []),
  ];

  return (
    <JobsSettingsPageShell
      icon={BellRingIcon}
      title="Notifications"
      description="Choose how quickly employer replies, interview requests, stage changes, and new job matches reach you."
      sections={signedIn ? sections : undefined}
      relatedLinks={RELATED}
      actions={
        <LearnLink href={`${profilePathForMode('jobs')}#notifications`} className="jobs-btn-soft">
          <UserCircleIcon className="size-3.5" aria-hidden />
          <span>Account emails</span>
        </LearnLink>
      }
    >
      {!signedIn ? (
        <GuestAccountNotice
          icon={<BellRingIcon className="h-6 w-6" strokeWidth={1.5} />}
          title="Sign in to manage notifications"
          lede="Delivery cadences, quiet hours, and Telegram summaries are saved to your LinearBits account."
        />
      ) : (
        <>
          <section
            id="notifications"
            tabIndex={-1}
            aria-label="Job-search notifications"
            className="profile-app min-w-0 scroll-mt-6"
            data-hue="sky"
          >
            <JobsNotificationPreferencesSection
              readOnly={readOnly}
              compact
              onDirtyChange={setNotifyDirty}
            />
          </section>
          {flags.connectors ? (
            <TelegramSection readOnly={readOnly} onAvailability={setTelegramAvailable} />
          ) : null}
        </>
      )}
      {prompt}
    </JobsSettingsPageShell>
  );
}
