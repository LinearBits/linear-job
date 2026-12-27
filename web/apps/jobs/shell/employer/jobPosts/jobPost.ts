import type { TemplateDefinition, TemplateVariable } from '@linearbits/shared/templates';
import type { EmployerJobInput, ScreeningQuestion } from '@jobs/platform/api/employerApi';

/**
 * What a job post template can hold. Every string may carry variables. Pay,
 * sponsorship and the application route are left out on purpose: they are facts
 * about one opening, so a template never sets them.
 */
export interface JobPostPayload {
  readonly title?: string | undefined;
  readonly department?: string | undefined;
  readonly location?: string | undefined;
  readonly workMode?: string | undefined;
  readonly employmentType?: EmployerJobInput['employmentType'] | undefined;
  readonly seniority?: string | undefined;
  readonly industry?: string | undefined;
  readonly companySize?: string | undefined;
  readonly skills?: readonly string[] | undefined;
  readonly benefits?: readonly string[] | undefined;
  readonly description?: string | undefined;
  readonly questions?: readonly ScreeningQuestion[] | undefined;
}

export type JobPostTemplate = TemplateDefinition<JobPostPayload>;

export const JOB_POST_CATEGORIES = [
  { id: 'engineering', label: 'Engineering' },
  { id: 'product', label: 'Product and design' },
  { id: 'data', label: 'Data and AI' },
  { id: 'platform', label: 'Platform and security' },
  { id: 'support', label: 'Quality and support' },
  { id: 'operations', label: 'IT operations' },
  { id: 'sales', label: 'Sales and CRM' },
  { id: 'finance', label: 'Finance' },
  { id: 'healthcare', label: 'Healthcare' },
  { id: 'retail', label: 'Retail' },
  { id: 'trades', label: 'Trades and field' },
  { id: 'leadership', label: 'Leadership' },
] as const;

const LEVELS = ['Junior', 'Mid-level', 'Senior', 'Staff', 'Lead'].map((value) => ({ value }));

export const LEVEL: TemplateVariable = {
  key: 'level',
  label: 'Level',
  type: 'choice',
  options: LEVELS,
  group: 'Role',
};

const WORK_MODE: TemplateVariable = {
  key: 'work_mode',
  label: 'Work style',
  type: 'choice',
  options: [
    { value: 'remote', label: 'Remote' },
    { value: 'hybrid', label: 'Hybrid' },
    { value: 'onsite', label: 'On site' },
  ],
  group: 'Place',
};

const PLACE: readonly TemplateVariable[] = [
  {
    key: 'location',
    label: 'Location',
    placeholder: 'Cairo, Egypt',
    help: 'For remote work, say where people may live.',
    group: 'Place',
  },
  {
    key: 'office_days',
    label: 'Days in the office',
    placeholder: 'two days a week',
    options: [
      { value: 'one day a week' },
      { value: 'two days a week' },
      { value: 'three days a week' },
    ],
    help: 'Used for hybrid roles.',
    optional: true,
    group: 'Place',
  },
];

const TEAM_VARIABLES = (team: string): readonly TemplateVariable[] => [
  { key: 'company', label: 'Company', placeholder: 'Northwind', group: 'Role' },
  { key: 'team', label: 'Team', placeholder: team, group: 'Role' },
  {
    key: 'reports_to',
    label: 'Reports to',
    placeholder: 'the engineering manager',
    options: [
      { value: 'the engineering manager' },
      { value: 'the head of engineering' },
      { value: 'the CTO' },
      { value: 'the IT manager' },
    ],
    optional: true,
    group: 'Role',
  },
];

const STEPS: TemplateVariable = {
  key: 'steps',
  label: 'Hiring steps',
  placeholder: 'a 30-minute call, a technical interview, then the team',
  options: [
    { value: 'a 30-minute call, a technical interview, then the team' },
    { value: 'a short call, then one visit to meet the team' },
    { value: 'a short call, a take-home task, then a talk about it' },
  ],
  optional: true,
  group: 'Hiring',
};

