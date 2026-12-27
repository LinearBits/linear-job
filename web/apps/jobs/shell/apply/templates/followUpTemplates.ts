import type { WrittenTemplate } from './jobTemplateTypes';
import { IN_PROGRESS_TEMPLATES } from './inProgressTemplates';
import {
  AVAILABILITY,
  PORTFOLIO,
  RESUME_LINK,
  TONE,
  choice,
  day,
  detail,
  include,
  onDay,
  pastDay,
  picks,
  untilPicked,
} from './templateVariables';

export const FOLLOW_UP_TEMPLATES: readonly WrittenTemplate[] = [
  {
    id: 'follow-up/one-week',
    family: 'follow_up',
    kind: 'email',
    title: 'Checking in after applying',
    description: 'A short nudge that restates your fit in one line.',
    when: '7 to 10 days after applying',
    stages: ['applied'],
    subject: 'Following up on my {{role}} application',
    variables: [
      pastDay('applied_on', 'Date you applied'),
      detail('requirement', 'What the posting asks for', 'experience running design systems'),
      detail('project', 'Where you did it', 'the checkout redesign at Northwind'),
      TONE,
    ],
    body: `Hi {{contact | default: "there"}},

I applied for the {{role}} role at {{company}} on {{applied_on | date: "short"}} and want to make sure my application reached the team.

{{#if tone is "warm"}}
The part of the posting that stayed with me was {{requirement}}. I did this kind of work on {{project}}, and I would enjoy doing more of it with your team.
{{else}}
The posting asks for {{requirement}}. I did this work on {{project}}, so I believe the fit is close.
{{/if}}

Is there anything else I can send to help with your review?

Thank you,
{{myName}}`,
  },
  {
    id: 'follow-up/second',
    family: 'follow_up',
    kind: 'email',
    title: 'Second follow-up',
    description: 'A polite check that adds one new detail.',
    when: 'About 2 weeks after the first follow-up',
    stages: ['applied'],
    subject: 'Re: {{role}} application',
    variables: [
      pastDay('last_wrote', 'Date of your last message'),
      detail('new_result', 'What is new since then', 'finished a certification in cloud security'),
      detail('team_priority', 'Why it matters to them', 'the cloud move named in the posting'),
    ],
    body: `Hi {{contact | default: "there"}},

I wrote {{last_wrote | date: "relative"}} about the {{role}} role at {{company}}, and I am still interested.

Since then, I {{new_result}}. I think it would help with {{team_priority}}.

If the role is filled or the timing has changed, please let me know so I can plan. One line is enough.

Best regards,
{{myName}}`,
  },
  {
    id: 'follow-up/after-interview',
    family: 'follow_up',
    kind: 'email',
    title: 'Checking in after the interview',
    description: 'Ask about next steps once the promised date has passed.',
    when: 'A day or two after the date they gave you',
    stages: ['interviewing'],
    subject: 'Next steps for the {{role}} role',
    variables: [
      pastDay('interview_day', 'Interview date'),
      pastDay('promised_day', 'Date they said you would hear back', { optional: true }),
      detail('topic', 'Something you talked about', 'how the team plans its releases'),
    ],
    body: `Hi {{contact}},

Thank you again for the conversation on {{interview_day | date: "short"}}. I have kept thinking about {{topic}}.

{{#if promised_day}}
You expected to have news by {{promised_day | date: "short"}}, so I am checking in on the next steps for the {{role}} role.
{{else}}
Do you have an update on the next steps for the {{role}} role?
{{/if}}

I am still very interested, and I can send anything else that would help you decide.

Best,
{{myName}}`,
  },
  {
    id: 'follow-up/new-update',
    family: 'follow_up',
    kind: 'email',
    title: 'Sharing a relevant update',
    description: 'A new result, another offer or a change in your availability.',
    when: 'When something important changes',
    stages: ['applied', 'interviewing'],
    subject: 'An update on my {{role}} application',
    variables: [
      choice('update', 'What changed', {
        result: 'A new result',
        offer: 'Another offer',
        availability: 'My availability',
      }),
      detail('new_result', 'Your new result', 'launched the billing service I described'),
      day('answer_by', 'Date you must answer the other offer'),
      detail('new_availability', 'What changed', 'I can now start in the first week of March'),
    ],
    body: `Hi {{contact | default: "there"}},

I have a short update on my application for the {{role}} role.

${untilPicked('update')}
{{#if update is "result"}}
Since we last spoke, I {{new_result}}. It is close to the work in your posting, so I wanted you to have it while you decide.
{{/if}}
{{#if update is "offer"}}
I have an offer from another company and need to answer by ${onDay('answer_by')}. I would like to finish your process before I decide. Is there a way to reach a decision by then?
{{/if}}
{{#if update is "availability"}}
{{new_availability}}. Everything else in my application is the same.
{{/if}}

I am still interested in joining {{company}}, and I would be glad to talk if it helps.

Thank you,
{{myName}}`,
  },
  {
    id: 'follow-up/recruiter-interested',
    family: 'follow_up',
    kind: 'email',
    title: 'Reply to a recruiter: interested',
    description: 'Say yes, give times, and ask what you need to know.',
    when: 'A recruiter writes to you about a role',
    stages: ['saved'],
    subject: 'Re: {{role}} at {{company}}',
    variables: [
      detail('experience', 'Your experience in one line', 'six years building payment systems'),
      detail('recent_work', 'What you do now', 'the fraud checks at Contoso'),
      AVAILABILITY,
      include('ask_pay', 'Ask for the pay range'),
      include('ask_team', 'Ask about the team', false),
    ],
    body: `Hi {{contact}},

Thank you for writing. The {{role}} role at {{company}} sounds like a good match. I have {{experience}}, and I currently work on {{recent_work}}.

I can talk {{availability}}.

{{#if ask_pay}}
Before we speak, could you share the pay range?
{{/if}}
{{#if ask_team}}
Which team is this role on, and who would I report to?
{{/if}}

Best,
{{myName}}`,
  },
  {
    id: 'follow-up/recruiter-not-now',
    family: 'follow_up',
    kind: 'email',
    title: 'Reply to a recruiter: not right now',
    description: 'Say no and leave a clear reason to write again.',
    when: 'The timing or the role is not right',
    stages: ['saved'],
    subject: 'Re: {{role}} at {{company}}',
    variables: [
      detail('next_interest', 'What would interest you', 'staff roles on a platform team'),
      detail('check_back', 'When to check back', 'after the summer', {
        optional: true,
        options: picks('in about three months', 'in about six months', 'next year'),
      }),
    ],
    body: `Hi {{contact}},

Thank you for thinking of me for the {{role}} role. I am not looking to move right now.

I would like to stay in touch, though. Roles that would interest me later are {{next_interest}}.{{#if check_back}} Please feel free to write again {{check_back}}.{{/if}}

Good luck with the search,
{{myName}}`,
  },
  {
    id: 'follow-up/withdraw',
    family: 'follow_up',
    kind: 'email',
    title: 'Withdrawing an application',
    description: 'Close it politely and early, so they can move on.',
    when: 'As soon as you are sure',
    stages: ['applied', 'interviewing'],
    subject: 'Withdrawing from the {{role}} process',
    variables: [
      detail('reason', 'Reason', 'I have accepted another offer', {
        options: picks(
          'I have accepted another offer',
          'I have decided to stay in my current job',
          'the role is not the right fit for me',
        ),
      }),
      detail('liked', 'Something you liked', 'how openly the team talked about its plans', {
        optional: true,
      }),
    ],
    body: `Hi {{contact | default: "there"}},

I am withdrawing from the {{role}} process because {{reason}}.

Thank you for the time you and the team spent with me.{{#if liked}} I liked {{liked}}.{{/if}} I hope we can speak again about another role in the future.

Best regards,
{{myName}}`,
  },
  ...IN_PROGRESS_TEMPLATES,
  {
    id: 'follow-up/feedback-request',
    family: 'follow_up',
    kind: 'email',
    title: 'Asking for feedback after a rejection',
    description: 'Thank them and ask one question that is easy to answer.',
    when: 'Within a week of hearing no',
    stages: ['rejected'],
    subject: 'Thank you, and one question',
    variables: [
      detail('feedback_topic', 'What you want to know about', 'the system design round', {
        options: picks(
          'my technical answers',
          'how I explained my past work',
          'the take-home exercise',
          'my level of experience',
        ),
      }),
      include('future_roles', 'Ask to be considered for later roles'),
    ],
    body: `Hi {{contact}},

Thank you for telling me, and for the time the team spent on my interviews for the {{role}} role.

If you can share it, I have one question. How did {{feedback_topic}} come across, and what would have made it stronger? Even one sentence would help me prepare for my next interview.

{{#if future_roles}}
If a similar role opens at {{company}}, I would be glad to hear from you.
{{/if}}

Best,
{{myName}}`,
  },
  {
    id: 'follow-up/stay-in-touch',
    family: 'follow_up',
    kind: 'email',
    title: 'After a no: staying in touch',
    description: 'A short reply that keeps you on their list.',
    when: 'The same week you hear no',
    stages: ['rejected'],
    subject: 'Thank you, and staying in touch',
    variables: [
      detail('learned', 'What you learned about them', 'how small teams own a whole product'),
      detail('good_fit', 'A role that would suit you', 'a mid-level role on the data team'),
      { ...PORTFOLIO, optional: true },
    ],
    body: `Hi {{contact}},

Thank you for letting me know. I am disappointed, but I am glad I got to learn {{learned}}.

{{company}} is still a place where I would like to work. If you open {{good_fit}}, please keep me in mind.

{{#if my_portfolio}}
You can always find my recent work here: {{my_portfolio}}
{{/if}}

I wish you and the new {{role}} a good start.

Best,
{{myName}}`,
  },
  {
    id: 'follow-up/career-fair',
    family: 'follow_up',
    kind: 'email',
    title: 'Following up after a career fair',
    description: 'Remind them who you are before they meet the pile of résumés.',
    when: 'Within 2 days of the event',
    stages: ['saved', 'applied'],
    subject: 'We met at {{event}}',
    variables: [
      detail('event', 'Name of the event', 'the Cairo Tech Career Day'),
      detail('talked_about', 'What you talked about', 'your new office and the graduate program'),
      detail('strength', 'Why you fit, in one line', 'I built two apps that my campus uses'),
      include('applied', 'I have already applied', false),
      RESUME_LINK,
    ],
    body: `Hi {{contact}},

It was good to meet you at {{event}}. We talked about {{talked_about}}.

I am interested in the {{role}} role at {{company}}. {{strength}}.

{{#if resume_link}}
My résumé is here: {{resume_link}}
{{/if}}

{{#if applied}}
I have sent my application through your careers page.
{{else}}
Should I apply through your careers page, or is there a better way?
{{/if}}

Thank you for your time that day,
{{myName}}`,
  },
  {
    id: 'follow-up/pay-range',
    family: 'follow_up',
    kind: 'email',
    title: 'Asking for the pay range before a call',
    description: 'Check that you are close on pay before anyone spends an hour.',
    when: 'The posting shows no pay',
    stages: ['saved', 'applied'],
    subject: 'Re: {{role}} at {{company}}',
    variables: [
      detail('interest', 'What interests you', 'the chance to lead a small team'),
      detail('my_range', 'Your range, if you want to share it', '$95,000 to $110,000', {
        optional: true,
        sources: ['salary_expectation'],
      }),
      AVAILABILITY,
    ],
    body: `Hi {{contact}},

Thank you for the details on the {{role}} role. I am interested, mainly because of {{interest}}.

Could you share the pay range before we book a call? I want to be sure we are close, so that we both use the time well.{{#if my_range}} I am looking for {{my_range}} in base pay.{{/if}}

If the numbers fit, I can talk {{availability}}.

Best,
{{myName}}`,
  },
  {
    id: 'follow-up/visa-question',
    family: 'follow_up',
    kind: 'email',
    title: 'Asking about visa sponsorship',
    description: 'Find out early, and say exactly what you need.',
    when: 'Before the first interview',
    stages: ['saved', 'applied'],
    subject: 'Question about sponsorship for the {{role}} role',
    variables: [
      detail('current_status', 'Your status today', 'a student visa that ends in August'),
      detail('need', 'What you would need', 'a work visa sponsored by my employer', {
        options: picks(
          'a work visa sponsored by my employer',
          'a transfer of my current work visa',
          'no sponsorship now, but a renewal in the future',
        ),
      }),
      detail('timing', 'By when', 'before September'),
    ],
    body: `Hi {{contact | default: "there"}},

I am interested in the {{role}} role at {{company}} and have one question before we go further.

I am on {{current_status}}. To work with you, I would need {{need}} {{timing}}. Is that something {{company}} can support for this role?

If it is not, I understand, and I would rather know now than use your time. If it is, I am happy to share the details with whoever handles this on your side.

Thank you,
{{myName}}`,
  },
  {
    id: 'follow-up/relocation-question',
    family: 'follow_up',
    kind: 'email',
    title: 'Asking about relocation',
    description: 'What they cover, and how soon you would need to move.',
    when: 'The role is in another city or country',
    stages: ['saved', 'applied', 'interviewing'],
    subject: 'Relocation for the {{role}} role',
    variables: [
      detail('from_city', 'Where you live now', 'Alexandria', { sources: ['my_location'] }),
      detail('to_city', 'Where the job is', 'Berlin', { sources: ['job_location'] }),
      detail('move_time', 'How long you need to move', 'about two months', {
        options: picks('about one month', 'about two months', 'about three months'),
      }),
      include('ask_remote', 'Ask to start remotely', false),
    ],
    body: `Hi {{contact | default: "there"}},

I live in {{from_city}}, and I am ready to move to {{to_city}} for the {{role}} role. I would need {{move_time}} to do it well.

Could you tell me how {{company}} supports people who move? I would like to know:

• What you pay for, such as travel, shipping and a first place to stay
• Whether you pay up front or refund the costs
• The latest date I would need to be in {{to_city}}
{{#if ask_remote}}
• Whether I could start remotely while I arrange the move
{{/if}}

Thank you,
{{myName}}`,
  },
  {
    id: 'follow-up/fix-application',
    family: 'follow_up',
    kind: 'email',
    title: 'Fixing a mistake in your application',
    description: 'Correct it in two lines, without a long apology.',
    when: 'As soon as you notice',
    stages: ['applied'],
    subject: 'Correction to my {{role}} application',
    variables: [
      detail('mistake', 'What was wrong', 'the end date of my last job was wrong', {
        options: picks(
          'I attached an old version of my résumé',
          'the link to my portfolio was broken',
          'my phone number was wrong',
        ),
      }),
      detail('correct', 'What is right', 'the correct date is June 2026'),
      detail('corrected_link', 'Link to the corrected file', 'https://example.com/new-resume.pdf', {
        type: 'url',
        help: 'A message cannot carry a file from here.',
        optional: true,
      }),
    ],
    body: `Hi {{contact | default: "there"}},

I applied for the {{role}} role and found a mistake in what I sent: {{mistake}}. {{correct | capitalize}}.

{{#if corrected_link}}
Please use this file instead of the first one: {{corrected_link}}
{{/if}}

I am sorry for the extra step, and thank you for updating it.

Best regards,
{{myName}}`,
  },
  {
    id: 'follow-up/reapply',
    family: 'follow_up',
    kind: 'email',
    title: 'Applying again after an earlier no',
    description: 'Say what has changed since last time.',
    when: '6 months or more after the first try',
    stages: ['saved', 'applied'],
    subject: 'Applying again: {{role}}',
    variables: [
      detail('last_time', 'When you applied before', 'in spring 2026'),
      detail('last_stage', 'How far you got', 'the final interview', {
        options: picks('the first call', 'the technical interview', 'the final interview'),
      }),
      detail('gap_then', 'What was missing then', 'experience with large data sets'),
      detail('since_then', 'What you have done since', 'moved our reports to a 2 TB warehouse'),
    ],
    body: `Hi {{contact | default: "there"}},

I applied to {{company}} {{last_time}} and reached {{last_stage}}. I have now applied for the {{role}} role, and I want to tell you what is different.

Last time, I was missing {{gap_then}}. Since then, I {{since_then}}.

I still want to work with your team, and I think I am ready now. Would you be open to a short call?

Thank you,
{{myName}}`,
  },
  {
    id: 'follow-up/role-on-hold',
    family: 'follow_up',
    kind: 'email',
    title: 'Replying when a role is put on hold',
    description: 'Stay first in line without waiting for them.',
    when: 'They pause or freeze hiring',
    stages: ['applied', 'interviewing', 'no_response'],
    subject: 'Re: {{role}} on hold',
    variables: [
      day('check_in', 'When you will check in again', { defaultValue: '@today+1m' }),
      include('other_team', 'Ask about other teams'),
    ],
    body: `Hi {{contact}},

Thank you for being open about the pause. I know these decisions are often out of your hands.

I am still interested in the {{role}} role. I will keep looking in the meantime, and I will check in again around {{check_in | date: "short"}}. If hiring opens before then, please write to me first.

{{#if other_team}}
Is another team at {{company}} still hiring for similar work?
{{/if}}

Best,
{{myName}}`,
  },
  {
    id: 'follow-up/last-note',
    family: 'follow_up',
    kind: 'email',
    title: 'A last note after no reply',
    description: 'Close the loop yourself and move on.',
    when: 'After two messages with no answer',
    stages: ['applied', 'interviewing', 'no_response'],
    subject: 'Closing the loop on the {{role}} role',
    variables: [
      detail('stage', 'Where things stopped', 'after my interview with the team', {
        options: picks('after my application', 'after our first call', 'after my last interview'),
      }),
    ],
    body: `Hi {{contact | default: "there"}},

I have not heard back {{stage}}, so I will assume the {{role}} role has gone another way. That is fine, and you do not need to reply.

If I am wrong, I am still interested, and a one-line answer is enough to start again.

I wish the team well.

Best,
{{myName}}`,
  },
  {
    id: 'follow-up/decline-interview',
    family: 'follow_up',
    kind: 'email',
    title: 'Declining an interview, staying in touch',
    description: 'Say no to this role and name the one you would say yes to.',
    when: 'They invite you and it is not the right role',
    stages: ['applied', 'interviewing'],
    subject: 'Re: Interview for {{role}}',
    variables: [
      detail('reason', 'Reason', 'the role is more junior than my last one', {
        options: picks(
          'the role is not the right level for me',
          'the location does not work for me',
          'I am far along with another company',
        ),
      }),
      detail('better_role', 'What you would say yes to', 'a senior role that is mostly remote'),
    ],
    body: `Hi {{contact}},

Thank you for the invitation. I have decided not to interview for the {{role}} role because {{reason}}.

I do like what {{company}} is building. If you open {{better_role}}, I would be glad to talk. Would it be all right if I stay in touch with you directly?

Best regards,
{{myName}}`,
  },
];
