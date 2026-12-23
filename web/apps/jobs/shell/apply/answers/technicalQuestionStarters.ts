import type { AnswerStarter } from './answerStarterTypes';
import { technicalQuestionStartersPart1 } from './technicalQuestionStartersPart1';
import { technicalQuestionStartersPart2 } from './technicalQuestionStartersPart2';
import { technicalQuestionStartersPart3 } from './technicalQuestionStartersPart3';

export const technicalQuestionStarters: AnswerStarter[] = [
  ...technicalQuestionStartersPart1,
  ...technicalQuestionStartersPart2,
  ...technicalQuestionStartersPart3,
];
