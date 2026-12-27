import type { WrittenTemplate } from './jobTemplateTypes';
import {
  NOTICE_PERIOD,
  TONE,
  choice,
  day,
  detail,
  include,
  onDay,
  picks,
  untilPicked,
} from './templateVariables';

const TARGET_PAY = detail('target_pay', 'Base pay you want', '$112,000 a year');

export const OFFER_TEMPLATES: readonly WrittenTemplate[] = [
  {
    id: 'offer/thanks-and-time',
    family: 'offer',
    kind: 'email',
    title: 'Thanking them and asking for time',
    description: 'Agree on a day you will answer and get it all in writing.',
    when: 'Right after you hear about the offer',
    stages: ['offer'],
    subject: 'Re: {{role}} offer',
    variables: [
      day('answer_by', 'Day you will answer', { defaultValue: '@today+5b' }),
      include('ask_written', 'Ask for the written offer'),
      TONE,
    ],
    body: `Hi {{contact}},

{{#if tone is "warm"}}
Thank you, this is wonderful news. I have enjoyed every conversation with the team, and I am happy you want me for the {{role}} role.
{{else}}
Thank you for offering me the {{role}} role at {{company}}.
{{/if}}

I want to read everything carefully before I decide. Is it all right if I give you my answer by ${onDay('answer_by')}?

{{#if ask_written}}
Could you also send the offer in writing, with the base pay, bonus, equity and benefits?
{{/if}}

Thank you again,
{{myName}}`,
  },
  {
    id: 'offer/more-time',
    family: 'offer',
    kind: 'email',
    title: 'Asking for a later deadline',
    description: 'Ask once, with a date and an honest reason.',
    when: 'A few days before the offer expires',
    stages: ['offer'],
    subject: 'My answer on the {{role}} offer',
    variables: [
      day('deadline', 'Deadline now'),
      day('new_deadline', 'Date you need', { defaultValue: '@today+10b' }),
      detail('reason', 'Reason', 'I am finishing one other process', {
        options: picks(
          'I am finishing one other process and want to compare fairly',
          'I am still waiting for the benefits documents',
          'my family and I need to talk through the move',
        ),
      }),
    ],
    body: `Hi {{contact}},

My answer on the {{role}} offer is due on ${onDay('deadline')}. I would like to ask for more time, until ${onDay('new_deadline')}, because {{reason}}.

I would rather take a few more days and give you a firm yes or no than rush and change my mind later.

If the date cannot move, please tell me and I will decide by the original deadline.

Thank you,
{{myName}}`,
  },
  {
    id: 'offer/questions',
    family: 'offer',
    kind: 'email',
    title: 'Questions about the offer',
    description: 'Tick what is unclear and leave out the rest.',
    when: 'Before you negotiate',
    stages: ['offer'],
    subject: 'A few questions about the {{role}} offer',
    variables: [
      include('ask_equity', 'Equity'),
      include('ask_bonus', 'Bonus'),
      include('ask_health', 'Health cover and retirement'),
      include('ask_time_off', 'Time off and remote work'),
      include('ask_review', 'Pay reviews', false),
      detail('other_question', 'One more question', 'Who owns work I do in my own time?', {
        optional: true,
      }),
    ],
    body: `Hi {{contact}},

Thank you for sending the offer. Before I decide, could you help me with these questions?

{{#if ask_equity}}
• Equity: how many shares, when do they vest, what do they cost to buy, and when was the company last valued?
{{/if}}
{{#if ask_bonus}}
• Bonus: what does it depend on, and how much was paid last year?
{{/if}}
{{#if ask_health}}
• Benefits: what do employees pay for health cover, and do you add to a retirement plan?
{{/if}}
{{#if ask_time_off}}
• Time: how many days off do people take in practice, and which days are in the office?
{{/if}}
{{#if ask_review}}
• Reviews: when would my pay first be reviewed?
{{/if}}
{{#if other_question}}
• {{other_question}}
{{/if}}

A short call works too, if that is easier for you.

Thank you for your help,
{{myName}}`,
  },
  {
    id: 'offer/negotiate-base',
    family: 'offer',
    kind: 'email',
    title: 'Asking for more base pay',
    description: 'One number, one reason, and a clear yes if you get it.',
    stages: ['offer'],
    subject: 'Re: {{role}} offer',
    variables: [
      detail('looking_forward', 'What you look forward to', 'building the mobile app'),
      TARGET_PAY,
      choice('reason', 'Your main reason', {
        market: 'Pay for similar roles',
        experience: 'My experience',
        scope: 'The role is bigger than posted',
      }),
      detail('market_source', 'Where the numbers come from', 'three postings in Berlin'),
      detail('experience', 'Experience that supports it', 'I have led two launches like this one'),
      detail('scope', 'What was added to the role', 'managing two people'),
      day('start_date', 'Start date you can offer', { optional: true }),
    ],
    body: `Hi {{contact}},

Thank you for the offer. I look forward to {{looking_forward}} with the team.

I would like to talk about one point, the base pay. I am asking for {{target_pay}}.

${untilPicked('reason')}
{{#if reason is "market"}}
That is in line with what I found for similar roles, based on {{market_source}}.
{{/if}}
{{#if reason is "experience"}}
I believe my experience supports it: {{experience}}.
{{/if}}
{{#if reason is "scope"}}
The role has grown since the posting. It now includes {{scope}}, and I would like the pay to match.
{{/if}}

If we can agree on this, I will sign right away.{{#if start_date}} I could start on {{start_date | date: "short"}}.{{/if}}

Thank you for considering it,
{{myName}}`,
  },
  {
    id: 'offer/negotiate-competing',
    family: 'offer',
    kind: 'email',
    title: 'When you have another offer',
    description: 'Be honest about it and say what would settle it.',
    stages: ['offer'],
    subject: 'Re: {{role}} offer',
    variables: [
      detail('other_offer', 'What the other offer pays', '$118,000 in base pay'),
      day('answer_by', 'Day you must answer it'),
      detail('why_them', 'Why you prefer this company', 'I would work closer to customers'),
      detail('target', 'What would settle it', '$115,000 in base pay'),
    ],
    body: `Hi {{contact}},

Thank you for the offer. I want to be open with you: I have a second offer with {{other_offer}}, and I need to answer it by ${onDay('answer_by')}.

I would still rather join {{company}}, because {{why_them}}. If you can offer {{target}}, I will accept and stop my other conversations.

Can we talk about it this week?

Thank you,
{{myName}}`,
  },
  {
    id: 'offer/compare-two',
    family: 'offer',
    kind: 'document',
    title: 'Comparing two offers',
    description: 'A one-page note to think with. For you, not to send.',
    when: 'Before you answer either one',
    stages: ['offer'],
    variables: [
      detail('offer_a', 'First company', 'Northwind', { sources: ['company'] }),
      detail('offer_b', 'Second company', 'Contoso'),
      detail('pay_a', 'Yearly pay, first offer', '$110,000 plus 10% bonus'),
      detail('pay_b', 'Yearly pay, second offer', '$118,000, no bonus'),
      detail('work_a', 'The work, first offer', 'own the mobile app with one designer'),
      detail('work_b', 'The work, second offer', 'join a team of nine on search'),
      detail('manager_a', 'The manager, first offer', 'clear about goals, 6 reports'),
      detail('manager_b', 'The manager, second offer', 'new to the company'),
      detail('life_a', 'Daily life, first offer', '3 days in the office, 40 minutes each way'),
      detail('life_b', 'Daily life, second offer', 'fully remote'),
      detail('matters_most', 'What matters most this year', 'learning to lead a small team'),
      detail('worry', 'What still worries you', 'I have not met anyone from the team at Contoso'),
      day('decide_by', 'Decide by', { defaultValue: '@today+3b' }),
    ],
    body: `{{offer_a}} or {{offer_b}}

What matters most to me this year: {{matters_most}}

Pay
• {{offer_a}}: {{pay_a}}
• {{offer_b}}: {{pay_b}}

The work
• {{offer_a}}: {{work_a}}
• {{offer_b}}: {{work_b}}

My manager
• {{offer_a}}: {{manager_a}}
• {{offer_b}}: {{manager_b}}

Daily life
• {{offer_a}}: {{life_a}}
• {{offer_b}}: {{life_b}}

What still worries me: {{worry}}
Who can answer that before I decide?

I will decide by ${onDay('decide_by')}. If both paid the same, I would choose:`,
  },
  {
    id: 'offer/negotiate-terms',
    family: 'offer',
    kind: 'email',
    title: 'Asking for something besides pay',
    description: 'Start date, sign-on bonus, title, equity or time off.',
    stages: ['offer'],
    subject: 'Re: {{role}} offer',
    variables: [
      choice('ask', 'What you are asking for', {
        bonus: 'A sign-on bonus',
        start: 'A later start date',
        equity: 'More equity',
        title: 'A different title',
        days: 'More days off',
      }),
      detail('amount', 'Bonus you want', '$8,000'),
      detail('equity', 'Equity you want', '0.3%'),
      detail('days_off', 'Days off you want', '28'),
      detail('leaving_behind', 'What you give up by leaving', 'a bonus paid in March'),
      day('start_date', 'Start date you want'),
      detail('start_reason', 'Why that date', 'I have a trip that is already paid for'),
      detail('new_title', 'Title you want', 'Senior product designer'),
    ],
    body: `Hi {{contact}},

Thank you for the offer. The base pay works for me, and there is one other thing I would like to ask for.

${untilPicked('ask')}
{{#if ask is "bonus"}}
If I leave now, I lose {{leaving_behind}}. Would you consider a sign-on bonus of {{amount}} to make up for it?
{{/if}}
{{#if ask is "start"}}
Could I start on ${onDay('start_date')}? {{start_reason | capitalize}}.
{{/if}}
{{#if ask is "equity"}}
I plan to stay for the long run, so I would like a larger share: {{equity}} in total. Is there room for that?
{{/if}}
{{#if ask is "title"}}
The work we discussed matches what I know as {{new_title}}. Could the offer carry that title?
{{/if}}
{{#if ask is "days"}}
Could the offer include {{days_off}} days off a year? It would match what I have today.
{{/if}}

With this settled, I am ready to sign.

Best,
{{myName}}`,
  },
  {
    id: 'offer/negotiate-remote',
    family: 'offer',
    kind: 'email',
    title: 'Asking for more remote days',
    description: 'Suggest a trial so it is easy to say yes.',
    stages: ['offer', 'interviewing'],
    subject: 'Working days for the {{role}} role',
    variables: [
      detail('office_now', 'What they asked for', 'four days in the office'),
      detail('office_want', 'What you want', 'two days in the office', {
        options: picks(
          'one day in the office',
          'two days in the office',
          'one week a month in the office',
        ),
      }),
      detail('proof', 'How it worked before', 'I have led a team this way for two years'),
      detail('trial', 'Trial period', 'three months', {
        defaultValue: 'three months',
        options: picks('one month', 'three months', 'six months'),
      }),
    ],
    body: `Hi {{contact}},

I am close to a yes on the {{role}} role. The last open point for me is where I work. The offer says {{office_now}}, and I am asking for {{office_want}}.

I know I can do the job well this way: {{proof}}. I would still come in for the days when the team plans together, and whenever something needs me there.

We could try it for {{trial}} and then look at it together. If it does not work for the team, we change it.

Would you be open to that?

Thank you,
{{myName}}`,
  },
  {
    id: 'offer/accept',
    family: 'offer',
    kind: 'email',
    title: 'Accepting an offer',
    description: 'Repeat the main terms so nothing gets lost.',
    stages: ['offer', 'accepted'],
    subject: 'Accepting the {{role}} offer',
    variables: [
      detail('base_pay', 'Agreed base pay', '$112,000 a year'),
      detail('other_terms', 'Other agreed terms', 'a 10% bonus and two remote days', {
        optional: true,
      }),
      day('start_date', 'Agreed start date'),
      include('ask_paperwork', 'Ask what they need from you'),
      TONE,
    ],
    body: `Hi {{contact}},

{{#if tone is "warm"}}
Yes! I am very happy to accept the {{role}} role at {{company}}.
{{else}}
I am pleased to accept the {{role}} role at {{company}}.
{{/if}}

To confirm what we agreed: base pay of {{base_pay}}{{#if other_terms}}, {{other_terms}}{{/if}}, and a start date of ${onDay('start_date')}.

{{#if ask_paperwork}}
Which documents do you need from me, and by when?
{{/if}}

Thank you for a good process. I look forward to working with you.

Best regards,
{{myName}}`,
  },
  {
    id: 'offer/decline',
    family: 'offer',
    kind: 'email',
    title: 'Declining an offer',
    description: 'Short, clear and kind. You owe them no long reason.',
    stages: ['offer'],
    subject: 'Re: {{role}} offer',
    variables: [
      detail('reason', 'Reason', 'I have accepted another role', {
        options: picks(
          'I have accepted another role',
          'I have decided to stay in my current job',
          'the pay is too far from what I need',
          'the timing is not right for my family',
        ),
      }),
      detail('liked', 'What you liked', 'how carefully the team prepared each conversation'),
      include('stay_in_touch', 'Offer to stay in touch'),
    ],
    body: `Hi {{contact}},

Thank you for the offer and for the time everyone gave me. This was not an easy choice, but I will not be accepting, because {{reason}}.

I will remember {{liked}}.{{#if stay_in_touch}} I would like to stay in touch, and I would be glad to talk again if our paths cross.{{/if}}

I wish you and the team all the best,
{{myName}}`,
  },
  {
    id: 'offer/contract-to-permanent',
    family: 'offer',
    kind: 'email',
    title: 'Contractor asking to go permanent',
    description: 'Show what you have done and ask for a decision date.',
    when: '6 to 8 weeks before the contract ends',
    stages: ['offer', 'accepted'],
    subject: 'Joining {{company}} permanently',
    variables: [
      day('contract_end', 'Contract end date'),
      detail('delivered', 'What you have delivered', 'the new onboarding, live since May'),
      detail('would_own', 'What you would take on', 'the whole sign-up flow'),
      detail('expected_pay', 'Pay you expect', '$98,000 a year', { optional: true }),
      day('decide_by', 'Date you need an answer', { defaultValue: '@today+10b' }),
    ],
    body: `Hi {{contact}},

My contract ends on ${onDay('contract_end')}, and I would like to stay as a permanent member of the team.

Since I started, I have delivered {{delivered}}. As a permanent employee, I would take on {{would_own}}, so that the knowledge stays with the team.

{{#if expected_pay}}
For the permanent role I am looking for {{expected_pay}} in base pay.
{{/if}}

Is this possible in your plan for the year? An answer by ${onDay('decide_by')} would help me, because I will need to look at other contracts after that.

Thank you,
{{myName}}`,
  },
  {
    id: 'offer/freelance-rate',
    family: 'offer',
    kind: 'email',
    title: 'Replying with your freelance rate',
    description: 'The rate, what it covers, and when you can start.',
    when: 'A client asks what you charge',
    subject: 'Re: {{project | capitalize}}',
    variables: [
      detail('project', 'The project', 'the website redesign'),
      choice(
        'pricing',
        'How you charge',
        { hour: 'By the hour', day: 'By the day', project: 'Fixed price' },
        { defaultValue: 'day' },
      ),
      detail('rate', 'Your rate', '$520', { remember: true }),
      detail('included', 'What it covers', 'design, two rounds of changes and handover files'),
      detail('not_included', 'What it does not cover', 'photos and translation', {
        optional: true,
      }),
      day('can_start', 'When you can start'),
      day('valid_until', 'Price valid until', { defaultValue: '@today+30d' }),
    ],
    body: `Hi {{contact}},

Thank you for telling me about {{project}}. I would like to do it.

{{#if pricing is "hour"}}
My rate is {{rate}} an hour. I send a list of hours every Friday, so the cost never surprises you.
{{/if}}
{{#if pricing is "day"}}
My rate is {{rate}} a day. I will confirm the number of days with you before I start.
{{/if}}
{{#if pricing is "project"}}
The price for the whole project is {{rate}}. It changes only if the work changes, and I will ask you first.
{{/if}}

That covers {{included}}.{{#if not_included}} It does not cover {{not_included}}.{{/if}}

I can start on ${onDay('can_start')}. This price is good until {{valid_until | date: "short"}}.

Shall I send a short agreement?

Best,
{{myName}}`,
  },
  {
    id: 'offer/start-date',
    family: 'offer',
    kind: 'email',
    title: 'Agreeing on a start date',
    description: 'Work back from your notice period.',
    when: 'After you accept, before you resign',
    stages: ['offer', 'accepted'],
    subject: 'Start date for the {{role}} role',
    variables: [
      NOTICE_PERIOD,
      day('earliest', 'Earliest day you can start'),
      include('need_signed', 'Ask for the signed contract first'),
    ],
    body: `Hi {{contact}},

I can start as {{role}} on ${onDay('earliest')}. My notice period is {{notice_period}}, and that leaves me time to hand over my work properly.

{{#if need_signed}}
I will give notice as soon as I have the contract signed by both of us. When can I expect it?
{{/if}}

Is there anything I should read or set up before my first day?

Best,
{{myName}}`,
  },
];
