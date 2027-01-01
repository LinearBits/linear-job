import { Link } from 'react-router-dom';
import {
  CreditCardIcon,
  DatabaseIcon,
  DownloadIcon,
  FolderLockIcon,
  ScrollTextIcon,
  ShieldCheckIcon,
  UserCircleIcon,
} from 'lucide-react';
import { chromeText, cn } from '@linearbits/sdk/ui';
import { apiUrl } from '@linearbits/shared/api/request';
import { hasStaffEntitlements } from '@linearbits/shared/permissions';
import { useAuthOptional } from '@/platform/session/authContext';
import { profilePathForMode } from '@/lib/navigation/productMode';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { LearnLink } from '@jobs/shell/components/LearnLink';
import { applicationsExportPath } from '@jobs/shell/jobs/data/featuresApi';
import { usePrivateWorkspaceAvailable } from '@jobs/shell/privateWorkspace/WorkspaceAccess';
import { DeviceDataSection } from '../DeviceDataSection';
import {
  GuestAccountNotice,
  JobsSettingsPageShell,
  SettingsPanel,
  type RelatedSettingsLink,
  type SectionJumpLink,
} from '../SettingsPrimitives';
import { useJobsSettingsEnvironment } from '../settingsContext';

const RELATED: readonly RelatedSettingsLink[] = [
  {
    to: JOBS_PATHS.workSearch,
    label: 'Work search log',
    description: 'Export weekly unemployment or job search compliance PDFs.',
    icon: ScrollTextIcon,
  },
  {
    to: JOBS_PATHS.extensionPrivacy,
    label: 'Extension privacy policy',
    description: 'See what the Job Companion reads and stores.',
    icon: ShieldCheckIcon,
  },
];

/**
 * `/jobs/settings/data`: local browser storage controls (always available,
 * including for guests), account data exports, billing link, and private workspace.
 */
export function DataPrivacySettingsPage() {
  const { signedIn, readOnly, flags } = useJobsSettingsEnvironment();
  const auth = useAuthOptional();
  const isStaff = Boolean(
    signedIn && !auth?.impersonating && hasStaffEntitlements(auth?.profile ?? null),
  );
  const showBillingPanel = flags.billing && !isStaff;
  const privateWorkspaceAvailable = usePrivateWorkspaceAvailable();

  const exportFiles = [
    {
      href: applicationsExportPath('csv'),
      name: 'applications.csv',
      label: 'Applications · CSV',
      description: 'Spreadsheet-ready export of your full application pipeline.',
    },
    {
      href: applicationsExportPath('json'),
      name: 'applications.json',
      label: 'Applications · JSON',
      description: 'Structured JSON snapshot of tracked roles, notes, and stages.',
    },
    ...(flags.inbox && !readOnly
      ? [
          {
            href: '/api/jobs/mail/export',
            name: 'apply-inbox.csv',
            label: 'Apply inbox mail · CSV',
            description: 'Export recruiter messages and thread metadata from your Apply inbox.',
          },
        ]
      : []),
  ];

  const sections: SectionJumpLink[] = [
    { id: 'device-data', label: 'This device' },
    { id: 'export', label: 'Exports' },
    ...(signedIn && showBillingPanel ? [{ id: 'billing', label: 'Plan & credits' }] : []),
    ...(signedIn && privateWorkspaceAvailable
      ? [{ id: 'private-workspace', label: 'Private workspace' }]
      : []),
  ];

  return (
    <JobsSettingsPageShell
      icon={DatabaseIcon}
      title="Privacy & data"
      description={
        privateWorkspaceAvailable
          ? 'Clear local Jobs drafts on this browser, download your account records, manage your plan, or open your private workspace.'
          : 'Clear local Jobs drafts on this browser, download your account records, or manage your plan.'
      }
      sections={sections}
      relatedLinks={RELATED}
      actions={
        <LearnLink href={profilePathForMode('jobs')} className="jobs-btn-soft">
          <UserCircleIcon className="size-3.5" aria-hidden />
          <span>Account profile</span>
        </LearnLink>
      }
    >
      <DeviceDataSection readOnly={readOnly} />

      {!signedIn ? (
        <GuestAccountNotice
          icon={<DownloadIcon className="h-6 w-6" strokeWidth={1.5} />}
          title="Sign in to export account data"
          lede="Download your tracked applications, inbox history, and manage your subscription once signed in."
        />
      ) : (
        <>
          <SettingsPanel
            id="export"
            title="Download your data"
            description="Export your tracked applications and inbox history at any time."
            padded
          >
            <ul className="m-0 flex list-none flex-col divide-y divide-edge p-0">
              {exportFiles.map((file) => (
                <li
                  key={file.name}
                  className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0 flex-1">
                    <p className={cn(chromeText.sm, 'm-0 font-medium text-ink')}>{file.label}</p>
                    <p className={cn(chromeText.xs, 'm-0 text-ink3')}>{file.description}</p>
                  </div>
                  <a
                    href={apiUrl(file.href)}
                    download={file.name}
                    className="jobs-btn-soft shrink-0"
                  >
                    <DownloadIcon className="size-3.5" aria-hidden />
                    Download
                  </a>
                </li>
              ))}
            </ul>
          </SettingsPanel>

          {showBillingPanel ? (
            <SettingsPanel
              id="billing"
              title="Plan and credits"
              description="Manage your LinearBits Pro plan, AI Apply quota, and invoices."
              padded
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className={cn(chromeText.xs, 'm-0 max-w-xl text-ink2')}>
                  Billing, plan upgrades, and AI credits are managed centrally on your LinearBits
                  account page.
                </p>
                <LearnLink href={`${profilePathForMode('jobs')}#billing`} className="jobs-btn-soft">
                  <CreditCardIcon className="size-3.5" aria-hidden />
                  Manage plan and credits
                </LearnLink>
              </div>
            </SettingsPanel>
          ) : null}

          {privateWorkspaceAvailable ? (
            <SettingsPanel
              id="private-workspace"
              title="Private workspace"
              description="Encrypted personal job search tracker and files stored privately."
              padded
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className={cn(chromeText.xs, 'm-0 max-w-xl text-ink2')}>
                  Access your private tracker, notes, and imported records with session-verified
                  visibility protection.
                </p>
                <Link to={JOBS_PATHS.privateWorkspace} className="jobs-btn-soft">
                  <FolderLockIcon className="size-3.5" aria-hidden />
                  Open private workspace
                </Link>
              </div>
            </SettingsPanel>
          ) : null}
        </>
      )}
    </JobsSettingsPageShell>
  );
}
