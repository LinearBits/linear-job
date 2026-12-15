import type { JobSummary } from '@jobs/lib/types/jobTypes';

export function jobEligibility(
  job: Pick<JobSummary, 'status' | 'postedAt' | 'firstSeenAt' | 'applicationEligibility'>,
  now = Date.now(),
) {
  if (job.status === 'unverified') {
    return {
      category: 'unverified',
      canApply: false,
      label: 'Unverified',
      reason:
        "We can no longer confirm this posting with its source. Check that it is still open on the employer's site before applying.",
    };
  }
  if (job.status !== 'active') {
    return {
      category: 'closed',
      canApply: false,
      label: 'Closed',
      reason: 'This posting has closed.',
    };
  }
  if (job.applicationEligibility?.canApply === false) {
    const labels = {
      current: 'Unavailable',
      old: 'Old · 30–59 days',
      very_old: 'Very old · 60+ days',
      closed: 'Closed',
      unverified: 'Unverified',
      unknown: 'Age unknown',
    };
    return { ...job.applicationEligibility, label: labels[job.applicationEligibility.category] };
  }
  const posted = job.postedAt ? Date.parse(job.postedAt) : NaN;
  const seen = Date.parse(job.firstSeenAt);
  const dates = [posted, seen].filter(Number.isFinite);
  const date = dates.length ? Math.min(...dates) : NaN;
  const age = (now - date) / 86_400_000;
  if (age >= 60) {
    return {
      category: 'very_old',
      canApply: false,
      label: 'Very old · 60+ days',
      reason: 'Very old posting (60+ days). New applications are disabled.',
    };
  }
  if (age >= 30) {
    return {
      category: 'old',
      canApply: false,
      label: 'Old · 30–59 days',
      reason: 'Old posting (30–59 days). New applications are disabled.',
    };
  }
  if (!Number.isFinite(posted) || posted > now) {
    return {
      category: 'unknown',
      canApply: true,
      label: 'Age unknown',
      reason: 'Posting age is unknown. Check availability with the employer.',
    };
  }
  return { category: 'current', canApply: true, label: 'Current · under 30 days', reason: '' };
}
