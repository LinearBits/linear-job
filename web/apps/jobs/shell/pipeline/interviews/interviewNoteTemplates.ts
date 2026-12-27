import type { TemplateVariable } from '@linearbits/shared/templates';
import type { TextTemplate } from '@jobs/shell/hub/templates/textTemplates';

const COMPANY: TemplateVariable = { key: 'company', label: 'Company', placeholder: 'Northwind' };
const ROLE: TemplateVariable = {
  key: 'role',
  label: 'Role',
  placeholder: 'Senior Backend Engineer',
};

type Example = readonly [key: string, label: string, placeholder: string, optional?: boolean];
const fields = (items: readonly Example[]): TemplateVariable[] =>
  items.map(([key, label, placeholder, optional]) => ({
    key,
    label,
    placeholder,
    ...(placeholder.length > 48 ? { type: 'longText' as const } : {}),
    ...(optional ? { optional } : {}),
  }));

export const PITCH_CATEGORIES = [
  { id: 'open', label: 'Opening' },
  { id: 'story', label: 'Stories' },
  { id: 'hard', label: 'Hard questions' },
] as const;

/** Things to have ready before an interview, each short enough to say out loud. */
export const PITCH_TEMPLATES: readonly TextTemplate[] = [
  {
    id: 'pitch-60',
    title: '60-second introduction',
    category: 'open',
    when: '"Tell me about yourself"',
    payload: {
      body: 'Introduction (about 60 seconds)\nNow: {{now}}\nBefore: {{before}}\nProof: {{proof}}\nNext: {{next}}\nWhy this role: {{why}}',
    },
    variables: fields([
      ['now', 'What you do now', 'I am a backend engineer on a payments team of five.'],
      ['before', 'How you got here', 'I started in support, then moved to engineering in 2021.'],
      ['proof', 'One result you can back up', 'I led the move to a new ledger with no downtime.'],
      ['next', 'What you want next', 'A team that owns its service end to end.'],
      ['why', 'Why this role', 'You run your own on-call and write down what you learn.'],
    ]),
  },
  {
    id: 'pitch-why',
    title: 'Why this company',
    category: 'open',
    when: 'They ask why you applied',
    payload: {
      body: 'Why {{company}}\n1. The work: {{work}}\n2. Something I checked myself: {{checked}}\n3. What I bring: {{bring}}',
    },
    variables: [
      COMPANY,
      ...fields([
        ['work', 'The part of the work that interests you', 'Making bookings work offline'],
        [
          'checked',
          'Something you read, used or heard',
          'I used the app for a week. Search is fast.',
        ],
        ['bring', 'What you add', 'Two years of offline sync on a delivery app'],
      ]),
    ],
  },
  {
    id: 'pitch-star',
    title: 'One story, start to finish',
    category: 'story',
    when: 'Any "tell me about a time" question',
    payload: {
      body: 'Story: {{name}}\nSituation: {{situation}}\nTask: {{task}}\nWhat I did: {{action}}\nResult: {{result}}\nWhat I learned: {{learned}}\nUse it for: {{use}}',
    },
    variables: fields([
      ['name', 'Name for this story', 'The slow checkout'],
      ['situation', 'What was going on', 'Checkout took nine seconds on phones and people left.'],
      ['task', 'What was yours to do', 'Find the cause and fix it before the sale weekend.'],
      [
        'action',
        'What you did, step by step',
        'Measured it, removed two calls, cached prices, then tested on an old phone.',
      ],
      [
        'result',
        'What changed, with a number you can back up',
        'Checkout dropped to three seconds.',
      ],
      ['learned', 'What you learned', 'Measure on the phone people have, not on mine.'],
      ['use', 'Questions it answers', 'Problem solving, ownership, speed'],
    ]),
  },
  {
    id: 'pitch-project',
    title: 'Walk through a project',
    category: 'story',
    when: 'A technical round asks for depth',
    payload: {
      body: 'Project: {{project}}\nWho used it: {{users}}\nThe hard part: {{hard}}\nWhat I chose, and what I turned down: {{choice}}\nMy part: {{mine}}\nWhat broke: {{broke}}\nWhat I would do today: {{today}}',
    },
    variables: fields([
      ['project', 'Project', 'Event pipeline for delivery tracking'],
      ['users', 'Who used it', '40 dispatchers and every customer with a parcel'],
      ['hard', 'The hard part', 'Phones send events late and out of order.'],
      ['choice', 'Your choice', 'A log we can replay. I turned down direct updates.'],
      ['mine', 'What you did yourself', 'The design, the consumer and the on-call notes'],
      ['broke', 'What went wrong', 'Duplicate events in week one'],
      ['today', 'What you would change', 'Agree on event names with the mobile team first'],
    ]),
  },
  {
    id: 'pitch-failure',
    title: 'Something that went wrong',
    category: 'hard',
    when: 'They ask about a mistake',
    payload: {
      body: 'A mistake that was mine\nWhat happened: {{what}}\nMy part in it: {{part}}\nWhat I did the same day: {{same_day}}\nWhat is different now: {{different}}',
    },
    variables: fields([
      ['what', 'What happened', 'I ran a data change against the wrong table.'],
      ['part', 'Your part', 'I skipped the second check because we were late.'],
      ['same_day', 'What you did first', 'Told my lead, restored the backup, wrote to support.'],
      [
        'different',
        'What changed after',
        'Data changes now run on a copy first, and two people sign off.',
      ],
    ]),
  },
  {
    id: 'pitch-disagreement',
    title: 'A disagreement at work',
    category: 'hard',
    when: 'They ask about conflict',
    payload: {
      body: 'A disagreement about {{topic}}\nTheir view, said fairly: {{theirs}}\nMy view: {{mine}}\nHow we settled it: {{settled}}\nHow we work together now: {{now}}',
    },
    variables: fields([
      ['topic', 'What it was about', 'shipping before the tests were done'],
      ['theirs', 'Their view', 'A customer was waiting and the risk looked small.'],
      ['mine', 'Your view', 'The part without tests was the part that takes money.'],
      ['settled', 'How you settled it', 'We switched it on for one customer first.'],
      ['now', 'How it is now', 'We agree on the risky part before we start.'],
    ]),
  },
  {
    id: 'pitch-leaving',
    title: 'Why you are looking',
    category: 'hard',
    when: 'They ask why you are leaving',
    payload: {
      body: 'Why I am looking\nWhat I value where I am: {{good}}\nWhat I want that I cannot get there: {{missing}}\nWhat I leave out: anything unkind about people.',
    },
    variables: fields([
      ['good', 'What has been good', 'I learned to run a service, and my team is kind.'],
      ['missing', 'What is missing', 'We only maintain old systems. I want to design new ones.'],
    ]),
  },
  {
    id: 'pitch-gap',
    title: 'A gap or a change of field',
    category: 'hard',
    when: 'Your history needs one clear sentence',
    payload: {
      body: '{{kind}}\nOne sentence: {{sentence}}\nWhat carried over: {{useful}}\nWhy I am ready now: {{ready}}\nThen I stop and let them ask.',
    },
    variables: [
      {
        key: 'kind',
        label: 'What it is',
        type: 'choice',
        defaultValue: 'A break in my work history',
        options: [
          { value: 'A break in my work history' },
          { value: 'A change of field' },
          { value: 'A short job' },
        ],
      },
      ...fields([
        ['sentence', 'The plain fact', 'I took a year off to care for a parent.'],
        ['useful', 'What carried over', 'I finished a cloud course and kept a small app running.'],
        ['ready', 'Why now', 'Care is arranged, and I can start full time.'],
      ]),
    ],
  },
  {
    id: 'pitch-pay',
    title: 'When they ask about pay',
    category: 'hard',
    when: 'Before a recruiter call',
    payload: {
      body: 'Pay\nI say first: "What range do you have for this role?"\nMy range, if they press: {{range}}\nWhat it is based on: {{why}}\nAlso matters to me: {{also}}\nIf they ask what I earn today: "I would rather talk about this role."',
    },
    variables: fields([
      ['range', 'Your range', '$95,000 to $110,000'],
      ['why', 'What it is based on', 'Three job posts for the same level in this city'],
      ['also', 'What else you care about', 'Remote days and a learning budget'],
    ]),
  },
];

