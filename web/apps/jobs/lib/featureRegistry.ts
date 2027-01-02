import type { JobsModuleFlag } from './jobsModules';

const FEATURE_SLUG_RE = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/;

export type JobsFeatureSlot =
  | 'home'
  | 'apply'
  | 'pipeline'
  | 'discover'
  | 'resumes'
  | 'writing'
  | 'inbox'
  | 'interviews'
  | 'network'
  | 'offers'
  | 'work-search'
  | 'employer'
  | 'settings';

export type JobsToolGroup =
  | 'apply'
  | 'pipeline'
  | 'discover'
  | 'writing'
  | 'career'
  | 'platform';

export interface JobsFeatureSpec {
  readonly id: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly summary: string;
  readonly group: JobsToolGroup;
  readonly slots: readonly JobsFeatureSlot[];
  readonly keywords: string;
  readonly flag?: JobsModuleFlag;
  readonly requiresAuth?: boolean;
  readonly badge?: string;
}

/**
 * Canonical Open/Closed frontend feature registry for Linear Jobs.
 * New tools register declaratively with strict slug validation, duplicate
 * rejection, and deterministic ordering — zero core page rewrites.
 */
export class JobsFeatureRegistry {
  readonly #entries = new Map<string, JobsFeatureSpec>();

  register(spec: JobsFeatureSpec): void {
    if (!FEATURE_SLUG_RE.test(spec.id)) {
      throw new Error(`jobs feature registry: invalid feature id "${spec.id}"`);
    }
    if (this.#entries.has(spec.id)) {
      throw new Error(`jobs feature registry: duplicate feature id "${spec.id}"`);
    }
    this.#entries.set(spec.id, spec);
  }

  get(id: string): JobsFeatureSpec | undefined {
    return this.#entries.get(id);
  }

