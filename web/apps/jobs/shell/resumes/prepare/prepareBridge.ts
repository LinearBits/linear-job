import type { Item } from '@/content/types';
import type { AddToIdeaBoardResult } from '@/lib/navigation/ideaBoardInbox';
import { generateClientExperienceQuestions } from '@/lib/resume/experienceQuestions';
import { calculateClientAtsScore } from '@/lib/resume/resumeGrade';
import {
  matchResumeSkillGapsToCatalog,
  pushResumeSkillGapsToBoard,
  saveResumeQuestionsToScratch,
  saveResumeStudioState,
  seedInterviewPrepFromResume,
} from '@/surfaces/career/resume/lib/resumeStore';
import type { ResumeMapping as LearnResumeMapping } from '@/lib/resume/types';

/** What the learner is preparing for; both fields are optional context. */
export interface PrepareTarget {
  role: string;
  jobDescription: string;
}

const PRACTICE_LIMIT = 6;

/** Skill gaps for the target, and the catalog problems that practise them. */
export function planPractice(
  resume: LearnResumeMapping,
  target: PrepareTarget,
  catalogItems: readonly Item[],
) {
  return matchResumeSkillGapsToCatalog(
    resume,
    target.role.trim(),
    target.jobDescription.trim(),
    catalogItems,
    PRACTICE_LIMIT,
  );
}

/** Queues the recommended problems for the learner's board without leaving the page. */
export function pinPracticeToBoard(items: readonly Item[]): AddToIdeaBoardResult {
  return pushResumeSkillGapsToBoard(items, { open: false });
}

/** Writes tailored interview questions (with STAR guidance) to a pinned Scratch note. */
export function saveQuestionsToScratch(resume: LearnResumeMapping, target: PrepareTarget): string {
  const targetRole = target.role.trim();
  return saveResumeQuestionsToScratch({
    resume,
    targetRole,
    targetCompany: '',
    questions: generateClientExperienceQuestions(resume, { targetRole }),
    practiceAnswers: {},
  });
}

/**
 * Makes this résumé the one Learn's interview room works from, then seeds the
 * mock-interview prep draft from it. Questions, answers and grades belonged to
 * whatever résumé was there before, so they are cleared and regenerated.
 */
export function seedMockInterview(
  scope: string,
  resume: LearnResumeMapping,
  target: PrepareTarget,
): void {
  saveResumeStudioState(scope, (prev) => ({
    ...prev,
    resume,
    atsScore: calculateClientAtsScore(resume),
    questions: [],
    practiceAnswers: {},
    evaluations: {},
    targetRole: target.role.trim(),
    targetCompany: '',
    jobDescription: target.jobDescription.trim(),
  }));
  seedInterviewPrepFromResume(scope);
}
