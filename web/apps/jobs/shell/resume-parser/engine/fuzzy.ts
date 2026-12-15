/**
 * The parts of RapidFuzz's `WRatio` that can reach the parser's cutoffs (92+).
 * Partial-match paths are scaled to at most 90, so only same-length-class
 * comparisons (`ratio`, token sort, token set) decide a match.
 */

function lcsLength(left: string, right: string): number {
  const a = [...left];
  const b = [...right];
  if (a.length === 0 || b.length === 0) return 0;
  let previous = new Array<number>(b.length + 1).fill(0);
  for (const ca of a) {
    const current = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j += 1) {
      current[j] =
        ca === b[j - 1]
          ? (previous[j - 1] ?? 0) + 1
          : Math.max(previous[j] ?? 0, current[j - 1] ?? 0);
    }
    previous = current;
  }
  return previous[b.length] ?? 0;
}

/** Normalized Indel similarity, 0–100. */
function ratio(left: string, right: string): number {
  const total = [...left].length + [...right].length;
  if (total === 0) return 100;
  return (200 * lcsLength(left, right)) / total;
}

function tokens(value: string): string[] {
  return value.split(/\s+/).filter(Boolean);
}

function tokenSortRatio(left: string, right: string): number {
  return ratio(tokens(left).sort().join(' '), tokens(right).sort().join(' '));
}

function tokenSetRatio(left: string, right: string): number {
  const a = new Set(tokens(left));
  const b = new Set(tokens(right));
  const intersection = [...a].filter((token) => b.has(token)).sort();
  const onlyA = [...a].filter((token) => !b.has(token)).sort();
  const onlyB = [...b].filter((token) => !a.has(token)).sort();
  if (intersection.length > 0 && (onlyA.length === 0 || onlyB.length === 0)) return 100;
  const shared = intersection.join(' ');
  const combinedA = [shared, onlyA.join(' ')].filter(Boolean).join(' ');
  const combinedB = [shared, onlyB.join(' ')].filter(Boolean).join(' ');
  return Math.max(ratio(shared, combinedA), ratio(shared, combinedB), ratio(combinedA, combinedB));
}

export function weightedRatio(left: string, right: string): number {
  const lengths = [[...left].length, [...right].length];
  const shorter = Math.min(...lengths);
  if (shorter === 0) return 0;
  const lengthRatio = Math.max(...lengths) / shorter;
  const base = ratio(left, right);
  if (lengthRatio >= 1.5) return base;
  return Math.max(base, Math.max(tokenSortRatio(left, right), tokenSetRatio(left, right)) * 0.95);
}

/** `process.extractOne(query, choices, scorer=WRatio, score_cutoff=…)`. */
export function bestMatch(
  query: string,
  choices: Iterable<string>,
  cutoff: number,
): { readonly choice: string; readonly score: number } | null {
  let best: { choice: string; score: number } | null = null;
  for (const choice of choices) {
    const score = weightedRatio(query, choice);
    if (score >= cutoff && (!best || score > best.score)) best = { choice, score };
  }
  return best;
}
