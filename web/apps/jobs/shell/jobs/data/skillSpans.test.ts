import { afterEach, describe, expect, it } from 'vitest';
import { TECH_SKILLS } from '@/content/techSkills.data';
import { setLiveTechSkills } from '@/content/techSkillsLive';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import {
  canonicalSkill,
  extractSkillNames,
  findEntitySpans,
  findSkillSpans,
  findTitleSpans,
  SKILL_BASELINE_IDS,
  skillDedupKey,
  skillIdFor,
  skillLabel,
} from './skillSpans';

const runtime = createTestRuntime();
afterEach(() => setLiveTechSkills(null, runtime));

describe('findSkillSpans', () => {
  it('returns exact offsets for each mention', () => {
    const text = 'Built React and TypeScript services';
    const spans = findSkillSpans(text);
    expect(spans.map((s) => s.skill)).toEqual(['React', 'TypeScript']);
    const bySkill = Object.fromEntries(spans.map((s) => [s.skill, text.slice(s.start, s.end)]));
    expect(bySkill['React']).toBe('React');
    expect(bySkill['TypeScript']).toBe('TypeScript');
    expect(spans).toHaveLength(2);
    expect(spans[0]!.start).toBeLessThan(spans[1]!.start);
  });

  it('respects word boundaries (Java vs JavaScript)', () => {
    const spans = findSkillSpans('Deep JavaScript experience');
    expect(spans.map((s) => s.skill)).toEqual(['JavaScript']);
  });

  it('does not treat "go to market" as the Go language', () => {
    expect(findSkillSpans('led the go to market plan')).toHaveLength(0);
    expect(findSkillSpans('wrote Golang microservices').map((s) => s.skill)).toEqual([
      'Go',
      'Microservices',
    ]);
  });

  it('resolves overlaps to a single longer span', () => {
    const text = 'Shipped Ruby on Rails apps';
    const spans = findSkillSpans(text);
    expect(spans).toHaveLength(1);
    expect(spans[0]!.skill).toBe('Ruby');
    expect(text.slice(spans[0]!.start, spans[0]!.end)).toBe('Ruby on Rails');
  });

  it('keeps Node.js as one span', () => {
    const text = 'APIs in Node.js';
    const spans = findSkillSpans(text);
    expect(spans).toHaveLength(1);
    expect(text.slice(spans[0]!.start, spans[0]!.end)).toBe('Node.js');
  });

  it('memoizes results for identical strings', () => {
    const text = 'React and Docker everywhere';
    expect(findSkillSpans(text, runtime)).toBe(findSkillSpans(text, runtime));
  });

  it('returns empty for empty text', () => {
    expect(findSkillSpans('')).toEqual([]);
  });
});

describe('findTitleSpans', () => {
  it('detects seniority + discipline + noun titles with exact offsets', () => {
    const text = 'Worked as Senior Backend Engineer at Acme';
    const spans = findTitleSpans(text);
    expect(spans).toHaveLength(1);
    expect(text.slice(spans[0]!.start, spans[0]!.end)).toBe('Senior Backend Engineer');
  });

  it('detects bare seniority + noun and manager titles', () => {
    expect(findTitleSpans('Promoted to Staff Engineer').map((s) => s.title)).toEqual([
      'Staff Engineer',
    ]);
    expect(findTitleSpans('Reported to the Product Manager').map((s) => s.title)).toEqual([
      'Product Manager',
    ]);
  });

  it('ignores non-title prose', () => {
    expect(findTitleSpans('engineered a faster pipeline')).toHaveLength(0);
  });
});

describe('findEntitySpans', () => {
  it('prefers the longer title span over an embedded skill', () => {
    const spans = findEntitySpans('Hired as Machine Learning Engineer');
    expect(spans).toHaveLength(1);
    expect(spans[0]!.kind).toBe('title');
    expect(spans[0]!.key).toBe('Machine Learning Engineer');
  });

  it('returns mixed skill and title spans sorted by start', () => {
    const spans = findEntitySpans('Senior Frontend Engineer shipping React and GraphQL');
    expect(spans.map((s) => `${s.kind}:${s.key}`)).toEqual([
      'title:Senior Frontend Engineer',
      'skill:React',
      'skill:GraphQL',
    ]);
  });
});

describe('canonicalSkill', () => {
  it('matches canonical display names case-insensitively', () => {
    expect(canonicalSkill('react')).toBe('React');
    expect(canonicalSkill('PostgreSQL')).toBe('PostgreSQL');
  });

  it('maps aliases through the lexicon regexes', () => {
    expect(canonicalSkill('Golang')).toBe('Go');
    expect(canonicalSkill('postgres')).toBe('PostgreSQL');
    expect(canonicalSkill('k8s')).toBe('Kubernetes');
  });

  it('returns null for unknown skills', () => {
    expect(canonicalSkill('Underwater Basket Weaving')).toBeNull();
    expect(canonicalSkill('')).toBeNull();
  });
});

describe('the vocabulary is the Tech Encyclopedia’s', () => {
  const byId = new Map(TECH_SKILLS.map((skill) => [skill.id, skill]));

  it('names every baseline skill the encyclopedia has with the encyclopedia’s name', () => {
    for (const id of SKILL_BASELINE_IDS) {
      const entry = byId.get(id);
      if (!entry) continue;
      expect(canonicalSkill(id), id).toBe(entry.lexiconName || entry.name);
    }
  });

  it('keys skills by encyclopedia id however they are spelled', () => {
    expect(skillIdFor('k8s')).toBe('kubernetes');
    expect(skillIdFor('Node.js')).toBe('nodejs');
    expect(skillIdFor('ci cd')).toBe('ci-cd');
    expect(skillIdFor('C#')).toBe('csharp');
    expect(skillDedupKey('ReactJS')).toBe(skillDedupKey('react'));
  });

  it('picks up encyclopedia-only skills and aliases when the encyclopedia loads', () => {
    expect(extractSkillNames('We serve traffic with Nginx', 10, runtime)).toEqual([]);
    setLiveTechSkills({ skills: [...TECH_SKILLS], categories: [] }, runtime);
    expect(extractSkillNames('We serve traffic with Nginx', 10, runtime)).toEqual(['Nginx']);
    expect(skillIdFor('large language models', runtime)).toBe('llms');
    expect(canonicalSkill('nginx', runtime)).toBe('Nginx');
  });

  it('never scans prose for short, ambiguous aliases', () => {
    setLiveTechSkills({ skills: [...TECH_SKILLS], categories: [] }, runtime);
    expect(extractSkillNames('Send your CV and we will be in touch', 10, runtime)).toEqual([]);
  });
});

describe('skillLabel', () => {
  it('polishes board tokens', () => {
    expect(skillLabel('ci cd')).toBe('CI/CD');
    expect(skillLabel('nodejs')).toBe('Node.js');
    expect(skillLabel('power bi')).toBe('Power BI');
    expect(skillLabel('tableau')).toBe('Tableau');
    expect(skillLabel('Terraform Cloud')).toBe('Terraform Cloud');
  });
});
