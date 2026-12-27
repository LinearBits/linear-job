import type { TemplateDefinition, TemplateVariable } from '@linearbits/shared/templates';
import type { ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import type { AnswerCategory } from '@jobs/shell/hub/auto-apply/autoApplyApi';

export type TemplateFamily =
  | 'cover_letter'
  | 'answer'
  | 'follow_up'
  | 'interview'
  | 'offer'
  | 'networking'
  | 'current_job'
  | 'resume'
  | 'hiring';

export type TemplateKind = 'email' | 'message' | 'document' | 'answer' | 'snippet';

/** What a template writes. A text without a subject line keeps it empty. */
export type WritingPayload = { readonly subject: string; readonly body: string };

interface TemplateFacts {
  readonly family: TemplateFamily;
  readonly kind: TemplateKind;
  readonly title: string;
  readonly description: string;
  /** When to send or use it, in one short phrase. */
  readonly when?: string | undefined;
  /** Tracker stages where this template is the natural next message. */
  readonly stages?: readonly ApplicationStatus[] | undefined;
  /** A hard length limit the destination enforces (LinkedIn notes, form fields). */
  readonly limit?: number | undefined;
  /** The library sub-group shown as a small label. */
  readonly group?: string | undefined;
  /** Saved into the answer library under this category. */
  readonly answerCategory?: AnswerCategory | undefined;
  readonly tone?: string | undefined;
}

/** How a template is written in the data files. */
export interface WrittenTemplate extends TemplateFacts {
  readonly id: string;
  readonly subject?: string | undefined;
  readonly body: string;
  readonly variables?: readonly TemplateVariable[] | undefined;
}

/** A template as the library, the gallery and the writer use it. */
export interface JobTemplate extends TemplateDefinition<WritingPayload>, TemplateFacts {
  readonly title: string;
  readonly description: string;
  readonly when?: string | undefined;
  /** Set on the person's own templates. */
  readonly own?: boolean | undefined;
  /** The built-in template an own one started from. */
  readonly basedOn?: string | undefined;
}

export interface TemplateFamilyMeta {
  readonly id: TemplateFamily;
  readonly label: string;
  readonly blurb: string;
}
