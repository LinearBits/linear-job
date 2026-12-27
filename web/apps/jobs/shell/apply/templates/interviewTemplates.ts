import type { WrittenTemplate } from './jobTemplateTypes';
import {
  AVAILABILITY,
  LENGTH,
  TONE,
  choice,
  day,
  detail,
  include,
  onDay,
  pastDay,
  picks,
} from './templateVariables';

const INTERVIEW_TIME = detail('time', 'Time and time zone', '3:00 PM (GMT+2)');

export const INTERVIEW_TEMPLATES: readonly WrittenTemplate[] = [
  {
    id: 'interview/confirm',
    family: 'interview',
    kind: 'email',
    title: 'Confirming an interview',
    description: 'Repeat the time and ask the two questions that matter.',
    when: 'The day you receive the invitation',
    stages: ['interviewing'],
    subject: 'Confirmed: {{role}} interview on {{interview_day | date: "short"}}',
    variables: [
      day('interview_day', 'Interview date'),
      INTERVIEW_TIME,
      choice('place', 'Where it happens', {
        'by video': 'Video call',
        'by phone': 'Phone call',
        'at your office': 'Their office',
      }),
      include('ask_people', 'Ask who you will meet'),
      include('ask_prepare', 'Ask what to prepare'),
    ],
    body: `Hi {{contact}},

Thank you for the invitation. I confirm the interview for the {{role}} role on ${onDay('interview_day')} at {{time}}, {{place}}.

{{#if ask_people}}
Could you tell me who I will be speaking with?
{{/if}}
{{#if ask_prepare}}
Is there anything I should prepare or bring?
{{/if}}

Looking forward to it,
{{myName}}`,
  },
  {
    id: 'interview/reschedule',
    family: 'interview',
    kind: 'email',
    title: 'Asking to move an interview',
    description: 'Apologize once and make the new time easy to pick.',
    when: 'As early as you can',
    stages: ['interviewing'],
    subject: 'New time for the {{role}} interview',
    variables: [
      day('interview_day', 'Interview date now'),
      detail('reason', 'Short reason', 'a family matter came up', {
        options: picks(
          'a family matter came up',
          'I am ill',
          'my current work needs me at that time',
        ),
      }),
      AVAILABILITY,
    ],
    body: `Hi {{contact}},

I am sorry, but I need to move our interview for the {{role}} role on ${onDay('interview_day')} because {{reason}}.

I am free {{availability}}. If none of these work for the team, send me what does and I will make it fit.

Thank you for understanding. I am looking forward to the conversation.

Best,
{{myName}}`,
  },
  {
    id: 'interview/accept-new-time',
    family: 'interview',
    kind: 'email',
    title: 'When they move the interview',
    description: 'Say yes to the new time, or offer another one.',
    when: 'They ask you to reschedule',
    stages: ['interviewing'],
    subject: 'Re: New time for the {{role}} interview',
    variables: [
      choice(
        'answer',
        'Does the new time work?',
        { yes: 'Yes', no: 'No, offer another time' },
        { defaultValue: 'yes' },
      ),
      day('new_day', 'New date'),
      INTERVIEW_TIME,
      AVAILABILITY,
    ],
    body: `Hi {{contact}},

Thank you for letting me know.

{{#if answer is "yes"}}
The new time works for me. I have us down for ${onDay('new_day')} at {{time}}. Please send an updated invitation when you can.
{{else}}
I am not free then, I am sorry. I can do {{availability}}. Would one of those suit the team?
{{/if}}

Best,
{{myName}}`,
  },
  {
    id: 'interview/running-late',
    family: 'interview',
    kind: 'message',
    title: 'Running late or cannot connect',
    description: 'Two lines to send in the moment.',
    when: 'As soon as you know',
    stages: ['interviewing'],
    limit: 300,
    subject: 'Running a few minutes late',
    variables: [
      detail('problem', 'What happened', 'my train is delayed', {
        options: picks(
          'my train is delayed',
          'the video link does not open for me',
          'my internet connection dropped',
        ),
      }),
      detail('minutes', 'How many minutes', '10', { options: picks('5', '10', '15') }),
      detail('my_phone', 'Your phone number', '+20 100 123 4567', {
        type: 'phone',
        optional: true,
        remember: true,
      }),
    ],
    body: `Hi {{contact}}, this is {{myName}}. I am sorry, {{problem}}. I expect to join in {{minutes}} minutes.{{#if my_phone}} If a call is easier, my number is {{my_phone}}.{{/if}}`,
  },
  {
    id: 'interview/adjustments',
    family: 'interview',
    kind: 'email',
    title: 'Asking for an interview adjustment',
    description: 'Say what helps. You do not have to explain why.',
    when: 'As soon as the interview is booked',
    stages: ['interviewing'],
    subject: 'A request for my {{role}} interview',
    variables: [
      detail('adjustment', 'What would help', 'extra time for the written exercise', {
        options: picks(
          'extra time for the written exercise',
          'the questions in writing during the call',
          'a short break between interviews',
          'a room with step-free access',
        ),
      }),
    ],
    body: `Hi {{contact}},

I am looking forward to the interview for the {{role}} role. To do my best, I would like to ask for {{adjustment}}.

Is that possible? If someone else arranges this, please let me know who to write to. I am happy to answer any practical questions.

Thank you,
{{myName}}`,
  },
  {
    id: 'interview/thanks-screen',
    family: 'interview',
    kind: 'email',
    title: 'Thank you after a phone screen',
    description: 'One specific detail shows you were listening.',
    when: 'Within 24 hours',
    stages: ['interviewing'],
    subject: 'Thank you for the call',
    variables: [
      detail('learned', 'Something you learned', 'the team is moving to weekly releases'),
      detail('my_strength', 'What you bring to it', 'I set up weekly releases at my last job'),
      include('next_step', 'Ask about the next step', false),
    ],
    body: `Hi {{contact}},

Thank you for telling me more about the {{role}} role today. I had not known that {{learned}}. {{my_strength | capitalize}}, so it made me more interested.

{{#if next_step}}
Could you remind me what the next step is, and when it is likely to happen?
{{else}}
I am ready for the next step whenever the team is.
{{/if}}

Best,
{{myName}}`,
  },
  {
    id: 'interview/thanks-panel',
    family: 'interview',
    kind: 'email',
    title: 'Thank you to a panel',
    description: 'One note for the group, with a line for each person.',
    when: 'Within 24 hours of the panel',
    stages: ['interviewing'],
    subject: 'Thank you for your time {{interview_day | date: "weekday"}}',
    variables: [
      pastDay('interview_day', 'Interview date', { defaultValue: '@today' }),
      detail('people', 'Who you met', 'Sara, Omar and Lin'),
      detail('first_person', 'First person', 'Sara'),
      detail('first_topic', 'What you talked about with them', 'how you test new features'),
      detail('second_person', 'Second person', 'Omar', { optional: true }),
      detail('second_topic', 'What you talked about with them', 'the move to one design system'),
      include('answer_more', 'Add something you forgot to say', false),
      detail(
        'forgot',
        'What you want to add',
        'the project I mentioned served 40,000 people a day',
      ),
    ],
    body: `Hi {{people}},

Thank you for the time you gave me for the {{role}} role.

{{first_person}}, I enjoyed our talk about {{first_topic}}.{{#if second_person}} {{second_person}}, I keep thinking about {{second_topic}}.{{/if}} The conversations gave me a clear picture of how you work together.

{{#if answer_more}}
One thing I did not say well on the day: {{forgot}}.
{{/if}}

I would be glad to join you, and I can answer any other questions.

Best regards,
{{myName}}`,
  },
  {
    id: 'interview/thanks-manager',
    family: 'interview',
    kind: 'email',
    title: 'Thank you to the hiring manager',
    description: 'Tie your experience to the problem they described.',
    when: 'Within 24 hours',
    stages: ['interviewing'],
    subject: 'Thank you, {{contact}}',
    variables: [
      detail('their_problem', 'The problem they described', 'keeping reports fast as data grows'),
      detail(
        'similar_work',
        'Similar work you have done',
        'cut our report time from 40 seconds to 3',
      ),
      detail('first_step', 'What you would do first', 'measure where the time goes'),
      LENGTH,
      TONE,
    ],
    body: `Hi {{contact}},

{{#if tone is "warm"}}
Thank you for such an open conversation about the {{role}} role. I left it even more interested than before.
{{else}}
Thank you for speaking with me about the {{role}} role.
{{/if}}

You said the team is working on {{their_problem}}. In a similar situation, I {{similar_work}}.

{{#if length is "full"}}
If I joined, I would first {{first_step}}, share what I found with the team, and agree with you on what to change first.

If it would help, I can write this up in one page.
{{/if}}

I hope we get to work on it together.

Best,
{{myName}}`,
  },
  {
    id: 'interview/take-home-questions',
    family: 'interview',
    kind: 'email',
    title: 'Clarifying a take-home exercise',
    description: 'Ask everything once, before you start.',
    when: 'After you read the brief, before you begin',
    stages: ['interviewing'],
    subject: 'Questions about the {{role}} exercise',
    variables: [
      detail('question_one', 'First question', 'May I use an open-source library?'),
      detail('question_two', 'Second question', 'Should it work on a phone?', { optional: true }),
      detail('assumption', 'What you will assume', 'the data fits in memory', { optional: true }),
      day('send_by', 'When you plan to send it', { defaultValue: '@today+5b' }),
    ],
    body: `Hi {{contact}},

I have read the exercise for the {{role}} role. Before I start, I would like to check:

• {{question_one}}
{{#if question_two}}
• {{question_two}}
{{/if}}

{{#if assumption}}
Unless you tell me otherwise, I will assume {{assumption}}.
{{/if}}

I plan to send my work by ${onDay('send_by')}. Please tell me if you need it sooner.

Thank you,
{{myName}}`,
  },
  {
    id: 'interview/take-home-submit',
    family: 'interview',
    kind: 'email',
    title: 'Sending in a take-home exercise',
    description: 'Help them open it, run it and read it in the right order.',
    when: 'When you hand in your work',
    stages: ['interviewing'],
    subject: '{{role}} exercise: {{myName}}',
    variables: [
      detail('work_link', 'Link to your work', 'https://example.com/exercise', { type: 'url' }),
      detail('start_here', 'What to look at first', 'the README, then the search page'),
      detail('choice_made', 'The main choice you made', 'I kept one table instead of three'),
      detail('choice_why', 'Why you made it', 'it keeps the queries simple at this size'),
      detail('next', 'What you would do with more time', 'add tests for slow connections'),
      detail('hours', 'Hours you spent', '4', { type: 'number', optional: true }),
    ],
    body: `Hi {{contact}},

Here is my work for the {{role}} exercise: {{work_link}}

A good place to start is {{start_here}}.

The main choice I made: {{choice_made}}, because {{choice_why}}.

With more time, I would {{next}}.{{#if hours}} I spent about {{hours}} hours on it.{{/if}}

I would enjoy talking through it. If anything does not open, please let me know and I will fix it the same day.

Best,
{{myName}}`,
  },
  {
    id: 'interview/take-home-more-time',
    family: 'interview',
    kind: 'email',
    title: 'Asking for more time on an exercise',
    description: 'Give a new date and what you can send now.',
    when: 'At least a day before it is due',
    stages: ['interviewing'],
    subject: 'New date for the {{role}} exercise',
    variables: [
      day('due_day', 'Due date now'),
      day('new_day', 'Date you can send it', { defaultValue: '@today+3b' }),
      detail('reason', 'Short reason', 'work took more of this week than I planned'),
      detail('partial', 'What you could send now', 'the working first half', { optional: true }),
    ],
    body: `Hi {{contact}},

The exercise is due on ${onDay('due_day')}. I would like to ask for a little more time because {{reason}}.

I can send it by ${onDay('new_day')}.{{#if partial}} If it helps your planning, I can send {{partial}} today.{{/if}}

Would that be all right? If the date is fixed, please tell me and I will send what I have.

Thank you,
{{myName}}`,
  },
  {
    id: 'interview/panel-prep',
    family: 'interview',
    kind: 'email',
    title: 'Asking how the final round works',
    description: 'Know the people, the format and what they want to learn.',
    when: 'A few days before the final round',
    stages: ['interviewing'],
    subject: 'Preparing for the {{role}} final round',
    variables: [
      day('interview_day', 'Date of the final round'),
      include('ask_format', 'Ask about the format'),
      include('ask_criteria', 'Ask what they want to learn about you'),
      include('ask_costs', 'Ask about travel costs', false),
    ],
    body: `Hi {{contact}},

I am preparing for the final round on ${onDay('interview_day')} and want to use the time well. Could you help me with a few details?

• Who will I meet, and what do they work on?
{{#if ask_format}}
• What is the format of each part, and how long does it last?
{{/if}}
{{#if ask_criteria}}
• What does the team still want to learn about me?
{{/if}}
{{#if ask_costs}}
• How should I book travel, and what do you cover?
{{/if}}

Thank you,
{{myName}}`,
  },
  {
    id: 'interview/questions-recruiter',
    family: 'interview',
    kind: 'snippet',
    group: 'Questions to ask',
    title: 'Questions for a recruiter',
    description: 'Process, pay and what matters most.',
    stages: ['interviewing', 'applied'],
    variables: [
      include('ask_pay', 'Pay'),
      include('ask_remote', 'Where and when people work'),
      include('ask_visa', 'Visa sponsorship', false),
      include('ask_opening', 'Why the role is open'),
    ],
    body: `• What are the steps from here, and how long does each one take?
{{#if ask_pay}}
• What is the pay range for this role, and what else is in the package?
{{/if}}
{{#if ask_remote}}
• How many days are people in the office, and which hours does the team share?
{{/if}}
{{#if ask_visa}}
• Does {{company}} sponsor work visas for this role?
{{/if}}
{{#if ask_opening}}
• Is this a new role, or did someone leave?
{{/if}}
• What has been missing in the people you have met so far?`,
  },
  {
    id: 'interview/questions-manager',
    family: 'interview',
    kind: 'snippet',
    group: 'Questions to ask',
    title: 'Questions for the hiring manager',
    description: 'Priorities, how success is judged, and how the team works.',
    stages: ['interviewing'],
    body: `• What should the new {{role}} have done by the end of the first three months?
• What is the hardest problem the team has right now?
• How will you know after a year that this hire went well?
• Who decides what the team works on next?
• How do you give feedback, and how often do you meet one to one?
• What made you stay at {{company}}?`,
  },
  {
    id: 'interview/questions-team',
    family: 'interview',
    kind: 'snippet',
    group: 'Questions to ask',
    title: 'Questions for future teammates',
    description: 'How the work gets done day to day.',
    stages: ['interviewing'],
    body: `• What did you work on yesterday?
• How does a piece of work go from an idea to finished?
• Who reviews your work, and how long does it usually take?
• What happens when something breaks or a deadline moves?
• What would you change about how the team works?
• What helped you most in your first month?`,
  },
  {
    id: 'interview/tell-me-about-yourself',
    family: 'interview',
    kind: 'snippet',
    group: 'Speaking notes',
    title: '“Tell me about yourself”',
    description: 'Now, before, next. About one minute out loud.',
    stages: ['interviewing'],
    variables: [
      detail('current_title', 'Your title now', 'product designer', {
        sources: ['my_role'],
        remember: true,
      }),
      detail('current_company', 'Where you work', 'Contoso', {
        sources: ['my_company'],
        remember: true,
      }),
      detail('focus', 'What you focus on', 'the checkout and payment screens'),
      detail('result', 'One recent result', 'cut failed payments by a third'),
      detail('before', 'What you did before', 'worked in customer support for three years'),
      detail('lesson', 'What it taught you', 'to listen before I design'),
      detail('next', 'What you want next', 'own a product area from research to launch'),
      detail('why_them', 'Why this company', 'your team talks to customers every week'),
    ],
    body: `Now: I am a {{current_title}} at {{current_company}}, where I look after {{focus}}. Recently I {{result}}.

Before: I {{before}}. It taught me {{lesson}}.

Next: I want to {{next}}. That is why the {{role}} role caught my eye, and {{company}} in particular because {{why_them}}.`,
  },
  {
    id: 'interview/star-story',
    family: 'interview',
    kind: 'snippet',
    group: 'Speaking notes',
    title: 'One story for a “tell me about a time” question',
    description: 'Situation, task, action, result, on one card.',
    when: 'Prepare three of these before any interview',
    stages: ['interviewing'],
    variables: [
      detail('question', 'The question it answers', 'a time you disagreed with a teammate', {
        options: picks(
          'a time you disagreed with a teammate',
          'a time something went wrong',
          'a time you led without being the manager',
          'a time you had to learn something fast',
        ),
      }),
      detail('situation', 'What was going on', 'our release was two weeks late'),
      detail('task', 'What was yours to do', 'decide what we could leave out'),
      detail('action', 'What you did', 'asked sales which three features customers waited for'),
      detail('result', 'How it ended', 'we shipped on time with those three'),
      detail('lesson', 'What you would do again', 'ask that question at the start'),
    ],
    body: `Question: {{question}}

Situation: {{situation}}
My task: {{task}}
What I did: {{action}}
Result: {{result}}
What I learned: {{lesson}}`,
  },
  {
    id: 'interview/30-60-90',
    family: 'interview',
    kind: 'document',
    title: '30-60-90 day plan',
    description: 'One page for a final round or a talk with the manager.',
    stages: ['interviewing', 'offer'],
    variables: [
      detail('people', 'Who you would meet first', 'support, sales and the data team'),
      detail('learn', 'What you would learn', 'the billing system and how it is released'),
      detail('first_fix', 'A small first change', 'a clearer error on failed payments'),
      detail('first_project', 'First project you would own', 'the new invoice page'),
      detail('success', 'How you would measure it', 'fewer support tickets about invoices'),
      detail('outcome', 'What would be done by day 90', 'the invoice page live for every customer'),
      detail('share', 'What you would share', 'a short review of what worked'),
    ],
    body: `{{role}} at {{company}}: my first 90 days

Days 1 to 30: learn
• Meet {{people}} and ask what they need most
• Learn {{learn}}
• Finish {{first_fix}}

Days 31 to 60: contribute
• Take over {{first_project}}
• Agree with my manager on how we measure it: {{success}}

Days 61 to 90: deliver
• Reach this outcome: {{outcome}}
• Share {{share}} with the team
• Agree on goals for the next three months`,
  },
  {
    id: 'interview/salary-expectations',
    family: 'interview',
    kind: 'snippet',
    group: 'Speaking notes',
    title: 'Answering “What are your salary expectations?”',
    description: 'Give a range, or ask for theirs first.',
    stages: ['interviewing'],
    variables: [
      choice(
        'approach',
        'How you want to answer',
        { range: 'Give my range', ask: 'Ask for theirs first' },
        { defaultValue: 'range' },
      ),
      detail('my_range', 'Your range', '$95,000 to $110,000', { sources: ['salary_expectation'] }),
      detail('market', 'What it is based on', 'similar roles in Berlin'),
    ],
    body: `{{#if approach is "range"}}
From what I have seen for {{market}}, and with my experience, I am looking for {{my_range}} in base pay. I would like to hear about the rest of the package before I settle on one number.
{{else}}
I would like to learn more about the role before I name a number. What range has {{company}} set for it? If we are close, I am sure we can agree on the details.
{{/if}}`,
  },
];
