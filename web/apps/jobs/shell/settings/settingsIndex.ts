import type { JobsSettingsFlags } from './featureConfiguration';
import { JOBS_SETTINGS_SUBPATHS, jobsSettingsPath } from './settingsPaths';
import {
  buildEntryGroup,
  buildExtendedSettingsEntries,
  type JobsSettingsEntry,
} from './settingsIndexExtended';

export type { JobsSettingsEntry };

const S = jobsSettingsPath;
const P = JOBS_SETTINGS_SUBPATHS;

/** Full catalog of Jobs settings; narrow with `visibleJobsSettings`. */
export function buildJobsSettingsIndex(): JobsSettingsEntry[] {
  const searchTo = S(P.search);
  const matchingTo = S(P.matching);
  const pipelineTo = S(P.pipeline);

  return [
    ...buildEntryGroup(
      'setup',
      'Getting started',
      'Guided setup',
      S(P.gettingStarted),
      [
        [
          'Guided setup checklist',
          'Résumé, targets, form basics, AI Apply, Job Companion and first kit.',
          'onboarding checklist first steps setup progress',
          { focusable: false },
        ],
      ],
      { requiresAuth: true },
    ),
    ...buildEntryGroup('search.board', 'Search & board', 'Job board defaults', searchTo, [
      [
        'Results view',
        'Open Find jobs as a dense list or roomier cards.',
        'board list grid cards layout',
      ],
      [
        'Default sort',
        'Freshest first, relevance, newest, salary, résumé match, ghost risk or company.',
        'order ranking sort board',
      ],
      [
        'Work mode',
        'Pre-filter the board to Remote, Hybrid or On-site roles.',
        'remote hybrid onsite location mode',
      ],
      [
        'Salary',
        'Show disclosed pay ranges on each posting card.',
        'signals badge pay compensation card',
      ],
      [
        'Résumé match',
        'Show fit score badges when a résumé is active.',
        'signals fit score resume card',
      ],
      [
        'Freshness',
        'Show posting and update recency on each card.',
        'signals fresh age posted date',
      ],
      [
        'Ghost risk',
        'Show confidence that the role is still open.',
        'signals ghost stale expired open',
      ],
    ]),
    ...buildEntryGroup('search.target', 'Search & board', 'Application target', searchTo, [
      [
        'Weekly application target',
        'Track weekly progress on Jobs Home.',
        'goal weekly applications battle plan target',
        { requiresAuth: true },
      ],
      [
        'Role searches',
        'Maintain separate searches for different role tracks.',
        'roles tracks profiles saved searches',
        { focusable: false },
      ],
    ]),
    ...buildEntryGroup('search.lists', 'Search & board', 'Saved lists', searchTo, [
      [
        'Starred companies',
        'Companies pinned for quick filtering on Find jobs.',
        'favorites employers starred',
      ],
      ['Watched skills', 'Skills followed from Market trends.', 'skills market trends watch'],
      [
        'Hidden companies',
        'Employers suppressed from Find jobs results.',
        'blocked muted hidden unhide companies',
      ],
      [
        'Hidden postings',
        'Individual roles dismissed from Find jobs.',
        'dismissed hidden jobs unhide',
      ],
    ]),
    ...buildEntryGroup(
      'matching.targeting',
      'Match preferences',
      'Targeting',
      matchingTo,
      [
        [
          'Target titles',
          'Roles the match deck and AI Apply look for.',
          'job titles roles keywords search',
        ],
        [
          'Excluded companies',
          'Companies never recommended in your match deck.',
          'blocklist skip ignore employers',
        ],
      ],
      { requiresAuth: true },
    ),
    ...buildEntryGroup(
      'matching.role',
      'Match preferences',
      'Role and experience',
      matchingTo,
      [
        [
          'Experience level',
          'Entry, mid, senior, staff or leadership.',
          'seniority level junior principal',
        ],
        [
          'Job type',
          'Full-time, contract, internship or part-time.',
          'employment type fulltime contract',
        ],
        [
          'Contract & gig subtype',
          'W-2, C2C, 1099 or freelance contract types.',
          'w2 c2c 1099 freelance contract',
        ],
        [
          'Industries',
          'Preferred domains such as Fintech or Healthcare.',
          'sector domain industry',
        ],
      ],
      { requiresAuth: true },
    ),
    ...buildEntryGroup(
      'matching.where',
      'Match preferences',
      'Where',
      matchingTo,
      [
        [
          'Places and work modes',
          'Up to ten cities or regions, each with preferred work modes and radius.',
          'locations cities geo radius remote hybrid onsite',
          { focusable: false },
        ],
      ],
      { requiresAuth: true },
    ),
    ...buildEntryGroup(
      'matching.pay',
      'Match preferences',
      'Pay',
      matchingTo,
      [
        [
          'Minimum yearly salary',
          'Skip roles whose disclosed top of range is lower.',
          'compensation salary floor pay',
        ],
        ['Minimum hourly rate', 'Hourly floor for contract roles.', 'hourly rate contract pay'],
        ['Currency', 'Currency used to compare salary floors.', 'usd eur gbp cad currency'],
      ],
      { requiresAuth: true },
    ),
    ...buildEntryGroup(
      'matching.queue',
      'Match preferences',
      'Queue rules',
      matchingTo,
      [
        [
          'Remote preference',
          'Default remote/hybrid/on-site filter for matching.',
          'remote hybrid onsite any',
        ],
        [
          'Match floor',
          'Minimum fit score required to enter your match deck.',
          'threshold fit score percent minimum',
        ],
        [
          'Daily review cap',
          'Maximum new matches added to review each day (0–50).',
          'limit cap daily matches queue',
        ],
        [
          'Trusted sources',
          'Limit recommendations to selected job boards.',
          'greenhouse lever ashby boards sources',
        ],
        [
          'Daily matches',
          'Automatically add new matches to your deck each day.',
          'autopilot daily deck matching',
        ],
      ],
      { requiresAuth: true },
    ),
    ...buildEntryGroup(
      'pipeline.rules',
      'Pipeline & inbox',
      'Pipeline rules',
      `${pipelineTo}#pipeline-rules`,
      [
        [
          'Close inactive applications automatically',
          'Move silent applications to No response after quiet days.',
          'auto close ghosted stale pipeline lifecycle',
        ],
        [
          'Days without meaningful activity',
          'Quiet window (14–365 days) before auto-closing applied roles.',
          'quiet days timeout no response lifecycle',
        ],
      ],
      { requiresAuth: true },
    ),
    ...buildEntryGroup(
      'pipeline.inbox',
      'Pipeline & inbox',
      'Apply inbox',
      `${pipelineTo}#mailbox`,
      [
        [
          'Your apply address',
          'Dedicated recruiting address for applications and employer replies.',
          'mailbox email address recruiting inbox',
        ],
      ],
      { flag: 'inbox', requiresAuth: true },
    ),
    ...buildEntryGroup(
      'pipeline.mail',
      'Pipeline & inbox',
      'Signature & send',
      `${pipelineTo}#inbox-signature`,
      [
        [
          'Email signature',
          'Appended to new messages and replies from Apply inbox.',
          'signature footer sign-off mail',
        ],
        [
          'Undo send',
          'Delay window before an outgoing inbox message is sent.',
          'undo delay cancel send mail outbox',
        ],
      ],
      { flag: 'inbox', requiresAuth: true },
    ),
    ...buildEntryGroup(
      'pipeline.forwarding',
      'Pipeline & inbox',
      'Forwarding',
      `${pipelineTo}#inbox-forwarding`,
      [
        [
          'Forward everything',
          'Copy all employer messages or selected categories to your personal email.',
          'forward email copy interviews offers rejections',
        ],
      ],
      { flag: 'inbox', requiresAuth: true },
    ),
    ...buildExtendedSettingsEntries(),
  ];
}

/** Narrow the settings catalog to the features enabled on this deployment. */
export function visibleJobsSettings(
  catalog: readonly JobsSettingsEntry[],
  flags: JobsSettingsFlags,
): JobsSettingsEntry[] {
  return catalog.filter((entry) => !entry.flag || flags[entry.flag]);
}
