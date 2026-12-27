import type { ManualActivityCategory } from './manualActivities';

interface ActivitySuggestions {
  /** Results people log most, the usual one first. */
  readonly results: readonly string[];
  readonly organization: string;
  readonly roleOrTopic: string;
  readonly contact: string;
  readonly notes: string;
}

/** Ready results and example answers for each kind of activity. */
export const ACTIVITY_SUGGESTIONS: Record<ManualActivityCategory, ActivitySuggestions> = {
  application: {
    results: ['Applied', 'Confirmation received', 'Interview offered', 'Not selected'],
    organization: 'Acme Health',
    roleOrTopic: 'Senior Frontend Engineer',
    contact: 'Jane Doe, recruiter',
    notes: 'Applied on the company site. Confirmation 48213.',
  },
  interview: {
    results: ['Interviewed', 'Waiting for a decision', 'Next interview booked', 'Offer received'],
    organization: 'Northwind Traders',
    roleOrTopic: 'Data Analyst, first interview',
    contact: 'Omar Said, hiring manager',
    notes: '30 minutes by video. They answer within a week.',
  },
  networking: {
    results: ['Connected', 'Got a referral', 'Got a contact name', 'No reply yet'],
    organization: 'Contoso, or a former colleague',
    roleOrTopic: 'Open platform roles on their team',
    contact: 'Lina Haddad, former teammate',
    notes: 'She will pass my résumé to her manager on Monday.',
  },
  job_fair: {
    results: ['Attended', 'Spoke to employers', 'Left my résumé', 'Interview offered'],
    organization: 'City Career Center',
    roleOrTopic: 'Spring technology job fair',
    contact: 'Recruiters at the Fabrikam table',
    notes: 'Spoke to Fabrikam and Tailspin. Both asked me to apply online.',
  },
  workshop: {
    results: ['Completed', 'Certificate earned', 'Résumé reviewed', 'Signed up for the next one'],
    organization: 'State job center',
    roleOrTopic: 'Résumé writing workshop',
    contact: 'Sam Lee, instructor',
    notes: 'Two hours. Certificate number 7719.',
  },
  other: {
    results: [
      'Completed',
      'Met a career counselor',
      'Registered with an agency',
      'Posted my résumé',
    ],
    organization: 'Apex Staffing',
    roleOrTopic: 'Registration and skills test',
    contact: 'Mona Adel, consultant',
    notes: 'They will call when a contract fits.',
  },
};
