import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { matchBand } from '@jobs/shell/hub/shared/hubUi';
import { FIT_FLOORS, STRONG_FIT_SCORE, fitBand, isStrongFit } from './fitThresholds';

const matchGo = new URL('../../../../../../backend/jobs/match_eval.go', import.meta.url);

/** verdictForScore's `case score >= N: return "Verdict"` pairs, in order. */
function backendVerdictFloors(source: string): Record<string, number> {
  const body = source.match(/func verdictForScore\(score int\) string \{([\s\S]*?)\n\}/)?.[1];
  if (!body) throw new Error('verdictForScore not found');
  return Object.fromEntries(
    [...body.matchAll(/case score >= (\d+):\s*return "([^"]+)"/g)].map((m) => [
      m[2]!,
      Number(m[1]),
    ]),
  );
}

describe('fit thresholds', () => {
  it.skipIf(!existsSync(matchGo))('are the backend verdict bands', () => {
    expect(backendVerdictFloors(readFileSync(matchGo, 'utf8'))).toEqual({
      'Excellent fit': FIT_FLOORS.excellent,
      'Strong fit': FIT_FLOORS.strong,
      'Promising fit': FIT_FLOORS.promising,
    });
  });

  it('counts a role as a strong fit exactly when its card says Strong fit or better', () => {
    for (let score = 0; score <= 100; score += 1) {
      const verdict = matchBand(score).verdict;
      expect(isStrongFit(score), `${score}% (${verdict})`).toBe(
        verdict === 'Strong fit' || verdict === 'Excellent fit',
      );
      expect(fitBand(score)).toBe(
        verdict === 'Excellent fit'
          ? 'excellent'
          : verdict === 'Strong fit'
            ? 'strong'
            : verdict === 'Promising fit'
              ? 'promising'
              : 'stretch',
      );
    }
    expect(STRONG_FIT_SCORE).toBe(65);
  });

  it('never counts an unscored role', () => {
    expect(isStrongFit(null)).toBe(false);
    expect(isStrongFit(undefined)).toBe(false);
    expect(isStrongFit(Number.NaN)).toBe(false);
  });
});
