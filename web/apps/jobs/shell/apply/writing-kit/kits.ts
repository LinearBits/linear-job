import type { SectionKit } from './sectionKit';

/** A cover letter as reorderable sections that compile into a flowing draft. */
export const coverLetterKit: SectionKit = {
  id: 'cover-letter',
  title: 'Guided cover letter',
  description: 'Fill the sections — they compile into a plain-text draft you can still edit.',
  serialize: 'prose',
  sections: [
    { id: 'hook', label: 'Hook', hint: 'Open with why this specific role grabbed you.' },
    {
      id: 'whyCompany',
      label: 'Why this company',
      hint: 'What about the mission, product, or team resonates.',
    },
    { id: 'whyMe', label: 'Why me', hint: 'Your strongest one or two reasons you fit.' },
    {
      id: 'proof',
      label: 'Proof points',
      kind: 'list',
      hint: 'One achievement per line — metrics land best.',
    },
    { id: 'close', label: 'Close', hint: 'A confident, specific sign-off.' },
  ],
};

/** A behavioral answer captured in the STAR framework, kept labeled and reusable. */
export const starKit: SectionKit = {
  id: 'star',
  title: 'STAR answer',
  description: 'Structure a reusable behavioral story: Situation, Task, Action, Result.',
  serialize: 'labeled',
  sections: [
    { id: 'situation', label: 'Situation', hint: 'Set the scene in a sentence or two.' },
    { id: 'task', label: 'Task', hint: 'What you were responsible for.' },
    { id: 'action', label: 'Action', hint: 'What you did — keep the focus on your actions.' },
    { id: 'result', label: 'Result', hint: 'The outcome, quantified if you can.' },
    {
      id: 'tags',
      label: 'Tags',
      optional: true,
      hint: 'Comma-separated themes (e.g. leadership, ownership).',
    },
  ],
};
