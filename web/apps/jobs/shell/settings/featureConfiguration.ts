import {
  Bot,
  Briefcase,
  FileText,
  Inbox,
  Kanban,
  PenTool,
  Search,
  type LucideIcon,
} from 'lucide-react';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { JOBS_SETTINGS_SUBPATHS, jobsSettingsPath } from './settingsPaths';

export interface JobsSettingsFlags {
  readonly companion: boolean;
  readonly connectors: boolean;
  readonly inbox: boolean;
  readonly billing: boolean;
  readonly aiApply: boolean;
  readonly resumes: boolean;
  readonly writingKit: boolean;
  readonly hiring: boolean;
  readonly interviews: boolean;
  readonly market: boolean;
}

export interface ConfigurationLink {
  readonly href: string;
  readonly title: string;
  readonly description?: string;
}

export interface ConfigurationFeature {
  readonly id: string;
  readonly title: string;
  readonly category: string;
  readonly icon: LucideIcon;
  readonly href: string;
  readonly settings: readonly ConfigurationLink[];
  readonly records: readonly ConfigurationLink[];
}

export interface JobsFeatureConfiguration {
  readonly features: readonly ConfigurationFeature[];
  readonly featurePath: (id: string) => string | undefined;
  readonly canOpen: (href: string) => boolean;
}

const S = jobsSettingsPath;
const P = JOBS_SETTINGS_SUBPATHS;

interface FeatureBlueprint {
  readonly id: string;
  readonly title: string;
  readonly category: string;
  readonly icon: LucideIcon;
  readonly enabled?: (flags: JobsSettingsFlags) => boolean;
  readonly settings: (flags: JobsSettingsFlags) => readonly ConfigurationLink[];
  readonly records: (flags: JobsSettingsFlags) => readonly ConfigurationLink[];
}

const FEATURE_BLUEPRINTS: readonly FeatureBlueprint[] = [
  {
    id: 'search',
    title: 'Find jobs',
    category: 'Job search',
    icon: Search,
    settings: () => [
      {
        href: S(P.search),
        title: 'Job board defaults & posting signals',
        description: 'Default results view, sort order, work mode, and salary/match/ghost signals.',
      },
      {
        href: S(P.matching),
        title: 'Match preferences',
        description: 'Target titles, places, pay floor, and trusted job sources.',
      },
      {
        href: S(P.preferences),
        title: 'Display preferences',
        description: 'Workspace density and Jobs Home cards.',
      },
    ],
    records: (flags) => [
      {
        href: JOBS_PATHS.search,
        title: 'Job board',
        description: 'Browse open tech roles with your saved defaults.',
      },
      {
        href: JOBS_PATHS.companies,
        title: 'Companies directory',
        description: 'Starred and hidden companies on the board.',
      },
      ...(flags.market
        ? [
            {
              href: JOBS_PATHS.salaries,
              title: 'Pay target & salaries',
              description: 'Compare compensation ranges and set a pay target.',
            },
          ]
        : []),
    ],
  },
  {
    id: 'pipeline',
    title: 'Pipeline',
    category: 'Pipeline & communications',
    icon: Kanban,
    settings: () => [
      {
        href: `${S(P.pipeline)}#pipeline-rules`,
        title: 'Pipeline lifecycle rules',
        description: 'Automatically close inactive applications after quiet days.',
      },
      {
        href: `${S(P.preferences)}?find=${encodeURIComponent('Default pipeline view')}`,
        title: 'Default pipeline view',
        description: 'Choose whether Applications opens as a table or Kanban board.',
      },
      {
        href: S(P.notifications),
        title: 'Stage & interview notifications',
        description: 'Delivery cadence, quiet hours, and Telegram summaries.',
      },
    ],
    records: () => [
      {
        href: JOBS_PATHS.pipeline,
        title: 'Applications tracker',
        description: 'Active applications, stages, and follow-up reminders.',
      },
      {
        href: JOBS_PATHS.workSearch,
        title: 'Work search log',
        description: 'Weekly job search activity log and exports.',
      },
      {
        href: JOBS_PATHS.network,
        title: 'Network & referrals',
        description: 'Contacts and outreach tied to open roles.',
      },
    ],
  },
  {
    id: 'inbox',
    title: 'Apply inbox',
    category: 'Pipeline & communications',
    icon: Inbox,
    enabled: (flags) => flags.inbox,
    settings: () => [
      {
        href: `${S(P.pipeline)}#mailbox`,
        title: 'Apply address & health',
        description: 'Your dedicated recruiting email address and delivery status.',
      },
      {
        href: `${S(P.pipeline)}#inbox-signature`,
        title: 'Email signature & undo send',
        description: 'Default reply signature and undo-send delay.',
      },
      {
        href: `${S(P.pipeline)}#inbox-forwarding`,
        title: 'Personal inbox forwarding',
        description: 'Choose which employer reply categories copy to your email.',
      },
    ],
    records: () => [
      {
        href: JOBS_PATHS.inbox,
        title: 'Apply inbox threads',
        description: 'Read, label, and reply to employer emails.',
      },
      {
        href: `${S(P.data)}#export`,
        title: 'Export inbox mail',
        description: 'Download your apply inbox history as CSV.',
      },
    ],
  },
  {
    id: 'ai-apply',
    title: 'AI Apply',
    category: 'Apply & writing',
    icon: Bot,
    enabled: (flags) => flags.aiApply,
    settings: (flags) => [
      {
        href: S(P.aiApply),
        title: 'Automation, identity & skip rules',
        description: 'Submission mode, pacing limits, shared credentials, and decline rules.',
      },
      {
        href: S(P.matching),
        title: 'Match preferences',
        description: 'Roles, locations, pay floor, match floor, and daily review cap.',
      },
      ...(flags.companion
        ? [
            {
              href: `${S(P.connections)}#extension`,
              title: 'Job Companion extension',
              description: 'Install and pair browsers that run applications.',
            },
          ]
        : []),
      {
        href: `${S(P.connections)}#ai-keys`,
        title: 'AI provider & routing',
        description: 'Choose which AI key and model powers form filling.',
      },
    ],
    records: () => [
      {
        href: JOBS_PATHS.applyAI,
        title: 'AI Apply cockpit',
        description: 'Active queue, match deck, and live run inspector.',
      },
      {
        href: `${S(P.aiApply)}#site-accounts`,
        title: 'Employer site accounts',
        description: 'Saved Workday, iCIMS, and portal credentials.',
      },
    ],
  },
  {
    id: 'resumes',
    title: 'Résumé Studio',
    category: 'Apply & writing',
    icon: FileText,
    enabled: (flags) => flags.resumes,
    settings: () => [
      {
        href: `${S(P.connections)}#ai-keys`,
        title: 'Résumé AI provider',
        description: 'API key and model used for tailoring, parsing, and rewrites.',
      },
      {
        href: S(P.preferences),
        title: 'Workspace density & dock',
        description: 'Control compact spacing and the Studio side dock.',
      },
    ],
    records: () => [
      {
        href: JOBS_PATHS.resumes,
        title: 'Résumés library',
        description: 'Base résumés, tailored variants, and match scores.',
      },
      {
        href: JOBS_PATHS.resumeParser,
        title: 'Résumé parser',
        description: 'Import and parse uploaded PDF/DOCX résumés.',
      },
    ],
  },
  {
    id: 'writing-kit',
    title: 'Writing Kit',
    category: 'Apply & writing',
    icon: PenTool,
    enabled: (flags) => flags.writingKit,
    settings: () => [
      {
        href: `${S(P.connections)}#ai-keys`,
        title: 'Writing AI provider',
        description: 'Choose which AI key generates cover letters and answers.',
      },
    ],
    records: () => [
      {
        href: JOBS_PATHS.applyProfile,
        title: 'Profile & screening answers',
        description: 'Saved application basics and reusable question answers.',
      },
      {
        href: JOBS_PATHS.applyCoverLetters,
        title: 'Cover letters',
        description: 'Draft and tailor cover letters for open roles.',
      },
      {
        href: JOBS_PATHS.applyTemplates,
        title: 'Message templates',
        description: 'Follow-ups, thank-you notes, and referral outreach.',
      },
      {
        href: JOBS_PATHS.applyKits,
        title: 'Application kits',
        description: 'Bundled résumé, letter, and answers per target role.',
      },
    ],
  },
  {
    id: 'employer',
    title: 'Employer Hiring',
    category: 'Hiring',
    icon: Briefcase,
    enabled: (flags) => flags.hiring,
    settings: () => [
      {
        href: `${JOBS_PATHS.employer}/settings#company-settings`,
        title: 'Organization profile & domain verification',
        description: 'Company name, website, DNS domain claim, team roles, and ERP link.',
      },
      {
        href: `${JOBS_PATHS.employer}/settings#personal-settings`,
        title: 'Employer hiring notifications',
        description: 'Per-organization applicant and interview alert cadence.',
      },
    ],
    records: () => [
      {
        href: JOBS_PATHS.employer,
        title: 'Hiring Studio',
        description: 'Published roles, candidate pipeline, and interviews.',
      },
    ],
  },
];