export const QUESTION_CATEGORIES = [
  { id: 'person', label: 'Who you meet' },
  { id: 'topic', label: 'What you want to know' },
] as const;

const questions = (items: readonly string[]) =>
  items.map((item, index) => `${index + 1}. ${item}`).join('\n');

const asks = (
  id: string,
  title: string,
  category: (typeof QUESTION_CATEGORIES)[number]['id'],
  when: string,
  items: readonly string[],
): TextTemplate => ({ id, title, category, when, payload: { body: questions(items) } });

/** Questions to ask, by who is in the room and by what you want to find out. */
export const QUESTION_TEMPLATES: readonly TextTemplate[] = [
  asks('ask-recruiter', 'For a recruiter', 'person', 'The first call', [
    'What does the rest of the process look like, and how long does it take?',
    'What is the pay range for this role?',
    'Is this a new role, or is someone leaving?',
    'Which part of my background made you want to talk?',
    'Is there anything that would stop you from moving me forward?',
  ]),
  asks('ask-manager', 'For the hiring manager', 'person', 'The person you would report to', [
    'What should this person have done by the end of the first three months?',
    'What is hard about this role that the post does not say?',
    'How do you give feedback, and how often?',
    'Tell me about someone who did well here. What did they do?',
    'What would you change about the team if you could?',
  ]),
  asks('ask-engineers', 'For future teammates', 'person', 'An interview with the team', [
    'What did you work on yesterday?',
    'How does a change get from your laptop to a customer?',
    'What wakes people up at night, and how often?',
    'Which part of the code do people avoid?',
    'When did the team last change how it works, and why?',
  ]),
  asks('ask-founder', 'For a founder or executive', 'person', 'A small company or a final round', [
    'What has to go right this year?',
    'How long can the company run with the money it has?',
    'Who are your best customers, and why do they stay?',
    'What have you changed your mind about recently?',
    'How do you decide what not to build?',
  ]),
  asks('ask-remote', 'About remote work', 'topic', 'A remote or hybrid role', [
    'How many of the team work remotely all the time?',
    'Which hours do people need to share?',
    'How are decisions written down?',
    'How did the last person who joined remotely get started?',
    'When was a remote person last promoted?',
  ]),
  asks('ask-growth', 'About growth and support', 'topic', 'You want to know how you will learn', [
    'What does the next level look like, and who decides?',
    'When did someone on this team last get promoted?',
    'What do people use the learning budget for?',
    'Who would I go to when I am stuck?',
    'What happens when someone makes a mistake?',
  ]),
  asks('ask-stability', 'About stability', 'topic', 'You worry about layoffs or turnover', [
    'How has the size of the team changed in the last year?',
    'How long have people been on this team?',
    'Why did the last person leave?',
    'Is this role in the approved budget for next year?',
    'What would make you pause hiring?',
  ]),
  asks('ask-offer', 'Before you say yes', 'topic', 'An offer is close', [
    'Can I see the full offer in writing, with bonus and equity terms?',
    'When does health cover start, and who does it include?',
    'How is on-call shared, and is it paid?',
    'What is the notice period on both sides?',
    'Could I talk to one more person from the team?',
  ]),
];

