import type { AnswerCategory } from '@jobs/shell/hub/auto-apply/autoApplyApi';

export type GeneralAnswerStarterGroup = 'work_examples' | 'qualifications' | 'practical_details';

export type AnswerStarter = {
  id: string;
  question: string;
  answer: string;
  choices?: readonly string[];
} & (
  | { category: 'general'; sampleGroup: GeneralAnswerStarterGroup }
  | { category: Exclude<AnswerCategory, 'general'>; sampleGroup?: never }
);
