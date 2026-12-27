import type { WrittenTemplate } from './jobTemplateTypes';
import {
  NOTICE_PERIOD,
  choice,
  day,
  detail,
  include,
  onDay,
  picks,
  untilPicked,
} from './templateVariables';

const MANAGER = detail('manager', 'Your manager’s first name', 'Nadia', { remember: true });
const CURRENT_TITLE = detail('current_title', 'Your title now', 'Product designer', {
  sources: ['my_role'],
  remember: true,
});
const CURRENT_COMPANY = detail('current_company', 'Your company now', 'Contoso', {
  sources: ['my_company'],
  remember: true,
});

/** Messages to the place someone works now: leaving, moving inside, asking for more. */
export const CURRENT_JOB_TEMPLATES: readonly WrittenTemplate[] = [
  {
    id: 'current-job/notice-letter',
    family: 'current_job',
    kind: 'document',
    title: 'Notice letter',
    description: 'The formal letter: your last day and how you will hand over.',
    when: 'After you sign the new contract and tell your manager in person',
    stages: ['accepted'],
    subject: 'Notice of resignation: {{myName}}',
    variables: [
      MANAGER,
      CURRENT_TITLE,
      CURRENT_COMPANY,
      day('last_day', 'Your last working day'),
      NOTICE_PERIOD,
      detail('handover', 'What you will finish first', 'the July report and the handover notes'),
      include('thanks', 'Add a line of thanks'),
      detail(
        'thanks_for',
        'What you are thankful for',
        'the trust you gave me on the first launch',
      ),
    ],
    body: `Dear {{manager}},

I am resigning from my position as {{current_title}} at {{current_company}}. My notice period is {{notice_period}}, so my last working day will be ${onDay('last_day')}.

Before I leave, I will finish {{handover}}, and I will help whoever takes over my work.

{{#if thanks}}
Thank you for {{thanks_for}}. I have learned a lot here.
{{/if}}

Please confirm my last day, my remaining days off and my final payment in writing.

Kind regards,
{{myName}}`,
  },
  {
    id: 'current-job/counteroffer',
    family: 'current_job',
    kind: 'email',
    title: 'Replying to a counteroffer',
    description: 'Say no without reopening the talk, or say what would change it.',
    when: 'Your employer offers more to keep you',
    stages: ['accepted', 'offer'],
    subject: 'Re: Your offer to stay',
    variables: [
      MANAGER,
      choice('answer', 'Your answer', {
        no: 'No, I am leaving',
        maybe: 'I would stay for more than pay',
      }),
      detail('real_reason', 'Your main reason', 'I want to lead a team', {
        options: picks(
          'I want to work on something new',
          'I want to lead a team',
          'I gave the new company my word',
        ),
      }),
      detail('would_need', 'What would have to change', 'a move to the platform team by May'),
      day('need_by', 'When you need an answer', { defaultValue: '@today+2b' }),
      day('last_day', 'Your last working day'),
    ],
    body: `Hi {{manager}},

Thank you for the offer. I know it took some work to arrange, and it means a lot.

${untilPicked('answer')}
{{#if answer is "no"}}
My decision has not changed. Pay was never the main point: {{real_reason}}. My last working day is still ${onDay('last_day')}, and I will use the time until then to hand everything over well.
{{/if}}
{{#if answer is "maybe"}}
Pay alone would not keep me here, because {{real_reason}}. I would stay if this changes: {{would_need}}. If you can put that in writing by ${onDay('need_by')}, I will think about it seriously.
{{/if}}

I have liked working with you, and I want us to end this well whichever way it goes.

{{myName}}`,
  },
  {
    id: 'current-job/internal-transfer',
    family: 'current_job',
    kind: 'email',
    title: 'Asking to move to another team',
    description: 'To the hiring manager of the other team.',
    when: 'After you have told your own manager',
    stages: ['saved', 'applied'],
    subject: 'Interested in the {{role}} role on your team',
    variables: [
      CURRENT_TITLE,
      detail('current_team', 'Your team now', 'customer support'),
      detail('years_here', 'How long you have been here', 'two years'),
      detail('overlap', 'Where your work already meets theirs', 'I report most of the login bugs'),
      detail('want', 'What you want to do there', 'fix them instead of reporting them'),
      choice('manager_knows', 'Does your manager know?', { yes: 'Yes, and agrees', no: 'Not yet' }),
    ],
    body: `Hi {{contact}},

I am a {{current_title}} on the {{current_team}} team and have been here for {{years_here}}. I saw that you have an opening for a {{role}}, and I would like to be considered.

Our work already meets: {{overlap}}. I want to {{want}}.

${untilPicked('manager_knows')}
{{#if manager_knows is "yes"}}
My manager knows I am writing to you and supports it.
{{/if}}
{{#if manager_knows is "no"}}
I have not told my manager yet. Please keep this between us until we have talked.
{{/if}}

Could we find 20 minutes this week, so I can learn what you need?

Thank you,
{{myName}}`,
  },
  {
    id: 'current-job/raise',
    family: 'current_job',
    kind: 'email',
    title: 'Asking for a pay review',
    description: 'Book the talk and send your case ahead of it.',
    when: 'After a clear result, or before budgets are set',
    subject: 'Time to talk about my pay',
    variables: [
      MANAGER,
      detail('result_one', 'Your strongest result this year', 'the new checkout, up 8% in sales'),
      detail('result_two', 'A second result', 'two people trained and working alone'),
      detail('growth', 'How your job has grown', 'I now plan the work of three people'),
      detail('target_pay', 'Pay you are asking for', '$104,000 a year'),
      day('talk_by', 'Talk before', { defaultValue: '@today+5b' }),
    ],
    body: `Hi {{manager}},

I would like to talk about my pay. Could we find 30 minutes before ${onDay('talk_by')}?

Here is what I would like us to look at:

• {{result_one | capitalize}}
• {{result_two | capitalize}}
• My job has grown: {{growth}}

I am asking for {{target_pay}}. If that is not possible now, I would like to agree on what it takes and when we look at it again.

Thank you,
{{myName}}`,
  },
  {
    id: 'current-job/goodbye',
    family: 'current_job',
    kind: 'email',
    title: 'Goodbye note to your team',
    description: 'Warm, short, and with a way to reach you.',
    when: 'On your last day, or the day before',
    stages: ['accepted'],
    subject: 'Thank you, and goodbye for now',
    variables: [
      day('last_day', 'Your last day'),
      detail('proud_of', 'What you will remember', 'the night we moved every customer over'),
      detail('taking_over', 'Who takes over your work', 'Omar', { optional: true }),
      detail('reach_me', 'How to reach you later', 'sam@example.com', {
        sources: ['my_email', 'my_linkedin'],
      }),
    ],
    body: `Hi everyone,

My last day is ${onDay('last_day')}. Thank you for the time we worked together. I will remember {{proud_of}} for a long time.

{{#if taking_over}}
{{taking_over}} is taking over my work, so please go there with any questions.
{{/if}}

Please stay in touch. You can reach me at {{reach_me}}.

{{myName}}`,
  },
];
