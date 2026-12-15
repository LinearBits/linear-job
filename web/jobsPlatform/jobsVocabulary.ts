import {
  ROLE_CATEGORIES,
  isRoleCategory,
  roleLabel,
  type RoleCategory,
} from '@/lib/jobsPlatform/roleVocabulary';

export { ROLE_CATEGORIES, isRoleCategory, roleLabel, type RoleCategory };

export const MODERATION_REASONS = [
  'not_it_role',
  'operator_hidden',
  'operator_kept',
  'all',
] as const;

export type ModerationReasonFilter = (typeof MODERATION_REASONS)[number];

export function parseModerationReason(value: string | null): ModerationReasonFilter {
  return (MODERATION_REASONS as readonly string[]).includes(value ?? '')
    ? (value as ModerationReasonFilter)
    : 'not_it_role';
}

export const MODERATION_REASON_INFO: Readonly<
  Record<ModerationReasonFilter, { label: string; summary: string; points: readonly string[] }>
> = {
  not_it_role: {
    label: 'Not a tech role',
    summary:
      'Hidden automatically: the role classifier read the title and department as outside technology, so the board, search, salaries and company pages never show it.',
    points: [
      'Restore a posting the classifier got wrong and file it under the right role category.',
      'Hide it for good when it really is not a tech role, so a later sweep never reconsiders it.',
    ],
  },
  operator_hidden: {
    label: 'Hidden by an operator',
    summary:
      'Hidden by hand. The IT-only sweep and ATS ingest never bring these back on their own.',
    points: ['Restore one under a role category to put it back on the board.'],
  },
  operator_kept: {
    label: 'Kept by an operator',
    summary:
      'Restored by hand. Visible under the category the operator chose; the sweep and ingest leave the decision alone.',
    points: [
      'Hide one to take it off the board again.',
      'Restore it again to change its category.',
    ],
  },
  all: {
    label: 'All decisions',
    summary: 'Every hidden posting plus every operator-kept one, newest sighting first.',
    points: ['Use it to search one company or title across every moderation state.'],
  },
};

/** Label for a row's own `moderationReason` (never `all`). */
export function moderationReasonLabel(reason: string): string {
  return reason === 'not_it_role' || reason === 'operator_hidden' || reason === 'operator_kept'
    ? MODERATION_REASON_INFO[reason].label
    : reason || 'Visible';
}

export const OUTBOX_KINDS = ['notification', 'forward', 'email_apply'] as const;

export type OutboxKind = (typeof OUTBOX_KINDS)[number];

export function parseOutboxKind(value: string | null): OutboxKind {
  return (OUTBOX_KINDS as readonly string[]).includes(value ?? '')
    ? (value as OutboxKind)
    : 'notification';
}

export const OUTBOX_KIND_INFO: Readonly<
  Record<OutboxKind, { label: string; summary: string; points: readonly string[] }>
> = {
  notification: {
    label: 'Notifications',
    summary:
      'Jobs notification emails (replies, interviews, stage changes, job matches) the mailer gave up on after 12 attempts.',
    points: [
      'Read the last error, fix the cause (a bounced address, a provider outage), then Retry.',
      'Retry gives the email a fresh attempt budget and sends it on the next worker pass.',
    ],
  },
  forward: {
    label: 'Personal forwards',
    summary:
      'Recruiter mail forwarded to a member’s personal address that is still undelivered after 6 attempts, when the retry delay has reached its multi-hour ceiling.',
    points: ['Retry resets the attempt count and sends it now.'],
  },
  email_apply: {
    label: 'Email applications',
    summary:
      'Applications sent by email whose delivery is unknown: the automatic window expired or the provider answered ambiguously, so the email may already have gone out.',
    points: [
      'Never retried automatically: a second send would apply twice.',
      'Check the provider log, then resolve it as Sent or Not sent with a note. Not sent refunds the member’s Jobs credit.',
    ],
  },
};

export const ATS_PROVIDERS = [
  'greenhouse',
  'lever',
  'ashby',
  'workable',
  'recruitee',
  'smartrecruiters',
  'workday',
  'rippling',
  'gem',
  'breezy',
  'personio',
  'bamboohr',
  'eightfold',
  'oraclehcm',
  'amazon',
  'atlassian',
  'successfactors',
  'pinpoint',
  'teamtailor',
  'dover',
  'jazzhr',
  'jobvite',
  'comeet',
  'icims',
  'phenom',
  'taleo',
  'career_jsonld',
  'oorwin',
  'bullhorn',
] as const;

export type AtsProvider = (typeof ATS_PROVIDERS)[number];

