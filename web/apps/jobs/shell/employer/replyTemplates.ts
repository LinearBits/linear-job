import type { TemplateVariable } from '@linearbits/shared/templates';
import type { TextTemplate } from '@jobs/shell/hub/templates/textTemplates';

export const REPLY_TEMPLATE_CATEGORIES = [
  { id: 'first', label: 'First reply' },
  { id: 'interview', label: 'Interviews' },
  { id: 'decision', label: 'Decisions' },
  { id: 'offer', label: 'Offer and start' },
] as const;

const PEOPLE: readonly TemplateVariable[] = [
  { key: 'candidate', label: 'Candidate', placeholder: 'Amina Hassan', optional: true },
  { key: 'role', label: 'Role', placeholder: 'Senior Backend Engineer' },
  { key: 'sender', label: 'Your name', placeholder: 'Sara Ahmed', remember: true },
  { key: 'company', label: 'Company', placeholder: 'Northwind' },
];

const LENGTH: TemplateVariable = {
  key: 'length',
  label: 'Length',
  placeholder: '30 minutes',
  options: ['15 minutes', '30 minutes', '45 minutes', '60 minutes', '90 minutes'].map((value) => ({
    value,
  })),
};
const TIMES: TemplateVariable = {
  key: 'times',
  label: 'Times you can offer',
  type: 'longText',
  placeholder: '- Tuesday 10:00 to 12:00\n- Wednesday after 14:00',
  help: 'Write one per line and name the time zone.',
};
/** No default: a wrong interview day looks right, and the candidate acts on it. */
const DAY: TemplateVariable = { key: 'day', label: 'Day', type: 'date' };
const TIME: TemplateVariable = { key: 'time', label: 'Start time', type: 'time' };
const ZONE: TemplateVariable = {
  key: 'timezone',
  label: 'Time zone',
  placeholder: 'GMT+2',
  options: ['GMT', 'CET', 'EET', 'GST', 'IST', 'ET', 'CT', 'PT'].map((value) => ({ value })),
  remember: true,
};
const PLACE: TemplateVariable = {
  key: 'place',
  label: 'Link or address',
  placeholder: 'https://meet.example.com/northwind',
};
const NEXT_UPDATE: TemplateVariable = {
  key: 'update_by',
  label: 'You will write again by',
  type: 'date',
  defaultValue: '@today+5b',
};

const HI = 'Hi {{candidate | first | default: "there"}},';
const SIGN = 'Best,\n{{sender}}\n{{company}}';
const message = (...paragraphs: readonly string[]) => [HI, ...paragraphs, SIGN].join('\n\n');

function reply(
  id: string,
  category: (typeof REPLY_TEMPLATE_CATEGORIES)[number]['id'],
  title: string,
  when: string,
  body: string,
  variables: readonly TemplateVariable[] = [],
): TextTemplate {
  return { id, title, category, when, payload: { body }, variables: [...variables, ...PEOPLE] };
}

