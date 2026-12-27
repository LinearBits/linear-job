import type { TemplateVariable } from '@linearbits/shared/templates';
import type { TextTemplate } from '@jobs/shell/hub/templates/textTemplates';

export interface InterviewRound {
  readonly id: string;
  readonly title: string;
  readonly minutes: number;
  readonly when: string;
  /** What the interviewers do, minute by minute. Only the hiring team sees it. */
  readonly agenda: string;
}

/** Rounds most teams run, with a plan for the time. */
export const INTERVIEW_ROUNDS: readonly InterviewRound[] = [
  {
    id: 'first-call',
    title: 'First call',
    minutes: 30,
    when: 'Check interest, basics and logistics',
    agenda:
      'First call, 30 minutes\n- 5 min: introduce yourself, the team and how hiring works here.\n- 10 min: ask what they do now and what they want next.\n- 5 min: agree on place, hours, notice period and pay range.\n- 8 min: their questions.\n- 2 min: say what happens next and by when.',
  },
  {
    id: 'technical',
    title: 'Technical interview',
    minutes: 60,
    when: 'Depth in the main skill, through past work',
    agenda:
      'Technical interview, 60 minutes\n- 5 min: introductions and the plan.\n- 20 min: one past project in depth. Ask what they would change.\n- 25 min: a problem close to our own work. Let them ask questions first.\n- 8 min: their questions.\n- 2 min: next step.\nAsk every candidate for this role the same problem.',
  },
  {
    id: 'live-coding',
    title: 'Live coding',
    minutes: 60,
    when: 'Solve one task together in an editor',
    agenda:
      'Live coding, 60 minutes\n- 5 min: check the editor works and choose a language.\n- 40 min: one task in small steps. Give a hint after five minutes of being stuck.\n- 10 min: test it, then talk about what they would do with more time.\n- 5 min: their questions.\nScore how they think and test. Do not score typing speed or remembered library names.',
  },
  {
    id: 'system-design',
    title: 'System design',
    minutes: 60,
    when: 'Senior roles: trade-offs on a whiteboard',
    agenda:
      'System design, 60 minutes\n- 5 min: read the problem and agree on what is out of scope.\n- 10 min: users, size and what must never go wrong.\n- 25 min: the design. Go deep in one part they choose.\n- 10 min: change one requirement and see what moves.\n- 10 min: their questions.',
  },
  {
    id: 'take-home-review',
    title: 'Take-home review',
    minutes: 45,
    when: 'Talk through work they already did',
    agenda:
      'Take-home review, 45 minutes\nBefore: two people read the work and write notes on their own.\n- 10 min: they show what they built and why.\n- 20 min: ask about two choices and one thing they left out.\n- 10 min: extend it together in one small way.\n- 5 min: their questions.',
  },
  {
    id: 'hiring-manager',
    title: 'Hiring manager',
    minutes: 45,
    when: 'How they work, and what they need from you',
    agenda:
      'Hiring manager interview, 45 minutes\n- 5 min: what the role is for and what the first three months look like.\n- 25 min: three examples. A hard decision, a disagreement, and something that did not work.\n- 5 min: how they like to be managed.\n- 10 min: their questions.',
  },
  {
    id: 'team',
    title: 'Meet the team',
    minutes: 45,
    when: 'Future colleagues, no scoring on skill',
    agenda:
      'Meet the team, 45 minutes\n- 10 min: each person says what they work on.\n- 20 min: talk through a normal week, the good parts and the hard parts.\n- 15 min: their questions. Answer honestly.\nWrite your notes before you talk to each other.',
  },
  {
    id: 'practical',
    title: 'Practical test on site',
    minutes: 90,
    when: 'Support, field and store roles',
    agenda:
      'Practical test, 90 minutes\nBefore: prepare the equipment and a safe place to work.\n- 10 min: welcome, safety rules and the plan.\n- 45 min: two real tasks, such as finding a fault and explaining it to a customer.\n- 15 min: talk about what they did and why.\n- 20 min: a walk round the site and their questions.',
  },
  {
    id: 'final',
    title: 'Final conversation',
    minutes: 30,
    when: 'Close open questions on both sides',
    agenda:
      'Final conversation, 30 minutes\n- 10 min: anything still open from earlier rounds. Do not repeat questions.\n- 15 min: their questions about the role, the team and the offer.\n- 5 min: when they will hear from us, and other deadlines they have.',
  },
];

/** The rounds as templates for the note box, beside the team's own. */
export const ROUND_NOTE_TEMPLATES: readonly TextTemplate[] = INTERVIEW_ROUNDS.map((round) => ({
  id: round.id,
  title: round.title,
  when: round.when,
  payload: { body: round.agenda },
}));