/** Compute the enabled Jobs feature configuration catalog for the current flags. */
export function buildJobsFeatureConfiguration(
  flags: JobsSettingsFlags,
): JobsFeatureConfiguration {
  const features: ConfigurationFeature[] = [];
  const byId = new Map<string, string>();
  for (const bp of FEATURE_BLUEPRINTS) {
    if (bp.enabled && !bp.enabled(flags)) continue;
    const settings = bp.settings(flags);
    const records = bp.records(flags);
    if (!settings.length && !records.length) continue;
    const href = S(`${P.features}/${bp.id}`);
    features.push({
      id: bp.id,
      title: bp.title,
      category: bp.category,
      icon: bp.icon,
      href,
      settings,
      records,
    });
    byId.set(bp.id, href);
  }

  const canOpen = (href: string): boolean => {
    const pathname = (href.split(/[?#]/, 1)[0] ?? '').replace(/\/+$/, '');
    if (pathname === JOBS_PATHS.inbox) return flags.inbox;
    if (pathname === JOBS_PATHS.applyAI || pathname === S(P.aiApply)) return flags.aiApply;
    if (pathname === JOBS_PATHS.resumes || pathname.startsWith(JOBS_PATHS.resumeParser))
      return flags.resumes;
    if (
      pathname === JOBS_PATHS.applyProfile ||
      pathname === JOBS_PATHS.applyCoverLetters ||
      pathname === JOBS_PATHS.applyTemplates ||
      pathname === JOBS_PATHS.applyKits
    ) {
      return flags.writingKit;
    }
    if (pathname.startsWith(JOBS_PATHS.employer)) return flags.hiring;
    if (pathname === JOBS_PATHS.connect) return flags.connectors;
    if (pathname === JOBS_PATHS.market || pathname === JOBS_PATHS.salaries) return flags.market;
    if (pathname === JOBS_PATHS.interviews || pathname === JOBS_PATHS.scheduler)
      return flags.interviews;
    if (pathname === JOBS_PATHS.extensionSupport || pathname === JOBS_PATHS.extensionPrivacy)
      return flags.companion;
    return true;
  };

  return {
    features,
    featurePath: (id) => byId.get(id),
    canOpen,
  };
}
