import type { TextTemplate } from '@jobs/shell/hub/templates/textTemplates';

export const INSTRUCTION_CATEGORIES = [
  { id: 'aim', label: 'Aim at a job' },
  { id: 'sharpen', label: 'Sharpen' },
  { id: 'trim', label: 'Shorten' },
  { id: 'fix', label: 'Clean up' },
] as const;

/** One-click requests under the instruction box. */
export const QUICK_INSTRUCTIONS: readonly string[] = [
  'Cut it to one page',
  'Start every bullet with a verb',
  'Mark where a number is missing',
  'Tighten the summary',
  'Show more ownership',
  'Fix spelling and tense',
];

/** Longer requests with blanks to fill. Each one says what must stay true. */
export const INSTRUCTION_TEMPLATES: readonly TextTemplate[] = [
  {
    id: 'aim-role',
    title: 'Aim it at one role',
    category: 'aim',
    when: 'You know the job you want',
    payload: {
      body: 'Aim this résumé at a {{role}} role. Lead with the work that fits it best and shorten the rest. Do not add skills or results that are not here.',
    },
    variables: [{ key: 'role', label: 'Role', placeholder: 'Platform Engineer' }],
  },
  {
    id: 'aim-skill',
    title: 'Bring one skill forward',
    category: 'aim',
    when: 'The post names one skill again and again',
    payload: {
      body: 'Bring my {{skill}} work forward. Move bullets that show it to the top of each job and name it in the summary. Use only what is already written.',
    },
    variables: [{ key: 'skill', label: 'Skill', placeholder: 'Kafka' }],
  },
  {
    id: 'aim-change',
    title: 'Move to a new field',
    category: 'aim',
    when: 'Your last job title does not match the next one',
    payload: {
      body: 'I am moving from {{from}} to {{to}}. Rewrite the summary to say so in one plain sentence, and put the skills both fields share first. Do not change my job titles.',
    },
    variables: [
      { key: 'from', label: 'From', placeholder: 'support' },
      { key: 'to', label: 'To', placeholder: 'backend engineering' },
    ],
  },
  {
    id: 'aim-region',
    title: 'Fit another country',
    category: 'aim',
    when: 'You are applying abroad',
    payload: {
      body: 'Adjust the wording for employers in {{country}}. Explain local terms, company types and degree names in a few words. Keep every date and fact as it is.',
    },
    variables: [{ key: 'country', label: 'Country', placeholder: 'Germany' }],
  },
  {
    id: 'sharpen-bullets',
    title: 'Action, how, result',
    category: 'sharpen',
    when: 'Bullets read like a list of duties',
    payload: {
      body: 'Rewrite the bullets in {{section}} as: what I did, how, and what changed. Where the result is not written, leave a clear blank in brackets for me to fill.',
    },
    variables: [
      {
        key: 'section',
        label: 'Where',
        type: 'choice',
        defaultValue: 'my latest job',
        options: [{ value: 'my latest job' }, { value: 'every job' }, { value: 'my projects' }],
      },
    ],
  },
  {
    id: 'sharpen-senior',
    title: 'Sound more senior',
    category: 'sharpen',
    when: 'You lead, but the page does not show it',
    payload: {
      body: 'Show decisions, trade-offs and people I helped, not only tasks. Keep my titles and team sizes as written. Aim for the level of {{level}}.',
    },
    variables: [
      {
        key: 'level',
        label: 'Level',
        placeholder: 'Staff Engineer',
        options: ['Senior Engineer', 'Staff Engineer', 'Engineering Manager'].map((value) => ({
          value,
        })),
      },
    ],
  },
  {
    id: 'sharpen-summary',
    title: 'New three-line summary',
    category: 'sharpen',
    when: 'The summary could be about anyone',
    payload: {
      body: 'Write a new summary in three short lines: what I do, my strongest proof from this page, and what I want next: {{next}}. No adjectives such as passionate or dynamic.',
    },
    variables: [
      { key: 'next', label: 'What you want next', placeholder: 'a team that owns a data platform' },
    ],
  },
  {
    id: 'trim-page',
    title: 'Fit the page limit',
    category: 'trim',
    when: 'It runs over',
    payload: {
      body: 'Cut this to {{pages}}. Remove repeated points first, then shorten jobs older than {{years}} years to one or two lines. Tell me what you removed.',
    },
    variables: [
      {
        key: 'pages',
        label: 'Length',
        type: 'choice',
        defaultValue: 'one page',
        options: [{ value: 'one page' }, { value: 'two pages' }],
      },
      {
        key: 'years',
        label: 'Shorten jobs older than (years)',
        type: 'number',
        defaultValue: '10',
      },
    ],
  },
  {
    id: 'trim-bullets',
    title: 'Fewer, stronger bullets',
    category: 'trim',
    when: 'Every job has eight bullets',
    payload: {
      body: 'Keep at most {{count}} bullets for each job. Keep the ones with a result and join any two that say the same thing. One line each where possible.',
    },
    variables: [{ key: 'count', label: 'Bullets per job', type: 'number', defaultValue: '4' }],
  },
  {
    id: 'fix-plain',
    title: 'Plain words',
    category: 'fix',
    when: 'It is full of jargon',
    payload: {
      body: 'Replace jargon and inside names with plain words a recruiter outside my company would understand. Keep the names of tools and languages.',
    },
  },
  {
    id: 'fix-tense',
    title: 'Tense and spelling',
    category: 'fix',
    when: 'A last pass before you send it',
    payload: {
      body: 'Fix spelling, tense and punctuation in {{english}}. Past jobs in the past tense, my current job in the present. Change nothing else.',
    },
    variables: [
      {
        key: 'english',
        label: 'Spelling',
        type: 'choice',
        defaultValue: 'U.S. English',
        options: [{ value: 'U.S. English' }, { value: 'British English' }],
      },
    ],
  },
  {
    id: 'fix-check',
    title: 'Find weak or doubtful claims',
    category: 'fix',
    when: 'You want to be ready for questions',
    payload: {
      body: 'Find claims an interviewer would question: big numbers without a base, "helped with", "responsible for". Rewrite each one so I can defend it, using only facts on the page.',
    },
  },
];
