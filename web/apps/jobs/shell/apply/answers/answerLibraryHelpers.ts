import type { JobsHue } from '@jobs/design/jobsHue';
import type { AnswerCategory } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import type { StarterPickerItem } from '../StarterPicker';
import { answerStarters } from '../starterTemplates';

export const CATEGORIES: { id: AnswerCategory; label: string; hue: JobsHue }[] = [
  { id: 'general', label: 'General', hue: 'indigo' },
  { id: 'work_auth', label: 'Work authorization', hue: 'sky' },
  { id: 'compensation', label: 'Compensation', hue: 'emerald' },
  { id: 'relocation', label: 'Relocation', hue: 'amber' },
  { id: 'motivation', label: 'Motivation / Why us', hue: 'fuchsia' },
  { id: 'eeo', label: 'EEO', hue: 'teal' },
];

export const ANSWER_PAGE_SIZE = 10;

export const CATEGORY_CHIP =
  'inline-flex h-6 items-center max-sm:h-10 max-sm:px-3 gap-1 rounded-md px-2 text-[12px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]';
export const CHIP_ON = 'bg-[var(--jobs-muted-fill)] text-ink';
export const CHIP_OFF = 'text-ink3 hover:bg-[var(--jobs-muted-fill)] hover:text-ink';
export const TEXT_LINK_CLASS =
  'rounded-sm font-medium text-ink2 hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]';

export type AnswerDraft = { category: AnswerCategory; question: string; answer: string };

/** Most favourites kept; the oldest drop off first. */
export const FAVORITE_ANSWERS_MAX = 200;

/** Favourites first, each group in its loaded order. */
export function sortFavoritesFirst<T extends { id: string }>(
  items: readonly T[],
  favorites: ReadonlySet<string>,
): T[] {
  return [
    ...items.filter((item) => favorites.has(item.id)),
    ...items.filter((item) => !favorites.has(item.id)),
  ];
}

export const ANSWER_STARTER_ITEMS: StarterPickerItem[] = answerStarters.map((starter) => ({
  id: starter.id,
  category: starter.sampleGroup ?? starter.category,
  title: starter.question,
  preview: starter.answer,
}));

export function evaluateAnswerStarQuality(text: string): {
  hasContext: boolean;
  hasAction: boolean;
  hasMetric: boolean;
  score: number;
} {
  const trimmed = text.trim();
  const hasContext =
    /\b(when|at|during|while|faced|needed|challenge|goal|team|project|role)\b/i.test(trimmed);
  const hasAction =
    /\b(built|led|designed|migrated|reduced|launched|implemented|automated|created|architected|improved|resolved|owned|drove|delivered)\b/i.test(
      trimmed,
    );
  const hasMetric =
    /(\d+%|\$\d+|\b\d+x\b|\b\d+\s*(ms|seconds|minutes|hours|days|weeks|months|years|users|engineers|services|clients|requests)\b)/i.test(
      trimmed,
    );
  const score = Number(hasContext) + Number(hasAction) + Number(hasMetric);
  return { hasContext, hasAction, hasMetric, score };
}