  listAll(): JobsFeatureSpec[] {
    return [...this.#entries.values()].sort((a, b) => a.id.localeCompare(b.id));
  }

  listForSlot(slot: JobsFeatureSlot): JobsFeatureSpec[] {
    return this.listAll().filter((entry) => entry.slots.includes(slot));
  }

  search(query: string): JobsFeatureSpec[] {
    const words = query
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    if (words.length === 0) return this.listAll();
    return this.listAll().filter((entry) => {
      const hay = `${entry.label} ${entry.shortLabel} ${entry.summary} ${entry.keywords} ${entry.group}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }
}

export const BUILTIN_JOBS_FEATURES: readonly JobsFeatureSpec[] = [
  {
    id: 'smart-apply',
    label: 'Smart Apply & Express Apply',
    shortLabel: 'Smart Apply',
    summary: 'Auto-route the optimal apply channel, attach best résumé, and submit in one step.',
    group: 'apply',
    slots: ['home', 'apply', 'pipeline', 'discover'],
    keywords: 'apply express submit channel preflight route quick apply',
    requiresAuth: true,
    badge: 'Core',
  },
  {
    id: 'question-predictor',
    label: 'ATS Screening Question Predictor',
    shortLabel: 'Predict Qs',
    summary: 'Pre-compile ATS questions and spot answer gaps before spending a credit.',
    group: 'apply',
    slots: ['apply', 'writing'],
    keywords: 'screening questions predict workday greenhouse lever ashby gaps answers',
    flag: 'jobs_ai_apply',
    requiresAuth: true,
  },
  {
    id: 'queue-optimizer',
    label: 'AI Apply Queue Optimizer & ATS Adapters',
    shortLabel: 'Queue & ATS',
    summary: 'Rank queued runs by freshness, fit, warm contacts, and inspect 24 ATS adapters.',
    group: 'apply',
    slots: ['apply'],
    keywords: 'queue optimize prioritize ats adapters compatibility health telemetry',
    flag: 'jobs_ai_apply',
    requiresAuth: true,
  },
  {
    id: 'pipeline-health',
    label: 'Application Health & Ghost-Risk Radar',
    shortLabel: 'Health Radar',
    summary: 'Score active application momentum, ghosting risk, and revive/close actions.',
    group: 'pipeline',
    slots: ['home', 'pipeline'],
    keywords: 'health ghost risk stale momentum revive follow up nudge',
    requiresAuth: true,
  },
  {
    id: 'pipeline-bulk',
    label: 'Bulk Pipeline Triage',
    shortLabel: 'Bulk Triage',
    summary: 'Batch move stages, tag, prioritize, snooze, archive, or schedule follow-ups.',
    group: 'pipeline',
    slots: ['pipeline'],
    keywords: 'bulk batch triage tag move priority snooze archive applications',
    requiresAuth: true,
  },
  {
    id: 'pipeline-forecast',
    label: 'Funnel Forecast & Offer-ETA',
    shortLabel: 'Offer ETA',
    summary: 'Forecast 30-day interviews, projected offers, and estimated weeks to next offer.',
    group: 'pipeline',
    slots: ['home', 'pipeline'],
    keywords: 'forecast eta weeks to offer projection conversion pace analytics',
    requiresAuth: true,
  },
  {
    id: 'follow-up-sequence',
    label: '3-Touch Follow-Up Sequence Planner',
    shortLabel: 'Sequences',
    summary: 'Generate stage-aware 3-step follow-up scripts with optimal timing per role.',
    group: 'pipeline',
    slots: ['pipeline', 'inbox'],
    keywords: 'follow up cadence sequence 3-touch script reminder thank you',
    requiresAuth: true,
  },
  {
    id: 'jd-analyzer',
    label: 'Deep Job Description Analyzer',
    shortLabel: 'Analyze JD',
    summary: 'Zero-token skill extraction, salary transparency, visa/scam flags, and résumé fit.',
    group: 'discover',
    slots: ['home', 'discover', 'apply'],
    keywords: 'jd analyze description skills salary transparency visa sponsorship scam flags',
  },
  {
    id: 'company-radar',
    label: 'Watchlist Hiring Surge Radar',
    shortLabel: 'Surge Radar',
    summary: 'Spot hiring surges, remote ratios, warm CRM overlap, and cooldown alerts.',
    group: 'discover',
    slots: ['discover', 'home'],
    keywords: 'companies radar surge hiring remote watchlist warm overlap',
    requiresAuth: true,
  },
  {
    id: 'resume-fit-matrix',
    label: 'Multi-Résumé Fit Matrix & Impact Audit',
    shortLabel: 'Résumé Audit',
    summary: 'Compare every résumé head-to-head on a role and audit bullet quantification.',
    group: 'discover',
    slots: ['resumes', 'apply', 'pipeline'],
    keywords: 'resume compare fit matrix audit bullets xyz metrics action verbs ats',
    flag: 'jobs_resumes',
    requiresAuth: true,
  },
  {
    id: 'cover-letter-studio',
    label: 'Cover Letter 3-Angle A/B Studio',
    shortLabel: 'Letter A/B',
    summary: 'Draft Executive, Technical, and Mission cover letter variants side by side.',
    group: 'writing',
    slots: ['writing', 'apply'],
    keywords: 'cover letter variants ab executive technical mission tone draft',
    flag: 'jobs_writing_kit',
    requiresAuth: true,
  },
  {
    id: 'answer-readiness',
    label: 'Answer Library Readiness Matrix',
    shortLabel: 'Vault Matrix',
    summary: 'Audit coverage across all 8 ATS screening domains and fix missing answers.',
    group: 'writing',
    slots: ['writing', 'apply'],
    keywords: 'answers vault readiness matrix coverage gaps screening domains',
    flag: 'jobs_writing_kit',
    requiresAuth: true,
  },
  {
    id: 'inbox-sla',
    label: 'Apply Inbox Recruiter SLA Insights',
    shortLabel: 'Inbox SLA',
    summary: 'Highlight urgent interview/offer replies, reply debt, and stale recruiter threads.',
    group: 'writing',
    slots: ['inbox', 'pipeline'],
    keywords: 'inbox mail sla recruiter response time urgent waiting reply',
    flag: 'jobs_inbox',
    requiresAuth: true,
  },
  {
    id: 'interview-dossier',
    label: 'Interview Day Dossier & Mock Mastery',
    shortLabel: 'Dossier & Mocks',
    summary: 'Assemble printable interview dossiers and track mock interview score trends.',
    group: 'career',
    slots: ['interviews', 'pipeline'],
    keywords: 'interview dossier prep packet questions mock analytics score trend',
    flag: 'jobs_interviews',
    requiresAuth: true,
  },
  {
    id: 'network-warm-paths',
    label: 'Referral Warm-Path Matcher',
    shortLabel: 'Warm Paths',
    summary: 'Cross-match active applications against Network CRM contacts with tailored asks.',
    group: 'career',
    slots: ['network', 'pipeline', 'home'],
    keywords: 'network referral warm path intro contact match warmth score',
    requiresAuth: true,
  },
  {
    id: 'offer-modeler',
    label: '4-Year Equity, Tax & COL Offer Modeler',
    shortLabel: '4-Yr Modeler',
    summary: 'Model vesting schedules, equity bear/bull scenarios, effective tax, and city COL.',
    group: 'career',
    slots: ['offers', 'discover'],
    keywords: 'offer equity vesting tax col cost of living 4 year total comp scenarios',
    flag: 'jobs_market',
  },
  {
    id: 'work-search-audit',
    label: 'Weekly Work-Search Compliance Auditor',
    shortLabel: 'UI Audit',
    summary: 'Audit past claim weeks against US state minimums and spot missing agency fields.',
    group: 'career',
    slots: ['work-search', 'pipeline'],
    keywords: 'work search unemployment compliance state audit weekly log',
    requiresAuth: true,
  },
  {
    id: 'employer-insights',
    label: 'Employer Hiring Funnel & Scorecard Calibration',
    shortLabel: 'Hiring Insights',
    summary: 'Surface stage conversion, SLA bottlenecks, and interviewer scorecard splits.',
    group: 'career',
    slots: ['employer'],
    keywords: 'employer hiring funnel scorecard calibration sla bottlenecks candidates',
    flag: 'jobs_hiring',
    requiresAuth: true,
  },
  {
    id: 'capabilities',
    label: 'Elastic Capabilities & Service Readiness',
    shortLabel: 'Capabilities',
    summary: 'Inspect every live registered Linear Jobs module, flag, and runtime readiness.',
    group: 'platform',
    slots: ['settings', 'home'],
    keywords: 'capabilities modules elastic health readiness flags ats diagnostics',
  },
];

export const jobsFeatureRegistry = new JobsFeatureRegistry();
for (const feature of BUILTIN_JOBS_FEATURES) {
  jobsFeatureRegistry.register(feature);
}

export type BuiltInJobsToolId = (typeof BUILTIN_JOBS_FEATURES)[number]['id'];
