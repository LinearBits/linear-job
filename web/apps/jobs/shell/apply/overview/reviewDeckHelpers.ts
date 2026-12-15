import type { ReviewCard } from '@jobs/shell/hub/auto-apply/autoApplyApi';

export const UP_NEXT_MAX = 6;

/** Optional reasons offered after a decline; picking one is never required. */
export const DECLINE_REASONS = [
  'Not a fit',
  'Salary',
  'Location',
  'Seniority',
  'Company',
  'Other',
] as const;

export const MATCH_FLOOR_FILTERS = [0, 60, 75, 85] as const;

export type Decision = 'apply' | 'skip' | 'decline';
export type Fly = 'left' | 'right' | 'up';

export const FLY_FOR: Record<Decision, Fly> = { apply: 'right', decline: 'left', skip: 'up' };

export interface DeclinedCard {
  card: ReviewCard;
  reason: string | null;
  saving: boolean;
  error: boolean;
}

/**
 * Keys pressed inside these belong to that widget — the sidebar tree, a tab
 * strip, a menu — even where the widget leaves an arrow unused.
 */
export const KEY_OWNERS = [
  'nav',
  '[role="tablist"]',
  '[role="menu"]',
  '[role="menubar"]',
  '[role="listbox"]',
  '[role="radiogroup"]',
  '[role="tree"]',
  '[role="grid"]',
  '[role="slider"]',
  '.jobs-studio-sidebar',
  '.jobs-studio-drawer',
].join(', ');

/** Focusable controls; one focused outside the deck is not a deck decision. */
export const OUTSIDE_CONTROL = 'button, a[href], [role="button"], [role="link"], [tabindex]';

/** An open popover, modal sheet, or native modal (the nav drawer) owns the keyboard. */
export const KEY_CAPTURING_LAYERS =
  '[data-jobs-popover], [role="dialog"][aria-modal="true"], dialog[open]';

/** The model score as the 0–100 integer every chip and ring shows. */
export function fitPercent(score: number | null | undefined): number {
  const n = Number(score);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 0;
}

/** "Company · Remote|Location", without a dangling separator when a part is blank. */
export function jobPlace(job: ReviewCard['job']): string {
  return [job.companyName, job.remote ? 'Remote' : job.location].filter(Boolean).join(' · ');
}

/** Why AI Apply did not queue an approved role, as a sentence. */
export function reviewSkipText(reason: string, country?: string): string {
  switch (reason) {
    case 'not-authorized-country':
      return `The role is based in ${country || 'a country'} you have not listed as one you can work in.`;
    case 'no-sponsorship':
      return 'The employer does not sponsor visas, and you said you need sponsorship.';
    case 'clearance-required':
      return 'It needs a security clearance you said you do not hold.';
    case 'citizenship-required':
      return 'It is open only to citizens or permanent residents of a country your profile says you are neither.';
    case 'eligibility-unchecked':
      return 'Your work eligibility for it could not be checked just now.';
    default:
      return 'Your work eligibility rules it out.';
  }
}

/** The toast after approving a role for AI Apply: queued, skipped (and why), or only saved. */
export function approvedForAiApplyText(
  title: string,
  result: { queued: boolean; skipReason?: string } | null,
  country?: string,
): { text: string; tone: 'good' | 'info' } {
  if (!result || result.queued)
    return { text: `Approved ${title} — queued for AI Apply.`, tone: 'good' };
  if (result.skipReason) {
    return {
      text: `Saved ${title} to your tracker. AI Apply will skip it: ${reviewSkipText(result.skipReason, country)}`,
      tone: 'info',
    };
  }
  return { text: `Saved ${title} to your tracker. AI Apply could not queue it.`, tone: 'info' };
}
