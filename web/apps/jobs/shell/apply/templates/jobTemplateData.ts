import type { WrittenTemplate } from './jobTemplateTypes';
import { CURRENT_JOB_TEMPLATES } from './currentJobTemplates';
import { FOLLOW_UP_TEMPLATES } from './followUpTemplates';
import { INTERVIEW_TEMPLATES } from './interviewTemplates';
import { NETWORKING_TEMPLATES } from './networkingTemplates';
import { OFFER_TEMPLATES } from './offerTemplates';
import { QUICK_REPLIES } from './quickReplies';
import { RESUME_TEMPLATES } from './resumeTemplates';
import {
  CANDIDATE,
  choice,
  day,
  detail,
  include,
  onDay,
  picks,
  untilPicked,
} from './templateVariables';

const HIRING_TEMPLATES: readonly WrittenTemplate[] = [
  {
    id: 'hiring/job-description',
    family: 'hiring',
    kind: 'document',
    title: 'Job description outline',
    description: 'Clear about the work, the pay and what is truly needed.',
    variables: [
      detail('team', 'What the team does', 'We run the app that 200 clinics use every day'),
      detail(
        'tasks',
        'What the person will do, one per line',
        'Design new screens with our nurses',
        {
          type: 'longText',
        },
      ),
      detail('needs', 'What they must have, one per line', '3 years of product design', {
        type: 'longText',
      }),
      detail('nice', 'Nice to have, one per line', 'Experience in health care', {
        type: 'longText',
        optional: true,
      }),
      detail('pay_range', 'Pay range', '$80,000 to $95,000'),
      detail('benefits', 'Main benefits', '25 days off, health cover and a learning budget'),
      detail('location', 'Where', 'Cairo, two days a week in the office'),
      detail('steps', 'How you hire, in one line', 'A call, a small exercise and a team interview'),
    ],
    body: `{{role}} at {{company}}

{{team}}

What you will do
{{tasks | list}}

What you will bring
{{needs | list}}
{{#if nice}}

Nice to have
{{nice | list}}
{{/if}}

Pay: {{pay_range}}
Benefits: {{benefits}}
Where: {{location}}
How we hire: {{steps}}

If you match most of this but not all of it, please apply.`,
  },
  {
    id: 'hiring/interview-invite',
    family: 'hiring',
    kind: 'email',
    title: 'Interview invitation',
    description: 'Everything a candidate needs to prepare.',
    subject: 'Interview for {{role}} at {{company}}',
    variables: [
      CANDIDATE,
      detail('duration', 'How long', '45 minutes', {
        options: picks('30 minutes', '45 minutes', '60 minutes'),
      }),
      choice('format', 'How you will meet', {
        video: 'Video call',
        phone: 'Phone call',
        onsite: 'In our office',
      }),
      detail('interviewers', 'Who they will meet', 'Nadia (design lead) and Omar (engineer)'),
      detail('topics', 'What you will talk about', 'your past projects and how you test ideas'),
      detail('booking_link', 'Link to pick a time', 'https://example.com/book', { type: 'url' }),
      detail('address', 'Office address', '12 Nile Street, Cairo'),
      detail('prepare', 'What to prepare', 'one project you are proud of', { optional: true }),
    ],
    body: `Hi {{contact}},

Thank you for applying for the {{role}} role. We liked your application and would like to meet you.

${untilPicked('format')}
{{#if format is "video"}}
We will talk by video for {{duration}}. The link is in the calendar invitation.
{{/if}}
{{#if format is "phone"}}
We will call you, and it will take about {{duration}}.
{{/if}}
{{#if format is "onsite"}}
We will meet for {{duration}} at {{address}}.
{{/if}}

You will meet {{interviewers}}, and we will talk about {{topics}}.{{#if prepare}} Please have {{prepare}} ready.{{/if}}

Pick a time here: {{booking_link}}

If anything would make the interview easier for you, just reply and tell me.

Best,
{{myName}}`,
  },
  {
    id: 'hiring/reject-application',
    family: 'hiring',
    kind: 'email',
    title: 'Rejection after an application',
    description: 'Kind, quick and clear.',
    subject: 'Your application for {{role}}',
    variables: [
      CANDIDATE,
      detail('reason', 'Reason you can share', 'we chose people with more retail experience', {
        optional: true,
      }),
      include('invite_again', 'Invite them to apply again'),
    ],
    body: `Hi {{contact}},

Thank you for applying for the {{role}} role at {{company}}. We have read your application, and we will not be going further with it{{#if reason}} because {{reason}}{{/if}}.

{{#if invite_again}}
We open new roles through the year. If you see one that fits, please apply again.
{{/if}}

I wish you a good search,
{{myName}}`,
  },
  {
    id: 'hiring/reject-interview',
    family: 'hiring',
    kind: 'email',
    title: 'Rejection after interviews',
    description: 'Name something they did well and give a real reason.',
    subject: 'Update on the {{role}} role',
    variables: [
      CANDIDATE,
      detail('did_well', 'Something they did well', 'how you explained your testing plan'),
      detail('reason', 'Why you chose someone else', 'they have led a team of this size before'),
      detail('advice', 'One piece of advice', 'bring numbers to your project stories', {
        optional: true,
      }),
    ],
    body: `Hi {{contact}},

Thank you for the time you spent with us for the {{role}} role. The team enjoyed meeting you, especially {{did_well}}.

We have decided to offer the role to someone else because {{reason}}.

{{#if advice}}
One thing that may help in your next interview: {{advice}}.
{{/if}}

I know this is not the news you wanted. I hope we can speak again when another role opens.

Best,
{{myName}}`,
  },
  {
    id: 'hiring/offer-email',
    family: 'hiring',
    kind: 'email',
    title: 'Offer email to a candidate',
    description: 'The main terms, the date to answer by, and who to call.',
    subject: 'Your offer to join {{company}}',
    variables: [
      CANDIDATE,
      detail('base_pay', 'Base pay', '$92,000 a year'),
      detail('extras', 'Bonus and equity', '10% yearly bonus and 1,000 shares', { optional: true }),
      day('start_date', 'Start date'),
      detail('benefits', 'Main benefits', '25 days off and health cover from day one'),
      day('answer_by', 'Answer by', { defaultValue: '@today+5b' }),
      detail('call', 'Who can answer questions', 'me at +1 555 010 0199'),
      detail('offer_link', 'Link to the full offer letter', 'https://example.com/offer', {
        type: 'url',
        optional: true,
      }),
    ],
    body: `Hi {{contact}},

We would like you to join {{company}} as {{role}}. These are the main terms:

• Base pay: {{base_pay}}
{{#if extras}}
• Bonus and equity: {{extras}}
{{/if}}
• Start date: ${onDay('start_date')}
• Benefits: {{benefits}}

{{#if offer_link}}
The full offer letter is here: {{offer_link}}
{{/if}}

Please let us know by ${onDay('answer_by')}. If you have questions, call {{call}}.

I hope you say yes,
{{myName}}`,
  },
  {
    id: 'hiring/take-home',
    family: 'hiring',
    kind: 'document',
    title: 'Take-home exercise brief',
    description: 'Small, realistic, and open about how you judge it.',
    variables: [
      detail('problem', 'The problem', 'Our users cannot find last month’s invoices', {
        type: 'longText',
      }),
      detail('deliver', 'What to send, one per line', 'A sketch of one screen', {
        type: 'longText',
      }),
      detail('hours', 'Most hours they should spend', '3', {
        type: 'number',
        options: picks('2', '3', '4'),
      }),
      detail('judge', 'What you look for, one per line', 'You explain your choices', {
        type: 'longText',
      }),
      day('due', 'Due date', { defaultValue: '@today+7d' }),
      detail('send_to', 'Where to send it', 'jobs@example.com'),
    ],
    body: `{{role}}: take-home exercise

The problem
{{problem}}

What to send us
{{deliver | list}}

Please spend no more than {{hours}} hours. Unfinished work is fine. Tell us what you would do next.

What we look for
{{judge | list}}

Send it to {{send_to}} by ${onDay('due')}. Questions are welcome and do not count against you.`,
  },
  {
    id: 'hiring/reference-check',
    family: 'hiring',
    kind: 'snippet',
    title: 'Reference check questions',
    description: 'The same questions for every candidate.',
    variables: [CANDIDATE],
    body: `• How do you know {{contact}}, and how long did you work together?
• What was the most useful thing they did for the team?
• Tell me about a hard problem or a disagreement they had to handle.
• Where did they grow the most?
• What kind of manager helps them do their best work?
• Would you work with them again? What would make you say yes faster?`,
  },
];

/** Everything written by hand. The cover letters and screening answers are added in `jobTemplates`. */
export const WRITTEN_TEMPLATES: readonly WrittenTemplate[] = [
  ...FOLLOW_UP_TEMPLATES,
  ...QUICK_REPLIES,
  ...INTERVIEW_TEMPLATES,
  ...OFFER_TEMPLATES,
  ...NETWORKING_TEMPLATES,
  ...CURRENT_JOB_TEMPLATES,
  ...RESUME_TEMPLATES,
  ...HIRING_TEMPLATES,
];
