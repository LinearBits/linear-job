import { describe, expect, it } from 'vitest';
import { calculateClientAtsScore } from '@/lib/resume/resumeGrade';
import { toLearnResumeMapping } from '@/surfaces/career/resume/lib/learnResumeAdapter';
import type { ResumeMapping } from './data/resumesApi';
import { bulletQuantification, scoreResume, scoreTone } from './resumeScore';

function mapping(over: Partial<ResumeMapping> = {}): ResumeMapping {
  return {
    contact: { name: '', email: '', phone: '', location: '', links: [] },
    summary: '',
    skills: [],
    experience: [],
    projects: [],
    education: [],
    certifications: [],
    ...over,
  };
}

const skill = (name: string) => ({ name, category: '', tags: [], weight: 1 });

const strong = mapping({
  contact: {
    name: 'Sam Lee',
    email: 's@x.com',
    phone: '+1 512 555 0100',
    location: 'Remote',
    links: ['github.com/sam'],
  },
  summary:
    'Backend engineer with eight years building high-scale Go services for payments, search and streaming platforms, leading teams that ship reliable systems on AWS and Kubernetes.',
  skills: ['Go', 'PostgreSQL', 'AWS', 'Kafka', 'Docker', 'Kubernetes', 'Redis', 'gRPC'].map(skill),
  experience: [
    {
      company: 'Acme',
      role: 'Senior Engineer',
      start: '2020',
      end: '2024',
      bullets: [
        { text: 'Built a service handling 10k rps, cutting p99 latency 40%', tags: [] },
        { text: 'Led a team of 5 to ship a payments platform generating $2M ARR', tags: [] },
        { text: 'Reduced infra cost 30% by migrating to spot instances', tags: [] },
      ],
    },
  ],
  education: [
    { school: 'UT Austin', degree: 'B.S. Computer Science', start: '', end: '', details: '' },
  ],
  projects: [{ name: 'pgwatch', tags: [], bullets: [] }],
});

describe('scoreResume', () => {
  it('scores an empty résumé near zero', () => {
    const score = scoreResume(mapping());
    expect(score.overallScore).toBeLessThan(20);
    expect(score.checks).toHaveLength(7);
  });

  it('is the same number Learn computes from the translated record', () => {
    expect(scoreResume(strong).overallScore).toBe(
      calculateClientAtsScore(toLearnResumeMapping(strong)).overallScore,
    );
  });

  it('rewards a complete, quantified, action-led résumé', () => {
    const score = scoreResume(strong);
    expect(score.overallScore).toBeGreaterThanOrEqual(85);
    expect(scoreTone(score.overallScore)).toBe('good');
    expect(score.checks?.find((c) => c.id === 'writing')?.status).toBe('complete');
  });

  it('flags weak, unquantified bullets', () => {
    const weak = mapping({
      contact: { name: 'Sam', email: 's@x.com', phone: '', location: '', links: [] },
      summary: 'Engineer.',
      skills: [skill('Go')],
      experience: [
        {
          company: 'Acme',
          role: 'Engineer',
          start: '',
          end: '',
          bullets: [
            {
              text: 'Responsible for maintaining the backend services and various tasks',
              tags: [],
            },
          ],
        },
      ],
    });
    const score = scoreResume(weak);
    expect(score.checks?.find((c) => c.id === 'writing')?.status).not.toBe('complete');
    expect(score.suggestions?.some((s) => s.id === 'skills')).toBe(true);
    expect(bulletQuantification(weak)).toBe('bad');
  });

  it('leaves hidden sections out of the score', () => {
    const hidden = { ...strong, presentation: { hiddenSections: ['experience' as const] } };
    expect(scoreResume(hidden).overallScore).toBeLessThan(scoreResume(strong).overallScore);
    expect(bulletQuantification(hidden)).toBe('bad');
    expect(bulletQuantification(strong)).toBe('good');
  });
});
