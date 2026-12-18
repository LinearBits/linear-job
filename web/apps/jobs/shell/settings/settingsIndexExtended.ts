import { profilePathForMode } from '@/lib/navigation/productMode';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import type { JobsSettingsFlags } from './featureConfiguration';
import { JOBS_SETTINGS_SUBPATHS, jobsSettingsPath } from './settingsPaths';

/**
 * Every setting across Linear Jobs, one entry each: its label, section,
 * owning page, destination URL, visibility flag, and whether `?find=` can
 * scroll to and focus its control on the page.
 */
export interface JobsSettingsEntry {
  readonly id: string;
  readonly label: string;
  readonly section: string;
  readonly page: string;
  readonly to: string;
  readonly hint?: string;
  readonly keywords?: string;
  readonly flag?: keyof JobsSettingsFlags;
  readonly requiresAuth?: boolean;
  readonly focusable: boolean;
}

type Item = readonly [
  label: string,
  hint: string,
  keywords: string,
  opts?: {
    readonly flag?: keyof JobsSettingsFlags;
    readonly requiresAuth?: boolean;
    readonly focusable?: boolean;
  },
];

const S = jobsSettingsPath;
const P = JOBS_SETTINGS_SUBPATHS;

export function buildEntryGroup(
  prefix: string,
  page: string,
  section: string,
  to: string,
  items: readonly Item[],
  defaults: {
    readonly flag?: keyof JobsSettingsFlags;
    readonly requiresAuth?: boolean;
    readonly focusable?: boolean;
  } = {},
): JobsSettingsEntry[] {
  return items.map(([label, hint, keywords, opts]) => {
    const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const flag = opts?.flag ?? defaults.flag;
    const requiresAuth = opts?.requiresAuth ?? defaults.requiresAuth;
    return {
      id: `${prefix}.${slug}`,
      label,
      section,
      page,
      to,
      hint,
      keywords,
      ...(flag ? { flag } : {}),
      ...(requiresAuth ? { requiresAuth } : {}),
      focusable: opts?.focusable ?? defaults.focusable ?? true,
    };
  });
}

