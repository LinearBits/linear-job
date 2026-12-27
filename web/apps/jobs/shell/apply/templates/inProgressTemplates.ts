import type { WrittenTemplate } from './jobTemplateTypes';
import { detail, picks } from './templateVariables';

/** Messages for an application that is started but not sent. */
export const IN_PROGRESS_TEMPLATES: readonly WrittenTemplate[] = [
  {
    id: 'follow-up/in-progress-question',
    family: 'follow_up',
    kind: 'email',
    title: 'Quick question while finishing an application',
    description: 'Clear up a requirement or a form problem before you submit.',
    when: 'While an application is in progress',
    stages: ['in_progress'],
    subject: 'Quick question about the {{role}} application',
    variables: [
      detail('question', 'Your question', 'Is the role open to people outside the United States?', {
        type: 'longText',
        options: picks(
          'Is this role open to people who work remotely from another country?',
          'Is every listed requirement needed on day one?',
          'The form does not accept my résumé file. Can I send it by email?',
        ),
      }),
    ],
    body: `Hi {{contact | default: "there"}},

I am filling in the application for the {{role}} role at {{company}} and have one question before I send it.

{{question}}

Thank you for your help,
{{myName}}`,
  },
];
