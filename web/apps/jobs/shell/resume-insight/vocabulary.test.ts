import { afterEach, describe, expect, it } from 'vitest';
import { setLiveTechSkills } from '@/content/techSkillsLive';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { canonicalSkill, extractSkillNames, findSkillSpans } from './vocabulary';

const runtime = createTestRuntime();
const found = (text: string) =>
  findSkillSpans(text, runtime).map((span) => text.slice(span.start, span.end));

describe('skill names that are also ordinary words', () => {
  afterEach(() => setLiveTechSkills(null, runtime));

  it.each([
    'Took the rest of the shift.',
    'Rest periods were tracked for every patient.',
    'Handled express shipping and a ruby ring repair.',
    'Bought an elixir, a flask and a helm.',
  ])('leaves ordinary use alone: %s', (text) => {
    expect(found(text)).toEqual([]);
    expect(extractSkillNames(text, 5, runtime)).toEqual([]);
  });

  it.each([
    ['Built REST services', ['REST']],
    ['Wrote jobs in Rust for the billing team', ['Rust']],
    ['Selenium, Cypress and Jest', ['Selenium', 'Cypress', 'Jest']],
    ['flask', ['flask']],
  ])('marks the product when it is written as a name: %s', (text, names) => {
    expect(found(text)).toEqual(names);
  });

  it('finds a skill whatever was looked up before', () => {
    expect(canonicalSkill('React components at scale', runtime)).toBeNull();
    expect(found('React, Node.js')).toEqual(['React', 'Node.js']);
  });

  it('keeps the wider catalog from reading ordinary prose as software', () => {
    const skill = (id: string, name: string, aliases: string[]) => ({
      id,
      name,
      kind: 'concept' as const,
      categoryIds: [],
      summary: '',
      aliases,
    });
    setLiveTechSkills(
      {
        categories: [],
        skills: [
          skill('observability', 'Observability', ['monitoring']),
          skill('ray', 'Ray', []),
          skill('hugging-face', 'Hugging Face', ['transformers']),
        ],
      },
      runtime,
    );
    expect(
      found('Haemodynamic monitoring, X-Ray reading and transformers for substations'),
    ).toEqual([]);
    expect(found('Trained models with Ray and Hugging Face')).toEqual(['Ray', 'Hugging Face']);
  });
});