export const INTERVIEW_LENGTHS = [15, 30, 45, 60, 90] as const;
export const lengthLabel = (minutes: number) => `${minutes} min`;

export const INTERVIEW_PLACES = [
  'Phone call. We will ring the number on the application.',
  'Our office. Ask for the hiring team at reception.',
  'Our office, meeting room on the ground floor. Step-free access.',
  'At the store. Ask for the manager on duty.',
  'On site. Bring photo ID for the gate. We provide safety equipment.',
] as const;

const SCORE = (key: string, label: string): TemplateVariable => ({
  key: `${key}_score`,
  label: `${label}: score`,
  type: 'choice',
  options: ['4 of 4', '3 of 4', '2 of 4', '1 of 4', 'Not covered'].map((value) => ({ value })),
  group: label,
});
const EVIDENCE = (key: string, label: string, placeholder: string): TemplateVariable => ({
  key,
  label: 'What they said or did',
  type: 'longText',
  placeholder,
  group: label,
});
const DECISION: TemplateVariable = {
  key: 'decision',
  label: 'Your recommendation',
  type: 'choice',
  options: ['Strong yes', 'Yes', 'No', 'Strong no'].map((value) => ({ value })),
  group: 'Result',
};
const REASON: TemplateVariable = {
  key: 'reason',
  label: 'Why, in one or two sentences',
  type: 'longText',
  placeholder: 'Clear, calm design work. Little experience with on-call.',
  group: 'Result',
};

type Area = readonly [key: string, label: string, example: string];

function scorecard(id: string, title: string, when: string, areas: readonly Area[]): TextTemplate {
  return {
    id,
    title,
    category: 'scorecard',
    when,
    payload: {
      body: [
        `${title}{{#if role}}: {{role}}{{/if}}`,
        'Recommendation: {{decision}}. {{reason}}',
        ...areas.map(([key, label]) => `${label}: {{${key}_score}}\n{{${key}}}`),
      ].join('\n\n'),
    },
    variables: [
      {
        key: 'role',
        label: 'Role',
        placeholder: 'Backend Engineer',
        optional: true,
        group: 'Result',
      },
      DECISION,
      REASON,
      ...areas.flatMap(([key, label, example]) => [
        SCORE(key, label),
        EVIDENCE(key, label, example),
      ]),
    ],
  };
}

export const CANDIDATE_NOTE_CATEGORIES = [
  { id: 'scorecard', label: 'Scorecards' },
  { id: 'note', label: 'Notes' },
] as const;

