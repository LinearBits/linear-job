import { describe, expect, it } from 'vitest';
import type { ParsedResume } from './types';
import { analyzeResume } from './resumeInsights';

const blankResume: ParsedResume = {
  name: '',
  headline: '',
  email: '',
  phone: '',
  location: '',
  links: [],
  summary: '',
  skills: [],
  experience: [],
  education: [],
  projects: [],
  certifications: [],
  languages: [],
};

const completeResume: ParsedResume = {
  name: 'Maya Chen',
  headline: 'Staff Product Engineer',
  email: 'maya@example.com',
  phone: '+1 312 555 0142',
  location: 'Chicago, IL',
  links: ['https://mayachen.dev'],
  summary:
    'Product engineer with twelve years of experience building accessible platforms for growing teams. Combines technical leadership, product judgment, and measurable delivery to simplify complex workflows, mentor engineers, and ship reliable customer experiences across web and mobile products.',
  skills: [
    'TypeScript',
    'React',
    'Node.js',
    'PostgreSQL',
    'Accessibility',
    'System design',
    'Product strategy',
    'Mentoring',
  ],
  experience: [
    {
      role: 'Staff Engineer',
      company: 'Northstar Labs',
      location: 'Chicago, IL',
      startDate: '2021',
      endDate: '',
      current: true,
      highlights: [
        'Led a platform redesign that increased activation by 24 percent.',
        'Built an accessible component system used by 8 product teams.',
      ],
    },
  ],
  education: [
    {
      institution: 'University of Illinois',
      degree: 'B.S.',
      field: 'Computer Science',
      startDate: '2011',
      endDate: '2015',
    },
  ],
  projects: [
    {
      name: 'Signal Kit',
      description: 'Open-source observability tools.',
      technologies: ['OpenTelemetry'],
      link: 'https://github.com/maya/signal-kit',
    },
  ],
  certifications: [],
  languages: [],
};

describe('analyzeResume', () => {
  it('produces a transparent 100-point result for a complete resume', () => {
    const result = analyzeResume(completeResume);

    expect(result.score).toBe(100);
    expect(result.label).toBe('Excellent');
    expect(result.checks.reduce((total, check) => total + check.maxScore, 0)).toBe(100);
    expect(result.checks.reduce((total, check) => total + check.score, 0)).toBe(result.score);
    expect(result.suggestions).toEqual([]);
    expect(result.strengths.map((strength) => strength.id)).toEqual([
      'contact',
      'positioning',
      'experience',
      'skills',
      'education',
      'writing',
      'supporting',
    ]);
  });

  it('returns a zero score and prioritizes the highest-impact gaps', () => {
    const result = analyzeResume(blankResume);

    expect(result.score).toBe(0);
    expect(result.label).toBe('Needs attention');
    expect(result.strengths).toEqual([]);
    expect(result.suggestions[0]).toMatchObject({
      id: 'experience',
      impact: 25,
    });
    expect(result.checks.every((check) => check.status === 'missing')).toBe(true);
  });

  it('deduplicates skills and explains partial category scores', () => {
    const result = analyzeResume({
      ...blankResume,
      name: 'Maya Chen',
      email: 'maya@example.com',
      skills: ['React', ' react ', 'TypeScript'],
    });
    const contact = result.checks.find((check) => check.id === 'contact');
    const skills = result.checks.find((check) => check.id === 'skills');

    expect(contact).toMatchObject({ score: 10, status: 'partial' });
    expect(skills).toMatchObject({ score: 3, status: 'partial' });
    expect(result.suggestions.find((item) => item.id === 'skills')?.detail).toContain(
      '6 more relevant',
    );
  });
});
