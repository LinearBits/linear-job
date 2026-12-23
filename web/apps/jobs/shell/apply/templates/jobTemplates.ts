import type { ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import { WRITTEN_TEMPLATES } from './jobTemplateData';
import type {
  JobTemplate,
  TemplateFamily,
  TemplateFamilyMeta,
  TemplateKind,
} from './jobTemplateTypes';
import {
  answerStarterCategories,
  answerStarters,
  coverStarterCategories,
  coverStarters,
} from '../starterTemplates';

/**
 * Every reusable piece of writing in Jobs, as one searchable library: the
 * cover-letter and screening-answer samples plus the emails, interview notes,
 * offer replies, networking messages, résumé snippets, and hiring-team notes.
 *
 * `{{role}}`, `{{company}}`, `{{contact}}`, and `{{myName}}` come from the role
 * and profile being written for; `[[…]]` marks a fact only the writer knows.
 */
export type { JobTemplate, TemplateFamily, TemplateFamilyMeta, TemplateKind };

export const TEMPLATE_FAMILIES: readonly TemplateFamilyMeta[] = [
  { id: 'follow_up', label: 'Follow-ups', blurb: 'Status checks, recruiter replies, withdrawals' },
  { id: 'interview', label: 'Interviews', blurb: 'Confirmations, thank-yous, questions to ask' },
  { id: 'offer', label: 'Offers', blurb: 'Questions, negotiation, accepting and declining' },
  { id: 'networking', label: 'Networking', blurb: 'Referrals, outreach, references' },
  { id: 'cover_letter', label: 'Cover letters', blurb: 'Letters for every situation' },
  { id: 'answer', label: 'Screening answers', blurb: 'Reusable application-form answers' },
  { id: 'resume', label: 'Résumé snippets', blurb: 'Summaries and bullet formulas' },
  { id: 'hiring', label: 'Hiring teams', blurb: 'Job posts and candidate emails' },
];

export const TEMPLATE_KIND_LABELS: Readonly<Record<TemplateKind, string>> = {
  email: 'Email',
  message: 'Message',
  document: 'Document',
  answer: 'Answer',
  snippet: 'Snippet',
};

function coverLetterTemplates(): JobTemplate[] {
  const groupLabel = new Map(coverStarterCategories.map((c) => [c.id, c.label]));
  return coverStarters.map((starter) => ({
    id: `cover/${starter.id}`,
    family: 'cover_letter',
    kind: 'document',
    title: starter.title,
    description: starter.description,
    group: groupLabel.get(starter.category) ?? 'Cover letters',
    tone: starter.tone,
    stages: ['saved', 'applied'],
    body: starter.body.replaceAll('[[your name]]', '{{myName}}'),
  }));
}

function answerTemplates(): JobTemplate[] {
  const groupLabel = new Map<string, string>(answerStarterCategories.map((c) => [c.id, c.label]));
  return answerStarters.map((starter): JobTemplate => {
    const group = groupLabel.get(starter.sampleGroup ?? starter.category);
    return {
      id: `answer/${starter.id}`,
      family: 'answer',
      kind: 'answer',
      title: starter.question,
      description: group ?? 'Screening answer',
      ...(group ? { group } : {}),
      answerCategory: starter.category,
      body: starter.answer,
    };
  });
}

let cached: readonly JobTemplate[] | null = null;

/** The whole library, written templates first, then the cover-letter and answer samples. */
export function allJobTemplates(): readonly JobTemplate[] {
  cached ??= [...WRITTEN_TEMPLATES, ...coverLetterTemplates(), ...answerTemplates()];
  return cached;
}

export interface TemplateContext {
  role?: string;
  company?: string;
  contact?: string;
  contactEmail?: string;
  myName?: string;
}

const TOKEN_FALLBACKS: Readonly<Record<keyof Omit<TemplateContext, 'contactEmail'>, string>> = {
  role: '[[job title]]',
  company: '[[company]]',
  contact: '[[first name]]',
  myName: '[[your name]]',
};

/** Swap `{{tokens}}` for the context; anything unknown becomes a `[[field]]` to finish. */
export function fillTemplateText(text: string, context: TemplateContext): string {
  return text.replace(/\{\{(\w+)\}\}/g, (match, key: string) => {
    if (!(key in TOKEN_FALLBACKS)) return match;
    const value = context[key as keyof typeof TOKEN_FALLBACKS]?.trim();
    return value || TOKEN_FALLBACKS[key as keyof typeof TOKEN_FALLBACKS];
  });
}

const STAGE_FAMILY: Readonly<Record<ApplicationStatus, TemplateFamily>> = {
  tentative: 'networking',
  no_response: 'follow_up',
  saved: 'networking',
  in_progress: 'follow_up',
  applied: 'follow_up',
  interviewing: 'interview',
  offer: 'offer',
  accepted: 'offer',
  rejected: 'follow_up',
  withdrawn: 'follow_up',
};

/** Templates written for a tracker stage, the stage's own family first. */
export function templatesForStage(status: ApplicationStatus): JobTemplate[] {
  const lead = STAGE_FAMILY[status];
  const writingStage =
    status === 'tentative' ? 'saved' : status === 'no_response' ? 'applied' : status;
  const fits = allJobTemplates().filter(
    (template) =>
      template.family !== 'cover_letter' &&
      template.family !== 'answer' &&
      (template.stages?.includes(status) || template.stages?.includes(writingStage)),
  );
  return [
    ...fits.filter((template) => template.family === lead),
    ...fits.filter((template) => template.family !== lead),
  ];
}

export function searchJobTemplates(
  templates: readonly JobTemplate[],
  query: string,
): JobTemplate[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [...templates];
  return templates.filter((template) =>
    [
      template.title,
      template.description,
      template.when,
      template.group,
      template.subject,
      template.body,
    ]
      .filter(Boolean)
      .join(' ')
      .toLocaleLowerCase()
      .includes(needle),
  );
}

export function wordCount(text: string): number {
  const words = text.trim().match(/\S+/g);
  return words ? words.length : 0;
}
