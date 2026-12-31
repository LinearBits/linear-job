import { pagePath } from './appRoute';

export function interviewQuestionPath(skillId: string, questionId: string, review = false): string {
  const params = new URLSearchParams({ mode: 'questions', skills: skillId, question: questionId });
  if (review) params.set('review', '1');
  return `${pagePath('tech')}?${params}`;
}
