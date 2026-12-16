import { describe, expect, it } from 'vitest';
import { displayMatchScore, explainMatchScore } from './matchExplain';
import type { JobMatch } from '@jobs/shell/jobs/data/jobsApi';

function match(overrides: Partial<JobMatch> = {}): JobMatch {
  return {
    score: 72,
    matchedSkills: [],
    missingSkills: [],
    ...overrides,
  };
}

describe('explainMatchScore', () => {
  it('builds a breakdown from structured fields', () => {
    const why = explainMatchScore(
      match({
        matchedSkills: ['Go', 'Postgres', 'Kafka'],
        matchedRoleTerms: ['backend'],
        missingSkills: ['Kubernetes'],
        roleScore: 80,
        confidence: 'medium',
      }),
    );
    expect(why.title).toBe('Why this score');
    expect(why.lines[0]).toContain('3 skills matched');
    expect(why.lines.some((l) => l.includes('Title / role overlap'))).toBe(true);
    expect(why.lines.some((l) => l.includes('1 gap'))).toBe(true);
  });

  it('words a 0% role alignment as no overlap rather than a score', () => {
    const why = explainMatchScore(match({ matchedSkills: ['Go'], roleScore: 0 }));
    expect(why.lines).toContain('No title overlap with your past roles');
    expect(why.lines.some((l) => l.includes('Role alignment 0%'))).toBe(false);
    expect(explainMatchScore(match({ roleScore: 65 })).lines).toContain('Role alignment 65%');
  });

  it('includes semantic vector similarity and rejection adjustments when present', () => {
    const why = explainMatchScore(
      match({
        score: 76,
        vectorScore: 84,
        lexiconScore: 70,
        rejectionPenalty: 8,
      }),
    );
    expect(why.lines).toContain('Semantic similarity 84%');
    expect(why.lines).toContain('Lexicon overlap 70%');
    expect(why.lines.some((l) => l.includes('−8 pts'))).toBe(true);
  });

  it('falls back to heuristic copy when fields are empty', () => {
    const why = explainMatchScore(match({ score: 40 }));
    expect(why.lines).toHaveLength(1);
    expect(why.lines[0]).toContain('40% overall');
  });
});

describe('displayMatchScore', () => {
  it('shows a real comparison, rounded and capped', () => {
    expect(displayMatchScore(match({ score: 71.6 }))).toBe(72);
    expect(displayMatchScore(match({ score: 140 }))).toBe(100);
    expect(displayMatchScore(null, 64)).toBe(64);
  });

  it('shows no number when nothing was compared', () => {
    expect(
      displayMatchScore(match({ score: 0, verdict: 'Needs review', roleScore: 40 })),
    ).toBeNull();
    expect(displayMatchScore(match({ score: 35, verdict: 'Needs review' }))).toBeNull();
    expect(displayMatchScore(match({ score: 0, verdict: 'Stretch' }))).toBeNull();
    expect(displayMatchScore(null, 0)).toBeNull();
    expect(displayMatchScore(null, Number.NaN)).toBeNull();
    expect(displayMatchScore(undefined, undefined)).toBeNull();
  });

  it('keeps a real 0 against listed skills the résumé lacks', () => {
    const missing = ['Go', 'Kafka', 'Postgres', 'Kubernetes', 'gRPC', 'Terraform'];
    expect(displayMatchScore(match({ score: 0, verdict: 'Stretch', missingSkills: missing }))).toBe(
      0,
    );
  });
});
