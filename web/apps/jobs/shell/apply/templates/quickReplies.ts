import type { WrittenTemplate } from './jobTemplateTypes';
import { AVAILABILITY, detail, include, picks } from './templateVariables';

/**
 * Short replies for the inbox. When the person has a signature, the mail
 * composer drops the name at the end, so nobody signs twice.
 */
export const QUICK_REPLIES: readonly WrittenTemplate[] = [
  {
    id: 'reply/confirm-time',
    family: 'follow_up',
    kind: 'message',
    group: 'Quick replies',
    title: 'Offer times to talk',
    description: 'Say yes and give times they can pick from.',
    when: 'They ask when you are free',
    stages: ['saved', 'applied', 'interviewing'],
    variables: [AVAILABILITY],
    body: `Hi {{contact | default: "there"}},

Thank you for getting in touch. I would be glad to talk. I am free {{availability}}.

If none of these work, send me a time that suits you.

Best,
{{myName}}`,
  },
  {
    id: 'reply/ask-pay',
    family: 'follow_up',
    kind: 'message',
    group: 'Quick replies',
    title: 'Ask for pay and the job description',
    description: 'Before you agree to a call.',
    stages: ['saved', 'applied'],
    variables: [include('ask_location', 'Ask where the work is', false)],
    body: `Hi {{contact | default: "there"}},

Thank you for reaching out. This sounds interesting. Could you send me the full job description and the pay range for {{#if role}}the {{role}} role{{else}}this role{{/if}}?{{#if ask_location}} Is it remote, or in an office?{{/if}}

I will read it and get back to you quickly.

Best,
{{myName}}`,
  },
  {
    id: 'reply/check-in',
    family: 'follow_up',
    kind: 'message',
    group: 'Quick replies',
    title: 'Ask for an update',
    description: 'A polite check on where things stand.',
    when: 'You are waiting for their answer',
    stages: ['applied', 'interviewing', 'no_response'],
    variables: [
      detail('waiting', 'How long ago you wrote', '6 days ago', {
        optional: true,
        help: 'Counted from your last message when there is one.',
      }),
    ],
    body: `Hi {{contact | default: "there"}},

{{#if waiting}}
I am following up on my message from {{waiting}}. I am still interested. Is there an update on the next steps?
{{else}}
I hope your week is going well. Is there an update on my application? I am still interested, and I can send anything else you need.
{{/if}}

Thank you,
{{myName}}`,
  },
  {
    id: 'reply/not-interested',
    family: 'follow_up',
    kind: 'message',
    group: 'Quick replies',
    title: 'Say no, politely',
    description: 'Two sentences that keep the door open.',
    stages: ['saved', 'applied', 'interviewing'],
    variables: [
      detail('reason', 'Reason, if you want to give one', 'the role is not the right level', {
        optional: true,
        options: picks(
          'the role is not the right fit for me',
          'I have accepted another offer',
          'I am not looking right now',
        ),
      }),
    ],
    body: `Hi {{contact | default: "there"}},

Thank you for thinking of me. I will not be going further with this one{{#if reason}} because {{reason}}{{/if}}. I hope we can speak again about something else in the future.

Best,
{{myName}}`,
  },
  {
    id: 'reply/received',
    family: 'follow_up',
    kind: 'message',
    group: 'Quick replies',
    title: 'Got it, thank you',
    description: 'Confirm you have read it and say when you will answer.',
    stages: ['interviewing', 'offer'],
    variables: [
      detail('reply_when', 'When you will answer', 'tomorrow', {
        options: picks('today', 'tomorrow', 'by the end of the week', 'early next week'),
      }),
    ],
    body: `Hi {{contact | default: "there"}},

Thank you, I have received this. I will read it carefully and answer {{reply_when}}.

Best,
{{myName}}`,
  },
  {
    id: 'reply/send-documents',
    family: 'follow_up',
    kind: 'message',
    group: 'Quick replies',
    title: 'Send a document they asked for',
    description: 'Name it and share the link, because a message cannot carry a file.',
    stages: ['applied', 'interviewing', 'offer', 'accepted'],
    variables: [
      detail('document', 'What you are sending', 'my résumé', {
        options: picks('my résumé', 'my portfolio', 'my references', 'the signed form'),
      }),
      detail('document_link', 'Link to it', 'https://example.com/sam-lee-resume.pdf', {
        type: 'url',
      }),
      include('ask_more', 'Ask if they need anything else'),
    ],
    body: `Hi {{contact | default: "there"}},

You asked for {{document}}. Here it is: {{document_link}}

{{#if ask_more}}
Is there anything else you need from me?
{{/if}}

Best,
{{myName}}`,
  },
  {
    id: 'reply/yes-to-time',
    family: 'interview',
    kind: 'message',
    group: 'Quick replies',
    title: 'Yes to the time they suggested',
    description: 'Repeat it back so nobody gets it wrong.',
    stages: ['applied', 'interviewing'],
    variables: [
      detail('their_time', 'The time they suggested', 'Tuesday at 3:00 PM (GMT+2)'),
      include('ask_link', 'Ask for the video link', false),
    ],
    body: `Hi {{contact | default: "there"}},

{{their_time}} works for me.{{#if ask_link}} Could you send me the video link?{{/if}} I look forward to it.

Best,
{{myName}}`,
  },
  {
    id: 'reply/new-time',
    family: 'interview',
    kind: 'message',
    group: 'Quick replies',
    title: 'Ask for a different time',
    description: 'You are busy then. Offer something else in the same message.',
    stages: ['applied', 'interviewing'],
    variables: [AVAILABILITY],
    body: `Hi {{contact | default: "there"}},

I am sorry, I cannot make that time. Could we do {{availability}} instead?

Best,
{{myName}}`,
  },
];

export const NUDGE_TEMPLATE_ID = 'reply/check-in';
