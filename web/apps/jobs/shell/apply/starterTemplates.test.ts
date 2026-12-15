import { describe, expect, it } from 'vitest';
import {
  answerStarterCategories,
  answerStarters,
  coverStarterCategories,
  coverStarters,
  fillCoverStarter,
  fillTemplateField,
  hasTemplateFields,
  templateFields,
} from './starterTemplates';

describe('AI Apply starter library', () => {
  it('keeps categorized samples distinct and marked for personalization', () => {
    expect(coverStarters).toHaveLength(32);
    expect(answerStarters).toHaveLength(214);
    expect(new Set(coverStarters.map((starter) => starter.id)).size).toBe(coverStarters.length);
    expect(new Set(answerStarters.map((starter) => starter.id)).size).toBe(answerStarters.length);
    expect(new Set(coverStarters.map((starter) => starter.category))).toEqual(
      new Set(coverStarterCategories.map((category) => category.id)),
    );
    expect(
      answerStarters
        .filter((starter) => starter.category === 'general')
        .every((starter) => starter.sampleGroup),
    ).toBe(true);
    expect(
      new Set(answerStarters.map((starter) => starter.sampleGroup ?? starter.category)),
    ).toEqual(new Set(answerStarterCategories.map((category) => category.id)));
    expect(coverStarters.every((starter) => hasTemplateFields(starter.body))).toBe(true);
    expect(answerStarters.every((starter) => hasTemplateFields(starter.answer))).toBe(true);
  });

  it('fills only the known job and company, leaving candidate claims as prompts', () => {
    const starter = coverStarters.find((item) => item.id === 'product');
    expect(starter).toBeDefined();
    const draft = fillCoverStarter(starter!, { title: 'Product Manager', companyName: 'Acme' });
    expect(draft).toContain('Product Manager');
    expect(draft).toContain('Acme');
    expect(hasTemplateFields(draft)).toBe(true);
    expect(hasTemplateFields('{{company}}')).toBe(true);
    expect(hasTemplateFields('[[unfinished')).toBe(true);
    expect(hasTemplateFields('I delivered a verified result.')).toBe(false);
  });

  it('guides repeated fields once and inserts details literally', () => {
    const draft = 'I built [[project]]; [[project]] helped {{company}}.';
    expect(templateFields(draft)).toEqual(['[[project]]', '{{company}}']);
    const filled = fillTemplateField(draft, '[[project]]', '  $1 search tool  ');
    expect(filled).toBe('I built $1 search tool; $1 search tool helped {{company}}.');
    expect(templateFields(filled)).toEqual(['{{company}}']);
    expect(templateFields('I built [[unfinished')).toEqual([]);
    expect(hasTemplateFields('I built [[unfinished')).toBe(true);
  });

  it('hydrates candidate name, location, skills, and role from parsed resume context while preserving job-specific prompts', () => {
    const relocationStarter = coverStarters.find((item) => item.id === 'relocation');
    expect(relocationStarter).toBeDefined();
    const draft = fillCoverStarter(
      relocationStarter!,
      { title: 'Senior Backend Engineer', companyName: 'Stripe' },
      {
        fullName: 'Ada Lovelace',
        location: 'Austin, TX',
        currentTitle: 'Senior Software Engineer',
        topSkills: ['Go', 'PostgreSQL', 'Kubernetes'],
      },
    );
    expect(draft).toContain('Ada Lovelace');
    expect(draft).toContain('Austin, TX');
    expect(draft).not.toContain('[[your name]]');
    expect(draft).not.toContain('[[current location]]');
    // Job-specific claim prompts stay editable for truthfulness.
    expect(hasTemplateFields(draft)).toBe(true);
  });
});
