import { describe, expect, it } from 'vitest';
import type { ResumeMapping } from '../data/resumesApi';
import {
  analyzeBulletMeaning,
  analyzeFullResumeMeaning,
  inferImplicitSkills,
  normalizeMeaningFieldPath,
} from './semanticMeaning';

const SAMPLE_MAPPING: ResumeMapping = {
  contact: {
    name: 'Ada Lovelace',
    headline: 'Staff Distributed Systems Engineer',
    email: 'ada@example.com',
    phone: '',
    location: '',
    links: [],
  },
  summary: 'Staff engineer building low-latency data pipelines and mentoring teams.',
  skills: [
    { name: 'Go', category: 'Languages', tags: [], weight: 1 },
    { name: 'TypeScript', category: 'Languages', tags: [], weight: 1 },
  ],
  experience: [
    {
      company: 'LinearBits',
      role: 'Staff Software Engineer',
      start: 'Jan 2023',
      end: 'Present',
      bullets: [
        {
          text: 'Architected event-driven Kafka sharding layer reducing p99 latency by 42% across 180k RPS.',
          tags: [],
        },
        {
          text: 'Helped with CI/CD pipeline alerts and on-call SLO reviews.',
          tags: [],
        },
      ],
    },
  ],
  projects: [],
  education: [],
  certifications: [],
};

describe('semanticMeaning', () => {
  it('classifies strategic quantified bullets as authority and passive unquantified bullets as risk', () => {
    const strong = analyzeBulletMeaning(
      'Architected Kafka sharding layer reducing p99 latency by 42%.',
      {
        path: 'experience[0].bullets[0]',
        section: 'experience',
        entryIndex: 0,
        bulletIndex: 0,
        roleLabel: 'Staff Software Engineer · LinearBits',
      },
    );
    expect(strong.signalTier).toBe('authority');
    expect(strong.verbTier).toBe('strategic');
    expect(strong.hasMetric).toBe(true);

    const weak = analyzeBulletMeaning('Helped with weekly team reports.', {
      path: 'experience[0].bullets[1]',
      section: 'experience',
      entryIndex: 0,
      bulletIndex: 1,
      roleLabel: 'Staff Software Engineer · LinearBits',
    });
    expect(weak.signalTier).toBe('risk');
    expect(weak.verbTier).toBe('passive');
    expect(weak.suggestedUpgrade).toContain('Partnered to deliver');
  });

  it('infers implicit skills not yet listed in mapping.skills', () => {
    const inferred = inferImplicitSkills(SAMPLE_MAPPING);
    const names = inferred.map((item) => item.skill);
    expect(names).toContain('Distributed Systems');
    expect(names).toContain('Performance Optimization');
    expect(names).toContain('Observability & Reliability');
    expect(names).not.toContain('Go');
  });

  it('produces full resume meaning report with seniority, coherence, and probes', () => {
    const report = analyzeFullResumeMeaning(SAMPLE_MAPPING, 'staff_peer');
    expect(report.audience).toBe('staff_peer');
    expect(report.seniority.level).toContain('Staff');
    expect(report.coherence.score).toBeGreaterThan(50);
    expect(report.bulletMeanings).toHaveLength(2);
    expect(report.bulletMeanings[0]!.path).toBe('experience.0.bullets.0.text');
    expect(report.interviewProbes.length).toBeGreaterThan(0);
    expect(report.pitch60s).toContain('Ada Lovelace');
    expect(normalizeMeaningFieldPath('experience[0].bullets[1]')).toBe(
      'experience.0.bullets.1.text',
    );
  });
});
