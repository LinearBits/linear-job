import type { ResumeMapping } from '@/platform/api/resumesApi';
import { libraryReading } from './readResume';

/** "Try a sample": a résumé that is already read, so trying it costs no AI call. */
const SAMPLE_MAPPING: ResumeMapping = {
  contact: {
    name: 'Maya Chen',
    headline: 'Senior Product Engineer',
    email: 'maya.chen@example.com',
    phone: '(512) 555-0148',
    location: 'Austin, TX',
    links: ['https://linkedin.com/in/mayachen', 'https://mayachen.dev'],
  },
  summary:
    'Product-minded engineer with 8 years of experience building accessible, data-intensive web applications. Led platform initiatives that improved release confidence and made complex workflows easier to understand.',
  skills: [
    'TypeScript',
    'React',
    'Node.js',
    'Go',
    'PostgreSQL',
    'GraphQL',
    'AWS',
    'Docker',
    'Figma',
    'Design Systems',
    'Accessibility',
    'Technical Leadership',
  ].map((name) => ({ name, category: 'General', tags: [], weight: 1 })),
  experience: [
    {
      role: 'Senior Product Engineer',
      company: 'Northstar Labs',
      location: 'Austin, TX',
      start: 'March 2021',
      end: '',
      current: true,
      bullets: [
        'Led a cross-functional team of 6 to rebuild the analytics workspace in React and TypeScript, cutting task completion time by 34%.',
        'Designed a typed component platform adopted by 5 product teams and reduced duplicated UI code by 41%.',
        'Introduced contract testing and deployment previews, improving successful weekly releases from 88% to 98%.',
      ].map((text) => ({ text, tags: [] })),
    },
    {
      role: 'Software Engineer',
      company: 'Orbit Commerce',
      location: 'Remote',
      start: 'June 2017',
      end: 'February 2021',
      current: false,
      bullets: [
        'Built Node.js and PostgreSQL services processing 2.4M inventory updates per day.',
        'Partnered with design to ship an accessible merchant dashboard used by 12,000 businesses.',
        'Mentored 4 engineers and facilitated architecture reviews across the checkout group.',
      ].map((text) => ({ text, tags: [] })),
    },
  ],
  projects: [
    {
      name: 'OpenTelemetry Explorer',
      link: 'https://github.com/mayachen/otel-explorer',
      tags: ['React', 'Go', 'ClickHouse'],
      bullets: [
        { text: 'Interactive trace explorer for debugging distributed systems.', tags: [] },
      ],
    },
  ],
  education: [
    {
      school: 'University of Texas at Austin',
      degree: 'B.S. in Computer Science',
      start: '',
      end: '2017',
      details: '',
    },
  ],
  certifications: [{ name: 'AWS Certified Solutions Architect – Associate' }],
  languages: ['English (Native)', 'Mandarin (Professional)'],
  glossary: [
    {
      term: 'contract testing',
      what: 'Checks that two services still agree on the requests and responses they exchange, without running both together.',
      ask: [
        'Which contracts did you test first, and why those?',
        'What broke in production that contract tests would have caught?',
      ],
    },
    {
      term: 'Design Systems',
      what: 'A shared set of components, tokens and rules that keeps several products consistent.',
      ask: [
        'How did you persuade five teams to adopt your component platform?',
        'How did you ship a breaking change to a shared component?',
      ],
    },
  ],
};

export const SAMPLE_LABEL = 'Sample résumé';
export const SAMPLE_READING = libraryReading(SAMPLE_MAPPING);