const FEEL: TemplateVariable = {
  key: 'feeling',
  label: 'How it went',
  type: 'choice',
  options: ['Well', 'Mixed', 'Badly', 'Hard to say'].map((value) => ({ value })),
};

/** Notes for right after a round, while the details are fresh. */
export const DEBRIEF_TEMPLATES: readonly TextTemplate[] = [
  {
    id: 'debrief-quick',
    title: 'Five-minute debrief',
    category: 'debrief',
    when: 'Right after any interview',
    payload: {
      body: 'Went: {{feeling}}\nWho I met: {{people}}\nAsked: {{asked}}\nWent well: {{well}}\nDo better: {{better}}\nMention in my thank-you note: {{mention}}\nI hear back: {{when}}',
    },
    variables: [
      FEEL,
      ...fields([
        ['people', 'Who you met', 'Omar (lead) and Lina (engineer)'],
        ['asked', 'What they asked', 'Cache design, and a time I disagreed'],
        ['well', 'What went well', 'The billing story landed'],
        ['better', 'What to do better', 'Ask about size before designing'],
        ['mention', 'Something to thank them for', 'The honest answer about on-call'],
        ['when', 'When you hear back', 'By Friday, from the recruiter'],
      ]),
    ],
  },
  {
    id: 'debrief-technical',
    title: 'Technical round debrief',
    category: 'debrief',
    when: 'Coding, debugging or a deep dive',
    payload: {
      body: 'Went: {{feeling}}\nProblem: {{problem}}\nMy approach: {{approach}}\nWhere I got stuck: {{stuck}}\nHint they gave: {{hint}}\nCases I missed: {{missed}}\nPractice next: {{practice}}',
    },
    variables: [
      FEEL,
      ...fields([
        ['problem', 'The problem', 'Merge overlapping bookings'],
        ['approach', 'Your approach', 'Sort by start, then sweep'],
        ['stuck', 'Where you got stuck', 'Bookings that only touch'],
        ['hint', 'Any hint', 'Asked what happens at midnight'],
        ['missed', 'Cases you missed', 'An empty list'],
        ['practice', 'What to practice', 'Interval problems, out loud'],
      ]),
    ],
  },
  {
    id: 'debrief-design',
    title: 'System design debrief',
    category: 'debrief',
    when: 'After a whiteboard round',
    payload: {
      body: 'Went: {{feeling}}\nAsked to design: {{system}}\nSize and limits they gave: {{limits}}\nMy design in one line: {{design}}\nWhere they pushed: {{pushed}}\nWhat I would change: {{change}}',
    },
    variables: [
      FEEL,
      ...fields([
        ['system', 'The system', 'A ticket sale with a queue'],
        ['limits', 'Size and limits', '50,000 people in one minute'],
        ['design', 'Your design', 'Waiting room, then one writer per event'],
        ['pushed', 'Where they pushed', 'What happens when the writer stops'],
        ['change', 'What you would change', 'Talk about cost before they ask'],
      ]),
    ],
  },
  {
    id: 'debrief-people',
    title: 'People and values debrief',
    category: 'debrief',
    when: 'After a manager or team conversation',
    payload: {
      body: 'Went: {{feeling}}\nStories I used: {{stories}}\nQuestion I was not ready for: {{unready}}\nWhat I learned about the team: {{team}}\nGood sign: {{good_sign}}\n{{#if warning}}\nWarning sign: {{warning}}\n{{/if}}',
    },
    variables: [
      FEEL,
      ...fields([
        ['stories', 'Stories you used', 'The slow checkout, the wrong table'],
        ['unready', 'A question you were not ready for', 'What would your last manager change?'],
        ['team', 'What you learned', 'Four people, one remote, no lead yet'],
        ['good_sign', 'A good sign', 'They named what is not working'],
        ['warning', 'A warning sign', 'Three managers in a year', true],
      ]),
    ],
  },
  {
    id: 'debrief-no',
    title: 'They said no',
    category: 'debrief',
    when: 'To learn from it and move on',
    payload: {
      body: 'What they said: {{said}}\nWhat I think happened: {{think}}\nOne thing I will change: {{change}}\nWhat was out of my hands: {{luck}}\nWould I apply again: {{again}}',
    },
    variables: [
      ...fields([
        ['said', 'What they told you', 'They chose someone with more cloud experience'],
        ['think', 'What you think happened', 'I was vague about what I ran myself'],
        ['change', 'One change', 'Say "I" and "we" clearly in each story'],
        ['luck', 'What you could not control', 'An internal candidate'],
      ]),
      {
        key: 'again',
        label: 'Would you apply again',
        type: 'choice',
        options: ['Yes', 'In six months', 'No'].map((value) => ({ value })),
      },
    ],
  },
];

