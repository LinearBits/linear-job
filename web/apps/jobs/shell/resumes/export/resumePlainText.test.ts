import { describe, expect, it } from 'vitest';
import type { ResumeMapping } from '../data/resumesApi';
import { resumePartPlainText, resumePlainText } from './resumePlainText';

const mapping: ResumeMapping = {
  contact: {
    name: 'Sam Rivera',
    email: 'sam@example.com',
    phone: '',
    location: 'Austin, TX',
    links: ['linkedin.com/in/sam', ''],
  },
  summary: 'Backend engineer.\r\n\r\n\r\nShips   reliable payments.',
  skills: [
    { name: 'Go', category: 'Languages', tags: [], weight: 1 },
    { name: 'go', category: 'parsed', tags: [], weight: 1 },
    { name: 'PostgreSQL', category: 'Databases', tags: [], weight: 1 },
  ],
  experience: [
    {
      company: 'Northwind ()',
      role: 'Senior Engineer',
      location: 'Remote',
      start: 'Jan 2021',
      end: '',
      bullets: [
        { text: 'Cut p99 latency 40%', tags: [] },
        { text: '  ', tags: [] },
      ],
    },
    {
      company: 'Acme',
      role: 'Engineer',
      start: '2018',
      end: '2020',
      current: false,
      bullets: [],
    },
  ],
  projects: [
    {
      name: 'Ledger',
      link: 'github.com/sam/ledger',
      tags: ['Go', 'Kafka'],
      bullets: [{ text: 'Double-entry engine', tags: [] }],
    },
  ],
  education: [
    { school: 'UT Austin', degree: 'B.S. CS', start: '2014', end: '2018', details: 'Honors' },
  ],
  certifications: ['CKA', { name: 'AWS SA', issuer: 'Amazon', date: '2022' }],
  awards: ['Hackathon winner'],
};

describe('resumePlainText', () => {
  it('lays the résumé out as paste-ready plain text', () => {
    expect(resumePlainText(mapping)).toBe(
      [
        'Sam Rivera',
        'sam@example.com | Austin, TX',
        'linkedin.com/in/sam',
        '',
        'SUMMARY',
        'Backend engineer.',
        '',
        'Ships reliable payments.',
        '',
        'SKILLS',
        'Go, PostgreSQL',
        '',
        'EXPERIENCE',
        'Senior Engineer | Northwind | Remote | Jan 2021 - Present',
        '- Cut p99 latency 40%',
        '',
        'Engineer | Acme | 2018 - 2020',
        '',
        'PROJECTS',
        'Ledger | Go, Kafka',
        'github.com/sam/ledger',
        '- Double-entry engine',
        '',
        'EDUCATION',
        'B.S. CS | UT Austin | 2014 - 2018',
        'Honors',
        '',
        'CERTIFICATIONS',
        '- CKA',
        '- AWS SA | Amazon | 2022',
        '',
        'AWARDS',
        '- Hackathon winner',
      ].join('\n'),
    );
  });

  it('follows the section order, custom titles, and hidden sections', () => {
    const text = resumePlainText({
      ...mapping,
      presentation: {
        sectionOrder: ['experience', 'summary'],
        sectionTitles: { experience: 'Work history' },
        hiddenSections: ['skills', 'projects', 'education', 'certifications', 'awards'],
      },
    });
    const headings = text.split('\n').filter((line) => /^[A-Z ]+$/.test(line));
    expect(headings).toEqual(['WORK HISTORY', 'SUMMARY']);
    expect(text).not.toContain('PostgreSQL');
  });

  it('preserves plain string skills and plain string bullets without dropping them', () => {
    const rawMapping = {
      summary: 'Experienced Developer',
      skills: ['Go', 'TypeScript', 'Docker'] as any,
      experience: [
        {
          role: 'Backend Lead',
          company: 'Acme',
          bullets: ['Architected event streams', 'Scaled database cluster'] as any,
        },
      ],
    } as unknown as ResumeMapping;

    const text = resumePlainText(rawMapping);
    expect(text).toContain('Go, TypeScript, Docker');
    expect(text).toContain('- Architected event streams');
    expect(text).toContain('- Scaled database cluster');
  });
});

describe('resumePartPlainText', () => {
  it('copies just the contact block or just the named sections', () => {
    expect(resumePartPlainText(mapping, 'contact')).toBe(
      'Sam Rivera\nsam@example.com | Austin, TX\nlinkedin.com/in/sam',
    );
    const summary = resumePartPlainText(mapping, ['summary']);
    expect(summary.startsWith('SUMMARY\n')).toBe(true);
    expect(summary).not.toContain('Sam Rivera');
    expect(resumePartPlainText(mapping, ['publications'])).toBe('');
  });
});

describe('headline, tagline, and project role', () => {
  it('prints them under the name and beside the project name', () => {
    const text = resumePlainText({
      ...mapping,
      contact: {
        ...mapping.contact,
        headline: 'Senior Software Engineer',
        tagline: 'Go | Kafka | AWS',
      },
      projects: [{ ...mapping.projects[0]!, role: 'Creator' }],
    });
    expect(text.startsWith('Sam Rivera\nSenior Software Engineer\nGo | Kafka | AWS\n')).toBe(true);
    expect(text).toContain('Ledger | Creator | Go, Kafka');
  });
});