/** Replies a hiring team sends most. `{{candidate}}`, `{{role}}` and the sender fill themselves. */
export const REPLY_TEMPLATES: readonly TextTemplate[] = [
  reply(
    'received',
    'first',
    'Application received',
    'The day someone applies',
    message(
      'Thank you for applying for the {{role}} role. Your application is with our hiring team.',
      'You will hear from us by {{update_by | date: "long"}}, whatever we decide. If anything changes on your side before then, reply here.',
    ),
    [NEXT_UPDATE],
  ),
  reply(
    'under-review',
    'first',
    'Still under review',
    'A decision is taking longer than you said',
    message(
      'A quick update on your {{role}} application: it is still under review. {{#if reason}}{{reason}} {{/if}}No decision has been made yet.',
      'I will write again by {{update_by | date: "long"}}, even if there is still nothing new. If you have another offer with a deadline, tell me and I will see what we can do.',
    ),
    [
      {
        key: 'reason',
        label: 'Why it is taking longer',
        placeholder: 'The hiring manager is away until Monday.',
        optional: true,
      },
      NEXT_UPDATE,
    ],
  ),
  reply(
    'one-detail',
    'first',
    'Ask for one more detail',
    'You need something before you can decide',
    message(
      'Thank you for your {{role}} application. Before we take the next step, could you send us {{detail}}?',
      'A short answer is fine. Please reply by {{answer_by | date: "long"}} if you can, or tell me if you need longer.',
    ),
    [
      {
        key: 'detail',
        label: 'What you need',
        placeholder: 'a link to a project you are proud of',
        options: [
          { value: 'a link to a project you are proud of' },
          { value: 'your notice period' },
          { value: 'the time zone you work in' },
          { value: 'your right to work status for this location' },
        ],
      },
      { key: 'answer_by', label: 'Reply by', type: 'date', defaultValue: '@today+3b' },
    ],
  ),
  reply(
    'call-invite',
    'interview',
    'Invite to a first call',
    'You want to talk before a full interview',
    message(
      'Thank you for applying for the {{role}} role. We liked your application and would like to talk.',
      'It is a {{length}} call with {{interviewer}}. We will cover your experience, what the role involves, and your questions.',
      'These times work for us:\n{{times}}',
      'If none of them suit you, send me two or three that do.',
    ),
    [
      LENGTH,
      {
        key: 'interviewer',
        label: 'Who they will meet',
        placeholder: 'Omar, our engineering lead',
      },
      TIMES,
    ],
  ),
  reply(
    'confirm-interview',
    'interview',
    'Confirm an interview',
    'A time is agreed',
    message(
      'Your {{role}} interview is confirmed.',
      [
        '- Day: {{day | date: "full"}}',
        '- Time: {{time | time}} ({{timezone}})',
        '- Length: {{length}}',
        '- Where: {{place}}',
        '- With: {{interviewer}}',
      ].join('\n'),
      'We will talk about {{topics}}, and keep time for your questions.\n{{#if prepare}}\nPlease have this ready: {{prepare}}.\n{{/if}}',
      'If you need an adjustment to take part, or the time stops working, reply here and we will sort it out.',
    ),
    [
      DAY,
      TIME,
      ZONE,
      LENGTH,
      PLACE,
      { key: 'interviewer', label: 'Who they will meet', placeholder: 'Omar and Lina' },
      {
        key: 'topics',
        label: 'What you will talk about',
        placeholder: 'a recent project and how you make decisions',
        options: [
          { value: 'a recent project and how you make decisions' },
          { value: 'a small coding task we solve together' },
          { value: 'a system design question' },
          { value: 'how you work with a team' },
        ],
      },
      {
        key: 'prepare',
        label: 'Anything to bring',
        placeholder: 'your own laptop with an editor you like',
        optional: true,
      },
    ],
  ),
  reply(
    'interview-prep',
    'interview',
    'Help them prepare',
    'A day or two before the interview',
    message(
      'We are looking forward to your {{role}} interview on {{day | date: "long"}}. Here is what to expect.',
      '- We will ask about {{topics}}.\n- There are no trick questions. Think out loud and ask when something is unclear.\n- The last part is yours. Bring the questions that matter to you.',
      'Tell me if you need an adjustment, a different time, or directions.',
    ),
    [
      DAY,
      {
        key: 'topics',
        label: 'What you will ask about',
        placeholder: 'your last two projects and one design problem',
      },
    ],
  ),
  reply(
    'reschedule',
    'interview',
    'Move an interview',
    'Either side needs another time',
    message(
      '{{#unless who}}{{who}}{{/unless}}{{#if who is "us"}}I am sorry, but we need to move your {{role}} interview from {{day | date: "long"}}. This is on us and has nothing to do with your application.{{/if}}{{#if who is "candidate"}}No problem, we can move your {{role}} interview from {{day | date: "long"}}. Thank you for telling us.{{/if}}',
      'These times work for us:\n{{times}}',
      'Pick one, or send me two or three that suit you better. The plan for the interview stays the same.',
    ),
    [
      {
        key: 'who',
        label: 'Who asked to move it',
        type: 'choice',
        options: [
          { value: 'us', label: 'We did' },
          { value: 'candidate', label: 'The candidate' },
        ],
      },
      { ...DAY, label: 'The day it was planned' },
      TIMES,
    ],
  ),
  reply(
    'missed-interview',
    'interview',
    'They missed the interview',
    'Nobody joined and you heard nothing',
    message(
      'We had your {{role}} interview down for {{day | date: "long"}} and did not manage to connect. I hope everything is all right.',
      'If you would still like to talk, reply by {{answer_by | date: "long"}} with two or three times that suit you. If you have decided to stop here, that is fine too. A one-line reply helps us close the loop.',
    ),
    [
      {
        ...DAY,
        label: 'Interview day',
        options: [
          { value: '@today', label: 'Today' },
          { value: '@today-1d', label: 'Yesterday' },
        ],
      },
      { key: 'answer_by', label: 'Reply by', type: 'date', defaultValue: '@today+3b' },
    ],
  ),
  reply(
    'take-home',
    'interview',
    'Send a take-home task',
    'The next step is work they do alone',
    message(
      'The next step for the {{role}} role is a short task: {{task}}.',
      '- Please spend no more than {{time_limit}} on it. We would rather see a clear, unfinished answer than a lost weekend.\n- Send it by {{due | date: "long"}}. If you need longer, say so and we will move the date.\n- We will use it only to assess your application.',
      '{{#if amount}}We pay {{amount}} for your time, whatever we decide. {{/if}}Afterward we will talk through your choices together. If you would rather show us similar work you have already done, send that instead.',
    ),
    [
      {
        key: 'task',
        label: 'The task',
        placeholder: 'build a small API that returns a page of orders',
        type: 'longText',
      },
      {
        key: 'time_limit',
        label: 'Time limit',
        placeholder: '3 hours',
        options: [
          { value: '1 hour' },
          { value: '2 hours' },
          { value: '3 hours' },
          { value: '4 hours' },
        ],
      },
      { key: 'due', label: 'Send it by', type: 'date', defaultValue: '@today+7d' },
      {
        key: 'amount',
        label: 'What you pay for it',
        placeholder: '$150',
        help: 'Leave it empty if the task is not paid.',
        optional: true,
      },
    ],
  ),
  reply(
    'after-interview',
    'interview',
    'Thank them after an interview',
    'The same day or the next morning',
    message(
      'Thank you for your time {{when}}. It was good to hear about {{moment}}.',
      'Here is what happens next: {{next_step}}. You will hear from me by {{update_by | date: "long"}}.',
      'If you thought of a question afterward, send it over.',
    ),
    [
      {
        key: 'when',
        label: 'When you met',
        type: 'choice',
        options: [{ value: 'today' }, { value: 'yesterday' }, { value: 'this week' }],
      },
      {
        key: 'moment',
        label: 'Something they told you about',
        placeholder: 'how you moved the billing system without downtime',
      },
      {
        key: 'next_step',
        label: 'What happens next',
        placeholder: 'the team compares notes on Thursday',
        options: [
          { value: 'the team compares notes this week' },
          { value: 'we have two more interviews to finish' },
          { value: 'we set up a final conversation' },
        ],
      },
      NEXT_UPDATE,
    ],
  ),
  reply(
    'decline-application',
    'decision',
    'Decline after reading the application',
    'You will not interview them',
    message(
      'Thank you for applying for the {{role}} role and for the time you put into it.',
      'We have decided not to take your application further for this role.{{#if reason}} {{reason}}{{/if}}',
      'I am sorry this is not the news you wanted. If another role at {{company}} fits you better, you are welcome to apply for it.',
    ),
    [
      {
        key: 'reason',
        label: 'The honest reason, if you can share it',
        placeholder: 'We need someone who has run a payment system before.',
        help: 'Leave it empty unless it is true and specific to the role.',
        optional: true,
      },
    ],
  ),
  reply(
    'decline-call',
    'decision',
    'Decline after a first call',
    'You talked once and will not go on',
    message(
      'Thank you for talking with us about the {{role}} role. I enjoyed the conversation.',
      'We will not be moving to the next step. {{#if reason}}{{reason}} {{/if}}I know that is disappointing, and I wanted to tell you as soon as we decided.',
      'Thank you for your interest in {{company}}. I wish you the best with what comes next.',
    ),
    [
      {
        key: 'reason',
        label: 'The honest reason, if you can share it',
        placeholder: 'The role needs more hands-on Kubernetes work than you were looking for.',
        optional: true,
      },
    ],
  ),
  reply(
    'decline-final',
    'decision',
    'Decline after final interviews',
    'They gave you hours of their time',
    message(
      'Thank you for everything you put into the {{role}} interviews. You gave us a lot of your time, and we are grateful for it.',
      'We have offered the role to someone else. {{#if reason}}{{reason}} {{/if}}I know how much work you put in, and I am sorry this is not better news.',
      '{{#if strength}}What stood out to us was {{strength}}.\n\n{{/if}}If you have a question about where this leaves you, reply here.',
    ),
    [
      {
        key: 'reason',
        label: 'The honest reason, if you can share it',
        placeholder: 'They had led a move like the one we start in spring.',
        optional: true,
      },
      {
        key: 'strength',
        label: 'What they did well',
        placeholder: 'how clearly you explained the trade-offs in the design round',
        help: 'Only say it if you mean it.',
        optional: true,
      },
    ],
  ),
  reply(
    'role-closed',
    'decision',
    'The role is paused or closed',
    'The job went away, not the candidate',
    message(
      '{{#unless state}}{{state}}{{/unless}}{{#if state is "paused"}}We have paused hiring for the {{role}} role. We do not have a date for starting again, and I do not want to keep you waiting on a maybe.{{/if}}{{#if state is "closed"}}We have closed the {{role}} role without hiring.{{/if}} This is about our plans, not about your application.',
      'Please do not hold other plans for us. Thank you for your time, and I am sorry it ends this way.',
    ),
    [
      {
        key: 'state',
        label: 'What happened',
        type: 'choice',
        options: [
          { value: 'closed', label: 'Closed' },
          { value: 'paused', label: 'Paused' },
        ],
      },
    ],
  ),
  reply(
    'keep-in-touch',
    'decision',
    'Keep in touch',
    'You would like to work with them later',
    message(
      'The {{role}} role went to someone else, but I would like to stay in touch. We expect to look for {{future_role}} {{when}}, and your {{strength}} would be a good match.',
      'I cannot promise an opening. If you are happy for me to write to you when one is close, reply yes. If not, no reply is needed and I will leave it there.',
    ),
    [
      {
        key: 'future_role',
        label: 'What you expect to hire',
        placeholder: 'a second backend engineer',
      },
      {
        key: 'when',
        label: 'Roughly when',
        placeholder: 'later this year',
        options: [
          { value: 'in the next few months' },
          { value: 'later this year' },
          { value: 'next year' },
        ],
      },
      { key: 'strength', label: 'What fits', placeholder: 'experience with event systems' },
    ],
  ),
  reply(
    'offer-sent',
    'offer',
    'Your offer is on its way',
    'The written offer goes out separately',
    message(
      'Good news: we would like you to join {{company}} as {{role}}.',
      'The written offer went to {{sent_to}} today. Please read it without rushing. We would like your answer by {{answer_by | date: "long"}}. If you need more time, tell me.',
      'I am free for a call to go through any part of it: pay, start date, how the team works, or anything that is not clear.',
    ),
    [
      {
        key: 'sent_to',
        label: 'Where it went',
        placeholder: 'your email address on the application',
        options: [{ value: 'your email address on the application' }, { value: 'your phone' }],
      },
      { key: 'answer_by', label: 'Answer by', type: 'date', defaultValue: '@today+5b' },
    ],
  ),
  reply(
    'offer-details',
    'offer',
    'Summarize the offer',
    'They asked for the main points in one place',
    message(
      'Here are the main points of the {{role}} offer:',
      [
        '- Base pay: {{salary}}',
        '{{#if bonus}}',
        '- Bonus: {{bonus}}',
        '{{/if}}',
        '{{#if equity}}',
        '- Equity: {{equity}}',
        '{{/if}}',
        '- Start date: {{start_date | date: "long"}}',
        '- Where you work: {{work_place}}',
        '{{#if benefits}}',
        '- Benefits: {{benefits}}',
        '{{/if}}',
        '- Answer by: {{answer_by | date: "long"}}',
      ].join('\n'),
      'This is a summary. The written offer is the one that counts, so if the two differ, tell me and I will correct it.',
    ),
    [
      { key: 'salary', label: 'Base pay', placeholder: '$118,000 a year' },
      { key: 'bonus', label: 'Bonus', placeholder: 'up to 10% a year', optional: true },
      {
        key: 'equity',
        label: 'Equity',
        placeholder: '4,000 options over four years',
        optional: true,
      },
      { key: 'start_date', label: 'Start date', type: 'date' },
      {
        key: 'work_place',
        label: 'Where they work',
        placeholder: 'Hybrid, two days a week in Cairo',
      },
      {
        key: 'benefits',
        label: 'Benefits',
        placeholder: 'health cover from day one and 25 days of leave',
        optional: true,
      },
      { key: 'answer_by', label: 'Answer by', type: 'date', defaultValue: '@today+5b' },
    ],
  ),
  reply(
    'references',
    'offer',
    'Ask for references',
    'You are close to an offer',
    message(
      'We are close to a decision on the {{role}} role. Could you share the details of {{count}} who worked with you?',
      'For each one, please send:\n- their name and how you worked together\n- the best way to reach them\n- whether they know we will be in touch',
      'We will ask each person for about {{length}}, and we will not contact your current employer unless you say it is all right.',
    ),
    [
      {
        key: 'count',
        label: 'How many',
        type: 'choice',
        defaultValue: 'two people',
        options: [{ value: 'one person' }, { value: 'two people' }, { value: 'three people' }],
      },
      { ...LENGTH, label: 'Length of each call', placeholder: '15 minutes' },
    ],
  ),
  reply(
    'first-day',
    'offer',
    'Next steps before the first day',
    'They signed',
    message(
      'We are very glad you are joining {{company}} as {{role}}. Your first day is {{start_date | date: "full"}}.',
      'Before then:\n- {{paperwork}}\n- Tell us what equipment you need by {{equipment_by | date: "long"}}.\n- Save this name: {{buddy}} will help you through the first week.',
      'On the day, {{arrival}}. The first week is for meeting people and setting up, so there is nothing to study first.',
      'Until then, send me any question, large or small.',
    ),
    [
      { key: 'start_date', label: 'First day', type: 'date' },
      {
        key: 'paperwork',
        label: 'Paperwork',
        placeholder: 'Return the signed contract and your bank details form through our HR portal.',
        help: 'Never ask for bank or ID details in this chat.',
      },
      {
        key: 'equipment_by',
        label: 'Equipment choices by',
        type: 'date',
        defaultValue: '@today+5b',
      },
      { key: 'buddy', label: 'Who will help them', placeholder: 'Lina from the platform team' },
      {
        key: 'arrival',
        label: 'How the day starts',
        placeholder: 'join the 9:30 call and we will take it from there',
      },
    ],
  ),
];
