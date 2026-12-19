/** Extra stage-specific templates kept outside jobTemplates.ts to stay within its file-size ceiling. */
export const IN_PROGRESS_TEMPLATES = [
  {
    id: 'follow-up/in-progress-question',
    family: 'follow_up',
    kind: 'email',
    title: 'Quick question while finishing an application',
    description: 'Clarify a requirement or portal issue before you submit.',
    when: 'While an application is in progress',
    stages: ['in_progress'],
    subject: 'Quick question about the {{role}} application',
    body: 'Hi {{contact}},\n\nI am currently completing my application for the {{role}} role at {{company}} and had a quick question before submitting: [[specific question about the requirement, location, or application portal]].\n\nThank you for your help,\n{{myName}}',
  },
] as const;
