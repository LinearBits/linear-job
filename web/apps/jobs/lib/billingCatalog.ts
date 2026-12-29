import type { BillingOffer, PlanAllowance } from '@linearbits/shared/billing/types';

export const jobsPlanAllowances: Readonly<Record<string, Record<string, PlanAllowance>>> = {
  free: {
    saved_searches: { limit: 10, period: 'never' },
    tracked_jobs: { limit: 20, period: 'day' },
    resume_slots: { limit: 4, period: 'never' },
    job_applies: { limit: 5, period: 'month' },
  },
  starter: {
    saved_searches: { limit: 10, period: 'never' },
    tracked_jobs: { limit: 20, period: 'day' },
    resume_slots: { limit: 4, period: 'never' },
    job_applies: { limit: 5, period: 'month' },
  },
  pro: {
    saved_searches: { limit: 50, period: 'never' },
    tracked_jobs: { limit: -1, period: 'day' },
    resume_slots: { limit: 20, period: 'never' },
    job_applies: { limit: 200, period: 'month' },
    hosted_resume_drafts: { limit: 20, period: 'month' },
    semantic_matches: { limit: -1, period: 'month' },
  },
};

export const jobsUsageKeys = [
  'resumes',
  'jobtrace',
  'ai_resume',
  'job_applies',
  'resume_slots',
  'resume_exports',
  'semantic_matches',
  'saved_searches',
  'tracked_jobs',
];
export function isJobOffer(offer: BillingOffer) {
  const text = `${offer.id} ${offer.title ?? ''} ${offer.description ?? ''}`.toLowerCase();
  return offer.grant_key === 'job_applies' || /job|apply|applies|resume|cover.?letter/.test(text);
}

export const jobsServiceIds = ['jobs', 'resumes', 'autoapply'];
const jobsApplyDescription =
  'Free includes five AI Apply browser submissions once per account. Pro includes monthly credits for browser and email applications.';

export const jobsPricing = {
  orderedFeatures: ['auto_apply'],
  paidCards: ['auto_apply'],
  legacyPaidGrants: ['auto_apply'],
  labels: { auto_apply: 'Managed AI Apply' },
  descriptions: { auto_apply: jobsApplyDescription },
  visibleFeatures: ['auto_apply'],
  appliesMeter: 'job_applies',
  resumesMeter: 'resume_slots',
};

export function jobsComparisonHint(
  freeSlots: number | null,
  paidSlots: number | null,
  paidName: string,
  monthlyApplies: number | null,
) {
  const slots =
    freeSlots !== null && paidSlots !== null && freeSlots > 0 && paidSlots > 0
      ? `Free includes ${freeSlots} active résumés and ${paidName} includes ${paidSlots}. `
      : '';
  const monthly =
    monthlyApplies && monthlyApplies > 0
      ? ` ${paidName} includes ${monthlyApplies} monthly credits for browser and email applications.`
      : '';
  return `${slots}Free includes five AI Apply browser submissions once per account, separate from email credits.${monthly}`;
}

export function jobsUpgradeBenefits(applies: number | null, slots: number | null) {
  return [
    'Choose jobs and approve answers. AI Apply pauses for new questions.',
    applies && applies > 0
      ? `${applies} monthly job applies`
      : 'Managed browser and email applications',
    slots && slots > 0 ? `${slots} active résumés` : 'Save reusable role versions',
  ];
}
