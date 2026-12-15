import { toLearnResumeMapping } from '@/surfaces/career/resume/lib/learnResumeAdapter';
import { calculateClientAtsScore, quantificationStatus } from '@/lib/resume/resumeGrade';
import type { AtsScoreBreakdown, ResumeInsightStatus } from '@/lib/resume/types';
import type { ResumeMapping } from './data/resumesApi';
import { bulletList } from './resumeEditorHelpers';

/** Traffic-light tone for a score or a check. */
export type ScoreTone = 'good' | 'warn' | 'bad';

/**
 * The résumé's strength (0–100): Learn's one scorer, run on the same
 * translation Learn's interview room and dashboard read, so the editor, the
 * library card, Prepare and Learn all show one number for one résumé.
 */
export function scoreResume(mapping: ResumeMapping): AtsScoreBreakdown {
  return calculateClientAtsScore(toLearnResumeMapping(mapping));
}

export function scoreTone(score: number): ScoreTone {
  if (score >= 70) return 'good';
  if (score >= 50) return 'warn';
  return 'bad';
}

export function checkTone(status: ResumeInsightStatus): ScoreTone {
  if (status === 'complete') return 'good';
  return status === 'partial' ? 'warn' : 'bad';
}

/** How well the visible bullets carry numbers — drives the per-bullet metric nudge. */
export function bulletQuantification(mapping: ResumeMapping): ScoreTone {
  const hidden = new Set(mapping.presentation?.hiddenSections ?? []);
  const entries = [
    ...(hidden.has('experience') ? [] : (mapping.experience ?? [])),
    ...(hidden.has('projects') ? [] : (mapping.projects ?? [])),
  ];
  return quantificationStatus(
    entries.flatMap((entry) => bulletList(entry.bullets).map((b) => b.text)),
  );
}

/** Where in the editor each check is fixed, for "jump to" affordances. */
export const CHECK_FIELD_PATHS: Readonly<Record<string, readonly (string | number)[]>> = {
  contact: ['contact', 'name'],
  positioning: ['summary'],
  experience: ['experience', 0, 'role'],
  skills: ['skills', 0, 'name'],
  education: ['education', 0, 'degree'],
  writing: ['experience', 0, 'bullets', 0, 'text'],
};
