import { describe, expect, it } from 'vitest';
import {
  bracketPlaceholders,
  hasLetterPlaceholders,
  letterPlaceholderFields,
} from './letterPlaceholders';

describe('letter placeholders', () => {
  it('flags single-bracket slots an AI draft left unfilled', () => {
    for (const text of [
      'Dear [Company Name] team,',
      'I bring experience in [specific field or industry].',
      'Sincerely,\n[Your Name]',
      'I cut latency by [X%] last year.',
    ]) {
      expect(hasLetterPlaceholders(text), text).toBe(true);
    }
    expect(bracketPlaceholders('Dear [Company Name] team at [Company Name], [Role]')).toEqual([
      '[Company Name]',
      '[Role]',
    ]);
  });

  it('leaves finished bracket use alone', () => {
    for (const text of [
      'I delivered a verified result.',
      'As shown in prior work [1], and later [2-3].',
      'See my [Portfolio](https://example.com/me) for details.',
      'Loop over items[i] and match a[href] selectors.',
      '[x] Ships weekly',
      'The memo said "recieve" [sic] twice.',
      'I trimmed the intro [...] to fit.',
      '<!--[if mso]><table><![endif]--><p>Plain letter.</p>',
    ]) {
      expect(hasLetterPlaceholders(text), text).toBe(false);
    }
  });

  it('lists double-bracket fields once, without their inner single-bracket echo', () => {
    expect(letterPlaceholderFields('I led [[project]] at {{company}} for [Team Name].')).toEqual([
      '[[project]]',
      '{{company}}',
      '[Team Name]',
    ]);
  });
});