export const ATS_PROVIDER_INFO: Readonly<Record<AtsProvider, { label: string; hint: string }>> = {
  greenhouse: { label: 'Greenhouse', hint: 'Board token from boards.greenhouse.io/{token}' },
  lever: { label: 'Lever', hint: 'Company slug from jobs.lever.co/{slug}' },
  ashby: { label: 'Ashby', hint: 'Board name from jobs.ashbyhq.com/{name}' },
  workable: { label: 'Workable', hint: 'Account from apply.workable.com/{account}' },
  recruitee: { label: 'Recruitee', hint: 'Subdomain from {subdomain}.recruitee.com' },
  smartrecruiters: {
    label: 'SmartRecruiters',
    hint: 'Company id from jobs.smartrecruiters.com/{company}',
  },
  workday: {
    label: 'Workday',
    hint: 'tenant.wdN/site from {tenant}.{wdN}.myworkdayjobs.com/{site}, e.g. nvidia.wd5/NVIDIAExternalCareerSite',
  },
  rippling: { label: 'Rippling', hint: 'Board slug from ats.rippling.com/{slug}' },
  gem: { label: 'Gem', hint: 'Board name from jobs.gem.com/{name}' },
  breezy: { label: 'Breezy HR', hint: 'Subdomain from {subdomain}.breezy.hr' },
  personio: { label: 'Personio', hint: 'Subdomain from {subdomain}.jobs.personio.de' },
  bamboohr: { label: 'BambooHR', hint: 'Subdomain from {subdomain}.bamboohr.com/careers' },
  eightfold: {
    label: 'Eightfold',
    hint: 'host/domain of the career search, e.g. qualcomm.eightfold.ai/qualcomm.com',
  },
  oraclehcm: {
    label: 'Oracle Cloud HCM',
    hint: 'pod.fa.region/site from {pod}.fa.{region}.oraclecloud.com/…/sites/{site}, e.g. eeho.fa.us2/CX_45001',
  },
  amazon: { label: 'Amazon Jobs', hint: 'Always amazon (amazon.jobs technical roles)' },
  atlassian: {
    label: 'Atlassian Careers',
    hint: 'Always atlassian (atlassian.com/company/careers)',
  },
  successfactors: {
    label: 'SAP SuccessFactors',
    hint: 'Career site host whose /search/ lists the jobs, e.g. jobs.teradyne.com',
  },
  pinpoint: {
    label: 'Pinpoint',
    hint: 'Subdomain from {subdomain}.pinpointhq.com',
  },
  teamtailor: {
    label: 'Teamtailor',
    hint: 'Subdomain from {subdomain}.teamtailor.com',
  },
  dover: {
    label: 'Dover',
    hint: 'Board slug from app.dover.com/jobs/{slug}',
  },
  jazzhr: {
    label: 'JazzHR',
    hint: 'Subdomain from {subdomain}.applytojob.com',
  },
  jobvite: {
    label: 'Jobvite',
    hint: 'Company code from jobs.jobvite.com/{company}',
  },
  comeet: {
    label: 'Comeet',
    hint: 'uid/slug from comeet.com/jobs/{uid}/{slug}',
  },
  icims: {
    label: 'iCIMS',
    hint: 'Careers host like careers-acme.icims.com (robots.txt enforced)',
  },
  phenom: {
    label: 'Phenom People',
    hint: 'Public Phenom career site URL, e.g. https://careers.acme.com',
  },
  taleo: {
    label: 'Oracle Taleo',
    hint: 'host/section like acme.taleo.net/ex (RSS/JSON-LD)',
  },
  oorwin: { label: 'Oorwin', hint: 'Tenant from your public Oorwin careers URL, e.g. eappstech' },
  bullhorn: {
    label: 'Bullhorn public careers',
    hint: 'Public portal URL ending in /bullhorn-oscp/',
  },
  career_jsonld: {
    label: 'Company Website (JSON-LD / RSS / Sitemap)',
    hint: 'Direct public company careers page or RSS URL, e.g. https://careers.acme.com',
  },
};

/** The job feeds' names (`aggregatorRegistry` keys in backend/jobs/ingest/aggregators_feeds.go). */
const FEED_LABELS: Readonly<Record<string, string>> = {
  usajobs: 'USAJOBS',
  arbeitnow: 'Arbeitnow',
  jobicy: 'Jobicy',
  remoteok: 'RemoteOK',
  himalayas: 'Himalayas',
  weworkremotely: 'We Work Remotely',
  remotely: 'Remotely',
  remotive: 'Remotive',
  workingnomads: 'Working Nomads',
  hn_whoishiring: 'HN: Who is hiring?',
  hn_jobs: 'HN jobs (YC)',
  simplify_newgrad: 'Simplify new grad',
  simplify_internships: 'Simplify internships',
  landingjobs: 'Landing.jobs',
  jobspresso: 'Jobspresso',
  adzuna: 'Adzuna',
  jooble: 'Jooble',
  reed: 'Reed',
  findwork: 'Findwork',
  serpapi: 'Google Jobs (SerpAPI)',
  jsearch: 'JSearch Multi-Board',
  extension: 'Extension captures',
  manual: 'Employer postings',
};

export function isAtsProvider(value: unknown): value is AtsProvider {
  return typeof value === 'string' && (ATS_PROVIDERS as readonly string[]).includes(value);
}

/** A provider or aggregator source code as an operator reads it. */
export function sourceLabel(source: string): string {
  if (isAtsProvider(source)) return ATS_PROVIDER_INFO[source].label;
  const feed = FEED_LABELS[source];
  if (feed) return feed;
  return source
    .split(/[_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}
