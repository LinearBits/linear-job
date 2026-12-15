import type { JobsPage } from '@jobs/shell/jobs/data/jobsApi';
import { compareSeniority, seniorityLabel } from '@jobs/shell/jobs/data/jobLabels';

export type StoredJobFacets = NonNullable<JobsPage['facets']>;
export type StoredJobFacetCounts = NonNullable<StoredJobFacets['counts']>;

const FACET_COUNT_KEYS = [
  'sources',
  'departments',
  'workModes',
  'employmentTypes',
  'contractTypes',
  'seniorities',
  'salaryCurrencies',
  'benefits',
  'industries',
  'companySizes',
  'applicationChannels',
] as const satisfies readonly (keyof StoredJobFacetCounts)[];

export function normalizeFacetCountMap(
  map?: Record<string, number>,
): Record<string, number> | undefined {
  if (!map) return undefined;
  const normalized: Record<string, number> = {};
  for (const [key, value] of Object.entries(map)) {
    const trimmed = key.trim();
    if (trimmed) normalized[trimmed] = value;
  }
  return Object.keys(normalized).length > 0 ? normalized : undefined;
}

/**
 * Counts from the newest first-page answer. A dimension the server left out
 * has no matches now, so the previous search's numbers must not linger.
 */
export function mergeFacetCounts(
  _previous: StoredJobFacetCounts = {},
  incoming: StoredJobFacetCounts = {},
): StoredJobFacetCounts {
  const merged: StoredJobFacetCounts = {};
  for (const key of FACET_COUNT_KEYS) {
    const normalized = normalizeFacetCountMap(incoming[key]);
    if (normalized) merged[key] = normalized;
  }
  return merged;
}

export function resolveFacetCount(
  counts: Record<string, number> | undefined,
  option: string,
): number | undefined {
  if (!counts) return undefined;
  if (counts[option] != null) return counts[option];
  const trimmed = option.trim();
  if (counts[trimmed] != null) return counts[trimmed];
  const match = Object.entries(counts).find(([key]) => key.trim() === trimmed);
  return match?.[1];
}

export function tallyFacetValues(values: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const value of values) {
    const trimmed = value.trim();
    if (!trimmed) continue;
    counts[trimmed] = (counts[trimmed] ?? 0) + 1;
  }
  return counts;
}

/**
 * One option per level: the catalog spells some levels two ways ("senior",
 * "Senior"), which listed "Senior" twice. Keeps the picked spelling, else the
 * one with the most roles, sorted by level.
 */
export function distinctSeniorities(
  values: readonly string[],
  picked: string,
  counts: Record<string, number> | undefined,
): string[] {
  const byLabel = new Map<string, string>();
  for (const value of picked ? [...values, picked] : values) {
    const label = seniorityLabel(value).toLowerCase();
    const kept = byLabel.get(label);
    if (
      kept === undefined ||
      value === picked ||
      (kept !== picked &&
        (resolveFacetCount(counts, value) ?? 0) > (resolveFacetCount(counts, kept) ?? 0))
    ) {
      byLabel.set(label, value);
    }
  }
  return [...byLabel.values()].sort(compareSeniority);
}
