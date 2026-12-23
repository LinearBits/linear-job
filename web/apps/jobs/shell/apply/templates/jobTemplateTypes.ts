import type { ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import type { AnswerCategory } from '@jobs/shell/hub/auto-apply/autoApplyApi';

export type TemplateFamily =
  | 'cover_letter'
  | 'answer'
  | 'follow_up'
  | 'interview'
  | 'offer'
  | 'networking'
  | 'resume'
  | 'hiring';

export type TemplateKind = 'email' | 'message' | 'document' | 'answer' | 'snippet';

export interface JobTemplate {
  id: string;
  family: TemplateFamily;
  kind: TemplateKind;
  title: string;
  description: string;
  /** When to send or use it, in one short phrase. */
  when?: string;
  subject?: string;
  body: string;
  /** Tracker stages where this template is the natural next message. */
  stages?: readonly ApplicationStatus[];
  /** A hard length limit the destination enforces (LinkedIn notes, form fields). */
  limit?: number;
  /** The library sub-group shown as a small label. */
  group?: string;
  /** Saved into the answer library under this category. */
  answerCategory?: AnswerCategory;
  tone?: string;
}

export interface TemplateFamilyMeta {
  id: TemplateFamily;
  label: string;
  blurb: string;
}
