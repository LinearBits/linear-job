import type { TemplateOption, TemplateVariable } from '@linearbits/shared/templates';

type Extra = Partial<Omit<TemplateVariable, 'key' | 'label'>>;

/** Ready answers that read as part of the sentence they are placed in. */
export const picks = (...values: readonly string[]): readonly TemplateOption[] =>
  values.map((value) => ({ value }));

/** A detail only the writer knows. It never gets a default, so it cannot be sent by accident. */
export function detail(
  key: string,
  label: string,
  placeholder: string,
  extra: Extra = {},
): TemplateVariable {
  return { key, label, placeholder, type: 'text', ...extra };
}

export function choice(
  key: string,
  label: string,
  options: Readonly<Record<string, string>>,
  extra: Extra = {},
): TemplateVariable {
  return {
    key,
    label,
    type: 'choice',
    options: Object.entries(options).map(([value, text]) => ({ value, label: text })),
    ...extra,
  };
}

/**
 * Something to ask or leave out. On unless the template says otherwise. When it
 * states something about the person ("I have applied"), it starts off.
 */
export function include(key: string, label: string, on = true): TemplateVariable {
  return { key, label, type: 'toggle', optional: true, defaultValue: on ? 'true' : 'false' };
}

/** A day still ahead. Give it a moving default only when the writer sets the date, not a fact. */
export function day(key: string, label: string, extra: Extra = {}): TemplateVariable {
  return { key, label, type: 'date', ...extra };
}

const PAST_DAYS: readonly TemplateOption[] = [
  { value: '@today', label: 'Today' },
  { value: '@today-1d', label: 'Yesterday' },
  { value: '@today-7d', label: 'A week ago' },
  { value: '@today-14d', label: 'Two weeks ago' },
];

export function pastDay(key: string, label: string, extra: Extra = {}): TemplateVariable {
  return { key, label, type: 'date', options: PAST_DAYS, ...extra };
}

/** The weekday lets a reader catch a wrong date. */
export const onDay = (key: string) => `{{${key} | date: "full"}}`;

/** Prints a choice's gap until it is picked, so an open choice still blocks sending. */
export const untilPicked = (key: string) => `{{#unless ${key}}}\n{{${key}}}\n{{/unless}}`;
/** The same inside a sentence. */
export const untilPickedInline = (key: string) => `{{#unless ${key}}}{{${key}}}{{/unless}}`;

export const STYLE = 'Style';
export const NAMES = 'Role and names';

export const TONE = choice(
  'tone',
  'Tone',
  { plain: 'Plain', warm: 'Warm' },
  { defaultValue: 'plain', group: STYLE },
);

export const LENGTH = choice(
  'length',
  'Length',
  { full: 'Full', short: 'Short' },
  { defaultValue: 'full', group: STYLE },
);

export const ROLE: TemplateVariable = {
  key: 'role',
  label: 'Job title',
  placeholder: 'Product designer',
  sources: ['job_title'],
  group: NAMES,
};

export const COMPANY: TemplateVariable = {
  key: 'company',
  label: 'Company',
  placeholder: 'Northwind',
  sources: ['company_name'],
  group: NAMES,
};

export const CONTACT: TemplateVariable = {
  key: 'contact',
  label: 'Their first name',
  placeholder: 'Sara',
  sources: ['first_name'],
  group: NAMES,
};

export const CANDIDATE: TemplateVariable = {
  ...CONTACT,
  label: 'Candidate’s first name',
};

export const MY_NAME: TemplateVariable = {
  key: 'myName',
  label: 'Your name',
  placeholder: 'Sam Lee',
  sources: ['your_name', 'my_name'],
  remember: true,
  group: NAMES,
};

/** Ready answers with real dates are added when it is shown: see `withReadyAnswers`. */
export const AVAILABILITY: TemplateVariable = {
  key: 'availability',
  label: 'Times that work',
  placeholder: 'Tuesday or Thursday, 10 AM to 4 PM (GMT+2)',
};

export const NOTICE_PERIOD: TemplateVariable = {
  key: 'notice_period',
  label: 'Notice period',
  placeholder: '2 weeks',
  options: picks('1 week', '2 weeks', '1 month', '2 months', '3 months'),
  remember: true,
};

export const POSTING_LINK: TemplateVariable = {
  key: 'posting_link',
  label: 'Link to the posting',
  type: 'url',
  placeholder: 'https://example.com/careers/product-designer',
};

export const PORTFOLIO: TemplateVariable = {
  key: 'my_portfolio',
  label: 'Link to your work',
  type: 'url',
  placeholder: 'https://example.com/portfolio',
  sources: ['my_linkedin'],
  remember: true,
};

/** A message sent from the app cannot carry a file, so a document goes as a link. */
export const RESUME_LINK: TemplateVariable = {
  key: 'resume_link',
  label: 'Link to your résumé',
  type: 'url',
  placeholder: 'https://example.com/sam-lee-resume.pdf',
  help: 'A message cannot carry a file from here.',
  optional: true,
};

/** The names any template may use without describing them. */
export const STANDARD_VARIABLES: readonly TemplateVariable[] = [
  ROLE,
  COMPANY,
  CONTACT,
  MY_NAME,
  AVAILABILITY,
  NOTICE_PERIOD,
  POSTING_LINK,
  PORTFOLIO,
];
