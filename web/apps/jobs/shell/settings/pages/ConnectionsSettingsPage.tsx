import { BotIcon, LifeBuoyIcon, PlugIcon, ShieldCheckIcon } from 'lucide-react';
import { profilePathForMode } from '@/lib/navigation/productMode';
import { APPLY_CARDS, JOBS_PATHS } from '@jobs/jobsPaths';
import { LearnLink } from '@jobs/shell/components/LearnLink';
import { ExtensionPanel } from '@jobs/shell/hub/shared/ExtensionPanel';
import { ConnectedAppsSection } from '../ConnectedAppsSection';
import { JobsAIKeysSection } from '../JobsAIKeysSection';
import {
  GuestAccountNotice,
  JobsSettingsPageShell,
  type RelatedSettingsLink,
  type SectionJumpLink,
} from '../SettingsPrimitives';
import { useJobsSettingsEnvironment } from '../settingsContext';
import { JOBS_SETTINGS_SUBPATHS, jobsSettingsPath } from '../settingsPaths';

const RELATED: readonly RelatedSettingsLink[] = [
  {
    to: `${jobsSettingsPath(JOBS_SETTINGS_SUBPATHS.connections)}#connected-apps`,
    label: 'Connected AI assistants',
    description: 'Manage OAuth / MCP assistant connections and view setup instructions.',
    icon: BotIcon,
  },
  {
    to: jobsSettingsPath(JOBS_SETTINGS_SUBPATHS.aiApply),
    label: 'AI Apply settings',
    description: 'Configure automation modes and site accounts that use your extension.',
    icon: BotIcon,
  },
  {
    to: JOBS_PATHS.extensionSupport,
    label: 'Job Companion support',
    description: 'Install, pair, and troubleshoot the browser extension.',
    icon: LifeBuoyIcon,
  },
  {
    to: JOBS_PATHS.extensionPrivacy,
    label: 'Extension privacy policy',
    description: 'Review what the Job Companion reads and stores.',
    icon: ShieldCheckIcon,
  },
];

/**
 * `/jobs/settings/connections`: AI provider keys & per-feature routing, full
 * Job Companion browser extension setup & device pairing, and MCP AI assistants.
 */
export function ConnectionsSettingsPage() {
  const { signedIn, readOnly, flags } = useJobsSettingsEnvironment();

  const sections: SectionJumpLink[] = [
    { id: 'ai-keys', label: 'AI providers' },
    ...(flags.companion ? [{ id: APPLY_CARDS.extension.id, label: 'Job Companion' }] : []),
    ...(flags.connectors ? [{ id: 'connected-apps', label: 'AI assistants' }] : []),
  ];

  return (
    <JobsSettingsPageShell
      icon={PlugIcon}
      title="AI & connections"
      description="Bring your own AI provider keys, pair the Job Companion browser extension, and manage connected MCP assistants."
      sections={signedIn ? sections : undefined}
      relatedLinks={RELATED}
      actions={
        <LearnLink href={`${profilePathForMode('jobs')}#integrations`} className="jobs-btn-soft">
          Account integrations
        </LearnLink>
      }
    >
      {!signedIn ? (
        <GuestAccountNotice
          icon={<PlugIcon className="h-6 w-6" strokeWidth={1.5} />}
          title="Sign in to manage AI providers and connections"
          lede="Encrypted API keys, paired browsers, and assistant tokens are tied to your LinearBits account."
        />
      ) : (
        <>
          <JobsAIKeysSection readOnly={readOnly} />
          {flags.companion ? (
            <section
              id={APPLY_CARDS.extension.id}
              tabIndex={-1}
              aria-label="Job Companion"
              className="min-w-0 scroll-mt-6"
            >
              <ExtensionPanel aiApply={flags.aiApply} />
            </section>
          ) : null}
          {flags.connectors ? <ConnectedAppsSection readOnly={readOnly} /> : null}
        </>
      )}
    </JobsSettingsPageShell>
  );
}
