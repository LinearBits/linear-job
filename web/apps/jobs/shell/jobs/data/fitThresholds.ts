/**
 * Résumé fit-score floors. They are the backend's verdict bands
 * (backend/jobs/match_eval.go, verdictForScore), the only authority
 * on what a score means: 80+ "Excellent fit", 65+ "Strong fit", 45+
 * "Promising fit", below that "Stretch".
 *
 * A "strong fit" is any role whose verdict is Strong fit or better, so every
 * count, pill, tone and label that says "strong" reads STRONG_FIT_SCORE — a
 * role a card calls a Strong fit is always among the strong fits Home and the
 * Insights tile count.
 */
export const FIT_FLOORS = { excellent: 80, strong: 65, promising: 45 } as const;

export const STRONG_FIT_SCORE = FIT_FLOORS.strong;

export type FitBand = 'excellent' | 'strong' | 'promising' | 'stretch';

export function fitBand(score: number): FitBand {
  if (score >= FIT_FLOORS.excellent) return 'excellent';
  if (score >= FIT_FLOORS.strong) return 'strong';
  if (score >= FIT_FLOORS.promising) return 'promising';
  return 'stretch';
}

/** Strong fit or better; an unscored or non-numeric score never is. */
export function isStrongFit(score: number | null | undefined): boolean {
  return typeof score === 'number' && Number.isFinite(score) && score >= STRONG_FIT_SCORE;
}