const plan = (id: string, title: string, when: string, steps: readonly string[]): TextTemplate => ({
  id,
  title,
  category: 'plan',
  when,
  payload: { body: steps.map((step) => `- ${step}`).join('\n') },
  variables: [
    COMPANY,
    ROLE,
    { key: 'topic', label: 'Topic to go deep on', placeholder: 'database indexes' },
    {
      key: 'stories',
      label: 'Stories to have ready',
      placeholder: 'the slow checkout, the data move',
    },
  ],
});

/** Plans to make before a round, kept with the application. */
export const PREP_PLAN_TEMPLATES: readonly TextTemplate[] = [
  plan('plan-recruiter', 'Recruiter call plan', 'A first call, 20 to 30 minutes', [
    'Reread the {{role}} post and mark three things to ask about.',
    'Practice my 60-second introduction twice, out loud.',
    'Decide on my pay range and my earliest start date.',
    'Look up {{company}}: what it sells, how big it is, any recent news.',
    'Quiet room, charged phone, notes open.',
  ]),
  plan('plan-technical', 'Technical round plan', 'Coding or a technical deep dive', [
    'Go deep on {{topic}} and explain it to someone out loud.',
    'Solve two problems with a timer, talking as I go.',
    'Prepare one project in detail: size, choices, what broke.',
    'Check the editor and screen sharing the day before.',
    'In the room: ask questions first, write a test, say what I would do with more time.',
  ]),
  plan('plan-design', 'System design plan', 'A whiteboard round', [
    'Practice one design in 40 minutes: goals, size, parts, data, failure.',
    'Prepare the trade-offs in {{topic}}.',
    'Read what {{company}} has written about its own systems, if anything.',
    'In the room: agree on scope first, draw the simple version, then make it stronger.',
  ]),
  plan('plan-behavioral', 'Behavioral round plan', 'Questions about how you work', [
    'Stories ready: {{stories}}.',
    'One mistake that was mine, and what changed after.',
    'One disagreement, with the other side told fairly.',
    'Say "I" for my part and "we" for the team.',
    'Three questions for them.',
  ]),
  plan('plan-onsite', 'Full interview day plan', 'Several rounds in one day', [
    'Write down who I meet and at what time.',
    'Stories ready: {{stories}}. Use each one once.',
    'Food, water and ten quiet minutes between rounds.',
    'Route and entry checked, or every call link tested.',
    'After each round: two lines on what they asked.',
  ]),
];

export const PREP_NOTE_CATEGORIES = [
  { id: 'plan', label: 'Before' },
  { id: 'debrief', label: 'After' },
] as const;

/** Plans and debriefs together, for a note that is first one and then the other. */
export const PREP_NOTE_TEMPLATES: readonly TextTemplate[] = [
  ...PREP_PLAN_TEMPLATES,
  ...DEBRIEF_TEMPLATES,
];
