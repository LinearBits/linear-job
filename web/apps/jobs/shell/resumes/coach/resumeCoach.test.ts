import { describe, expect, it } from 'vitest';
import type { ResumeMapping } from '../data/resumesApi';
import {
  bulletTense,
  coachResume,
  formatMonths,
  parseResumeDate,
  readability,
  resumeTimeline,
  skillEvidence,
  syllables,
  termPattern,
} from './resumeCoach';
import { buildPitchKit, topSkills, yearsOfExperience } from './resumePitch';

const NOW = new Date('2026-11-12T12:00:00Z');

function bullet(text: string) {
  return { text, tags: [] };
}

function mapping(overrides: Partial<ResumeMapping> = {}): ResumeMapping {
  return {
    contact: {
      name: 'Dana Rivers',
      email: 'dana.rivers@example.com',
      phone: '+1 (312) 555-0199',
      location: 'Chicago, IL',
      links: ['linkedin.com/in/dana', 'github.com/dana'],
    },
    summary:
      'Backend engineer with eight years building payment APIs and data pipelines in Go and Python for high-volume products.',
    skills: [
      { name: 'Go', category: 'Languages', tags: [], weight: 3 },
      { name: 'Python', category: 'Languages', tags: [], weight: 2 },
      { name: 'Kubernetes', category: 'Infra', tags: [], weight: 1 },
    ],
    experience: [
      {
        company: 'Acme Pay',
        role: 'Senior Engineer',
        start: 'Mar 2022',
        end: 'Present',
        bullets: [
          bullet('Lead the ledger team of 6 engineers shipping a Go settlement service.'),
          bullet('Cut p99 checkout latency by 40% with Redis caching on Kubernetes.'),
        ],
      },
      {
        company: 'Globex',
        role: 'Engineer',
        start: 'Jan 2018',
        end: 'Dec 2021',
        bullets: [
          bullet('Built a Python ETL that moved 2 TB a day into the warehouse.'),
          bullet('Migrated 40 services from VMs to containers with zero downtime.'),
        ],
      },
    ],
    projects: [],
    education: [],
    certifications: [],
    ...overrides,
  };
}

describe('resume coach', () => {
  it('passes a clean résumé with few findings and a high polish score', () => {
    const report = coachResume(mapping(), NOW);
    expect(report.counts.critical).toBe(0);
    expect(report.findings.filter((f) => f.check === 'tense')).toEqual([]);
    expect(report.polish).toBeGreaterThan(80);
  });

  it('flags duty language with a stronger alternative and the field to fix', () => {
    const report = coachResume(
      mapping({
        experience: [
          {
            company: 'Globex',
            role: 'Engineer',
            start: '2018',
            end: '2021',
            bullets: [bullet('Responsible for the billing service and various integrations.')],
          },
        ],
      }),
      NOW,
    );
    const weak = report.findings.find((f) => f.check === 'weak-language');
    expect(weak?.fieldPath).toBe('experience.0.bullets.0.text');
    expect(weak?.suggestion).toMatch(/Led/);
  });

  it('flags present tense in a past role and mixed tense in the current one', () => {
    const report = coachResume(
      mapping({
        experience: [
          {
            company: 'Acme',
            role: 'Senior Engineer',
            start: '2022',
            end: 'Present',
            bullets: [
              bullet('Lead the platform team of 5.'),
              bullet('Built the CI system.'),
              bullet('Own the on-call rotation.'),
            ],
          },
          {
            company: 'Globex',
            role: 'Engineer',
            start: '2018',
            end: '2021',
            bullets: [bullet('Develop internal tooling for 30 teams.')],
          },
        ],
      }),
      NOW,
    );
    const tense = report.findings.filter((f) => f.check === 'tense');
    expect(tense.map((f) => f.severity).sort()).toEqual(['info', 'warning']);
    expect(tense.find((f) => f.severity === 'warning')?.fieldPath).toBe(
      'experience.1.bullets.0.text',
    );
  });

  it('flags an opening verb used three or more times', () => {
    const report = coachResume(
      mapping({
        projects: [
          {
            name: 'Side',
            tags: [],
            bullets: [
              bullet('Built a CLI used by 2k developers.'),
              bullet('Built a VS Code extension with 10k installs.'),
              bullet('Built the docs site in Astro.'),
            ],
          },
        ],
      }),
      NOW,
    );
    const repeated = report.findings.find((f) => f.check === 'repeated-verb');
    expect(repeated?.title).toMatch(/Built/);
    expect(repeated?.suggestion).toMatch(/Engineered/);
  });

  it('flags passive voice, buzzwords, pronouns and long bullets', () => {
    const report = coachResume(
      mapping({
        summary: 'I am a passionate team player with a proven track record of shipping.',
        experience: [
          {
            company: 'Globex',
            role: 'Engineer',
            start: '2018',
            end: '2021',
            bullets: [
              bullet('The new API was designed by me and adopted by 12 teams.'),
              bullet(`Delivered ${'a very long description of the work '.repeat(8)}`),
            ],
          },
        ],
      }),
      NOW,
    );
    const checks = new Set(report.findings.map((f) => f.check));
    for (const check of ['passive', 'buzzword', 'pronoun', 'bullet-length'] as const) {
      expect(checks.has(check)).toBe(true);
    }
  });

  it('flags missing contact essentials as critical', () => {
    const report = coachResume(
      mapping({
        contact: { name: '', email: 'not-an-email', phone: '12', location: '', links: [] },
      }),
      NOW,
    );
    expect(report.counts.critical).toBeGreaterThanOrEqual(2);
    const ids = report.findings.map((f) => f.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'contact:name',
        'contact:email',
        'contact:phone',
        'contact:linkedin',
      ]),
    );
  });
});