const list = (items: readonly string[]) => items.map((item) => `- ${item}`).join('\n');

const ABOUT_TEAM = [
  'About the team',
  '- You join {{team}} at {{company}}{{#if reports_to}} and report to {{reports_to}}{{/if}}.',
  '- {{#if work_mode is "remote"}}This is a remote role for people based in {{location}}.{{else}}{{#if work_mode is "hybrid"}}This is a hybrid role in {{location}}{{#if office_days}}, {{office_days}} in the office{{/if}}.{{else}}This role is on site in {{location}}.{{/if}}{{/if}}',
  '{{#if steps}}',
  '- Hiring steps: {{steps}}.',
  '{{/if}}',
  '- If you match most of this list but not all of it, please apply.',
].join('\n');

export interface JobPostSpec {
  readonly id: string;
  /** Shown in the gallery. */
  readonly title: string;
  readonly category: (typeof JOB_POST_CATEGORIES)[number]['id'];
  readonly when: string;
  /** The job title without its level. */
  readonly role: string;
  /** One of the labels in `roleCategories.ts`. */
  readonly department: string;
  /** Where the level choice starts. Leave it out for a role with one fixed seniority. */
  readonly level?: string | undefined;
  readonly seniority?: string | undefined;
  readonly workMode: EmployerJobInput['workMode'];
  readonly employmentType?: EmployerJobInput['employmentType'] | undefined;
  readonly industry?: string | undefined;
  readonly skills: readonly string[];
  readonly benefits: readonly string[];
  readonly intro: string;
  readonly work: readonly string[];
  readonly needs: readonly string[];
  readonly nice: readonly string[];
  readonly questions: readonly ScreeningQuestion[];
  /** An example of the team's name. */
  readonly team: string;
  readonly variables?: readonly TemplateVariable[] | undefined;
}

/** A yes or no question. */
export const yesNo = (question: string, required = true): ScreeningQuestion => ({
  question,
  type: 'boolean',
  required,
});
/** A question that needs a few sentences. */
export const written = (question: string, required = true): ScreeningQuestion => ({
  question,
  type: 'textarea',
  required,
});

export function jobPost(spec: JobPostSpec): JobPostTemplate {
  const { level } = spec;
  return {
    id: spec.id,
    title: spec.title,
    category: spec.category,
    when: spec.when,
    tags: spec.skills,
    payload: {
      title: level ? `{{#if level is not "Mid-level"}}{{level}} {{/if}}${spec.role}` : spec.role,
      department: spec.department,
      location: '{{location}}',
      workMode: '{{work_mode}}',
      employmentType: spec.employmentType ?? 'full_time',
      seniority: level ? '{{level}}' : (spec.seniority ?? ''),
      ...(spec.industry ? { industry: spec.industry } : {}),
      skills: spec.skills,
      benefits: spec.benefits,
      description: [
        spec.intro,
        `What you will do\n${list(spec.work)}`,
        `What we look for\n${list(spec.needs)}`,
        `Nice to have\n${list(spec.nice)}`,
        ABOUT_TEAM,
      ].join('\n\n'),
      questions: spec.questions,
    },
    variables: [
      ...(level ? [{ ...LEVEL, defaultValue: level }] : []),
      ...TEAM_VARIABLES(spec.team),
      { ...WORK_MODE, defaultValue: spec.workMode },
      ...PLACE,
      ...(spec.variables ?? []),
      STEPS,
    ],
  };
}

/** "What does the product do", asked by most engineering posts. */
export const product = (placeholder: string): TemplateVariable => ({
  key: 'product',
  label: 'What the product does',
  placeholder,
  help: 'Finish the sentence "Our product…".',
  group: 'Work',
});
export const stack = (placeholder: string, label = 'Main tools'): TemplateVariable => ({
  key: 'stack',
  label,
  placeholder,
  group: 'Work',
});
