import { describe, expect, it } from 'vitest';
import type { ResumeMapping } from '../data/resumesApi';
import {
  auditResumeWithEncyclopedia,
  canonicalizeSkillsWithEncyclopedia,
  computeSectionSpaceBudget,
  getBulletEncyclopediaBoosts,
} from './encyclopediaEngine';
import { loadEncyclopediaCatalog, resolveEncyclopediaSkill } from './encyclopediaLoader';

const CATALOG = await loadEncyclopediaCatalog();

const SAMPLE_MAPPING: ResumeMapping = {
  contact: {
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    phone: '',
    location: 'London',
    links: [],
  },
  summary: 'Staff backend engineer scaling distributed Kafka and PostgreSQL systems in Go.',
  skills: [
    { name: 'k8s', category: '', tags: [], weight: 1 },
    { name: 'pg', category: '', tags: [], weight: 1 },
    { name: 'Kafka', category: 'Messaging', tags: [], weight: 1 },
    { name: 'Docker', category: '', tags: [], weight: 1 },
  ],
  experience: [
    {
      company: 'Stripe',
      role: 'Staff Engineer',
      start: '2022',
      end: 'Present',
      bullets: [
        {
          text: 'Scaled PostgreSQL and Kafka event pipelines in Go on Kubernetes, cutting p99 latency by 40%.',
          tags: [],
        },
        {
          text: 'Deployed Redis caching layer to reduce read load by 65%.',
          tags: [],
        },
      ],
    },
  ],
  projects: [],
  education: [{ school: 'MIT', degree: 'BS CS', start: '2014', end: '2018' }],
  certifications: [],
};

describe('Encyclopedia Studio engine', () => {
  it('resolves aliases and shorthand names to canonical Encyclopedia entries', () => {
    expect(resolveEncyclopediaSkill('k8s', CATALOG)?.id).toBe('kubernetes');
    expect(resolveEncyclopediaSkill('pg', CATALOG)?.id).toBe('postgresql');
    expect(resolveEncyclopediaSkill('golang', CATALOG)?.id).toBe('go');
  });

  it('audits backed skills, unbacked skills, implicit bullet skills, and transferable JD matches', () => {
    const audit = auditResumeWithEncyclopedia(SAMPLE_MAPPING, CATALOG, [
      { label: 'RabbitMQ', key: 'rabbitmq', weight: 2 },
    ]);

    expect(audit.backedSkills.map((s) => s.id)).toEqual(
      expect.arrayContaining(['kubernetes', 'postgresql', 'kafka']),
    );
    expect(audit.unbackedSkills.map((s) => s.id)).toContain('docker');
    expect(audit.implicitSkills.map((s) => s.entry.id)).toEqual(
      expect.arrayContaining(['redis', 'go']),
    );
    expect(audit.aliasNormalizations.length).toBeGreaterThanOrEqual(2);
    expect(audit.transferableMatches.some((m) => m.missingEntry.id === 'rabbitmq')).toBe(true);
    expect(audit.stackAlignments.length).toBeGreaterThan(0);
  });

  it('canonicalizes skill aliases and assigns Encyclopedia categories without losing custom skills', () => {
    const mappingWithCustom: ResumeMapping = {
      ...SAMPLE_MAPPING,
      skills: [
        ...SAMPLE_MAPPING.skills,
        { name: 'Kubernetes', category: '', tags: [], weight: 1 }, // duplicate of k8s
        { name: 'CustomProprietaryTool', category: '', tags: [], weight: 1 },
      ],
    };
    const { mapping, changedCount } = canonicalizeSkillsWithEncyclopedia(
      mappingWithCustom,
      CATALOG,
    );
    expect(changedCount).toBeGreaterThan(0);
    const names = mapping.skills.map((s) => s.name);
    expect(names).toContain('Kubernetes');
    expect(names).toContain('PostgreSQL');
    expect(names).toContain('CustomProprietaryTool');
    expect(names.filter((n) => n === 'Kubernetes')).toHaveLength(1);
    const pg = mapping.skills.find((s) => s.name === 'PostgreSQL');
    expect(pg?.category).toBeTruthy();
  });

  it('generates zero-token Encyclopedia bullet booster cues for detected skills', () => {
    const cues = getBulletEncyclopediaBoosts(
      'Migrated reporting workloads to PostgreSQL and Kafka.',
      CATALOG,
    );
    expect(cues.map((c) => c.skill.id)).toEqual(expect.arrayContaining(['postgresql', 'kafka']));
    expect(cues[0]!.vocabTerms.length + cues[0]!.productionCues.length).toBeGreaterThan(0);
  });

  it('computes section space budget shares summing cleanly around 100%', () => {
    const budget = computeSectionSpaceBudget(SAMPLE_MAPPING);
    expect(budget.experience.percent).toBeGreaterThan(budget.education.percent);
    const sum = Object.values(budget).reduce((acc, s) => acc + s.percent, 0);
    expect(sum).toBeGreaterThanOrEqual(95);
    expect(sum).toBeLessThanOrEqual(105);
  });
});