describe('dates and timeline', () => {
  it('reads the date shapes résumés use', () => {
    expect(parseResumeDate('Mar 2021', 'start')).toEqual({
      month: 2021 * 12 + 2,
      kind: 'month-year',
    });
    expect(parseResumeDate('September 2020', 'start')?.month).toBe(2020 * 12 + 8);
    expect(parseResumeDate('03/2021', 'start')).toEqual({ month: 2021 * 12 + 2, kind: 'numeric' });
    expect(parseResumeDate('2021-03', 'start')?.month).toBe(2021 * 12 + 2);
    expect(parseResumeDate('2021', 'start')?.month).toBe(2021 * 12);
    expect(parseResumeDate('2021', 'end')?.month).toBe(2021 * 12 + 11);
    expect(parseResumeDate('Present', 'end', NOW)?.kind).toBe('present');
    expect(parseResumeDate('sometime', 'start')).toBeNull();
  });

  it('finds gaps and overlaps between roles', () => {
    const timeline = resumeTimeline(
      mapping({
        experience: [
          { company: 'C', role: 'Lead', start: 'Jun 2024', end: 'Present', bullets: [] },
          { company: 'B', role: 'Eng', start: 'Jan 2020', end: 'Dec 2022', bullets: [] },
          { company: 'A', role: 'Eng', start: 'Jan 2016', end: 'Mar 2020', bullets: [] },
        ],
      }),
      NOW,
    );
    expect(timeline.gaps).toEqual([{ afterIndex: 1, beforeIndex: 0, months: 17 }]);
    // Jan–Mar 2020 inclusive, the same month counting the gap uses.
    expect(timeline.overlaps).toEqual([{ a: 2, b: 1, months: 3 }]);
    expect(formatMonths(17)).toBe('1 yr 5 mo');
  });

  it('turns an end-before-start role into a critical finding', () => {
    const report = coachResume(
      mapping({
        experience: [{ company: 'A', role: 'Eng', start: '2022', end: '2020', bullets: [] }],
      }),
      NOW,
    );
    expect(report.findings.find((f) => f.id === 'dates:order:0')?.severity).toBe('critical');
  });
});

describe('skills, tense and readability helpers', () => {
  it('matches terms with symbols as whole words', () => {
    expect(termPattern('C++').test('Wrote C++ services')).toBe(true);
    expect(termPattern('Go').test('Good results')).toBe(false);
    expect(termPattern('Node.js').test('APIs in Node.js.')).toBe(true);
  });

  it('separates proven skills, unproven skills and tools missing from the list', () => {
    const evidence = skillEvidence(mapping());
    expect(evidence.proven).toEqual(['Go', 'Python', 'Kubernetes']);
    expect(evidence.unproven).toEqual([]);
    expect(evidence.missing).toEqual(['Redis']);
  });

  it('reads tense from the opening verb', () => {
    expect(bulletTense('Built a thing')).toBe('past');
    expect(bulletTense('Optimized queries')).toBe('past');
    expect(bulletTense('Lead the team')).toBe('present');
    expect(bulletTense('Builds tooling')).toBe('present');
    expect(bulletTense('Managing vendors')).toBe('present');
    expect(bulletTense('Kubernetes migration')).toBe('unknown');
  });

  it('scores readability on summary and bullets', () => {
    expect(syllables('engineer')).toBeGreaterThanOrEqual(3);
    const result = readability(mapping());
    expect(result?.score).toBeGreaterThan(0);
    expect(result?.avgWordsPerBullet).toBeGreaterThan(5);
    expect(readability(mapping({ summary: '', experience: [] }))).toBeNull();
  });
});

describe('pitch kit', () => {
  it('builds a headline, intro and pitch from the résumé', () => {
    const kit = buildPitchKit(mapping(), NOW);
    expect(topSkills(mapping())).toEqual(['Go', 'Python', 'Kubernetes']);
    expect(yearsOfExperience(mapping(), NOW)).toBe(8);
    expect(kit.headline).toBe('Senior Engineer · Go, Python, Kubernetes · 8+ years');
    expect(kit.intro).toBe(
      'I’m a Senior Engineer with 8+ years of experience in Go, Python, and Kubernetes.',
    );
    expect(kit.pitch).toContain('Most recently at Acme Pay, I lead the ledger team');
  });

  it('degrades gracefully on an empty résumé', () => {
    const kit = buildPitchKit(mapping({ summary: '', skills: [], experience: [] }), NOW);
    expect(kit.headline).toBe('Professional');
    expect(kit.years).toBeNull();
  });
});
