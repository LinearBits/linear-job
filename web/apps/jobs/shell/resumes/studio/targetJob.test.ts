/**
 * @vitest-environment happy-dom
 */
import { beforeEach, describe, expect, it } from 'vitest';
import type { ResumeMapping } from '../data/resumesApi';
import {
  extractTargetKeywords,
  keywordCoverage,
  readTargetJob,
  reorderForKeywords,
  tailoringChecklist,
  writeTargetJob,
  type TargetJob,
} from './targetJob';

const base: ResumeMapping = {
  contact: { name: 'Ada', email: 'ada@example.com', phone: '', location: '', links: [] },
  summary: 'Backend engineer building payment APIs in Go.',
  skills: [
    { name: 'Java', category: '', tags: [], weight: 1 },
    { name: 'Go', category: '', tags: [], weight: 1 },
    { name: 'PostgreSQL', category: '', tags: [], weight: 1 },
  ],
  experience: [
    {
      company: 'Acme',
      role: 'Engineer',
      start: '2020',
      end: 'Present',
      bullets: [
        { text: 'Wrote internal docs for the team.', tags: [] },
        { text: 'Ran Kafka consumers on Kubernetes for 40 services.', tags: [] },
      ],
    },
    {
      company: 'Globex',
      role: 'Developer',
      start: '2017',
      end: '2020',
      bullets: [{ text: 'Built PostgreSQL schemas.', tags: [] }],
    },
  ],
  projects: [],
  education: [],
  certifications: [],
};

const POSTING = `Senior Backend Engineer
Requirements: 5+ years with Go and Kubernetes. Must have Kafka experience.
Nice to have: Terraform, gRPC. You will use Kubernetes daily.`;

describe('extractTargetKeywords', () => {
  it('finds vocabulary skills and acronyms, requirements first', () => {
    const keywords = extractTargetKeywords(POSTING);
    const labels = keywords.map((k) => k.label);
    expect(labels).toEqual(expect.arrayContaining(['Go', 'Kubernetes', 'Kafka', 'Terraform']));
    const kubernetes = keywords.find((k) => k.label === 'Kubernetes');
    expect(kubernetes?.weight).toBe(2);
    expect(keywords[0]!.weight).toBe(2);
    expect(labels).not.toContain('US');
  });

  it('is empty without a description', () => {
    expect(extractTargetKeywords('   ')).toEqual([]);
  });

  it('reads requirements phrased after the skill without counting ordinary verbs', () => {
    const keywords = extractTargetKeywords(
      'Go is required. React is preferred. React with empathy.',
    );
    expect(keywords.map(({ label, priority }) => [label, priority])).toEqual([
      ['Go', 'Required'],
      ['React', 'Preferred'],
    ]);
    expect(extractTargetKeywords('Go above and beyond. React with empathy.')).toEqual([]);
  });
});

describe('keywordCoverage', () => {
  it('uses résumé evidence and excludes title and responsibility acronyms from gaps', () => {
    const keywords = extractTargetKeywords(
      'QA Backend Engineer\nRequired: Go, PostgreSQL and Kubernetes. Preferred: React and AWS. Build reliable APIs.',
    );
    const coverage = keywordCoverage(
      {
        ...base,
        skills: [],
        summary: 'Backend engineer building PostgreSQL services in Go and React.',
        experience: [
          {
            ...base.experience[0]!,
            bullets: [{ text: 'Improved Go and PostgreSQL throughput by 30%.', tags: [] }],
          },
        ],
      },
      keywords,
    );
    expect(coverage.covered.map((skill) => skill.label).sort()).toEqual([
      'Go',
      'PostgreSQL',
      'React',
    ]);
    expect(coverage.missing.map((skill) => skill.label).sort()).toEqual(['AWS', 'Kubernetes']);
  });

  it('keeps acronyms explicitly listed as requirements', () => {
    const keywords = extractTargetKeywords('Required: QA. Preferred: SOC2.');
    expect(keywords.map((skill) => skill.label)).toEqual(['QA', 'SOC2']);
  });

  it('splits covered from missing and weights requirements double', () => {
    const keywords = extractTargetKeywords(POSTING);
    const coverage = keywordCoverage(base, keywords);
    const covered = coverage.covered.map((k) => k.label);
    expect(covered).toEqual(expect.arrayContaining(['Go', 'Kubernetes', 'Kafka']));
    expect(coverage.missing.map((k) => k.label)).toContain('Terraform');
    expect(coverage.score).toBeGreaterThan(50);
    expect(coverage.score).toBeLessThan(100);
  });
});

describe('reorderForKeywords', () => {
  it('leads with matching skills and bullets but keeps roles in order', () => {
    const next = reorderForKeywords(base, ['Kubernetes', 'PostgreSQL']);
    expect(next.skills[0]!.name).toBe('PostgreSQL');
    expect(next.experience.map((r) => r.company)).toEqual(['Acme', 'Globex']);
    expect(next.experience[0]!.bullets[0]!.text).toMatch(/Kubernetes/);
  });

  it('is a no-op without keywords', () => {
    expect(reorderForKeywords(base, [])).toBe(base);
  });
});

describe('tailoringChecklist', () => {
  it('tracks the target, coverage, summary, skill order and a saved variant', () => {
    const target: TargetJob = {
      role: 'Backend Engineer',
      company: 'Stripe',
      description: POSTING,
      focus: '',
      updatedAt: '',
    };
    const coverage = keywordCoverage(base, extractTargetKeywords(POSTING));
    const steps = tailoringChecklist(base, target, coverage, []);
    expect(steps.find((s) => s.id === 'target')!.done).toBe(true);
    expect(steps.find((s) => s.id === 'summary')!.done).toBe(true);
    expect(steps.find((s) => s.id === 'variant')!.done).toBe(false);
  });
});

describe('target persistence', () => {
  beforeEach(() => window.localStorage.clear());

  it('round-trips per résumé and forgets an empty target', () => {
    writeTargetJob('r1', {
      role: 'SRE',
      company: '',
      description: 'Terraform',
      focus: '',
      updatedAt: 'x',
    });
    expect(readTargetJob('r1')?.role).toBe('SRE');
    expect(readTargetJob('r2')).toBeNull();
    writeTargetJob('r1', { role: '', company: '', description: '', focus: '', updatedAt: '' });
    expect(readTargetJob('r1')).toBeNull();
  });
});
