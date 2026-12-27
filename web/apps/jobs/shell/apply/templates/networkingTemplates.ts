import type { WrittenTemplate } from './jobTemplateTypes';
import {
  AVAILABILITY,
  POSTING_LINK,
  TONE,
  choice,
  detail,
  include,
  picks,
  untilPicked,
} from './templateVariables';

const CALL_LENGTH = detail('call_length', 'How long', '20 minutes', {
  defaultValue: '20 minutes',
  options: picks('15 minutes', '20 minutes', '30 minutes'),
});

export const NETWORKING_TEMPLATES: readonly WrittenTemplate[] = [
  {
    id: 'networking/referral-friend',
    family: 'networking',
    kind: 'message',
    title: 'Asking a friend for a referral',
    description: 'Give them the link and two lines they can paste.',
    when: 'Before you apply',
    stages: ['saved'],
    subject: 'Could you refer me at {{company}}?',
    variables: [
      POSTING_LINK,
      detail('about_me', 'Two lines they can paste', 'Sam has run support teams for six years', {
        type: 'longText',
      }),
      include('attached', 'My résumé is attached'),
      TONE,
    ],
    body: `Hi {{contact}},

{{#if tone is "warm"}}
I hope life is treating you well. I have a favor to ask, and it is fine to say no.
{{else}}
I have a small favor to ask.
{{/if}}

{{company}} is looking for a {{role}}, and I would like to apply: {{posting_link}}

Would you be happy to refer me? Here are a few lines you can paste:

“{{about_me}}”

{{#if attached}}
My résumé is attached.
{{/if}}

If it does not feel right, just tell me. Thank you either way!

{{myName}}`,
  },
  {
    id: 'networking/referral-acquaintance',
    family: 'networking',
    kind: 'message',
    title: 'Asking someone you know a little',
    description: 'Ask for their view first. The referral can come later.',
    stages: ['saved'],
    subject: 'A question about working at {{company}}',
    variables: [
      detail('how_we_met', 'How you know each other', 'We met at the design meetup in May'),
      detail('question', 'What you want to know', 'how the team decides what to build', {
        options: picks(
          'what the team is really like to work with',
          'what they look for in this role',
          'how people grow there',
        ),
      }),
      CALL_LENGTH,
    ],
    body: `Hi {{contact}},

{{how_we_met}}. I am looking at the {{role}} opening at {{company}}, and I would value your honest view.

Do you have {{call_length}} for a call? I would like to understand {{question}}.

If you think I would fit in after we talk, I would be grateful for a referral. If not, your advice is already a big help.

Thank you,
{{myName}}`,
  },
  {
    id: 'networking/referral-nudge',
    family: 'networking',
    kind: 'message',
    title: 'Reminding someone about a referral',
    description: 'They said yes, and nothing has happened yet.',
    when: 'About a week after they agreed',
    stages: ['saved', 'applied'],
    subject: 'Re: Referral at {{company}}',
    variables: [
      detail('closes', 'When the posting closes', 'at the end of the month', { optional: true }),
      include('apply_direct', 'Offer to apply on my own'),
    ],
    body: `Hi {{contact}},

Thank you again for offering to refer me for the {{role}} role at {{company}}. Did you get a chance to send it?{{#if closes}} The posting closes {{closes}}, so I wanted to check in time.{{/if}}

{{#if apply_direct}}
If this is a busy week, I can apply through the website and add your name. Would that be all right?
{{/if}}

Thank you,
{{myName}}`,
  },
  {
    id: 'networking/recruiter-posting',
    family: 'networking',
    kind: 'message',
    title: 'Writing to a recruiter about a posting',
    description: 'Name the role, show the match, ask one question.',
    when: 'The same day you find the posting',
    stages: ['saved', 'applied'],
    subject: '{{role}} at {{company}}',
    variables: [
      POSTING_LINK,
      detail('match_one', 'First thing you match', 'five years with payment systems'),
      detail('match_two', 'Second thing you match', 'I have hired and led a team of four'),
      detail('question', 'One question', 'Is the team open to someone based in Cairo?', {
        options: picks(
          'Is the role still open?',
          'Is the team open to remote work?',
          'What matters most to the hiring manager?',
        ),
      }),
      include('applied', 'I have already applied', false),
    ],
    body: `Hi {{contact}},

I am writing about the {{role}} role at {{company}}: {{posting_link}}

Two reasons I think I match:

• {{match_one | capitalize}}
• {{match_two | capitalize}}

{{question}}

{{#if applied}}
My application is already in your system under {{myName}}.
{{else}}
If it looks like a fit, I will send my résumé today.
{{/if}}

Best,
{{myName}}`,
  },
  {
    id: 'networking/hiring-manager',
    family: 'networking',
    kind: 'email',
    title: 'Writing to a hiring manager you do not know',
    description: 'Start with their problem and prove you have solved it.',
    stages: ['saved', 'applied'],
    subject: '{{role}}: {{hook}}',
    variables: [
      detail('hook', 'Subject line hook', 'I cut checkout errors by half'),
      detail('noticed', 'What you noticed about them', 'your app now supports two currencies'),
      detail('did', 'What you did', 'added three currencies to our checkout'),
      detail('result', 'What changed', 'failed payments fell by half'),
      CALL_LENGTH,
      include('applied', 'I have already applied'),
    ],
    body: `Hi {{contact}},

I noticed that {{noticed}}. I have worked on the same thing.

In my current job, I {{did}}, and {{result}}. I think it would be useful to your team, so I would like to join you as {{role}}.

{{#if applied}}
I have applied through your careers page and wanted to introduce myself too.
{{/if}}

Would you have {{call_length}} next week? I am happy to share how we did it, whatever you decide about the role.

Best,
{{myName}}`,
  },
  {
    id: 'networking/informational',
    family: 'networking',
    kind: 'message',
    title: 'Asking for an informational call',
    description: 'To learn, not to ask for a job. Say so.',
    subject: 'A few questions about your work at {{company}}',
    variables: [
      detail('found_them', 'How you found them', 'I read your post about moving into data work'),
      detail('about_me', 'One line about you', 'I teach math and want to move into data analysis'),
      detail(
        'question_one',
        'First question',
        'What did you learn first, and what could you skip?',
      ),
      detail('question_two', 'Second question', 'What does a normal week look like?'),
      CALL_LENGTH,
    ],
    body: `Hi {{contact}},

{{found_them}}, and it was useful to me. {{about_me}}.

Would you have {{call_length}} in the next two weeks? I am not asking for a job. I would like to ask you:

• {{question_one}}
• {{question_two}}

If writing is easier for you, two lines by message would help me just as much.

Thank you,
{{myName}}`,
  },
  {
    id: 'networking/after-call-thanks',
    family: 'networking',
    kind: 'message',
    title: 'Thank you after an informational call',
    description: 'Tell them what you will do with their advice.',
    when: 'The same day',
    subject: 'Thank you for the call',
    variables: [
      detail('advice', 'The advice that helped', 'to build one small project before I apply'),
      detail('next_step', 'What you will do with it', 'I will start this weekend'),
      include('update', 'Offer to send an update'),
    ],
    body: `Hi {{contact}},

Thank you for your time today. The best thing I took away was your advice {{advice}}. {{next_step | capitalize}}.

{{#if update}}
I will write in a month or two and tell you how it went.
{{/if}}

If I can ever help you with something, please ask.

{{myName}}`,
  },
  {
    id: 'networking/linkedin-note',
    family: 'networking',
    kind: 'message',
    title: 'LinkedIn connection note',
    description: 'Fits the 300-character limit.',
    limit: 300,
    stages: ['saved', 'applied'],
    variables: [
      choice(
        'reason',
        'Why you are writing',
        { applying: 'I am applying', work: 'I follow their work', met: 'We have met' },
        { defaultValue: 'applying' },
      ),
      detail('detail', 'One specific detail', 'your talk on testing', {
        help: 'Keep it short. LinkedIn stops at 300 characters.',
      }),
    ],
    body: `Hi {{contact}}, {{#if reason is "applying"}}I am applying for the {{role}} role at {{company}} and liked {{detail}}. I would be glad to connect and learn more about the team.{{/if}}{{#if reason is "work"}}I liked {{detail}} and learned from it. I work in the same field and would be glad to connect.{{/if}}{{#if reason is "met"}}it was good to meet you. I enjoyed {{detail}} and would be glad to stay in touch.{{/if}} {{myName}}`,
  },
  {
    id: 'networking/alumni',
    family: 'networking',
    kind: 'message',
    title: 'Writing to someone from your school',
    description: 'A shared start makes a first message easier.',
    stages: ['saved'],
    subject: 'From {{school}} to {{company}}',
    variables: [
      detail('school', 'Your school', 'Cairo University', { remember: true }),
      detail('studied', 'What you studied', 'economics, class of 2024', { remember: true }),
      detail('question', 'What you want to ask', 'how you got your first role there'),
      CALL_LENGTH,
    ],
    body: `Hi {{contact}},

I found you through {{school}}, where I studied {{studied}}. I am interested in the {{role}} role at {{company}}, and you are the only person I know of who has made that step.

Could I ask you {{question}}? I would be glad to have {{call_length}} by phone, or a short reply here.

Thank you,
{{myName}}`,
  },
  {
    id: 'networking/intro-request',
    family: 'networking',
    kind: 'message',
    title: 'Asking for an introduction',
    description: 'Includes a short note they can forward as it is.',
    stages: ['saved'],
    subject: 'Could you introduce me to {{person}}?',
    variables: [
      detail('person', 'Who you want to meet', 'Omar Aziz'),
      detail('why_person', 'Why this person', 'he leads the team that is hiring'),
      detail('forward_note', 'Note they can forward', 'Sam builds internal tools and wants to…', {
        type: 'longText',
      }),
    ],
    body: `Hi {{contact}},

I saw that you know {{person}} at {{company}}. I am interested in the {{role}} role there, and {{why_person}}. Would you be happy to introduce us?

Here is a note you can forward:

“{{forward_note}}”

If you do not know each other that well, no problem at all.

Thank you,
{{myName}}`,
  },
  {
    id: 'networking/thank-referrer',
    family: 'networking',
    kind: 'message',
    title: 'Telling a referrer how it went',
    description: 'Good news or bad, they will want to know.',
    stages: ['applied', 'interviewing', 'offer', 'accepted', 'rejected'],
    subject: 'Thank you for the referral, and some news',
    variables: [
      choice('outcome', 'How it went', {
        interview: 'I have an interview',
        offer: 'I got the job',
        no: 'It was a no',
        waiting: 'Still waiting',
      }),
      detail('helped', 'How their help showed', 'the recruiter mentioned your name first', {
        optional: true,
      }),
    ],
    body: `Hi {{contact}},

I have news about the {{role}} role at {{company}}.

${untilPicked('outcome')}
{{#if outcome is "interview"}}
They invited me to an interview! Is there anything you think I should know before I meet them?
{{/if}}
{{#if outcome is "offer"}}
I got the job! I wanted you to be one of the first to hear it.
{{/if}}
{{#if outcome is "no"}}
They chose someone else this time. I am glad I tried, and I would still like to work there one day.
{{/if}}
{{#if outcome is "waiting"}}
There is no answer yet. I have applied and will tell you as soon as I hear something.
{{/if}}

Thank you for putting your name behind me.{{#if helped}} It made a difference: {{helped}}.{{/if}} If I can do the same for you one day, please ask.

{{myName}}`,
  },
  {
    id: 'networking/reference-request',
    family: 'networking',
    kind: 'email',
    title: 'Asking for a reference',
    description: 'With reminders, so they do not have to dig in their memory.',
    when: 'Before you give anyone their name',
    stages: ['interviewing', 'offer'],
    subject: 'Would you be a reference for me?',
    variables: [
      detail('worked_on', 'What you did together', 'the move to the new warehouse system'),
      detail('reminder_one', 'First reminder', 'I planned the move and trained 12 people'),
      detail('reminder_two', 'Second reminder', 'we finished a week early'),
      detail('reminder_three', 'Third reminder', 'you asked me to lead the next one', {
        optional: true,
      }),
      detail('they_want', 'What the new team wants to know', 'how I handle a deadline that slips'),
      choice(
        'contact_by',
        'How they will get in touch',
        { phone: 'By phone', email: 'By email', form: 'With a form' },
        { defaultValue: 'phone' },
      ),
      detail('when', 'When to expect it', 'next week', {
        options: picks('this week', 'next week', 'in the next two weeks'),
      }),
    ],
    body: `Hi {{contact}},

I am close to an offer for a {{role}} role at {{company}}, and they have asked for references. Would you be willing to be one of them?

You saw my work on {{worked_on}}. Some reminders, in case they help:

• {{reminder_one | capitalize}}
• {{reminder_two | capitalize}}
{{#if reminder_three}}
• {{reminder_three | capitalize}}
{{/if}}

They mainly want to know {{they_want}}. {{#if contact_by is "phone"}}Someone would call you{{/if}}{{#if contact_by is "email"}}Someone would write to you by email{{/if}}{{#if contact_by is "form"}}They would send you a short form{{/if}} {{when}}.

If you would rather not, please say so. I will understand. If yes, which phone number and email should I give them?

Thank you,
{{myName}}`,
  },
  {
    id: 'networking/reconnect',
    family: 'networking',
    kind: 'message',
    title: 'Reconnecting with a former colleague',
    description: 'Start with them, and only then say what you are looking for.',
    subject: 'It has been a while',
    variables: [
      detail('memory', 'Something you did together', 'the week we rebuilt the booking page'),
      detail('their_news', 'Their latest news', 'your new role at Contoso', { optional: true }),
      detail('my_news', 'What you have been doing', 'I have been leading a small design team'),
      include('mention_search', 'Say that you are looking'),
    ],
    body: `Hi {{contact}},

I was thinking about {{memory}} the other day, and it made me smile.{{#if their_news}} Congratulations on {{their_news}}!{{/if}} How are you?

{{my_news}}. {{#if mention_search}}I am now starting to look for my next role, most likely as {{role}}, and I would like to hear how you see the market.{{/if}}

Shall we catch up over coffee or a call in the next few weeks?

{{myName}}`,
  },
  {
    id: 'networking/former-manager',
    family: 'networking',
    kind: 'email',
    title: 'Writing to a former manager',
    description: 'Say what they taught you, then ask for one thing.',
    subject: 'Hello from {{myName}}',
    variables: [
      detail(
        'taught_me',
        'Something they taught you',
        'to write the plan before the first meeting',
      ),
      detail('since_then', 'What you have done since', 'I now lead a team of five'),
      choice(
        'ask',
        'What you would like',
        {
          advice: 'Advice on my next step',
          roles: 'To hear about openings',
          reference: 'A reference later on',
        },
        { defaultValue: 'advice' },
      ),
    ],
    body: `Hi {{contact}},

I still do something you taught me: {{taught_me}}. I thought you should know.

Since we worked together, a lot has happened. {{since_then}}. I am thinking about my next step, and {{role}} roles interest me most.

{{#if ask is "advice"}}
You know how I work better than most people. Could we talk for 20 minutes? I would like to hear what you think I should do next.
{{/if}}
{{#if ask is "roles"}}
If you hear of a team that needs someone like me, would you let me know?
{{/if}}
{{#if ask is "reference"}}
If one of these goes well, may I give them your name as a reference? I would write to you first, each time.
{{/if}}

I hope you and the team are well.

Best,
{{myName}}`,
  },
  {
    id: 'networking/recommendation',
    family: 'networking',
    kind: 'message',
    title: 'Asking for a LinkedIn recommendation',
    description: 'Offer to write one back, and suggest what to mention.',
    subject: 'Would you write me a recommendation?',
    variables: [
      detail('worked_on', 'What you did together', 'the hospital booking project'),
      detail('mention', 'What they could mention', 'how I kept three teams informed'),
      include('return_favor', 'Offer to write one for them'),
    ],
    body: `Hi {{contact}},

I am updating my LinkedIn profile, and your view would mean more than anything I can write. Would you write me a short recommendation?

We worked together on {{worked_on}}, so you could mention {{mention}}. Three sentences are plenty.

{{#if return_favor}}
I would be glad to write one for you too. Tell me what you want people to know.
{{/if}}

Thank you,
{{myName}}`,
  },
  {
    id: 'networking/career-break',
    family: 'networking',
    kind: 'message',
    title: 'Coming back after a career break',
    description: 'Name the break in one line and spend the rest on what is next.',
    stages: ['saved'],
    subject: 'Back at work, and looking for a {{role}} role',
    variables: [
      detail('break_length', 'How long', 'two years', { remember: true }),
      detail('break_reason', 'Why, if you want to say', 'to care for my mother', {
        optional: true,
      }),
      detail('before', 'What you did before', 'I ran payroll for 300 people'),
      detail('stayed_current', 'How you got ready', 'finished a course on the new tax rules'),
      AVAILABILITY,
    ],
    body: `Hi {{contact}},

I am coming back to work after {{break_length}} away{{#if break_reason}} {{break_reason}}{{/if}}, and I am looking for a {{role}} role.

Before the break, {{before}}. To get ready, I {{stayed_current}}.

Do you know a team that could use this? I would also be glad to hear what has changed in the field while I was away. I can talk {{availability}}.

Thank you,
{{myName}}`,
  },
  {
    id: 'networking/looking-post',
    family: 'networking',
    kind: 'snippet',
    title: 'Post: I am looking for my next role',
    description: 'For LinkedIn or a group chat. Easy to answer and to share.',
    variables: [
      detail('background', 'Your background in one line', 'I have built mobile apps for six years'),
      detail('proud_of', 'One thing you are proud of', 'a clinic app that 20,000 people use'),
      detail('want', 'What you want', 'a small team that ships often'),
      detail('where', 'Where', 'Berlin, or remote in Europe', { sources: ['my_location'] }),
      detail('help', 'How people can help', 'send me one name I should talk to', {
        options: picks(
          'send me one name I should talk to',
          'share this with your team',
          'tell me about openings that are not posted yet',
        ),
      }),
    ],
    body: `I am looking for my next role as {{role}}.

{{background}}. The work I am proudest of: {{proud_of}}.

What I want next: {{want}}.
Where: {{where}}.

If you would like to help, please {{help}}. Thank you!`,
  },
];