/** Notes a hiring team writes about one candidate: facts and examples, not impressions. */
export const CANDIDATE_NOTE_TEMPLATES: readonly TextTemplate[] = [
  scorecard('score-first-call', 'First call scorecard', 'Right after a recruiter call', [
    ['interest', 'Interest in the role', 'Has read our docs. Wants to work on payments.'],
    ['experience', 'Relevant experience', 'Three years on a similar system, two of them on call.'],
    ['logistics', 'Place, hours and pay', 'Happy with hybrid. One month of notice. Range agreed.'],
  ]),
  scorecard('score-technical', 'Technical scorecard', 'After a technical or coding round', [
    ['problem', 'Problem solving', 'Asked about input size first, then chose a simple approach.'],
    [
      'code',
      'Code and testing',
      'Readable names. Wrote two tests. Missed the empty case, then found it.',
    ],
    ['depth', 'Depth in the main skill', 'Explained index choices and when they hurt writes.'],
    [
      'communication',
      'Explaining as they go',
      'Said what they were trying and why they changed course.',
    ],
  ]),
  scorecard('score-design', 'System design scorecard', 'After a design round', [
    ['scope', 'Finding the real problem', 'Asked who uses it and what happens when it is down.'],
    ['design', 'The design', 'Split reads from writes and gave a reason.'],
    ['tradeoffs', 'Trade-offs', 'Named the cost of the queue before being asked.'],
    ['change', 'Handling a change', 'Moved to several regions without starting over.'],
  ]),
  scorecard('score-working', 'Ways of working scorecard', 'After a hiring manager round', [
    ['ownership', 'Ownership', 'Told us about an outage they caused and what they changed.'],
    ['conflict', 'Disagreement', 'Changed the plan after a colleague showed data.'],
    ['learning', 'Learning', 'Moved from support to engineering and can say how.'],
  ]),
  scorecard('score-support', 'Support and field scorecard', 'After a practical test', [
    ['diagnosis', 'Finding the fault', 'Checked the cable before the settings.'],
    [
      'customer',
      'Dealing with people',
      'Told the customer what would happen and how long it takes.',
    ],
    ['safety', 'Safety and care', 'Turned the power off without being told.'],
  ]),
  {
    id: 'note-review',
    title: 'Application review',
    category: 'note',
    when: 'Before anyone talks to them',
    payload: {
      body: 'Application review{{#if role}}: {{role}}{{/if}}\n\nFits: {{fits}}\nNot clear yet: {{unclear}}\nAsk about: {{ask}}\nNext step: {{next}}',
    },
    variables: [
      { key: 'role', label: 'Role', placeholder: 'Backend Engineer', optional: true },
      { key: 'fits', label: 'What fits', placeholder: 'Ran PostgreSQL at a similar size' },
      {
        key: 'unclear',
        label: 'What is not clear',
        placeholder: 'Whether they led the move or joined it',
      },
      {
        key: 'ask',
        label: 'What to ask',
        placeholder: 'The gap between two roles, if they want to explain it',
      },
      {
        key: 'next',
        label: 'Next step',
        placeholder: 'First call',
        options: ['First call', 'Technical interview', 'Ask for one more detail', 'Decline'].map(
          (value) => ({ value }),
        ),
      },
    ],
  },
  {
    id: 'note-decision',
    title: 'Hiring decision',
    category: 'note',
    when: 'After the team compares notes',
    payload: {
      body: 'Decision on {{day | date: "long"}}: {{decision}}\n\nWho took part: {{people}}\nWhat decided it: {{why}}\n{{#if doubts}}\nOpen doubts, and how we will handle them: {{doubts}}\n{{/if}}\nWho tells the candidate, and by when: {{owner}}',
    },
    variables: [
      { key: 'day', label: 'Date', type: 'date', defaultValue: '@today' },
      {
        key: 'decision',
        label: 'Decision',
        type: 'choice',
        options: ['Make an offer', 'One more round', 'Decline', 'Keep for another role'].map(
          (value) => ({ value }),
        ),
      },
      { key: 'people', label: 'Who took part', placeholder: 'Omar, Lina and Sara' },
      {
        key: 'why',
        label: 'What decided it',
        type: 'longText',
        placeholder: 'Strong design round and clear examples of owning a service.',
      },
      {
        key: 'doubts',
        label: 'Open doubts',
        placeholder: 'New to our stack. Pair with Lina for the first month.',
        optional: true,
      },
      { key: 'owner', label: 'Who tells them, and by when', placeholder: 'Sara, by Thursday' },
    ],
  },
  {
    id: 'note-reference',
    title: 'Reference call',
    category: 'note',
    when: 'While you talk to someone they worked with',
    payload: {
      body: 'Reference call with {{person}} ({{relation}})\n\nWhat they worked on together: {{work}}\nWhat they do well: {{strengths}}\nWhere they need support: {{support}}\nWould work with them again: {{again}}',
    },
    variables: [
      { key: 'person', label: 'Who you called', placeholder: 'Mona Adel' },
      {
        key: 'relation',
        label: 'How they know each other',
        placeholder: 'former manager',
        options: ['former manager', 'former colleague', 'someone they managed', 'client'].map(
          (value) => ({ value }),
        ),
      },
      { key: 'work', label: 'Shared work', placeholder: 'A two-year billing project' },
      { key: 'strengths', label: 'Strengths', placeholder: 'Stays calm and writes things down' },
      { key: 'support', label: 'Needs support with', placeholder: 'Saying no to extra work' },
      {
        key: 'again',
        label: 'Would they work together again',
        type: 'choice',
        options: ['Yes, without doubt', 'Yes', 'With conditions', 'No'].map((value) => ({ value })),
      },
    ],
  },
  {
    id: 'note-handover',
    title: 'Hand over to a colleague',
    category: 'note',
    when: 'Someone else takes the next step',
    payload: {
      body: 'Handing over to {{colleague}}.\n\nWhere we are: {{state}}\nPromised to the candidate: {{promised}}\nNext step: {{next}} by {{by | date: "long"}}',
    },
    variables: [
      { key: 'colleague', label: 'Who takes over', placeholder: 'Lina' },
      { key: 'state', label: 'Where you are', placeholder: 'Technical round done, notes added' },
      { key: 'promised', label: 'What you promised', placeholder: 'An answer this week' },
      { key: 'next', label: 'Next step', placeholder: 'Book the final conversation' },
      { key: 'by', label: 'By', type: 'date', defaultValue: '@today+2b' },
    ],
  },
];
