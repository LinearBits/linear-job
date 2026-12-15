import { describe, expect, it } from 'vitest';
import { coverLetterKit, starKit } from './kits';
import { isKitEmpty, parseKit, serializeKit, type KitValue } from './sectionKit';

describe('serializeKit (prose / cover letter)', () => {
  it('joins sections as label-free paragraphs and bullets', () => {
    const value: KitValue = {
      hook: 'I have shipped payments infra for five years.',
      whyCompany: 'Your latency work is exactly my wheelhouse.',
      whyMe: 'I lead from the front and ship.',
      proof: 'Cut p99 by 40%\nOwned the on-call rotation',
      close: 'I would love to talk.',
    };
    expect(serializeKit(coverLetterKit, value)).toBe(
      [
        'I have shipped payments infra for five years.',
        'Your latency work is exactly my wheelhouse.',
        'I lead from the front and ship.',
        '\u2022 Cut p99 by 40%\n\u2022 Owned the on-call rotation',
        'I would love to talk.',
      ].join('\n\n'),
    );
  });

  it('skips empty sections entirely', () => {
    expect(serializeKit(coverLetterKit, { hook: 'Only a hook.' })).toBe('Only a hook.');
    expect(serializeKit(coverLetterKit, {})).toBe('');
  });
});

describe('serializeKit + parseKit (labeled / STAR)', () => {
  const value: KitValue = {
    situation: 'Team was missing its SLA.',
    task: 'I owned reliability.',
    action: 'I built a triage rotation and dashboards.',
    result: 'We hit 99.9% for two quarters.',
    tags: 'leadership, reliability',
  };

  it('serializes to labeled blocks', () => {
    expect(serializeKit(starKit, value)).toBe(
      [
        'Situation: Team was missing its SLA.',
        'Task: I owned reliability.',
        'Action: I built a triage rotation and dashboards.',
        'Result: We hit 99.9% for two quarters.',
        'Tags: leadership, reliability',
      ].join('\n\n'),
    );
  });

  it('round-trips back into section values', () => {
    const text = serializeKit(starKit, value);
    expect(parseKit(starKit, text)).toEqual(value);
  });

  it('parses even when a section is missing', () => {
    const text = 'Situation: A.\n\nResult: B.';
    expect(parseKit(starKit, text)).toEqual({ situation: 'A.', result: 'B.' });
  });
});

describe('parseKit guards', () => {
  it('returns empty for prose kits (not round-trippable) and blank input', () => {
    expect(parseKit(coverLetterKit, 'Some letter text.')).toEqual({});
    expect(parseKit(starKit, '')).toEqual({});
  });
});

describe('isKitEmpty', () => {
  it('detects whitespace-only values', () => {
    expect(isKitEmpty(starKit, {})).toBe(true);
    expect(isKitEmpty(starKit, { situation: '   ' })).toBe(true);
    expect(isKitEmpty(starKit, { situation: 'x' })).toBe(false);
  });
});
