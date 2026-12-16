import type { JobMatch } from '@jobs/shell/jobs/data/jobsApi';

/** The verdict the scorer gives a posting that names nothing it can compare. */
const UNSCORED_VERDICT = 'Needs review';

/**
 * The fit number a ring or chip may show, or null. A posting with nothing to
 * compare ("Needs review", or a 0 with no skills on either side) is not a
 * finding, so it shows no number. A 0 against listed skills the résumé lacks
 * is a real weak fit and stays.
 */
export function displayMatchScore(
  match:
    | (Pick<JobMatch, 'score' | 'verdict'> & Partial<Pick<JobMatch, 'missingSkills'>>)
    | null
    | undefined,
  fallback?: number | null,
): number | null {
  const raw = match ? match.score : fallback;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  if (match?.verdict?.trim() === UNSCORED_VERDICT) return null;
  const score = Math.max(0, Math.round(Math.min(100, raw)));
  if (score > 0) return score;
  return (match?.missingSkills?.length ?? 0) > 0 ? 0 : null;
}

export interface MatchScoreExplanation {
  title: string;
  lines: string[];
}

function joinSample(items: string[], limit = 3): string {
  const sample = items.slice(0, limit);
  const extra = items.length - sample.length;
  return extra > 0 ? `${sample.join(', ')} (+${extra})` : sample.join(', ');
}

/**
 * Short "Why this score" breakdown for hub match UI.
 * Prefers structured scoring fields; falls back to summary / heuristic copy.
 */
export function explainMatchScore(match: JobMatch): MatchScoreExplanation {
  const lines: string[] = [];

  if (match.matchedSkills.length > 0) {
    lines.push(
      `${match.matchedSkills.length} skill${match.matchedSkills.length === 1 ? '' : 's'} matched (${joinSample(match.matchedSkills)})`,
    );
  }
  if ((match.matchedRoleTerms?.length ?? 0) > 0) {
    lines.push(`Title / role overlap: ${joinSample(match.matchedRoleTerms!)}`);
  }
  if (match.roleScore != null) {
    // 0 is either a real mismatch or nothing to compare (no role words on one
    // side); "no overlap" is true of both, where "0% alignment" overstates the first.
    lines.push(
      match.roleScore > 0
        ? `Role alignment ${match.roleScore}%`
        : 'No title overlap with your past roles',
    );
  }
  if (match.skillScore != null && match.skillScore !== match.score) {
    lines.push(`Skill overlap ${match.skillScore}%`);
  }
  if (match.vectorScore != null && match.vectorScore > 0) {
    lines.push(`Semantic similarity ${match.vectorScore}%`);
  }
  if (match.lexiconScore != null && match.lexiconScore > 0 && match.lexiconScore !== match.score) {
    lines.push(`Lexicon overlap ${match.lexiconScore}%`);
  }
  if ((match.rejectionPenalty ?? 0) > 0) {
    lines.push(`Adjusted −${match.rejectionPenalty} pts from past rejection patterns`);
  }
  if (match.missingSkills.length > 0) {
    lines.push(
      `${match.missingSkills.length} gap${match.missingSkills.length === 1 ? '' : 's'}: ${joinSample(match.missingSkills)}`,
    );
  }
  if (match.confidence) {
    lines.push(`Confidence: ${match.confidence}`);
  }

  if (lines.length === 0) {
    if (match.whyItFits?.trim()) {
      lines.push(match.whyItFits.trim());
    } else if (match.summary?.trim()) {
      lines.push(match.summary.trim());
    } else if (match.verdict?.trim()) {
      lines.push(match.verdict.trim());
    } else {
      lines.push(
        `${match.score}% overall — scored from resume skills and posting signals available for this job.`,
      );
    }
  }

  return { title: 'Why this score', lines };
}
