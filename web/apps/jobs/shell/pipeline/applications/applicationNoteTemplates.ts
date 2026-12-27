import type { TextTemplate } from '@jobs/shell/hub/templates/textTemplates';

export const APPLICATION_NOTE_CATEGORIES = [
  { id: 'before', label: 'Before you apply' },
  { id: 'during', label: 'While you wait' },
  { id: 'decide', label: 'Decide and close' },
] as const;

/**
 * Notes people keep on one application. Lines such as "Pay:" and "Recruiter:"
 * use the names `applicationNotes.ts` lifts into the overview.
 */
export const APPLICATION_NOTE_TEMPLATES: readonly TextTemplate[] = [
  {
    id: 'note-post',
    title: 'What the post says',
    category: 'before',
    when: 'Job posts disappear. Keep the facts.',
    payload: {
      body: 'Pay: {{pay}}\nLocation: {{location}}\nTeam: {{team}}\nDeadline: {{deadline | date: "long"}}\n\nThey ask for: {{asks}}\nI match: {{match}}\nI do not match yet: {{gap}}',
    },
    variables: [
      { key: 'pay', label: 'Pay in the post', placeholder: '$100,000 to $125,000' },
      { key: 'location', label: 'Location', placeholder: 'Remote, Europe' },
      { key: 'team', label: 'Team', placeholder: 'Payments' },
      { key: 'deadline', label: 'Deadline', type: 'date' },
      { key: 'asks', label: 'Main asks', placeholder: 'Go, PostgreSQL, on-call' },
      { key: 'match', label: 'What you match', placeholder: 'Go and PostgreSQL, three years' },
      { key: 'gap', label: 'What you do not', placeholder: 'Kubernetes' },
    ],
  },
  {
    id: 'note-why',
    title: 'Why I want it',
    category: 'before',
    when: 'For your cover letter and the first call',
    payload: {
      body: 'Why {{company}}: {{why}}\nWhat I bring to the {{role}} role: {{bring}}\nWhat would make me say no: {{no}}',
    },
    variables: [
      { key: 'company', label: 'Company', placeholder: 'Northwind' },
      { key: 'role', label: 'Role', placeholder: 'Backend Engineer' },
      {
        key: 'why',
        label: 'Why them',
        placeholder: 'They build for clinics, and I know that work',
      },
      {
        key: 'bring',
        label: 'What you bring',
        placeholder: 'A billing system I ran for two years',
      },
      { key: 'no', label: 'What would stop you', placeholder: 'Five days in the office' },
    ],
  },
  {
    id: 'note-company',
    title: 'Company research',
    category: 'before',
    when: 'Fifteen minutes before you write to them',
    payload: {
      body: 'What {{company}} sells: {{sells}}\nWho pays for it: {{customers}}\nNews from this year: {{news}}\nWhat people who worked there say: {{people}}\nMy question for them: {{question}}',
    },
    variables: [
      { key: 'company', label: 'Company', placeholder: 'Northwind' },
      { key: 'sells', label: 'What they sell', placeholder: 'Scheduling software' },
      { key: 'customers', label: 'Who pays', placeholder: 'Dental clinics' },
      { key: 'news', label: 'Recent news', placeholder: 'Opened an office in Dubai in March' },
      { key: 'people', label: 'What people say', placeholder: 'Good team, slow promotions' },
      {
        key: 'question',
        label: 'Your question',
        placeholder: 'How do you choose which clinics to build for?',
      },
    ],
  },
  {
    id: 'note-referral',
    title: 'Referral',
    category: 'before',
    when: 'Someone inside can put you forward',
    payload: {
      body: 'Referred by: {{person}}\nHow I know them: {{relation}}\nWhat I sent them: {{sent}}\nThey said: {{said}}\nThank them on: {{thank | date: "long"}}',
    },
    variables: [
      { key: 'person', label: 'Who', placeholder: 'Karim Nabil, platform team' },
      { key: 'relation', label: 'How you know them', placeholder: 'We worked together at Contoso' },
      { key: 'sent', label: 'What you sent', placeholder: 'My résumé and three lines on the role' },
      { key: 'said', label: 'What they said', placeholder: 'Passed it to the manager on Monday' },
      { key: 'thank', label: 'Thank them on', type: 'date', defaultValue: '@today+3b' },
    ],
  },
  {
    id: 'note-call',
    title: 'Recruiter call',
    category: 'during',
    when: 'During or right after the call',
    payload: {
      body: 'Call on {{day | date: "long"}}\nRecruiter: {{recruiter}}\nPay: {{pay}}\nLevel: {{level}}\nSteps: {{steps}}\nThey care most about: {{care}}\nI promised to send: {{promised}}\nI hear back: {{back}}',
    },
    variables: [
      { key: 'day', label: 'Date', type: 'date', defaultValue: '@today' },
      { key: 'recruiter', label: 'Recruiter', placeholder: 'Mona Adel' },
      { key: 'pay', label: 'Pay they named', placeholder: '$110,000 to $130,000 and a 10% bonus' },
      { key: 'level', label: 'Level', placeholder: 'Senior' },
      { key: 'steps', label: 'Steps', placeholder: 'Technical call, design round, team' },
      { key: 'care', label: 'What they care about', placeholder: 'Someone who has run on-call' },
      { key: 'promised', label: 'What you promised', placeholder: 'Links to two projects' },
      { key: 'back', label: 'When you hear back', placeholder: 'By Thursday' },
    ],
  },
  {
    id: 'note-log',
    title: 'Dated update',
    category: 'during',
    when: 'Anything new happened',
    payload: {
      body: '{{day | date: "long"}}: {{what}}\nNext: {{next}} by {{by | date: "long"}}',
    },
    variables: [
      { key: 'day', label: 'Date', type: 'date', defaultValue: '@today' },
      {
        key: 'what',
        label: 'What happened',
        placeholder: 'Sent the task',
        options: [
          { value: 'Followed up by email' },
          { value: 'They asked for more time' },
          { value: 'Sent the task' },
          { value: 'Interview moved' },
        ],
      },
      { key: 'next', label: 'Next step', placeholder: 'Write again if I hear nothing' },
      { key: 'by', label: 'By', type: 'date', defaultValue: '@today+5b' },
    ],
  },
  {
    id: 'note-offer',
    title: 'Weigh an offer',
    category: 'decide',
    when: 'You have numbers and a deadline',
    payload: {
      body: 'Pay: {{pay}}\nBonus and equity: {{extra}}\nAnswer by: {{by | date: "long"}}\n\nFor it: {{for}}\nAgainst it: {{against}}\nI want to ask for: {{ask}}\nMy answer if nothing changes: {{answer}}',
    },
    variables: [
      { key: 'pay', label: 'Base pay', placeholder: '$118,000' },
      { key: 'extra', label: 'Bonus and equity', placeholder: '10% bonus, 4,000 options' },
      { key: 'by', label: 'Answer by', type: 'date' },
      { key: 'for', label: 'For it', placeholder: 'The team, the product, remote work' },
      { key: 'against', label: 'Against it', placeholder: 'Less pay than I hoped' },
      { key: 'ask', label: 'What you will ask for', placeholder: '$124,000 or a sign-on bonus' },
      {
        key: 'answer',
        label: 'If nothing changes',
        type: 'choice',
        options: ['Accept', 'Decline', 'Not sure yet'].map((value) => ({ value })),
      },
    ],
  },
  {
    id: 'note-close',
    title: 'Close it well',
    category: 'decide',
    when: 'It ended, either way',
    payload: {
      body: 'Ended on {{day | date: "long"}}: {{how}}\nWhat I learned: {{learned}}\nStay in touch with: {{person}}\nTry again: {{again}}',
    },
    variables: [
      { key: 'day', label: 'Date', type: 'date', defaultValue: '@today' },
      {
        key: 'how',
        label: 'How it ended',
        placeholder: 'they chose someone else',
        options: [
          { value: 'they chose someone else' },
          { value: 'I withdrew' },
          { value: 'the role was closed' },
          { value: 'I never heard back' },
        ],
      },
      { key: 'learned', label: 'What you learned', placeholder: 'Ask about on-call earlier' },
      { key: 'person', label: 'Someone to keep in touch with', placeholder: 'Lina, the team lead' },
      {
        key: 'again',
        label: 'Try again',
        placeholder: 'in six months',
        options: [{ value: 'in six months' }, { value: 'next year' }, { value: 'no' }],
      },
    ],
  },
];

