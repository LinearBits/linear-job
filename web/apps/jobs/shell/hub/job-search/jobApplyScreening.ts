import type { JobScreeningQuestion } from '@jobs/shell/jobs/data/jobsApi';

export function isMailNotConfigured(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('mail not configured') ||
    lower.includes('mail: not configured') ||
    (lower.includes('503') && lower.includes('mail')) ||
    (lower.includes('not configured') &&
      (lower.includes('smtp') || lower.includes('resend') || lower.includes('mail')))
  );
}

export function screeningQuestionKey(question: JobScreeningQuestion, index: number): string {
  return (
    question.id?.trim() ||
    question.label?.trim() ||
    question.question?.trim() ||
    question.prompt?.trim() ||
    `question-${index + 1}`
  );
}

export function screeningQuestionText(question: JobScreeningQuestion, index: number): string {
  return (
    question.question?.trim() ||
    question.prompt?.trim() ||
    question.label?.trim() ||
    `Question ${index + 1}`
  );
}

export function isBooleanQuestion(question: JobScreeningQuestion): boolean {
  return question.type === 'boolean' || question.type === 'yes_no';
}

export function isMultiSelectQuestion(question: JobScreeningQuestion): boolean {
  return (
    question.type === 'multiselect' ||
    question.type === 'multi_select' ||
    question.type === 'checkbox' ||
    question.type === 'checkboxes'
  );
}

export type ScreeningAnswerValue = string | boolean | string[];

export function hasScreeningAnswer(value: ScreeningAnswerValue | undefined): boolean {
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'boolean') return true;
  return Boolean(value?.trim());
}
