import { templateReferences, type TemplateVariable } from '@linearbits/shared/templates';
import type { ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import { WRITTEN_TEMPLATES } from './jobTemplateData';
import type {
  JobTemplate,
  TemplateFamily,
  TemplateFamilyMeta,
  TemplateKind,
  WritingPayload,
  WrittenTemplate,
} from './jobTemplateTypes';
import { sampleVariables } from './sampleVariables';
import { STANDARD_VARIABLES } from './templateVariables';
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
 * The text uses the shared template language. A fact only the writer knows has
 * no default, so its gap blocks sending and saving until it is filled.
 */
export type { JobTemplate, TemplateFamily, TemplateFamilyMeta, TemplateKind, WritingPayload };

export const TEMPLATE_FAMILIES: readonly TemplateFamilyMeta[] = [
  { id: 'follow_up', label: 'Follow-ups', blurb: 'Check in, reply to recruiters, close things' },
  { id: 'interview', label: 'Interviews', blurb: 'Confirm, thank, ask, hand in your work' },
  { id: 'offer', label: 'Offers', blurb: 'Ask, compare, negotiate, accept or decline' },
  { id: 'networking', label: 'Networking', blurb: 'Referrals, first messages, references' },
  { id: 'current_job', label: 'Your current job', blurb: 'Notice, moving teams, pay reviews' },
  { id: 'cover_letter', label: 'Cover letters', blurb: 'Letters for every situation' },
  { id: 'answer', label: 'Screening answers', blurb: 'Answers for application forms' },
  { id: 'resume', label: 'Résumé snippets', blurb: 'Summaries and bullet points' },
  { id: 'hiring', label: 'Hiring teams', blurb: 'Job posts and candidate emails' },
];

export const TEMPLATE_KIND_LABELS: Readonly<Record<TemplateKind, string>> = {
  email: 'Email',
  message: 'Message',
  document: 'Document',
  answer: 'Answer',
  snippet: 'Snippet',
};

const FAMILY_LABELS = new Map(TEMPLATE_FAMILIES.map((family) => [family.id, family.label]));

export function familyLabel(family: TemplateFamily): string {
  return FAMILY_LABELS.get(family) ?? '';
}

/** The names first, then what the template describes; both only when the text uses them. */
function describedVariables(
  payload: WritingPayload,
  own: readonly TemplateVariable[],
): readonly TemplateVariable[] {
  const used = new Set(templateReferences(payload).map((reference) => reference.key));
  const described = new Set(own.map((variable) => variable.key));
  return [
    ...STANDARD_VARIABLES.filter(
      (variable) => variable.group && used.has(variable.key) && !described.has(variable.key),
    ),
    ...own,
    ...STANDARD_VARIABLES.filter(
      (variable) => !variable.group && used.has(variable.key) && !described.has(variable.key),
    ),
  ];
}

function toJobTemplate({ subject = '', body, variables, ...facts }: WrittenTemplate): JobTemplate {
  const payload = { subject, body };
  const own = [...(variables ?? []), ...sampleVariables(payload, variables ?? [])];
  return {
    ...facts,
    category: facts.family,
    tags: [facts.group, familyLabel(facts.family), TEMPLATE_KIND_LABELS[facts.kind]].filter(
      (tag): tag is string => Boolean(tag),
    ),
    payload,
    variables: describedVariables(payload, own),
  };
}

function coverLetterTemplates(): JobTemplate[] {
  const groupLabel = new Map(coverStarterCategories.map((c) => [c.id, c.label]));
  return coverStarters.map((starter) =>
    toJobTemplate({
      id: `cover/${starter.id}`,
      family: 'cover_letter',
      kind: 'document',
      title: starter.title,
      description: starter.description,
      group: groupLabel.get(starter.category) ?? 'Cover letters',
      tone: starter.tone,
      stages: ['saved', 'applied'],
      body: starter.body.replaceAll('[[your name]]', '{{myName}}'),
    }),
  );
}

/** A sample that is one gap from start to end: the gap's words are the instruction. */
const ONE_GAP = /^\[\[([^[\]\n]+)\]\]$/;
/** The form shows this many ready answers as buttons; longer lists need a menu. */
const MAX_READY_ANSWERS = 6;

function answerTemplates(): JobTemplate[] {
  const groupLabel = new Map<string, string>(answerStarterCategories.map((c) => [c.id, c.label]));
  return answerStarters.map((starter) => {
    const group = groupLabel.get(starter.sampleGroup ?? starter.category) ?? 'Screening answers';
    const instruction = ONE_GAP.exec(starter.answer.trim())?.[1];
    return toJobTemplate({
      id: `answer/${starter.id}`,
      family: 'answer',
      kind: 'answer',
      title: starter.question,
      description: group,
      group,
      answerCategory: starter.category,
      body: instruction ? '{{your_answer}}' : starter.answer,
      ...(instruction
        ? {
            variables: [
              {
                key: 'your_answer',
                label: 'Your answer',
                type: (starter.choices?.length ?? 0) > MAX_READY_ANSWERS ? 'choice' : 'longText',
                help: instruction,
                placeholder: starter.choices
                  ? 'Pick one, or write your own'
                  : 'One or two sentences',
                ...(starter.choices
                  ? { options: starter.choices.map((value) => ({ value })) }
                  : {}),
              },
            ],
          }
        : {}),
    });
  });
}

/** The whole library, written templates first, then the cover-letter and answer samples. */
export const JOB_TEMPLATES: readonly JobTemplate[] = [
  ...WRITTEN_TEMPLATES.map(toJobTemplate),
  ...coverLetterTemplates(),
  ...answerTemplates(),
];

const BY_ID = new Map(JOB_TEMPLATES.map((template) => [template.id, template]));

export function builtInTemplate(id: string): JobTemplate | undefined {
  return BY_ID.get(id);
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
  const fits = JOB_TEMPLATES.filter(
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

/** Where a message is being written, which decides what is offered there. */
export type WritingChannel = 'reply' | 'email' | 'outreach';

const CHANNEL_FAMILIES: Readonly<Record<WritingChannel, readonly TemplateFamily[]>> = {
  reply: ['follow_up', 'interview', 'offer', 'networking'],
  email: ['follow_up', 'interview', 'offer', 'networking', 'current_job'],
  outreach: ['networking', 'follow_up'],
};

/** Whether a template can be sent from here: a message to someone, not a note or a form answer. */
export function fitsChannel(template: JobTemplate, channel: WritingChannel): boolean {
  if (template.kind !== 'email' && template.kind !== 'message') return false;
  return CHANNEL_FAMILIES[channel].includes(template.family);
}

export function wordCount(text: string): number {
  const words = text.trim().match(/\S+/g);
  return words ? words.length : 0;
}
