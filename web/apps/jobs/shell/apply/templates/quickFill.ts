import {
  plainTemplateValues,
  renderTemplatePayload,
  resolveTemplateValues,
  templateVariables,
  type TemplateValues,
} from '@linearbits/shared/templates';
import { templateLibrary } from '@/lib/templates';
import { hasLetterPlaceholders } from '../cover-letters/letterPlaceholders';
import {
  JOB_TEMPLATES,
  builtInTemplate,
  fitsChannel,
  type JobTemplate,
  type WritingChannel,
  type WritingPayload,
} from './jobTemplates';
import { QUICK_REPLIES } from './quickReplies';
import type { WritingLibrary } from './useWritingLibrary';

export interface QuickFill {
  readonly payload: WritingPayload;
  /** Nothing is left for the person to say, so the text can go straight in. */
  readonly complete: boolean;
}

export function quickFill(template: JobTemplate, known: TemplateValues): QuickFill {
  const variables = templateVariables(template);
  const values = plainTemplateValues(resolveTemplateValues({ variables, context: known }));
  const payload = renderTemplatePayload(template.payload, values, { variables });
  return {
    payload,
    complete: !hasLetterPlaceholders(`${payload.subject}\n${payload.body}`),
  };
}

/** Fill a built-in template by id, for a one-click reply. Null when it needs the person first. */
export function quickReply(id: string, known: TemplateValues): WritingPayload | null {
  const template = builtInTemplate(id);
  if (!template) return null;
  const { payload, complete } = quickFill(template, known);
  if (!complete) return null;
  templateLibrary('jobs', 'writing').markUsed(id);
  return payload;
}

const FIRST_CHOICES: Readonly<Record<WritingChannel, readonly string[]>> = {
  reply: QUICK_REPLIES.map((template) => template.id),
  email: [
    'follow-up/one-week',
    'networking/recruiter-posting',
    'networking/hiring-manager',
    'interview/thanks-manager',
    'follow-up/withdraw',
    'networking/reference-request',
  ],
  outreach: [
    'networking/reconnect',
    'networking/linkedin-note',
    'networking/referral-friend',
    'networking/informational',
    'networking/former-manager',
    'networking/thank-referrer',
  ],
};

/** The templates that can be used from one place, the ones for this stage first. */
export function channelTemplates(
  library: Pick<WritingLibrary, 'saved'>,
  channel: WritingChannel,
  stage?: string | undefined,
): readonly JobTemplate[] {
  const own = library.saved.filter((template) => fitsChannel(template, channel));
  const builtIn = JOB_TEMPLATES.filter((template) => fitsChannel(template, channel));
  const forStage = (template: JobTemplate) =>
    stage !== undefined && (template.stages as readonly string[] | undefined)?.includes(stage);
  return [
    ...own,
    ...builtIn.filter(forStage),
    ...builtIn.filter((template) => !forStage(template)),
  ];
}

const MENU_SIZE = 8;
/** Room for the usual templates stays, however many of their own a person has. */
const PERSONAL_SIZE = 4;

/** A short menu: starred, recent and own templates, then the usual ones for this place. */
export function menuTemplates(
  library: Pick<WritingLibrary, 'saved' | 'stars' | 'recent'>,
  channel: WritingChannel,
  stage?: string | undefined,
): readonly JobTemplate[] {
  const all = channelTemplates(library, channel, stage);
  const personal = [
    ...all.filter((template) => library.stars.has(template.id)),
    ...library.recent.flatMap((id) => all.find((template) => template.id === id) ?? []),
    ...all.filter((template) => template.own),
  ];
  const usual = FIRST_CHOICES[channel].flatMap((id) => builtInTemplate(id) ?? []);
  const fits = (template: JobTemplate) =>
    !stage || !template.stages || (template.stages as readonly string[]).includes(stage);
  const once = (templates: readonly JobTemplate[]) => [
    ...new Map(templates.map((template) => [template.id, template])).values(),
  ];
  return once([...once(personal).slice(0, PERSONAL_SIZE), ...usual.filter(fits), ...usual]).slice(
    0,
    MENU_SIZE,
  );
}