export function buildExtendedSettingsEntries(): JobsSettingsEntry[] {
  const aiApplyTo = S(P.aiApply);
  const notificationsTo = S(P.notifications);
  const connectionsTo = S(P.connections);
  const preferencesTo = S(P.preferences);
  const dataTo = S(P.data);

  return [
    ...buildEntryGroup(
      'aiapply.automation',
      'AI Apply',
      'Automation',
      `${aiApplyTo}#automation`,
      [
        [
          'Let AI Apply submit applications',
          'Pause or resume automated submissions.',
          'engine switch enable pause automation',
        ],
        [
          'Application mode',
          'Manual review, hybrid auto-submit, or full auto within your cap.',
          'manual hybrid auto mode',
        ],
        [
          'Re-apply cooldown',
          'Days before AI Apply can apply to the same role again.',
          'repeat cooldown duplicate days',
        ],
        [
          'Daily limit',
          'Personal daily cap on automated submissions.',
          'pacing rate limit daily max',
        ],
      ],
      { flag: 'aiApply', requiresAuth: true },
    ),
    ...buildEntryGroup(
      'pipeline.identity',
      'Pipeline & inbox',
      'Applies as',
      `${S(P.pipeline)}#apply-identity`,
      [
        [
          'Shared portal password',
          'Preferred username and encrypted shared password for employer portals.',
          'credentials username password workday icims',
        ],
        [
          'Site accounts',
          'Per-employer portal logins you saved or AI Apply created.',
          'portal logins accounts workday passwords',
          { focusable: false },
        ],
      ],
      { requiresAuth: true },
    ),
    ...buildEntryGroup(
      'aiapply.skip',
      'AI Apply',
      'Skip rules',
      `${aiApplyTo}#skip-rules`,
      [
        [
          'Skip rules',
          'Learned decline patterns and blocked/muted roles or companies.',
          'rejections declines muted blocked skip',
          { focusable: false },
        ],
      ],
      { flag: 'aiApply', requiresAuth: true },
    ),
    ...buildEntryGroup(
      'notify.jobs',
      'Notifications',
      'Job-search notifications',
      `${notificationsTo}#notifications`,
      [
        [
          'Employer replies',
          'In-app, email, or push cadence when recruiters reply.',
          'notifications alerts email reply',
        ],
        [
          'Interview requests',
          'Cadence for incoming interview invites.',
          'notifications interview alerts',
        ],
        [
          'Application stage changes',
          'Updates when tracked applications move stages.',
          'notifications stage status alerts',
        ],
        [
          'New matching roles',
          'Digest cadence for freshly matched jobs.',
          'notifications job match digest alerts',
        ],
        ['Time zone', 'Time zone used for quiet hours and digests.', 'timezone clock schedule'],
        [
          'Hold notifications overnight',
          'Quiet hours window for job-search alerts.',
          'quiet hours dnd sleep overnight',
        ],
      ],
      { requiresAuth: true },
    ),
    ...buildEntryGroup(
      'notify.telegram',
      'Notifications',
      'Telegram',
      `${notificationsTo}#telegram`,
      [
        [
          'Telegram',
          'Link Telegram for daily summaries and match approvals.',
          'bot chat daily summary telegram',
        ],
      ],
      { flag: 'connectors', requiresAuth: true },
    ),
    ...buildEntryGroup(
      'connections.ai',
      'AI & connections',
      'AI providers',
      `${connectionsTo}#ai-keys`,
      [
        [
          'AI providers',
          'Connect OpenAI, Anthropic, or Gemini API keys and choose active model.',
          'byok api key openai anthropic gemini claude gpt model',
        ],
        [
          'Feature AI routing',
          'Assign specific providers to Résumé AI, Writing, and AI Apply.',
          'routing model per feature resume writing apply',
          { focusable: false },
        ],
      ],
      { requiresAuth: true },
    ),
    ...buildEntryGroup(
      'connections.extension',
      'AI & connections',
      'Job Companion',
      `${connectionsTo}#extension`,
      [
        [
          'Job Companion',
          'Install the browser extension and pair browsers.',
          'chrome extension companion pair browser devices',
        ],
      ],
      { flag: 'companion', requiresAuth: true },
    ),
    ...buildEntryGroup(
      'connections.mcp',
      'AI & connections',
      'AI assistants',
      `${connectionsTo}#connected-apps`,
      [
        [
          'MCP server address',
          'Connect Claude, ChatGPT, or custom MCP clients to LinearBits.',
          'mcp claude chatgpt connector oauth assistants',
        ],
      ],
      { flag: 'connectors', requiresAuth: true },
    ),
    ...buildEntryGroup('prefs.layout', 'Display preferences', 'Layout & density', preferencesTo, [
      [
        'Workspace density',
        'Switch Jobs spacing between Compact and Comfortable.',
        'compact comfortable density spacing ui',
      ],
      [
        'Default pipeline view',
        'Open Applications as a dense Table or Kanban Board.',
        'table board kanban pipeline view',
      ],
    ]),
    ...buildEntryGroup('prefs.home', 'Display preferences', 'Jobs Home cards', preferencesTo, [
      [
        'Home cards visibility and order',
        'Show, hide, or reorder cards on Jobs Home.',
        'dashboard home customize cards order hide',
      ],
    ]),
    ...buildEntryGroup('prefs.dock', 'Display preferences', 'Studio dock', preferencesTo, [
      [
        'Show right studio dock',
        'Keep the Inspector, Pulse, and Pins side dock open on wide screens.',
        'sidebar dock right rail inspector pulse pins',
      ],
      [
        'Default dock tab',
        'Which studio dock tab opens first: Inspector, Pulse, or Pins.',
        'inspector pulse pins dock tab',
      ],
    ]),
    ...buildEntryGroup('data.device', 'Privacy & data', 'This device', `${dataTo}#device-data`, [
      [
        'Clear Jobs data on this device',
        'Remove local drafts, saved searches, and cached résumés from this browser.',
        'local storage privacy clear cache shared computer',
      ],
    ]),
    ...buildEntryGroup(
      'data.exports',
      'Privacy & data',
      'Exports & plan',
      `${dataTo}#export`,
      [
        [
          'Download your data',
          'Export applications (CSV/JSON) and apply inbox mail (CSV).',
          'export download csv json backup',
        ],
        [
          'Plan and credits',
          'Manage your subscription, Pro features, and AI credits.',
          'billing subscription plan credits invoices',
          { flag: 'billing', focusable: false },
        ],
        [
          'Private workspace',
          'Open your encrypted private job search archive.',
          'encrypted private vault archive',
          { focusable: false },
        ],
      ],
      { requiresAuth: true },
    ),
    ...buildEntryGroup(
      'hiring',
      'Employer Hiring settings',
      'Company settings',
      `${JOBS_PATHS.employer}/settings#company-settings`,
      [
        [
          'Organization profile & domain verification',
          'Employer name, website, DNS TXT verification, team roles, and ERP HR link.',
          'employer company domain dns team invite erp hiring',
        ],
        [
          'Employer hiring notifications',
          'Per-organization applicant and interview alert preferences.',
          'employer hiring notifications cadence alerts',
        ],
      ],
      { flag: 'hiring', requiresAuth: true, focusable: false },
    ),
    ...buildEntryGroup(
      'account',
      'LinearBits account',
      'Profile',
      profilePathForMode('jobs'),
      [
        [
          'Account notifications & email preferences',
          'Account and Linear Jobs notification emails on your profile.',
          'profile email account notifications',
        ],
        [
          'Personal Access Tokens & MCP Playground',
          'External MCP servers, PATs, and storage providers on Profile → Integrations.',
          'pat tokens integrations external mcp playground',
        ],
      ],
      { requiresAuth: true, focusable: false },
    ),
  ];
}
