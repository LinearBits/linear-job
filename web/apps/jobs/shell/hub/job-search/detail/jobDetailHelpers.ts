import { cn } from '@/lib/utils/cn';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import type { KitReadiness } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import type { FetchJobReason, JobMatch } from '@jobs/shell/jobs/data/jobsApi';

/** A neutral header chip: the shared tag, one step larger. */
export const HEAD_CHIP = 'jobs-tag h-6 max-w-full gap-1.5 px-2 text-[length:var(--fs-xs)]';
export const OUTLINE_BTN =
  'flex h-9 items-center gap-1.5 rounded-lg border border-edge bg-panel px-3 text-[length:var(--fs-xs)] font-medium text-ink2 transition-colors hover:border-edge2 hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] disabled:opacity-60';
export const PRIMARY_BTN =
  'jobs-primary-btn flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-[length:var(--fs-xs)] font-semibold';
const ICON_BTN =
  'grid size-9 shrink-0 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]';
/** A sentence-case label over a group inside a card. */
export const GROUP_LABEL = 'mb-1.5 text-[length:var(--fs-xs)] font-medium text-ink3';
/** A divided section inside a card (instead of a nested box). */
export const CARD_SECTION = 'mt-3 border-t border-[var(--jobs-hairline)] pt-3';
export const STEP_BTN = cn(ICON_BTN, 'size-8 disabled:pointer-events-none disabled:opacity-35');
export const HEAD_ICON_BTN = cn(ICON_BTN, 'size-8');
/** A compact header action: one step smaller than the body's buttons. */
export const HEAD_BTN =
  'flex h-8 items-center gap-1.5 rounded-lg border border-edge bg-panel px-2.5 text-[length:var(--fs-xs)] font-medium text-ink2 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] disabled:opacity-60';

export type JobDrawerNotice = {
  kind: 'ok' | 'err' | 'mail-setup' | 'todo';
  text: string;
  actionLabel?: string;
  actionTo?: string;
  actionButtonLabel?: string;
  onAction?: () => void;
};

/** What a finished kit build tells the member: ready, or what is still missing. */
export function kitBuildNotice(readiness: KitReadiness): JobDrawerNotice {
  const missing = readiness.items
    .filter((item) => item.status !== 'ready')
    .map((item) => item.label);
  return missing.length === 0
    ? { kind: 'ok', text: 'Application kit is complete and ready for your review.' }
    : {
        kind: 'todo',
        text: `Still missing: ${missing.join(', ')}. Add them in your Writing Kit, then rebuild the kit.`,
        actionLabel: 'Open Writing Kit',
        actionTo: JOBS_PATHS.applyProfile,
      };
}

export interface PostingFrictionSignal {
  id: string;
  label: string;
  tone: 'warn' | 'good' | 'neutral';
  detail: string;
}

/** Extracts notable application/role signals (take-home, on-call, visa, equity) from posting text. */
export function scanPostingFriction(
  description: string | undefined,
  title: string | undefined,
): PostingFrictionSignal[] {
  const text = `${title ?? ''} ${description ?? ''}`;
  if (!text.trim()) return [];
  const signals: PostingFrictionSignal[] = [];
  if (/\b(take[- ]home (assignment|project|challenge|test)|coding challenge)\b/i.test(text)) {
    signals.push({
      id: 'take-home',
      label: 'Take-home project',
      tone: 'warn',
      detail: 'Mentions a take-home assignment or coding challenge.',
    });
  }
  if (/\b(24\/7|24x7|on[- ]call rotation|pagerduty|weekend on[- ]call)\b/i.test(text)) {
    signals.push({
      id: 'on-call',
      label: 'On-call rotation',
      tone: 'warn',
      detail: 'Includes on-call or 24/7 operational pager rotation.',
    });
  }
  if (
    /\b(security clearance|ts\/sci|secret clearance|us citizen(ship)? only|polygraph)\b/i.test(text)
  ) {
    signals.push({
      id: 'clearance',
      label: 'Clearance / citizenship gate',
      tone: 'warn',
      detail: 'Requires government security clearance or citizenship.',
    });
  }
  if (/\b(no visa sponsorship|cannot sponsor|without sponsorship)\b/i.test(text)) {
    signals.push({
      id: 'no-sponsor',
      label: 'No visa sponsorship',
      tone: 'warn',
      detail: 'States that visa sponsorship is not offered.',
    });
  } else if (/\b(visa sponsorship|h-?1b transfer|will sponsor)\b/i.test(text)) {
    signals.push({
      id: 'visa-sponsor',
      label: 'Visa sponsorship mentioned',
      tone: 'good',
      detail: 'Explicitly mentions visa sponsorship or transfer support.',
    });
  }
  if (/\b(equity|rsu|stock options|annual bonus|sign[- ]on bonus|401\(?k\)? match)\b/i.test(text)) {
    signals.push({
      id: 'comp-upside',
      label: 'Equity / bonus upside',
      tone: 'good',
      detail: 'Mentions equity, RSUs, bonus, or retirement match.',
    });
  }
  return signals;
}

export const ARROW_OWNERS =
  '[role="tablist"], [role="listbox"], [role="menu"], [role="radiogroup"], [role="slider"], [role="grid"]';

export type DialogKeyAction = 'prev' | 'next' | 'hide' | 'save' | 'shortcuts';

export const DIALOG_KEYS: Partial<Record<string, DialogKeyAction>> = {
  ArrowLeft: 'prev',
  k: 'prev',
  ArrowRight: 'next',
  j: 'next',
  h: 'hide',
  s: 'save',
  '?': 'shortcuts',
};

/** True when `dialog` is the last open modal, so a dialog stacked on it keeps its own keys. */
export function isTopModal(dialog: HTMLElement | null): boolean {
  if (!dialog) return false;
  const modals = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
  return modals[modals.length - 1] === dialog;
}

/**
 * An evaluation with nothing in it: no score, no skills either way, no role
 * alignment, no advice. Anything else is a real (if weak) verdict and keeps
 * the full breakdown.
 */
export function evaluationIsEmpty(match: JobMatch): boolean {
  return (
    match.score <= 0 &&
    (match.matchedSkills?.length ?? 0) === 0 &&
    (match.missingSkills?.length ?? 0) === 0 &&
    !match.roleScore &&
    (match.matchedRoleTerms?.length ?? 0) === 0 &&
    (match.resumeOnlySkills?.length ?? 0) === 0 &&
    (match.recommendations?.length ?? 0) === 0 &&
    !match.summary?.trim()
  );
}

/** Maps a fetch failure reason to user-facing copy inside the detail dialog. */
export function loadErrorMessage(reason: FetchJobReason): string {
  switch (reason) {
    case 'network':
      return 'Couldn’t reach Linear Jobs. Check your connection, then try again.';
    case 'not_found':
      return 'This posting is no longer in Jobs.';
    default:
      return 'Something went wrong loading the full posting.';
  }
}
