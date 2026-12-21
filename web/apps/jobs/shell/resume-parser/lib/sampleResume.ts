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
      term: 'React',
      what: 'A JavaScript library for building user interfaces out of components.',
      ask: [
        'What makes a component render again, and how do you avoid the ones you do not need?',
        'When is an effect the wrong tool?',
      ],
    },
    {
      term: 'TypeScript',
      what: 'JavaScript with types that are checked before the code runs.',
      ask: [
        'When do you reach for a generic instead of a union?',
        'How did you type data that arrives from an API?',
      ],
    },
    {
      term: 'Node.js',
      what: 'A runtime that runs JavaScript on servers.',
      ask: [
        'What blocks the event loop, and how did you find it?',
        'How do you stop a server without dropping requests?',
      ],
    },
    {
      term: 'Go',
      what: 'A compiled language with built-in concurrency, often used for services.',
      ask: [
        'How do you make sure a goroutine ends?',
        'How do you pass a deadline through several calls?',
      ],
    },
    {
      term: 'PostgreSQL',
      what: 'An open-source relational database.',
      ask: [
        'How do you find out why a query is slow?',
        'How do you add a column or index to a busy table?',
      ],
    },
    {
      term: 'GraphQL',
      what: 'A query language that lets a client ask an API for exactly the fields it needs.',
      ask: [
        'How did you prevent one query from causing hundreds of database reads?',
        'How do you retire a field that clients still use?',
      ],
    },
    {
      term: 'AWS',
      what: 'Amazon’s cloud: rented computing, storage and managed services.',
      ask: [
        'Which services did you run yourself, and why those?',
        'How did you keep the bill and the permissions under control?',
      ],
    },
    {
      term: 'Docker',
      what: 'Packages an application with what it needs so it runs the same everywhere.',
      ask: [
        'How do you keep an image small and quick to build?',
        'What did you do about secrets at build time?',
      ],
    },
    {
      term: 'Figma',
      what: 'A browser-based design tool that teams edit together.',
      ask: [
        'How did a design get from Figma into code on your team?',
        'What did you do when the design and the product drifted apart?',
      ],
    },
    {
      term: 'Accessibility',
      what: 'Making software usable by everyone, including people who rely on a keyboard or a screen reader.',
      ask: [
        'How do you test a new component with a keyboard and a screen reader?',
        'Which accessibility problem was hardest to fix, and why?',
      ],
    },
    {
      term: 'ClickHouse',
      what: 'A column-oriented database made for fast analytics over very large tables.',
      ask: ['How did you choose the sorting key?', 'When would you not use it?'],
    },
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