/** What to write down when you accept, before the details are scattered over emails. */
export const ACCEPT_NOTE_TEMPLATES: readonly TextTemplate[] = [
  {
    id: 'accept-terms',
    title: 'What I agreed to',
    when: 'Keep the final terms in one place',
    payload: {
      body: 'Accepted on {{day | date: "long"}}\nPay: {{pay}}\nBonus, equity, sign-on: {{extra}}\nStart date: {{start | date: "long"}}\nWhere I work: {{place}}\nPromised outside the contract: {{promised}}\nSigned copy: {{copy}}',
    },
    variables: [
      { key: 'day', label: 'Accepted on', type: 'date', defaultValue: '@today' },
      { key: 'pay', label: 'Base pay', placeholder: '$124,000 a year' },
      { key: 'extra', label: 'Bonus, equity, sign-on', placeholder: '10% bonus, $5,000 sign-on' },
      { key: 'start', label: 'Start date', type: 'date' },
      { key: 'place', label: 'Where you work', placeholder: 'Remote, office once a month' },
      {
        key: 'promised',
        label: 'Promises outside the contract',
        placeholder: 'Pay review after six months',
      },
      { key: 'copy', label: 'Where the signed copy is', placeholder: 'My Documents folder' },
    ],
  },
  {
    id: 'accept-todo',
    title: 'Before the first day',
    when: 'A short list to work through',
    payload: {
      body: '- Resign in writing by {{resign | date: "long"}}, only after the contract is signed.\n- Tell the people who helped me: {{thank}}.\n- Send paperwork to {{hr}}.\n- Ask about equipment, first-day time and who I will meet.\n- Time off before I start: {{rest}}.',
    },
    variables: [
      { key: 'resign', label: 'Resign by', type: 'date' },
      { key: 'thank', label: 'Who to thank', placeholder: 'Karim and Mona' },
      { key: 'hr', label: 'Who gets the paperwork', placeholder: 'the HR portal' },
      { key: 'rest', label: 'Time off before you start', placeholder: 'one week' },
    ],
  },
];

export interface NextStep {
  readonly label: string;
  /** A moving date for when it is due, such as `@today+3b`. */
  readonly due: string;
}

/** Common next actions for a new lead. */
export const NEXT_ACTIONS: readonly NextStep[] = [
  { label: 'Tailor my résumé and apply', due: '@tomorrow' },
  { label: 'Reply to the recruiter', due: '@tomorrow' },
  { label: 'Ask for the pay range', due: '@tomorrow' },
  { label: 'Ask a contact for a referral', due: '@today+2b' },
  { label: 'Book a first call', due: '@today+3b' },
  { label: 'Follow up if I hear nothing', due: '@today+5b' },
];

/** Common reminders on an open application. */
export const REMINDERS: readonly NextStep[] = [
  { label: 'Send a thank-you note', due: '@tomorrow' },
  { label: 'Ask about next steps', due: '@today+3b' },
  { label: 'Follow up on my application', due: '@today+5b' },
  { label: 'Prepare for the interview', due: '@today+2b' },
  { label: 'Send my references', due: '@tomorrow' },
  { label: 'Answer the offer', due: '@today+3b' },
];
